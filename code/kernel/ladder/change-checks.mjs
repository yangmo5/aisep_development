import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { previewChange, startTrial, version } from '../gen/change.mjs';
import { rowHashes } from '../row-hashes.mjs';
import { digest } from '../runtime/storage.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { checkOperation } from './checks.mjs';

const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const compare = (expected, actual) => ({ expected, actual, passed: isDeepStrictEqual(expected, actual) });

// Continue with the actual previous trial rows. The selection must exist before requesting a new contract.
export function beginChange({ dir, level, prior }) {
  const work = join(dir, 'checks.sqlite');
  // A frozen browser task may need the state just after adoption, before later checks fill it.
  const trial = level.browser.from === 'adopt' ? join(dir, 'adopted.sqlite') : work;
  copyFileSync(join(prior.dir, 'checks.sqlite'), work);
  startTrial(work, prior);
  const results = [], saved = new Map(prior.saved);
  const report = { versions: [1], previews: [] };
  let draft, candidate, baseline, previewSaved;
  const current = () => `V${version(work).number}`;
  function save() {
    for (const [name, data] of [['checks', results], ['change', report]]) {
      writeFileSync(join(dir, `${name}.json`), JSON.stringify(data, null, 2) + '\n');
    }
    return { passed: results.filter(r => r.passed).length, total: level.checks.length };
  }
  function execute(step) {
    const last = report.previews.at(-1);
    if (step.version) return compare(step.version, current());
    if (step.preview) {
      const before = hash(work);
      baseline = rowHashes(work);
      previewSaved = new Map(saved);
      draft = previewChange({ filename: work, candidate, actors: prior.binding.actors,
        nextActors: candidate.binding.actors, externDir: prior.externDir });
      report.changes = draft.changes;
      report.previews.push({ before, impact: draft.impact, visibility: draft.visibility });
      return compare(step.preview, `V${draft.base}`);
    }
    if (step.impact) {
      const actual = {}, expected = {};
      const byId = (a, b) => a - b;
      for (const by of Object.keys(level.actors)) {
        const reads = draft.visibility.filter(r => r.actor === by);
        actual[by] = [...new Set(reads.flatMap(r => [...r.added, ...r.removed]))].sort(byId);
        expected[by] = step.impact[by].map(key => saved.get(key).id).sort(byId);
      }
      return compare(expected, actual);
    }
    if (step.unchanged) {
      last.after = hash(work);
      return compare([step.unchanged, last.before], [current(), last.after]);
    }
    if (step.discard || step.adopt) {
      const file = draft.filename;
      if (step.discard) {
        draft.discard();
        last.outcome = 'discard';
      } else {
        const adopted = draft.adopt(level.id);
        if (trial !== work) copyFileSync(work, trial);
        report.versions.push(adopted.number);
        last.outcome = 'adopt';
      }
      draft = undefined;
      const restored = !step.discard || last.before === hash(work);
      return compare([step.discard ?? step.adopt, true, true], [current(), !existsSync(file), restored]);
    }
    const filename = draft?.filename ?? work;
    if (step.preserve) {
      const actual = rowHashes(filename);
      const ids = step.preserve.map(key => saved.get(key).id).sort((a,b) => a-b);
      const original = baseline[prior.binding.entity].map(([id]) => id);
      const retained = Object.entries(baseline).every(([entity, rows]) => {
        const hashes = new Map(actual[entity]);
        return rows.every(([id, value]) => hashes.get(id) === value);
      });
      return { ...compare([ids, true], [original, retained]), baseline, actualRows: actual };
    }
    const active = version(work);
    const context = draft || active.number > 1 ? candidate : prior;
    const contract = draft ? candidate.contract : active.contract;
    using kernel = openKernel(contract, { filename, externDir: context.externDir });
    if (step.reopen) return compare(digest(context.contract), digest(active.contract));
    return checkOperation({ kernel, filename, binding: context.binding, saved: draft ? previewSaved : saved }, step);
  }
  function run(steps) {
    for (const step of steps) {
      try { results.push({ step, ...execute(step) }); }
      catch (error) { results.push({ step, passed: false, error: String(error) }); }
      if (!results.at(-1).passed) break; // Never adopt a candidate after a failed preview.
    }
    return save();
  }
  const begin = level.checks.findIndex(step => step.preview);
  const initial = run(level.checks.slice(0, begin));
  if (initial.passed !== begin) throw Object.assign(new Error('CHECK_FAILED'), { code: 'CHECK_FAILED', checks: initial });
  const selected = saved.get(level.checks[begin].select);
  const selection = { entity: prior.binding.entity, id: selected.id };
  return { selection, initial, trial, verify(context) {
    candidate = { ...context, selection };
    try { return run(level.checks.slice(begin)); }
    finally { draft?.discard(); }
  } };
}

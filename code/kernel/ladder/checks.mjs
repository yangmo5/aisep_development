import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { openKernel } from '../runtime/runtime.mjs';
import { rowHashes } from '../row-hashes.mjs';

// Expected records come only from frozen text and IDs returned by successful creates.
export function verify({ dir, level, contract, externDir, binding }) {
  const filename = join(dir, 'checks.sqlite');
  const open = () => openKernel(contract, { filename, externDir });
  let kernel = open();
  const saved = new Map();
  function lookup(key) {
    if (!saved.has(key)) throw new Error(`No record for ${key}`);
    return saved.get(key);
  }
  function execute(step) {
    if (step.reopen) {
      kernel.close();
      kernel = open();
      return { passed: true };
    }
    const actor = binding.actors[step.by];
    if (step.do) {
      const { id, input } = binding.actions[step.do];
      const value = step.target ? lookup(step.target).id : step.text;
      const before = step.reject && rowHashes(filename);
      const actual = kernel.command(id, actor, { [input]: value });
      if (step.reject) {
        const unchanged = isDeepStrictEqual(before, rowHashes(filename));
        const rejected = step.target ? actual.status === 'denied' && actual.code === 'GUARD' :
          (actual.status === 'denied' && ['GUARD','ENSURES','INVARIANT'].includes(actual.code)) ||
          (actual.status === 'invalid' && actual.code === 'TYPE');
        return { actual, unchanged, passed: rejected && unchanged };
      }
      const passed = actual.status === 'ok' && Number.isSafeInteger(actual.id) &&
        (step.target ? actual.id === value : ![...saved.values()].some(row => row.id === actual.id));
      if (passed && step.save) saved.set(step.save, { id: actual.id, text: step.text });
      return { actual, passed };
    }
    const id = step.detail ? lookup(step.detail).id : undefined;
    const byId = (a, b) => a.id - b.id;
    const expected = (step.list ?? (step.visible ? [step.detail] : [])).map(lookup).sort(byId);
    const { query } = binding;
    const result = kernel.query(query.id, actor, {}, { id });
    if (step.outside && result.status === 'denied' && result.code === 'ROLE') return { passed: true, actual: result };
    if (result.status !== 'ok') return { passed: false, expected, actual: result };
    const actual = result.rows.map(r => ({ id: r._id, text: r[query.field] })).sort(byId);
    return { expected, actual, passed: isDeepStrictEqual(expected, actual) };
  }
  try {
    const results = level.checks.map(step => {
      try { return { step, ...execute(step) }; }
      catch (e) { return { step, passed: false, error: String(e) }; }
    });
    writeFileSync(join(dir, 'checks.json'), JSON.stringify(results, null, 2) + '\n');
    return { passed: results.filter(r => r.passed).length, total: results.length };
  } finally { kernel.close(); }
}

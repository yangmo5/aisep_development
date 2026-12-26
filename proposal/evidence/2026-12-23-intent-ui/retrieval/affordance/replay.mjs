import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { draftNotes } from '../../../../../code/kernel/gen/product-review.mjs';
import { productReviewContext, reviewReady } from '../../../../../code/agent-v1/server/knowledge/decision-guidance.mjs';
import { retrieveForProductReview } from '../../../../../code/agent-v1/server/knowledge/product-review-retrieval.mjs';
import { corroborate, readRelations } from './relations.mjs';

// Explicit development paths only. No discovery, generated applications,
// external dependencies, or calls to any Studio process.
const here = new URL('.', import.meta.url);
const evidence = new URL('../../', here);
const workspace = new URL('../../../../../', here);
const versions = ['first', 'second', 'third'];
const fixed = ['first-data', 'open-decisions'];
const assertion = {
  dev: '72b31521d43f67ebb92920ba75a80934c650d1f5041e182f8da47f2bb77b1cd2',
  rubric: 'af21b6616914d89ef9ce28f7482e09b7572416a75659681b3d7814680f7bb03b',
};
const pins = {};
const sha = data => createHash('sha256').update(data).digest('hex');
function read(path, base = here) {
  const url = new URL(path, base);
  const bytes = readFileSync(url);
  pins[decodeURIComponent(url.href.slice(workspace.href.length))] = sha(bytes);
  return bytes.toString('utf8');
}
const json = (path, base) => JSON.parse(read(path, base));
const unique = list => [...new Set(list)].sort();
const minus = (a, b) => a.filter(item => !b.includes(item));
const withoutFixed = checks => minus(checks, fixed);
const equals = (a, b) => isDeepStrictEqual(unique(a), unique(b));

const start = performance.now();
const dev = json('dev.json', evidence);
const rubric = json('../rubric.json');
const anchoredDev = Object.entries(pins).find(([p]) => p.endsWith('/intent-ui/dev.json') || p.endsWith('-intent-ui/dev.json'));
assert.equal(anchoredDev[1], assertion.dev);
assert.equal(Object.entries(pins).find(([p]) => p.endsWith('/retrieval/rubric.json'))[1], assertion.rubric);
const ids = Array.from({ length: 16 }, (_, i) => String(i + 1).padStart(2, '0'));
assert.deepEqual(dev.map(row => row.id), ids);
assert.deepEqual(rubric.cases.map(row => row.id), ids);
assert.ok(dev.every(row => row.split === 'dev'));

for (const path of ['relations.mjs', 'controls.json', 'replay.mjs']) read(path);
for (const path of [
  'code/agent-v1/server/core/kernel-trial.mjs',
  'code/agent-v1/server/knowledge/product-review-retrieval.mjs',
  'code/agent-v1/server/knowledge/decision-guidance.mjs',
  'code/agent-v1/server/knowledge/practices.mjs',
  'code/agent-v1/server/knowledge/operation-topics.mjs',
  'code/kernel/gen/pipeline.mjs', 'code/kernel/gen/product-review.mjs',
  'code/software_engineering_templates/practices/manifest.json',
  'code/software_engineering_templates/practices/2.2.0.json',
  'code/software_engineering_templates/practices/2.2.0.zh-CN.json',
]) read(path, workspace);

function archived(wave, group, id, text) {
  const base = new URL(`${wave}/dev/${group}/${id}/`, evidence);
  const { data: draftInput } = json('input-1.json', base);
  assert.deepEqual(draftInput, { text }, `${wave}/${group}/${id} initial request`);
  const draft = read('product-draft.md', base);
  const notes = draftNotes(draft);
  const { data } = json('input-2.json', base);
  assert.equal(data.text, text);
  assert.equal(data.draft, draft);
  assert.deepEqual(data.open ?? [], notes.open.map((topic, i) => ({ n: i + 1, text: topic })));
  const { knowledge, understanding } = json('intake.json', base);
  assert.deepEqual(understanding?.concepts ?? [], notes.concepts);
  const checks = knowledge.filter(row => row.status === 'provided' && !row.version).map(row => row.id);
  assert.ok(fixed.every(id => checks.includes(id)));
  assert.equal(checks.length, data.checks.length);
  assert.deepEqual(unique(knowledge.filter(row => row.status === 'provided' && row.version).map(row => row.id)),
    unique(data.practices.map(p => p.id)));
  const provided = { practices: data.practices.map(p => p.id), checks: withoutFixed(checks),
    eligible: data.practices.filter(p => p.decisionBasis).map(p => p.id) };
  return { draft, notes, provided, checks: new Map(checks.map((id, i) => [id, data.checks[i]])) };
}

function original(text, concepts = []) {
  const review = retrieveForProductReview(text, concepts, reviewReady(text)?.review);
  const ids = review.diagnostics.checks.filter(row => row.status === 'provided').map(row => row.id);
  assert.ok(fixed.every(id => ids.includes(id)));
  return {
    practices: review.selected.map(row => row.practice.id), checks: withoutFixed(ids),
    eligible: review.selected.filter(row => row.decisionBasis).map(row => row.practice.id),
    references: new Map(ids.map((id, i) => [id, review.checks[i]])),
    diagnostics: review.diagnostics,
  };
}

function payload({ practices, checks, eligible }) { return { practices, checks, eligible }; }
const empty = readRelations('');

function variants(source, base, sourceRelations, draftRelations) {
  const allowed = new Set(source.diagnostics.checks.filter(row => row.reason !== 'excluded-by-text' && row.reason !== 'baseline').map(row => row.id));
  const pairs = corroborate(sourceRelations, draftRelations);
  const joint = unique(pairs.flatMap(row => row.checks).filter(id => allowed.has(id)));
  const common = { practices: base.practices, eligible: base.eligible };
  return { pairs, joint,
    augment: { ...common, checks: unique([...base.checks, ...joint]) },
    guarded: { ...common, checks: unique([...source.checks, ...joint]) } };
}

const sources = new Map(dev.map(({ id, text }) => [id, { text, relations: readRelations(text), output: original(text) }]));
const rows = [];
const prepared = new Map();
const checkTextChecks = new Map();
for (const wave of versions) for (const { id, text } of dev) {
  const c = archived(wave, 'C', id, text);
  const d = archived(wave, 'D', id, text);
  assert.equal(c.draft, d.draft);
  assert.deepEqual(c.checks, d.checks);
  assert.deepEqual(c.provided.practices, []);
  for (const [key, value] of d.checks) {
    if (checkTextChecks.has(key)) assert.equal(checkTextChecks.get(key), value, `archive text ${key}`);
    checkTextChecks.set(key, value);
  }
  const { output: source, relations } = sources.get(id);
  const { concepts, open } = d.notes;
  const baseline = original(text, concepts);
  const context = productReviewContext(text, { concepts });
  assert.deepEqual(context.practices.map(p => p.id), baseline.practices);
  assert.deepEqual(context.practices.filter(p => p.decisionBasis).map(p => p.id), baseline.eligible);
  assert.deepEqual(context.checks, [...baseline.references.values()]);
  assert.deepEqual(context.trace.filter(r => !r.version && r.status === 'provided').map(r => r.id), [...baseline.references.keys()]);
  const draftRelations = readRelations(d.draft);
  const { pairs, joint, augment, guarded } = variants(source, baseline, relations, draftRelations);
  const markers = variants(source, baseline, relations, readRelations(concepts.join('\n'))).joint;
  assert.deepEqual(variants(source, baseline, relations, empty).joint, []);
  assert.deepEqual(variants(source, baseline, empty, draftRelations).joint, []);
  for (const output of [augment, guarded]) {
    assert.deepEqual(output.practices, baseline.practices);
    assert.deepEqual(output.eligible, baseline.eligible);
  }
  const present = relationMap => [...relationMap].filter(([, entry]) => entry.witnesses.length).map(([kind]) => kind);
  const stages = baseline.diagnostics.checks.filter(row => !fixed.includes(row.id));
  rows.push({ wave, id, concepts, open: open.length, archive: d.provided, source: payload(source),
    production: payload(baseline), augment, guarded,
    independent: { source: present(relations), draft: present(draftRelations), markers }, pairs, joint,
    diagnostics: { checks: stages, practices: baseline.diagnostics.practices.filter(row => row.reason !== 'no-match') } });
  prepared.set(`${wave}/${id}`, { id, wave, relations: draftRelations, concepts });
}
for (const { output } of sources.values()) for (const [id, check] of output.references) {
  if (checkTextChecks.has(id)) assert.equal(checkTextChecks.get(id), check, `current check text ${id}`);
}
const knownChecks = new Set([...sources.values()].flatMap(row => row.output.diagnostics.checks.map(check => check.id)));
for (const row of rows) assert.ok(row.joint.every(id => knownChecks.has(id)));

const labels = new Map(rubric.cases.map(label => [label.id, label]));
const methods = ['archive', 'source', 'production', 'augment', 'guarded'];
function scoring(data, method, field) {
  const direct = [], adjacent = [], unrelated = [], missed = [];
  let adjacentTotal = 0;
  for (const row of data) {
    const label = labels.get(row.id);
    const extra = label[field === 'practices' ? 'adjacent' : 'adjacentChecks'] ?? [];
    adjacentTotal += extra.length;
    const actual = row[method][field];
    for (const id of actual) {
      const group = label[field].includes(id) ? direct : extra.includes(id) ? adjacent : unrelated;
      group.push(`${row.wave}/${row.id}/${id}`);
    }
    missed.push(...minus(label[field], actual).map(id => `${row.wave}/${row.id}/${id}`));
  }
  const sent = direct.length + adjacent.length + unrelated.length;
  const target = direct.length + missed.length;
  return { hit: direct.length, sent, target, strictFalse: sent - direct.length, lenientFalse: unrelated.length,
    lenientHit: direct.length + adjacent.length, lenientTarget: target + adjacentTotal,
    direct, adjacent, unrelated, missed };
}
const scoreBoth = (data, list) => Object.fromEntries(list.map(method => [method, {
  practices: scoring(data, method, 'practices'), checks: scoring(data, method, 'checks'),
}]));
const scores = Object.fromEntries([...versions, 'all'].map(wave => [wave,
  scoreBoth(rows.filter(row => wave === 'all' || wave === row.wave), methods)]));
const delta = Object.fromEntries(['augment', 'guarded'].map(method => {
  const before = scores.all.production.checks, after = scores.all[method].checks;
  return [method, { gained: minus(after.direct, before.direct), lost: minus(before.direct, after.direct),
    strictFalseChange: after.strictFalse - before.strictFalse, unrelatedChange: after.lenientFalse - before.lenientFalse }];
}));

function wrongChecks(row, checks) {
  const label = labels.get(row.id);
  return minus(checks, [...label.checks, ...(label.adjacentChecks ?? [])]);
}
const swaps = {};
for (const wave of versions) {
  const all = [...prepared.values()].filter(row => row.wave === wave);
  const tested = { conceptsOnly: 0, wrongDraft: 0, wrongMarkersRightDraft: 0 };
  const exceptions = { conceptsOnly: [], wrongDraft: [], wrongMarkersRightDraft: [] };
  function measure(mode, row, other, source, baseline, relations) {
    const { pairs, joint, augment, guarded } = variants(source.output, baseline, source.relations, relations);
    tested[mode]++;
    const wrong = wrongChecks(row, baseline.checks);
    const proposed = minus(joint, baseline.checks);
    const practices = minus(baseline.practices, [...labels.get(row.id).practices, ...labels.get(row.id).adjacent ?? []]);
    const guardedWrong = wrongChecks(row, guarded.checks);
    if (wrong.length || practices.length || proposed.length || guardedWrong.length) {
      exceptions[mode].push({ id: row.id, donor: other.id, practices, wrong, wrongAugment: wrongChecks(row, augment.checks),
        guardedWrong, proposed, wrongProposals: wrongChecks(row, proposed),
        ...(proposed.length && { pairTypes: pairs.map(p => p.relation) }) });
    }
  }
  for (const row of all) for (const other of all) {
    if (row === other) continue;
    const source = sources.get(row.id);
    const production = original(source.text, other.concepts);
    measure('wrongDraft', row, other, source, production, other.relations);
    if (other.concepts.length) {
      measure('conceptsOnly', row, other, source, production, readRelations(other.concepts.join('\n')));
      measure('wrongMarkersRightDraft', row, other, source, production, row.relations);
    }
  }
  const summary = Object.fromEntries(Object.entries(exceptions).map(([mode, failing]) => [mode, {
    tested: tested[mode], practicesWrong: failing.filter(r => r.practices.length).length,
    checksWrong: failing.filter(r => r.wrong.length).length, augmentWrong: failing.filter(r => r.wrongAugment.length).length,
    guardedWrong: failing.filter(r => r.guardedWrong.length).length, proposed: failing.filter(r => r.proposed.length).length,
    proposedWrong: failing.filter(r => r.wrongProposals.length).length,
  }]));
  swaps[wave] = { summary, exceptions };
}

const translations = new Map(json('../translations.json').map(row => [row.id, row]));
assert.deepEqual([...translations.keys()], ids);
const cross = rows.map(({ wave, id }) => {
  const { concepts, relations } = prepared.get(`${wave}/${id}`);
  const translation = translations.get(id);
  const localizedSource = original(translation.text);
  const localizedRelations = readRelations(translation.text);
  const baseline = original(translation.text, concepts);
  const { joint, augment, guarded } = variants(localizedSource, baseline, localizedRelations, relations);
  const originalLang = /\p{Script=Han}/u.test(sources.get(id).text) ? 'zh' : 'en';
  const localizedLang = /\p{Script=Han}/u.test(translation.text) ? 'zh' : 'en';
  return { wave, id, direction: `${localizedLang}→${originalLang}`, production: payload(baseline), joint, augment, guarded };
});
const markerTranslation = versions.slice(0, 1).flatMap(wave => dev.map(({ id, text }) => {
  const { concepts } = translations.get(id);
  const source = sources.get(id);
  const base = original(text, concepts);
  const { joint, augment, guarded } = variants(source.output, base, source.relations, prepared.get(`${wave}/${id}`).relations);
  return { wave, id, production: payload(base), joint, augment, guarded };
}));

const controls = json('controls.json').map(({ id, kind, text, draft, checks }) => {
  const source = original(text);
  const production = original(text, draftNotes(draft).concepts);
  const { joint, pairs, augment, guarded } = variants(source, production, readRelations(text), readRelations(draft));
  return { id, kind, expected: checks, joint, pairs, production: payload(production), augment, guarded,
    ok: equals(checks, joint), extra: minus(joint, checks), missed: minus(checks, joint) };
});
const legacyControls = json('../clean.json').map(({ id, text, concepts, practices, checks, eligible }) => {
  const source = original(text), baseline = original(text, concepts);
  const { joint, augment, guarded } = variants(source, baseline, readRelations(text), empty);
  assert.deepEqual(joint, []);
  const expected = { practices, checks, eligible };
  const outputs = { production: payload(baseline), augment, guarded };
  return { id, expected, outputs, exact: Object.fromEntries(Object.entries(outputs).map(([method, v]) =>
    [method, Object.keys(expected).every(key => equals(v[key], expected[key]))])) };
});

for (const set of [rows, controls, cross, markerTranslation]) for (const row of set) {
  for (const method of ['augment', 'guarded']) {
    assert.deepEqual(row[method].eligible, row.production.eligible);
    assert.deepEqual(row[method].practices, row.production.practices);
    assert.ok(!row[method].practices.some(id => ['form-errors', 'stock-retry'].includes(id)));
  }
}
const output = {
  pins, scores, delta, rows, swaps, cross, markerTranslation, controls, legacyControls,
  boundary: { devPairs: rows.length, archivedWaves: versions, modelCalls: 0, launches: 0, livePortRequests: 0 },
};
const target = new URL('result.json', here);
const flag = process.argv[2];
assert.ok([undefined, '--write', '--measure'].includes(flag));
if (flag === '--write') writeFileSync(target, JSON.stringify(output, null, 2) + '\n', { flag: 'wx' });
else if (flag !== '--measure') assert.deepEqual(output, JSON.parse(readFileSync(target, 'utf8')));

for (const [wave, methods] of Object.entries(scores)) for (const [method, result] of Object.entries(methods)) {
  const print = r => `${r.hit}/${r.target} sent=${r.sent} adjacent=${r.adjacent.length} unrelated=${r.unrelated.length}`;
  console.log(`${wave}/${method} practices ${print(result.practices)} | checks ${print(result.checks)}`);
}
console.log('delta', JSON.stringify(delta));
console.log('controls', JSON.stringify({ n: controls.length, ok: controls.filter(row => row.ok).length,
  fail: controls.filter(row => !row.ok).map(({id, extra, missed}) => ({ id, extra, missed })) }));
console.log('legacy controls', Object.fromEntries(['production', 'augment', 'guarded'].map(m => [m, legacyControls.filter(r => r.exact[m]).length])));
for (const [wave, { summary }] of Object.entries(swaps)) console.log(wave, 'negative controls', JSON.stringify(summary));
console.log('cross-language joint', cross.filter(row => row.joint.length).map(({wave,id,joint}) => [wave,id,joint]));
console.log(`offline replay in ${Math.round(performance.now() - start)} ms`);

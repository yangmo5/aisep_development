// Offline only. Reads the 16 C drafts by id. No experiment runner or model client.
// Default is verification. --write creates a new file without replacing any result.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { draftNotes } from '../../../../code/kernel/gen/product-review.mjs';
import { productReviewContext } from '../../../../code/agent-v1/server/knowledge/decision-guidance.mjs';
import { retrieveForProductReview } from '../../../../code/agent-v1/server/knowledge/product-review-retrieval.mjs';

const url = path => new URL(path, import.meta.url);
const read = path => readFileSync(url(path), 'utf8');
const json = path => JSON.parse(read(path));
const sha = path => createHash('sha256').update(readFileSync(url(path))).digest('hex');
const difference = (left, right) => left.filter(x => !right.includes(x));
const exact = (a, b) => isDeepStrictEqual([...a].sort(), [...b].sort());
const fixed = ['first-data', 'open-decisions'];
const columns = ['practices', 'checks', 'eligible'];
function run(text, concepts = []) {
  const ctx = productReviewContext(text, { concepts });
  assert.deepEqual(Object.keys(ctx).sort(), ['checks', 'practices', 'trace']);
  const given = ctx.trace.filter(r => r.status === 'provided');
  const practices = ctx.practices.map(p => p.id);
  const eligible = ctx.practices.filter(p => p.decisionBasis).map(p => p.id);
  const all = given.filter(r => !r.version).map(r => r.id);
  assert.ok(practices.length <= 4 && !practices.some(p => ['form-errors', 'stock-retry'].includes(p)));
  assert.ok(exact(given.filter(r => r.version).map(r => r.id), practices));
  assert.ok(exact(given.filter(r => r.purpose === 'recommend').map(r => r.id), eligible));
  assert.ok(ctx.practices.every(p => p.reviewOnly === true ? !p.decisionBasis : !!p.decisionBasis));
  assert.ok(ctx.trace.every(r => r.title && r.reason && (r.status === 'provided' || r.purpose === 'check')));
  assert.equal(all.length, ctx.checks.length);
  assert.ok(fixed.every(id => all.includes(id)));
  return { practices, checks: difference(all, fixed), eligible };
}
const clean = json('clean.json');
if (process.argv[2] === '--first-clean') {
  console.log(JSON.stringify(clean.map(r => run(r.text, r.concepts))));
  process.exit(0);
}
assert.ok(!process.argv[2] || process.argv[2] === '--write');
const product = 'code/agent-v1/server/knowledge/product-review-retrieval.mjs';
const parser = 'code/kernel/gen/product-review.mjs';
const baseline = json('audit.json');
const pinned = {
  'audit.json': '1d2547cc3588967ae070af60f0e5fbed22eb077286e589c8fda4eae2ae40bac1',
  'matrix.md': '6094a31b4b4f7776beab2d6264145c8a3d8253732c7b6a67a9e3b1cdfa1b2ec5',
  'first-retrieval.mjs.txt': baseline.manifest.files[product],
  'clean.json': '82667abcd38f0fd33a81974676f38e88c2f75ca9dc0c029da70287c01f579cd2',
  ['../../../../' + product]: '34a7e4ca9e5dcfba9e0e3683393ee2123117f05cc4d393e7b0a58fea9035b4b1',
};
for (const [name, hash] of Object.entries(pinned)) assert.equal(sha(name), hash, name);
for (const [name, hash] of Object.entries(baseline.manifest.audit)) assert.equal(sha('../' + name), hash, name);
for (const [name, hash] of Object.entries({ ...baseline.manifest.files, ...baseline.manifest.editions })) {
  if (name !== product && name !== parser) assert.equal(sha('../../../../' + name), hash, name);
}
const labels = json('rubric.json').cases;
const dev = json('../dev.json');
const ids = Array.from({ length: 16 }, (_, i) => String(i + 1).padStart(2, '0'));
for (const items of [labels, dev, baseline.rows]) assert.deepEqual(items.map(r => r.id), ids);
const rows = dev.map(({ id, text, split }, i) => {
  const item = baseline.rows[i];
  assert.equal(split, 'dev');
  assert.equal(text, item.text);
  const path = `../first/dev/C/${id}/product-draft.md`;
  assert.equal(sha(path), item.C.hashes['product-draft.md']);
  const notes = draftNotes(read(path));
  assert.deepEqual(notes.concepts, item.concepts);
  assert.equal(notes.open.length, item.open);
  const source = run(text), production = run(text, notes.concepts);
  assert.deepEqual(difference(production.eligible, source.eligible), []);
  const ctx = productReviewContext(text, notes);
  const { diagnostics } = retrieveForProductReview(text, notes.concepts);
  return { id, source, production, trace: ctx.trace,
    matches: diagnostics.practices.filter(p => p.reason !== 'no-match'),
    checks: diagnostics.checks.filter(c => c.reason !== 'no-match' && c.reason !== 'baseline') };
});
function score(sample, key, field) {
  const direct = [], adjacent = [], unrelated = [], missed = [];
  for (const row of sample) {
    const label = labels.find(l => l.id === row.id);
    const wanted = label[field], optional = label[field === 'practices' ? 'adjacent' : 'adjacentChecks'] ?? [];
    const actual = row[key][field];
    for (const id of actual) {
      const bucket = wanted.includes(id) ? direct : optional.includes(id) ? adjacent : unrelated;
      bucket.push(`${row.id}/${id}`);
    }
    missed.push(...difference(wanted, actual).map(id => `${row.id}/${id}`));
  }
  return { hit: direct.length, sent: direct.length + adjacent.length + unrelated.length,
    total: direct.length + missed.length, direct, adjacent, unrelated, missed };
}
const scoreBoth = (sample, key) => ({ practices: score(sample, key, 'practices'), checks: score(sample, key, 'checks') });
const scores = { source: scoreBoth(rows, 'source'), production: scoreBoth(rows, 'production') };
const delta = {};
for (const key of ['practices','checks']) {
  const next = scores.production[key].direct, previous = baseline.scores.actual[key].directHits;
  delta[key] = { gained: difference(next, previous), lost: difference(previous, next) };
}
const translations = json('translations.json');
const crossLanguage = {};
for (const side of ['original', 'concepts', 'text']) {
  const sample = baseline.rows.filter(r => r.concepts.length).map(({id, text, concepts}) => {
    const t = translations.find(r => r.id === id);
    return { id, production: run(side === 'text' ? t.text : text, side === 'concepts' ? t.concepts : concepts) };
  });
  crossLanguage[side] = { scores: scoreBoth(sample, 'production'), sample };
}
const controls = {};
for (const name of ['probes', 'challenge', 'pairs']) {
  const sample = baseline[name].samples.map(({n, kind, text, concepts, expected}) => {
    const production = run(text, concepts), request = run(text).practices, hint = run('', concepts).practices;
    const ok = exact(expected, production.practices);
    assert.deepEqual(difference(production.eligible, run(text).eligible), []);
    return { n, kind, expected, production, request, hint, exact: ok,
      joint: ok && expected.length > 0 && expected.every(p => !request.includes(p) && !hint.includes(p)),
      extra: difference(production.practices, expected), missed: difference(expected, production.practices) };
  });
  const summary = {};
  for (const kind of new Set(sample.map(r => r.kind))) {
    const items = sample.filter(r => r.kind === kind);
    summary[kind] = { n: items.length, exact: items.filter(r => r.exact).length, joint: items.filter(r => r.joint).length,
      failed: items.filter(r => !r.exact).map(r => r.n) };
  }
  controls[name] = { summary, sample };
}
const pairMatches = controls.pairs.sample.filter((r, i, all) => i % 2 === 0 && r.exact && all[i + 1].exact).length;
const swaps = { n: 0, practices: [], checks: [] };
for (const [i, row] of baseline.rows.entries()) for (const other of baseline.rows) {
  if (row === other || !other.concepts.length) continue;
  swaps.n++;
  const predicted = run(row.text, other.concepts), label = labels[i];
  for (const key of ['practices', 'checks']) {
    const extra = difference(predicted[key], [...label[key], ...label[key === 'practices' ? 'adjacent' : 'adjacentChecks'] ?? []]);
    if (extra.length) swaps[key].push({ request: row.id, concepts: other.id, extra });
  }
}
assert.equal(swaps.n, 210);
const oldClean = JSON.parse(execFileSync(process.execPath, ['--import', url('first-replay.mjs').href,
  fileURLToPath(import.meta.url), '--first-clean'], { encoding: 'utf8' }));
const cleanRows = clean.map((input, i) => {
  const { id, text, concepts } = input;
  const production = run(text, concepts), source = run(text);
  assert.deepEqual(difference(production.eligible, source.eligible), []);
  const pass = output => columns.every(key => exact(output[key], input[key]));
  return { id, first: oldClean[i], production, source, firstExact: pass(oldClean[i]), exact: pass(production),
    issues: Object.fromEntries(columns.map(key => [key, { extra: difference(production[key], input[key]),
      missed: difference(input[key], production[key]) }])) };
});
const cleanSummary = { n: cleanRows.length, firstExact: cleanRows.filter(r => r.firstExact).length,
  exact: cleanRows.filter(r => r.exact).length, failed: cleanRows.filter(r => !r.exact).map(r => r.id) };
const interventions = baseline.interventions.map(({id,change,text,concepts}) => ({id,change,production:run(text,concepts)}));
const result = { pinned, scores, delta, rows, controls, pairMatches, swaps, crossLanguage, cleanSummary, cleanRows, interventions };
const output = url('production-retest.json');
if (process.argv[2] === '--write') writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
else assert.deepEqual(result, json('production-retest.json'));
console.log('Verified offline production replay', { parser: sha('../../../../' + parser), retrieval: sha('../../../../' + product),
  aligned: rows.length, delta, probes: controls.probes.summary, challenge: controls.challenge.summary, pairs: controls.pairs.summary,
  pairMatches, swappedPractices: swaps.practices.length, swappedChecks: swaps.checks.length, cleanSummary });

// Each worker binds exactly one archived retrieval revision. No edits to the working tree.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const url = name => new URL(name, import.meta.url);
export const read = name => readFileSync(url(name), 'utf8');
export const json = name => JSON.parse(read(name));
export const hash = file => createHash('sha256').update(readFileSync(url(file))).digest('hex');
export const digest = value => createHash('sha256').update(value).digest('hex');
export const base = '../../../../../';
const moduleName = base + 'code/agent-v1/server/knowledge/product-review-retrieval.mjs';
const baseline = '../first-retrieval.mjs.txt';
const second = 'retrieval-v2.mjs.txt';
const parser = 'draft-v2.mjs.txt';
const pinned = {
  [baseline]: '4a9747d8c8716fd90182b8e3f7d8e1fbd8d257605226d05d83ba78434bbf7588',
  [second]: '34a7e4ca9e5dcfba9e0e3683393ee2123117f05cc4d393e7b0a58fea9035b4b1',
  [parser]: 'd91e30d1c78535f33b5076b05d4f70a06a3371964c9ed78047177862df4eaf95',
  '../audit.json': '1d2547cc3588967ae070af60f0e5fbed22eb077286e589c8fda4eae2ae40bac1',
  '../production-retest.json': 'e10c6fd4c29ccd5c126cd141d871d655dee42779a081a63e87181fa91bd3e365',
};
export function verifyInputs() {
  const { manifest } = json('../audit.json');
  for (const [name, expected] of Object.entries({ ...manifest.files, ...manifest.editions })) {
    if ([moduleName, base + 'code/kernel/gen/product-review.mjs'].includes(base + name)) continue;
    pinned[base + name] = expected;
  }
  for (const [name, expected] of Object.entries(manifest.audit)) pinned['../../' + name] = expected;
  for (const [name, expected] of Object.entries(pinned)) assert.equal(hash(name), expected, name);
  return pinned;
}
export async function bind(which) {
  assert.ok(['v1','v2'].includes(which));
  const source = read(which === 'v1' ? baseline : second);
  const actual = url(moduleName).href, debug = actual + '?observe';
  const parserUrl = url(base + 'code/kernel/gen/product-review.mjs').href;
  // Keep the scoring import byte-exact. A different module instance only exposes
  // existing normalized words and private functions for diagnosis and ablations.
  const show = 'return { selected, rows, excluded, positive, negative, hints };';
  const hook = registerHooks({ load(target, context, next) {
    if (target === parserUrl) return { format: 'module', source: read(parser), shortCircuit: true };
    if (target === actual) return { format: 'module', source, shortCircuit: true };
    if (target === debug) {
      assert.ok(source.includes(show));
      return { format: 'module', shortCircuit: true,
        source: source.replace(show, 'return { selected, rows, excluded, positive, negative, hints, words };') +
          '\nexport {selectForReview, scopedChecks, catalog, intersection, conceptEvidence, practiceLimit};' };
    }
    return next(target, context);
  }});
  const { productReviewContext } = await import(url(base + 'code/agent-v1/server/knowledge/decision-guidance.mjs'));
  const { retrieveForProductReview } = await import(actual);
  const { draftNotes } = await import(parserUrl);
  const probe = which === 'v2' ? await import(debug) : null;
  hook.deregister();
  return { productReviewContext, retrieveForProductReview, draftNotes, probe };
}

const fixed = ['first-data','open-decisions'];
export function compact(ctx) {
  const provided = ctx.trace.filter(t => t.status === 'provided');
  const practices = ctx.practices.map(p => p.id);
  const eligible = ctx.practices.filter(p => p.decisionBasis).map(p => p.id);
  const checks = provided.filter(t => !t.version).map(t => t.id);
  assert.deepEqual(provided.filter(t => t.version).map(t => t.id).sort(), [...practices].sort());
  assert.deepEqual(provided.filter(t => t.purpose === 'recommend').map(t => t.id).sort(), [...eligible].sort());
  assert.ok(fixed.every(id => checks.includes(id)) && checks.length === ctx.checks.length);
  assert.ok(practices.length <= 4 && !practices.some(id => ['form-errors','stock-retry'].includes(id)));
  return { practices, checks: checks.filter(id => !fixed.includes(id)), eligible };
}

// Negative control 1 admits any otherwise unconfirmed practice named by an
// existing operation selector. Control 2 requires a shared discriminating term.
// Neither may override exclusions, displace an existing item or grant a basis.
export function relax(probe, text, concepts, original) {
  const { selectForReview, scopedChecks, catalog, intersection, practiceLimit } = probe;
  const s = selectForReview(text, concepts);
  assert.deepEqual(s.selected.map(r => r.practice.id), original.practices);
  const potential = s.rows.filter(r => r.detail.reason === 'insufficient-scope');
  const matched = (r, shared) => {
    const doc = catalog.find(d => d.practice.id === r.practice.id);
    return s.hints.some(h => h.scope.matched.has(r.practice.id) &&
      (!shared || intersection(h.words, doc.anchors).some(term => s.words.has(term))));
  };
  function extend(shared) {
    const selected = s.selected.concat(potential.filter(r => matched(r,shared))).slice(0,practiceLimit);
    if (selected.length === s.selected.length) return original;
    const checks = scopedChecks({ ...s, selected }).filter(c => c.detail.status === 'provided').map(c => c.detail.id);
    return { practices: selected.map(r => r.practice.id),
      checks: [...new Set([...original.checks, ...checks.filter(id => !fixed.includes(id))])], eligible: original.eligible };
  }
  return { loose: extend(false), shared: extend(true) };
}

export function explain(probe, text, concepts, id) {
  const s = probe.selectForReview(text, concepts);
  const doc = probe.catalog.find(d => d.practice.id === id);
  const row = s.rows.find(r => r.practice.id === id);
  return { originalOperation: row.textMatch, originalAnchors: probe.intersection(s.words, doc.anchors),
    hints: s.hints.map(h => ({ phrase: h.phrase, operation: h.scope.matched.has(id),
      anchors: probe.intersection(h.words, doc.anchors) })),
    ...probe.conceptEvidence(doc, s.hints, s.words, s.positive), status: row.detail.status, reason: row.detail.reason };
}

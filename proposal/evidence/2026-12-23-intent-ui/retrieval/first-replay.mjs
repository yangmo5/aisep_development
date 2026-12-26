// Offline replay only. The original import URL keeps the original relative imports.
// Load with node --import for the baseline process. Never replace a production file.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
const path = 'code/agent-v1/server/knowledge/product-review-retrieval.mjs';
const url = new URL('../../../../' + path, import.meta.url).href;
const source = readFileSync(new URL('first-retrieval.mjs.txt', import.meta.url));
const { manifest } = JSON.parse(readFileSync(new URL('audit.json', import.meta.url), 'utf8'));
assert.equal(createHash('sha256').update(source).digest('hex'), manifest.files[path]);
registerHooks({
  load(target, context, next) {
    return target === url ? { format: 'module', source, shortCircuit: true } : next(target, context);
  },
});

// Running this file directly verifies the historical payloads and experiments.
// Permit prompt development only if draftNotes still reproduces every input.
if (import.meta.main) {
  const { productReviewContext } = await import('../../../../code/agent-v1/server/knowledge/decision-guidance.mjs');
  const { draftNotes } = await import('../../../../code/kernel/gen/product-review.mjs');
  const { candidate } = await import('./filter.mjs');
  const read = name => readFileSync(new URL(name, import.meta.url));
  const digest = name => createHash('sha256').update(read(name)).digest('hex');
  const json = name => JSON.parse(read(name).toString());
  const audit = json('audit.json');
  assert.equal(digest('audit.json'), '1d2547cc3588967ae070af60f0e5fbed22eb077286e589c8fda4eae2ae40bac1');
  assert.equal(digest('matrix.md'), '6094a31b4b4f7776beab2d6264145c8a3d8253732c7b6a67a9e3b1cdfa1b2ec5');
  const parser = 'code/kernel/gen/product-review.mjs';
  for (const [key, hash] of Object.entries({ ...manifest.files, ...manifest.editions })) {
    if (key !== parser && key !== path) assert.equal(digest('../../../../' + key), hash, key);
  }
  for (const [key, hash] of Object.entries(manifest.audit)) assert.equal(digest('../' + key), hash, key);
  const compact = ({ practices, checks, eligible }) => ({ practices, checks, eligible });
  const methods = {
    replay(text, concepts) {
      const c = productReviewContext(text, { concepts });
      return { practices: c.practices.map(p => p.id),
        checks: c.trace.filter(r => !r.version && r.status === 'provided' && !['first-data', 'open-decisions'].includes(r.id)).map(r => r.id),
        eligible: c.practices.filter(p => p.decisionBasis).map(p => p.id) };
    },
    first: (text, concepts) => candidate(text, concepts, { strict: false }),
    second: candidate,
    third: (text, concepts) => candidate(text, concepts, { guarded: true }),
  };
  const ids = Array.from({ length: 16 }, (_, i) => String(i + 1).padStart(2, '0'));
  assert.deepEqual(audit.rows.map(r => r.id), ids);
  for (const row of audit.rows) {
    const draft = read(`../first/dev/C/${row.id}/product-draft.md`).toString();
    const { concepts, open } = draftNotes(draft);
    assert.deepEqual(concepts, row.concepts);
    assert.equal(open.length, row.open);
    const ctx = productReviewContext(row.text, { concepts });
    for (const group of ['C', 'D']) {
      const dir = `../first/dev/${group}/${row.id}/`;
      for (const file of ['input-1.json', 'input-2.json', 'product-draft.md', 'intake.json', 'result.json', 'source.json']) {
        assert.equal(digest(dir + file), row[group].hashes[file], dir + file);
      }
      const { data } = json(dir + 'input-2.json');
      assert.equal(data.text, row.text);
      assert.equal(data.draft, draft);
      assert.deepEqual(data.checks, ctx.checks);
      assert.deepEqual(data.practices, group === 'C' ? [] : ctx.practices);
      assert.deepEqual(json(dir + 'intake.json').knowledge, group === 'C' ? ctx.trace.filter(x => !x.version) : ctx.trace);
    }
    for (const [name, method] of Object.entries(methods)) assert.deepEqual(method(row.text, concepts), row[name]);
    assert.deepEqual(methods.replay(row.text, []), row.source);
    assert.deepEqual(compact(methods.third(row.text, [])), row.sourceCandidate);
    for (const change of row.dropOne) assert.deepEqual(methods.replay(row.text, concepts.filter(c => c !== change.phrase)), compact(change));
  }
  for (const set of ['probes', 'challenge', 'pairs']) {
    for (const item of audit[set].samples) for (const [name, method] of Object.entries(methods)) {
      assert.deepEqual(compact(method(item.text, item.concepts)), compact(item[name]));
      assert.deepEqual(method(item.text, []).practices, item[name].request);
      assert.deepEqual(method('', item.concepts).practices, item[name].hint);
    }
  }
  const translations = json('translations.json');
  for (const [variant, { sample }] of Object.entries(audit.crossLanguage)) for (const item of sample) {
    const source = audit.rows.find(r => r.id === item.id), translation = translations.find(r => r.id === item.id);
    for (const name of ['replay', 'third']) assert.deepEqual(compact(methods[name](
      variant === 'text' ? translation.text : source.text,
      variant === 'concepts' ? translation.concepts : source.concepts)), item[name]);
  }
  for (const item of audit.interventions) assert.deepEqual(methods.replay(item.text, item.concepts), compact(item));
  const labels = json('rubric.json').cases;
  for (const [name, method] of Object.entries(methods)) {
    const failures = [];
    for (const row of audit.rows) for (const other of audit.rows) {
      if (row === other || !other.concepts.length) continue;
      const label = labels.find(l => l.id === row.id);
      const extra = method(row.text, other.concepts).practices.filter(p => !label.practices.includes(p) && !label.adjacent?.includes(p));
      if (extra.length) failures.push([row.id, other.id, extra]);
    }
    assert.deepEqual({ pairs: failures.length, references: failures.flatMap(r => r[2]).length,
      examples: failures.slice(0, 8) }, audit.shuffled.failures[name]);
  }
  console.log('Verified original C/D payloads and traces, 16 drafts, candidate outputs, controls, translations and swaps.',
    { retrieval: manifest.files[path], originalParserFile: manifest.files[parser], currentParserFile: digest('../../../../' + parser) });
}

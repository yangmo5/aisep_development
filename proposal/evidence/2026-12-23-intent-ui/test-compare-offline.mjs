import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { generateCandidate } from '../../../code/kernel/gen/pipeline.mjs';
import { productReviewContext } from '../../../code/agent-v1/server/knowledge/decision-guidance.mjs';
import { assertProductionInput, reusableFromC, reusableOriginal } from './compare.mjs';

const virtual = new Map();
const scratch = resolve(import.meta.dirname, 'virtual-comparison-fixture');
const { existsSync, readFileSync, writeFileSync } = fs;
const { fetch } = globalThis;
before(() => {
  fs.existsSync = file => file.startsWith(scratch) ? virtual.has(file) : existsSync(file);
  fs.readFileSync = (file, ...args) => {
    if (typeof file !== 'string' || !file.startsWith(scratch)) return readFileSync(file, ...args);
    if (!virtual.has(file)) throw Object.assign(new Error('Missing fixture'), { code:'ENOENT' });
    return virtual.get(file);
  };
  fs.writeFileSync = (file, value) => {
    assert.ok(file.startsWith(scratch), 'The offline test may only write to the in-memory fixture');
    virtual.set(file, value);
  };
  syncBuiltinESMExports();
  globalThis.fetch = () => assert.fail('Offline test made a network request');
});
after(() => {
  Object.assign(fs, { existsSync, readFileSync, writeFileSync });
  syncBuiltinESMExports();
  globalThis.fetch = fetch;
});

const text = 'Members submit private feedback. Writers cannot see author names.';
const draft = '# Feedback\n? Who reads a comment?\n@ privacy | visibility';
const decision = {text:'Who may read a comment?',options:['Writer only','Writers and organizers'],reason:'The writer can act on feedback.'};
const draftInput = {stage:'productDraft',instruction:'Draft',data:{text},retry:0};
const usage = {level:'01',mode:'live',event:'call',model:'deepseek-flash',reasoningEffort:'high',maxTokens:32768,
  stage:'productDraft',call:1,retry:0,tokens:20,finish:'stop',output:'raw/01.txt'};

test('the request boundary rejects offline grading keys even when nested', () => {
  assert.deepEqual(assertProductionInput(draftInput), draftInput);
  for (const key of ['domain', 'must', 'avoid', 'Gold', 'grading', 'criterion', 'criteria', 'rubric']) {
    assert.throws(() => assertProductionInput({ data:{ items:[{ [key]:true }] } }), /Grading data/u);
  }
});

test('reuse requires the same serialized request and a successful original response', () => {
  const replay = { level:'01',input:draftInput,sourceInput:structuredClone(draftInput),usageRecord:usage,rawExists:true,rawText:draft };
  assert.equal(reusableOriginal(replay).raw, draft);
  for (const edits of [{ error:'MODEL_ERROR' }, { finish:'length' }, { finish:'content_filter' }, { tokens:null }, { tokens:-1 }]) {
    assert.equal(reusableOriginal({ ...replay, usageRecord:{ ...usage, ...edits } }), undefined);
  }
  assert.equal(reusableOriginal({ ...replay, rawExists:false }), undefined);
  assert.equal(reusableOriginal({ ...replay, rawText:'\n' }), undefined);
  assert.equal(reusableOriginal({ ...replay, input:{ ...draftInput, data:{ text:'different' } } }), undefined);
  assert.equal(reusableOriginal({ ...replay, sourceInput:{ data:draftInput.data, ...draftInput } }), undefined);
});

test('a later rejected C attempt cannot invalidate an earlier reusable request', () => {
  const dir = join(scratch, 'c');
  const reviewInput = {stage:'productReview',instruction:'Review',data:{text,draft},retry:0};
  const correction = { ...reviewInput, data:{text,draft,previousOutput:'bad',failure:'bad JSON'},retry:1 };
  const second = { ...usage, stage:'productReview', call:2, output:'raw/02.txt' };
  const third = { ...second, call:3, retry:1, output:'raw/03.txt', tokens:35 };
  const put = (name, value) => virtual.set(join(dir,name), typeof value === 'string' ? value : JSON.stringify(value));
  put('input-1.json', draftInput);
  put('input-2.json', reviewInput);
  put('input-3.json', correction);
  put('usage.jsonl', [usage, second, third].map(row => JSON.stringify(row)).join('\n'));
  put(usage.output, draft);
  put(second.output, 'bad');
  put(third.output, '{"brief":"Private feedback"}');
  put('productReview-failure-1.json', {failure:'bad JSON'});
  put('result.json', {error:'A_LATER_STAGE_FAILED',total:{product:{retries:1}}});

  assert.equal(reusableFromC(dir, '01', draftInput).sourceCall, 1);
  assert.equal(reusableFromC(dir, '01', reviewInput), undefined);
  const correctedReplay = reusableFromC(dir, '01', correction);
  assert.equal(correctedReplay.sourceCall, 3);
  assert.equal(correctedReplay.tokens, 35);
  assert.match(correctedReplay.rawSha256, /^[a-f0-9]{64}$/u);
  assert.equal(reusableFromC(dir, '01', { ...correction, data:{ ...correction.data, failure:'different' } }), undefined);
  put('usage.jsonl', [usage, second, { ...third, finish:'length' }].map(row => JSON.stringify(row)).join('\n'));
  assert.equal(reusableFromC(dir, '01', correction), undefined);
});

test('product review records open dispositions and knowledge after a rejected first response', async () => {
  const dir = join(scratch, 'pipeline');
  const calls = [];
  const ask = async (stage, instruction, data, retry = 0) => {
    assertProductionInput({ stage, instruction, data, retry });
    calls.push([stage, retry]);
    if (stage === 'productDraft') {
      assert.deepEqual(data, { text });
      return draft;
    }
    assert.equal(stage, 'productReview');
    assert.deepEqual(data.open, [{ n:1, text:'Who reads a comment?' }]);
    if (retry) assert.equal(data.failure.unresolved.length, 1);
    return JSON.stringify({ brief:'Writers see private feedback without names.', decisions:[decision],
      choices:retry ? [{ n:1, question:1 }] : [] });
  };
  const result = await generateCandidate({ ask, text, dir, designReview:true, reviewContext:productReviewContext });
  assert.deepEqual(calls, [['productDraft', 0], ['productReview', 0], ['productReview', 1]]);
  assert.deepEqual(result.understanding.choices, [{ text:'Who reads a comment?', disposition:'asked', question:1 }]);
  assert.ok(result.knowledge.some(row => row.status === 'provided'));
  assert.ok(virtual.has(join(dir, 'productReview-failure-1.json')));
});

// Repeat the complete ladder with the recorded format correction in place of the old contract revision.
import assert from 'node:assert/strict';
import { mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runLadder } from './run.mjs';
import { diffRules } from '../gen/change.mjs';

const base = new URL('../../../proposal/evidence/2026-12-21-K9/',import.meta.url);
const read = path => readFileSync(new URL(path,base),'utf8');
const json = path => JSON.parse(read(path));
const entries = dir => read(`${dir}/usage.jsonl`).trim().split('\n').map(line=>({...JSON.parse(line),dir}));
const calls = entries('live');
const correction = entries('syntax');
assert.equal(correction.length,1);
const index = calls.findIndex(c=>c.level==='L2' && c.stage==='contract' && c.retry===1);
assert.equal(index,12);
assert.deepEqual(diffRules({contract:json('live/L2/contract.json')},{contract:json('syntax/contract.json')}),[]);
calls[index] = correction[0];
let cursor=0;
const client={model:'archive',async chat(turns) {
  const call=calls[cursor++];
  if (call.stage==='expectation') assert.deepEqual(JSON.parse(turns[1].content),json(`live/${call.level}/expectation-input.json`));
  return {content:read(`${call.dir}/${call.output}`),finishReason:call.finish,usage:{total_tokens:call.tokens}};
}};
using scratch=mkdtempDisposableSync(join(tmpdir(),'k9-replay-'));
const result=await runLadder({out:scratch.path,client,to:'L3'});
assert.equal(result.highest,'L3',JSON.stringify(result.levels.at(-1)));
const actual=readFileSync(join(scratch.path,'usage.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
const trace=({stage,retry,level})=>({stage,retry,level});
assert.deepEqual(actual.map(trace),calls.map(trace));
assert.ok(result.levels.every(l=>l.verification.aligned && l.browser.passed));
const summary={mode:'archive',modelCalls:0,inputs:calls.map(c=>`${c.dir}/${c.output}`), highest:result.highest,
  levels:result.levels.map(({id,verification,checks,browser})=>({id,verification,checks,desktop:browser.passed}))};
writeFileSync(process.argv[2],JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(summary));

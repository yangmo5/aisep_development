import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { generateCandidate } from '../gen/pipeline.mjs';
import { alice, example } from './example.mjs';
import { tempFile } from './database.mjs';

const original = 'Only change your own quantity.';
const answer = 'The upper limit is ten.';
const nextText = 'Also display whether the item is active.';

function contract(sources) {
  const value = example();
  value.sources = sources;
  for (const rule of [...value.commands, ...value.queries, ...value.invariants]) rule.sources = [sources[0].id];
  value.scenarios = [{id:'first',sources:[sources[0].id],steps:[
    {actor:alice,command:'create',input:{qty:3},expect:{status:'ok',id:1}},
  ]}];
  return value;
}

test('single-text source instructions preserve historical answers on a later direct generation', async t => {
  const first = contract([{id:'s1',text:original}]);
  const prior = contract([{id:'s1',text:original},{id:'answer1',text:answer}]);
  prior.invariants[0].sources = ['answer1'];
  const next = structuredClone(prior);
  next.sources.push({id:'s2',text:nextText});
  next.queries[0].sources.push('s2');

  for (const [previous, text, draft] of [[undefined,original,first],[{contract:prior},nextText,next]]) {
    let called = 0;
    const result = await generateCandidate({previous,text,dir:dirname(tempFile(t)),
      ask:async (stage,prompt,data) => {
        called++;
        assert.equal(stage,'contract');
        assert.equal(data.text,text);
        assert.equal(Object.hasOwn(data,'answer'),false);
        assert.equal(Boolean(data.previous),Boolean(previous));
        assert.match(prompt,/没有 previous 的首轮[^。]*仅有 1 条 text[^。]*无问答回答[^。]*单元素/u);
        assert.match(prompt,/存在 previous[^。]*无问答回答[^。]*保留[^。]*来源/u);
        assert.doesNotMatch(prompt,/若本轮仅有 1 条 text 且无问答回答，sources 必须且只能是单元素/u);
        if (previous) assert.deepEqual(data.previous.contract.sources,prior.sources);
        return JSON.stringify({contract:draft});
      }});
    assert.equal(called,1);
    assert.deepEqual(result.contract.sources,draft.sources);
    if (previous) assert.deepEqual(result.contract.invariants[0].sources,['answer1']);
  }
});

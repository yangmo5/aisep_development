import test from 'node:test';
import assert from 'node:assert/strict';
import {score,breakdown} from '../experiments/business-understanding/score.mjs';
const group=['a','b'];
const good={id:'a',attempt:1,firstAction:'passed',counterexample:'passed',revision:'passed'};
test('score keeps the frozen denominator and repairs cannot replace missing or failed first attempts',()=>{
 assert.deepEqual(score([good,{...good,id:'b',attempt:2}],group),{passed:1,total:2,missing:1});
 assert.deepEqual(score([{...good,revision:'failed'},{...good,attempt:2}],group),{passed:0,total:2,missing:1});
 assert.deepEqual(score([],group),{passed:0,total:2,missing:2});
});
test('a group must have unique fixed cases and at most one first result each',()=>{
 for(const [rows,ids] of [[[good,good],group],[[good],['a','a']],[[good],['b']],[[good,{...good,id:'b',condition:'different'}],group],[[],[]]])assert.throws(()=>score(rows,ids));
});
test('a revision alone never counts as delivery and an interrupted trial remains in the denominator',()=>{
 const rows=[{...good,usage:{calls:2,tokens:125},delivery:'untested'},
  {id:'b',attempt:1,firstAction:'aborted',counterexample:'untested',revision:'untested',stop:'time',usage:{calls:1,tokens:null}}];
 const data=breakdown(rows,group);
 assert.deepEqual(data.complete,{passed:1,total:2,missing:0});
 assert.deepEqual(data.cost,{knownCalls:3,unknownCalls:0,knownTokens:125,unknownTokens:1});
 assert.deepEqual(data.firstAction,{passed:1,failed:0,aborted:1,untested:0,missing:0});
 assert.equal(data.delivery.untested,2);assert.equal(data.stops.time,1);
});
test('empty, missing, zero-cost and repeated results have distinct meanings',()=>{
 const stopped=['a','b'].map(id=>({id,attempt:1,stop:'calls',firstAction:'aborted'}));
 const all=breakdown(stopped,group);assert.equal(all.stops.calls,2);assert.equal(all.cost.unknownTokens,2);assert.equal(all.complete.passed,0);
 const local=breakdown([{...good,usage:{calls:0,tokens:0}},{...good,attempt:2,usage:{calls:6,tokens:250}}],group);
 assert.equal(local.cost.unknownTokens,0);assert.equal(local.cost.knownTokens,0);assert.equal(local.firstAction.missing,1);
 assert.throws(()=>score([{...good,firstAction:'maybe'}],group));
 assert.throws(()=>score([{...good,attempt:0}],group));
});

test('a known subtotal with missing usage remains visibly incomplete',()=>{
 const stats=breakdown([{...good,usage:{tokens:43,calls:3,missing:1}}],group);
 assert.equal(stats.cost.knownTokens,43);assert.equal(stats.cost.unknownTokens,1);assert.equal(stats.complete.missing,1);
 assert.throws(()=>score([{...good,condition:''}],group));
 assert.throws(()=>score([{...good,counterexample:'aborted'}],group));
});

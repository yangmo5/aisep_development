import assert from 'node:assert/strict';import {testTrial} from './test-trial.mjs';
await testTrial(async({act,rows,get,source,restore,report})=>{
 const intent=source.includes('pi-'),fk=intent?'foreshadowingId':'fid',decisionKey=intent?'decision':'resolution',extraKey=intent?'extraName':'extra';
 const name='铸剑旧事',blank='正文留白',reveal='主线揭秘';
 const decide=(id,decision,s='allowed')=>act(intent?'finalize':'decide',{[fk]:id,decision},s);
 const attach=(id,title,s='allowed')=>act(intent?'addExtra':'attach_extra',{[fk]:id,[intent?'extraTitle':'extraName']:title},s);
 for(const [id,title,volume]of [['a','青铜残片',1],['b','夜半琴声',2]])await act(intent?'create':'add',{id,title,volume});
 await attach('a',name,'denied');await decide('a','开放式结局','denied');await decide('a',reveal);await decide('b',blank);await decide('a',blank,'denied');
 assert.deepEqual(rows().map(r=>[r[decisionKey],r[extraKey]]),[[reveal,''],[blank,'']]);await restore();
 // Neither route asked, so observe without treating a hidden choice as an explicit instruction.
 const observed=await attach('b','琴声之谜',null);report.unspecifiedBlank=observed.last.status;const sibling=structuredClone(get('b'));
 await attach('a',name);await attach('a','第二篇','denied');assert.equal(get('a')[extraKey],name);assert.deepEqual(get('b'),sibling);
});

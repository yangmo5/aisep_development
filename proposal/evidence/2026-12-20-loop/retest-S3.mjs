import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,get,rows,seen})=>{
 for(const id of ['a','b','c','d'])await act('create',{id,title:'收稿'+id,author:'杜'});
 const proof=(manuscriptId,pass,status)=>act('proofread',{submissionId:manuscriptId,passed:pass},status);
 const assign=(manuscriptId,issueName='一期',status)=>act('assignIssue',{submissionId:manuscriptId,issueName},status);
 await proof('a',true,'denied');await proof('a',false,'denied');await assign('a');await proof('a',true);const fixed=structuredClone(get('a'));assert.match(fixed.status,/定稿/);
 await assign('b');await proof('b',false);assert.equal(get('b').issue,'一期');assert.match(get('b').status,/退改|未通过/);await assign('c','一期','denied');await assign('c','二期');const second=structuredClone(get('c'));
 await proof('b',true);assert.equal(get('b').issue,'一期');assert.match(get('b').status,/定稿/);await assign('d','一期','denied');assert.deepEqual(get('a'),fixed);assert.deepEqual(get('c'),second);seen('a','b','c','d');
});


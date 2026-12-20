import test from 'node:test';
import assert from 'node:assert/strict';
import {projectUnderstanding} from '../ui/studio/trial-guide.js';
import {randomUUID} from 'node:crypto';
import {summaryAccessClaim} from '../server/requirements/space/hci/summary-access.mjs';

import {compileSummary} from '../server/core/group-summary.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

const shared={record:'采购单',group:'部门',summary:'总额',detail:'明细',kind:'integer',groups:['甲部门','乙部门'],reviewer:'统一审批人',after:'shared',entry:'manual'};
const original='各部门提交的采购单，其他部门在审批前只看得到总额，看不到明细。';
const response='可以看总额和明细\n由统一审批人负责\n甲部门、乙部门\n手填整数总额，另附一段明细说明';
const input=original+'\n'+response;
const explicit=original+'甲部门、乙部门，统一审批人审批，手填整数总额和明细。审批通过后其他部门可以看总额和明细。';
const asked='采购单审批通过后，其他部门能看到什么？\n谁负责审批采购单，并查看相应明细？\n先用哪些部门来试？也可以直接填实际名称。\n总额怎么记录？';
const answer={kind:'summary',original,answer:response,asked};
const startup=(t,text,plan,reply)=>{
  const {draft}=compileSummary(text,plan,reply);
  const validation=validateDraft(draft,{inputText:text});assert.ok(validation.valid,JSON.stringify(validation.diagnostics?.slice(0,3)));
  const {space,diagnostics}=compileDraft(draft);assert.ok(space,JSON.stringify(diagnostics?.slice(0,3)));
  const dir=createTempDir('summary-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
  const read=()=>readPrototypeTrial(dir);
  const op=body=>{const {version,revision}=read();return updatePrototypeTrial(dir,{}, {version,expectedRevision:revision,requestId:randomUUID(),...body})};
  const run=(name,values)=>op({kind:'command',actionId:'action.work.'+name,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[name+'.'+k,v]))});
  const role=name=>op({kind:'role',roleId:read().roles.find(r=>r.name===name).id});
  const query=()=>op({kind:'query',queryId:'query.work.q0',input:{}}).last.rows;
  const add=(id,f1,f2)=>run('add0',{id,f1,f2});const approve=id=>run('set0flag1',{id});
  return {read,add,role,query,approve};
};
const choice='各部门负责人只审批本部门的采购单';
const grouped={...shared,reviewer:'负责人',reviewScope:'group'};
const picked={...answer,answer:response.replace('由统一审批人负责',choice)};
const chosen=original+'\n'+picked.answer;
test('each lead can approve and read only their own group until that particular record is released',t=>{
 const {read,role,add,approve,query}=startup(t,chosen,grouped,picked);
 assert.equal(read().businessCheck?.status,'passed',JSON.stringify(read().businessCheck));
 assert.equal(read().businessCheck.checks[0].reviewScope,'group');
 role('甲部门');add('a',300,'甲的明细');role('乙部门');add('b',300,'乙的明细');
 role('甲部门负责人');assert.deepEqual(query().map(x=>x.f2),['甲的明细','']);
 const hash=read().worldHash;assert.equal(approve('b').last.status,'denied');assert.equal(read().worldHash,hash);
 assert.equal(approve('a').last.status,'allowed');assert.equal(approve('a').last.status,'denied');
 role('乙部门负责人');assert.deepEqual(query().map(x=>x.f2),['甲的明细','乙的明细']);assert.equal(approve('b').last.status,'allowed');
 role('甲部门');assert.equal(query()[1].flag1,true);
});
test('a per-team decision is never inferred merely because a common manager was named',()=>{
 assert.throws(()=>compileSummary(input,grouped,answer));
 assert.throws(()=>compileSummary(chosen,{...grouped,reviewScope:undefined,reviewer:'统一审批人'},picked));
 assert.throws(()=>compileSummary(explicit,grouped));
 const {draft}=compileSummary(chosen,grouped,picked);
 const rule=draft.queries[0].summaryAccess;
 assert.equal(rule.reviewerGroups.length,2);
 rule.reviewerGroups[1].group=rule.reviewerGroups[0].group;
 assert.equal(validateDraft(draft).valid,false);
});
test('independent review is checked for every group in a three-team brief including private details after approval',t=>{
 const text='Amber, Teal, Olive teams submit a report. Each lead approves only their own group’s records. Other teams see only the abstract before approval and cannot see notes. After approval still only the abstract.';
 const {role,add,approve,query,read}=startup(t,text,{record:'report',group:'team',groups:['Amber','Teal','Olive'],reviewer:'lead',reviewScope:'group',summary:'abstract',kind:'text',detail:'notes',after:'private'});
 assert.equal(read().businessCheck?.status,'passed',JSON.stringify(read().businessCheck));
 role('Olive');add('o','headline','notes from Olive');role('Teal lead');assert.equal(query()[0].f2,'');assert.equal(approve('o').last.status,'denied');
 role('Olive lead');assert.equal(approve('o').last.status,'allowed');role('Amber lead');assert.equal(query()[0].f2,'');
});
test('a lead confined to their branch cannot be installed as one common reviewer when the title changes',t=>{
 const words=explicit.replace('统一审批人审批','各部门店长只审本部门');
 assert.throws(()=>compileSummary(words,{...shared,reviewer:'店长'}));
 const {read}=startup(t,words,{...grouped,reviewer:'店长'});
 const trial=read(),shown=projectUnderstanding(trial,trial.working,{locale:'zh-CN',narrative:x=>x});
 assert.equal(trial.businessCheck.status,'passed');assert.match(JSON.stringify(shown.rows),/店长/);
 assert.throws(()=>compileSummary(explicit.replace('统一审批人审批','每个分区的带班人审批各自的采购单'),{...shared,reviewer:'带班人'}));
});
test('capitalization in an English title does not prevent an otherwise valid group check',t=>{
 const text='Amber and Teal teams submit a report. Each Lead only approves their own team’s records. Other teams see only the abstract before approval and cannot see notes. After approval still only the abstract.';
 const {read}=startup(t,text,{record:'report',group:'team',groups:['Amber','Teal'],reviewer:'Lead',reviewScope:'group',summary:'abstract',kind:'text',detail:'notes',after:'private'});
 assert.equal(read().businessCheck?.status,'passed');
});
test('a group decision and the expected line sum survive an incorrectly compiled read policy and value expression',t=>{
 const request=chosen.replace('手填整数总额，另附一段明细说明','逐项填写明细，自动加总');
 const reply={...picked,answer:request.slice(original.length+1)};
 const {draft}=compileSummary(request,{...grouped,entry:'sum'},reply);
 const {space}=compileDraft(draft);
 const add=space.base.model.actions.find(a=>a.id==='action.work.add0');
 const values=add.effects[0].value.right.items[0].fields;
 values.f1={op:'literal',valueType:{kind:'integer',unit:'1'},value:947};
 const claim=summaryAccessClaim(space);assert.equal(claim.entry,'sum');assert.equal(claim.reviewScope,'group');
});


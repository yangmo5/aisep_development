import test from 'node:test';
import assert from 'node:assert/strict';
import {projectUnderstanding} from '../ui/studio/trial-guide.js';
import {randomUUID} from 'node:crypto';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import {withProcessIntake} from '../server/core/process-intake.mjs';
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
test('two groups see the same totals, only the owner and approver read the detail before approval, including repeated totals',t=>{
  const {role,add,approve,query,read}=startup(t,input,shared,answer);
  const check=read().businessCheck?.checks?.find(c=>c.path==='summaryAccess');
  assert.equal(check?.status,'passed',JSON.stringify(check));assert.equal(check.after,'shared');
  const trial=read(),translate={locale:'zh-CN',narrative:x=>x};
  const shown=projectUnderstanding(trial,trial.working,translate);
  assert.match(shown.rows.find(r=>r.key==='rule.summaryAccess').text,/审批前.*总额.*通过后.*明细/);
  assert.equal(trial.linkedRecords.tables[0].rows.length,0);
  role('甲部门');assert.equal(add('a',300,'行程甲').last.status,'allowed');
  role('乙部门');assert.equal(add('b',300,'午餐乙').last.status,'allowed');
  const small=row=>[row.f1,row.f2,row.group];
  assert.deepEqual(query().map(small),[[300,'',''],[300,'午餐乙','乙部门']]);
  assert.ok(!JSON.stringify(read()).includes('行程甲'));
  const hash=read().worldHash;assert.equal(approve('a').last.status,'denied');assert.equal(read().worldHash,hash);
  role('甲部门');assert.deepEqual(query().map(small),[[300,'行程甲','甲部门'],[300,'','']]);
  assert.ok(!JSON.stringify(read()).includes('午餐乙'));
  role('统一审批人');assert.deepEqual(query().map(small),[[300,'行程甲','甲部门'],[300,'午餐乙','乙部门']]);
  assert.equal(add('c',500,'不可提交').last.status,'denied');assert.equal(read().worldHash,hash);
  assert.equal(approve('a').last.status,'allowed');
  role('乙部门');assert.deepEqual(query().map(small),[[300,'行程甲','甲部门'],[300,'午餐乙','乙部门']]);
  role('甲部门');assert.deepEqual(query().map(small),[[300,'行程甲','甲部门'],[300,'','']]);
});
test('text abstracts stay private after approval when the user says only the abstract can be shared',t=>{
  const text='Amber and Teal teams submit a report. Editor approves. Other teams see only the abstract before approval and cannot see notes. After approval still only the abstract.';
  const {role,add,approve,query,read}=startup(t,text,{record:'report',group:'team',groups:['Amber','Teal'],reviewer:'Editor',summary:'abstract',kind:'text',detail:'notes',after:'private'});
  const check=read().businessCheck?.checks?.find(c=>c.path==='summaryAccess');
  assert.equal(check?.status,'passed',JSON.stringify(check));assert.equal(check.after,'private');
  role('Amber');add('1','short summary','detailed notes here');role('Editor');approve('1');role('Teal');
  assert.equal(query()[0].f1,'short summary');assert.equal(query()[0].f2,'');assert.ok(!JSON.stringify(read()).includes('detailed notes here'));
  role('Amber');assert.equal(query()[0].f2,'detailed notes here');
});
test('a completed choice cannot be reversed or replaced with a role that was never named',()=>{
  for(const plan of [{...shared,after:'private'},{...shared,reviewer:'甲部门'},{...shared,entry:'sum'},{...shared,groups:['甲部门','丙部门']},{...shared,kind:'text',entry:undefined}]){
    assert.throws(()=>compileSummary(input,plan,answer));
  }
});
test('both real first-turn adapters accept an explicit complete plan in one call',async()=>{
 for(const adapter of [withProcessIntake,withUnifiedIntake]){
  let calls=0;
  const w=adapter({modelClient:{chat:async()=>{calls++;return {content:JSON.stringify({sharedSummary:shared})};}},prepareIntake:async packet=>({fallback:true,...packet})},{unified:true});
  const result=await w.prepareIntake({text:explicit});assert.equal(result.fallback,undefined,JSON.stringify(result.shortcut));assert.deepEqual(result.questions,[]);
  const prepared=await w.draft({text:explicit,sourceBundle:{userMessages:[explicit]}});assert.ok(prepared.validation.ok);assert.equal(calls,1);
 }
});
test('read policy never follows a guessed positive reading of confidentiality or an unrelated later sentence',t=>{
  const prefix=explicit.split('审批通过后')[0].replace('审批前','未审批时');
  for(const denial of ['明细不对其他部门公开','明细保密','仅本部门可见','仍看不到明细。可以看到本部门全部明细。']){
    const source=prefix+'审批后'+denial;
    assert.throws(()=>compileSummary(source,shared),denial);
    const {read}=startup(t,source,{...shared,after:'private'});
    assert.equal(read().businessCheck?.checks.find(c=>c.path==='summaryAccess')?.status,'passed',denial);
  }
  assert.doesNotThrow(()=>compileSummary(prefix+'审批后可看明细但不能修改。',shared));
  assert.throws(()=>compileSummary(prefix+'审批后再定明细范围。',shared));
  assert.throws(()=>compileSummary(explicit.replace('手填整数总额和明细','手填明细，总额自动汇总'),shared));
  assert.throws(()=>compileSummary(explicit.replace('统一审批人审批','各部门主管分别审批本部门'),{...shared,reviewer:'主管'}));
  const bad='各部门主管分别审批本部门';
  assert.throws(()=>compileSummary(input.replace('由统一审批人负责',bad),{...shared,reviewer:'主管'},{...answer,answer:response.replace('由统一审批人负责',bad)}));
});

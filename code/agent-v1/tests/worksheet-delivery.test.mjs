import {test} from 'node:test';
import assert from 'node:assert/strict';
import {worksheetDraft} from '../server/core/worksheet-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {buildCandidates} from '../server/requirements/space/materialize.mjs';
import {describeProcessApplication,processApplicationFiles} from '../server/harness/process-application.mjs';
import * as calculator from '../server/requirements/space/worksheet.mjs';
const plan={kind:'worksheet',inputs:[{key:'hours',label:'工时',min:1,max:8,whole:true}],outputs:[{key:'fee',label:'工费',unit:'元',digits:2,formula:'15 + hours * 27'}],checks:[{condition:'hours!=6',message:'不接受六小时档'}],journal:{date:'开工日期',item:'维修单',total:'fee',remove:false}};
const row=(hours,day=21000,id='A')=>({name:'机床',day,hours:hours*1000,id,credit:false,switched:false});
const state=rows=>({'field.interaction.rows':rows,'field.interaction.additions':[]});
function build(def=plan){
 const {draft}=worksheetDraft('我要根据工时计价，保留工单。',{title:'维修单',...def}),{space}=compileDraft(draft);
 const {model,queryModule}=buildCandidates(space).candidates.find(c=>c.valid);
 const operations=[...model.actions,...queryModule.queries].map(({id})=>({operationId:id,path:'/api/'+id,method:id.startsWith('query')?'GET':'POST'}));
 return {model,space,queryModule,operations,title:draft.title};
}
test('package a calculation journal using the same editor and arithmetic without any Studio APIs',()=>{
 const spec=build(),view=describeProcessApplication(spec);assert.equal(view?.surface?.kind,'worksheet');
 assert.equal(view.interactive,true);assert.equal(view.queries.length,2);
 const files=processApplicationFiles(view),app=files['public/app.js'];
 assert.match(app,/function createWorksheetView/);assert.match(app,/function worksheet\(/);assert.match(app,/function worksheetFormula/);
 assert.doesNotMatch(app,/requirement-space|from ['"]\.\.\//);
 assert.equal(describeProcessApplication({...spec,operations:spec.operations.slice(1)}),null);
});
test('the final post-command check cannot save a fractional, forbidden or out-of-range entry',()=>{
 assert.equal(typeof calculator.checkWorksheetState,'function');
 const check=rows=>calculator.checkWorksheetState(plan,state(rows));
 assert.doesNotThrow(()=>check([row(1),row(8,21100,'B')]));
 for(const n of [0,1.5,6,9])assert.throws(()=>check([row(n)]));
});

const dec=Date.parse('2027-12-31T00:00Z')/86400000;
const rate={output:'fee',factor:'hours',was:'27',now:'30',from:'2028-01-01',dayLabel:'开工日期'};
const updated={...plan,rateSchedule:[rate]};
test('a rate takes effect on a business date only for entries made under the new edition',()=>{
 assert.ok(calculator.validateSheet(updated));
 const entries=[{...row(2,dec+2),rateEdition:0},{...row(2,dec,'B'),rateEdition:1},{...row(2,dec+1,'C'),rateEdition:1}];
 const w=calculator.worksheet(updated,entries);
 assert.deepEqual(w.entries.map(r=>[r.row.id,r.text.fee]),[['B','69.00'],['C','75.00'],['A','69.00']]);assert.equal(w.total,'213.00');
 const later={...plan,rateSchedule:[rate,{...rate,was:'30',now:'38.5',from:'2028-01-02'}]};
 assert.deepEqual(calculator.worksheet(later,[...entries,{...row(2,dec+2,'D'),rateEdition:2}]).entries.map(r=>[r.row.id,r.text.fee]),[['B','69.00'],['C','75.00'],['A','69.00'],['D','92.00']]);
 for(const invalid of [{from:'2028-02-31'},{was:'15'},{output:'absent'},{factor:'bogus'},{now:'21 + 4'},{now:'-3'},{was:'28'}]){
   assert.equal(calculator.validateSheet({...plan,rateSchedule:[{...rate,...invalid}]}),false,JSON.stringify(invalid));
 }
 assert.throws(()=>calculator.worksheet(updated,[{...row(2),rateEdition:2}]));
});

test('the current version is recorded by the native write and existing rows receive the legacy edition',async()=>{
 const {recordExtensions}=await import('../server/core/record-extensions.mjs');
 const prev=build().model,next=build(updated).model;
 const ext=recordExtensions(prev,next);assert.equal(ext.length,1);assert.deepEqual(ext[0].defaults,{rateEdition:0});
 const cmd=next.actions.find(a=>a.id.endsWith('.run'));assert.equal(cmd.inputFields.some(f=>f.id.endsWith('.rateEdition')),false);
 assert.equal(cmd.effects[0].value.right.items[0].fields.rateEdition.value,1);
});

import {enrichProjectWorkbenchSources} from '../server/core/workbench-sources.mjs';
const messages=(dir,trial)=>enrichProjectWorkbenchSources(dir,{schema:'aisep-hci-workbench/1',workingDraft:trial.working}).appliedFeedback??[];
import {changeSurface} from '../server/core/surface-change.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {randomUUID} from 'node:crypto';
function fixture(t){
 const dir=createTempDir('scheduled-item-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,build().space);
 const read=()=>readPrototypeTrial(dir),working=()=>{const {hash,revision}=read().working;return {hash,revision}};
 const submit=(id,day,cmd='run')=>{const before=read();const input=Object.fromEntries(Object.entries({id,name:'同名',hours:2000,day}).map(([k,v])=>[cmd+'.'+k,v]));
  const after=updatePrototypeTrial(dir,{}, {version:before.version,expectedRevision:before.revision,requestId:'test.'+randomUUID(),roleId:before.roleId,kind:'command',actionId:'action.interaction.'+cmd,input});
  assert.equal(after.last.status,'allowed',JSON.stringify(after.last));};
 const text='从下个月开始，每工时改为 30 元，结过的工单别动。';let calls=0;
 const apply=(body,answer={rate:{output:'fee',factor:'hours',from:'next-month',was:'27',now:'30'}})=>changeSurface(dir,{mode:'preview',working:working(),text,...body},
  {clock:()=>new Date(2027,11,16,11),projectId:'trial',modelClient:{chat:async(msg)=>{calls++;assert.match(msg[0].content,/rate/);return {content:JSON.stringify(answer)}}}});
 return {dir,text,read,apply,submit,calls:()=>calls};
}
test('a relative effective date is resolved during preview and a different business day can be specified without regenerating or touching the source rows',async t=>{
 const {dir,text,read,apply,submit,calls}=fixture(t);
 submit('prepaid',dec+1);const before=read();const preview=await apply({});assert.deepEqual(preview.rule.rate,rate);assert.equal(preview.count,1);
 const amended=await apply({mode:'change-basis',receipt:preview.receipt,dayLabel:'维修开始日'});
 assert.equal(amended.rule.rate.dayLabel,'维修开始日');assert.equal(calls(),1);assert.equal(read().worldHash,before.worldHash);
 assert.deepEqual(messages(dir,read()),[]);
 await apply({mode:'adopt',receipt:amended.receipt,requestId:'test.'+randomUUID()});assert.equal(calls(),1);
 const applied=messages(dir,read());assert.equal(applied.length,1);assert.equal(applied[0].text,text);
 assert.equal(applied[0].rate.dayLabel,'维修开始日');assert.equal(applied[0].rate.from,rate.from);
 assert.equal(read().surface.rows[0].rateEdition,0);assert.equal(read().surface.plan.rateSchedule[0].dayLabel,'维修开始日');
 submit('old',dec);submit('new',dec+1);submit('prepaid',dec+1,'edit');const {plan:p,rows}=read().surface;
 assert.deepEqual(rows.map(r=>r.rateEdition),[0,1,1]);assert.equal(calculator.worksheet(p,rows).total,'213.00');
 const again=await apply({text:'2028-01-02 起每小时调成 38.5 元。'},{rate:{output:'fee',factor:'hours',was:'30',now:'38.5',from:'2028-01-02'}});
 await apply({text:'2028-01-02 起每小时调成 38.5 元。',mode:'adopt',receipt:again.receipt,requestId:'test.'+randomUUID()});
 submit('latest',dec+2);const latest=read().surface;assert.equal(calculator.worksheet(latest.plan,latest.rows).total,'305.00');
});
test('a proposed rate cannot invent an amount or a date, and a stale preview cannot be adopted',async t=>{
 const {read,apply,submit}=fixture(t),w=read().worldHash;
 for(const r of [{now:'31'},{from:'2028-03-09'},{factor:'a'},{output:'a'}]){
  await assert.rejects(apply({},{rate:{output:'fee',factor:'hours',from:'next-month',was:'27',now:'30',...r}}));assert.equal(read().worldHash,w);
 }
 const {receipt}=await apply({});submit('late',dec);
 await assert.rejects(apply({mode:'adopt',receipt,requestId:'test.'+randomUUID()}));assert.equal(read().surface.plan.rateSchedule,undefined);
});

import {suggestProcessReview,sealDirectReleaseReview} from '../server/requirements/space/hci/direct-release-compiler.mjs';
import {performSpaceAction} from '../server/requirements/space/service.mjs';
import {createTestEnv} from './helpers.mjs';
import {readSpaceRecord} from '../server/requirements/space/space-store.mjs';
test('a journal review identifies the amount, effective date, original charges, and user-selected business date',async t=>{
 const env=createTestEnv({prefix:'sheet-review-'});t.after(env.cleanup);const dir=env.store.projectDir(env.project.id);
 const {draft}=worksheetDraft('我要根据工时计价，保留工单。',{title:'维修单',...plan});
 performSpaceAction(dir,{action:'install-draft',draft},{trustedUser:true});
 const {hash,revision}=readPrototypeTrial(dir).working,working={hash,revision};const text='2028年1月1日开始，每工时调到30元，老账不动。';
 const params={projectId:env.project.id,modelClient:{chat:async()=>({content:JSON.stringify({rate:{factor:'hours',output:'fee',from:rate.from,was:27,now:30}})})}};
 const preview=await changeSurface(dir,{mode:'preview',text,working},params);
 const adjusted=await changeSurface(dir,{mode:'change-basis',text,working,receipt:preview.receipt,dayLabel:'维修开始日'},params);
 await changeSurface(dir,{mode:'adopt',text,working,receipt:adjusted.receipt,requestId:'apply.'+randomUUID()},params);
 assert.match(readSpaceRecord(dir).space.sources.at(-1).text,/维修开始日/);
 const w=readPrototypeTrial(dir).working;
 suggestProcessReview(dir,{workingHash:w.hash,workingRevision:w.revision});
 const review=sealDirectReleaseReview(dir);assert.ok(review.ok,JSON.stringify(review.blockers));const all=review.contract.acceptance.map(a=>a.text).join('\n');
 assert.match(all,/2028-01-01/);assert.match(all,/维修开始日/);assert.match(all,/工时/);assert.match(all,/30/);assert.match(all,/原价|原有计价|保持原金额/);
});

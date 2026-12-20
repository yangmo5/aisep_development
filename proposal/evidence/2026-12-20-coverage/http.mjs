import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {projectUnderstanding} from '../../../code/agent-v1/ui/studio/trial-guide.js';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
const dir=import.meta.dirname,tag=process.argv[2];assert(/^[a-z][a-z0-9-]+$/.test(tag));
const dataRoot=resolve('tmp/coverage-1220',tag);assert(!existsSync(dataRoot));mkdirSync(dataRoot);
const load=(base,name)=>JSON.parse(readFileSync(join(dir,'..','2026-12-19-'+base,name+'.json'),'utf8'));
const prior=name=>load('new-task',name),raw=name=>load('orchestrated','rerun-unified-'+name);
const item=prior('sealed').item,archive=prior('choose-fact');
const booking=raw('piano'),printing=raw('print'),initial=booking.text.split('\n')[0],pricing=booking.text.split('\n')[1].split('按实际离场')[0];
const results={tag,liveCalls:0,approved:false,projects:[]},write=()=>writeFileSync(join(dir,tag+'.json'),JSON.stringify(results,null,2));
let row,queue;
const modelClient={defaultSelection:{},async chat(messages){
 const content=queue.shift(); row.replays.push(messages[0].content.slice(0,45));assert(content,'unexpected model request');return {content};}};
const open=()=>startServer({port:0,dataRoot,env:{},loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},unifiedIntake:true});
let app=await open();
async function req(path,body){const res=await fetch(app.baseUrl+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const out=await res.json();assert(res.ok,JSON.stringify(out).slice(0,600));return out;}
const root=()=>'/api/projects/'+row.pid+'/requirement-space';
async function submit(body){const {turn}=await req(root()+'/conversation',body);row.turns.push({status:turn.status,question:turn.result?.intake?.questions,answers:body.answers,ready:turn.result?.readiness,code:turn.result?.code});return turn;}
const answer=(turn,text)=>submit({requestId:'reply.'+row.turns.length,intent:'confirm-intake',intakeRequestId:turn.requestId,intakeHash:turn.result.intake.hash,answers:[{questionId:turn.result.intake.questions[0].id,text}]});
const trial=side=>req(root()+'/trials'+(side||''));
function snapshot(t){const guide=locale=>projectUnderstanding(t,t.working,{locale});return {working:t.working.hash,world:t.worldHash,revision:t.revision,flow:t.flowCheck.status,report:t.businessCheck,zh:guide('zh-CN').rows,en:guide('en').rows};}
const need=(t,expected,revision=0)=>{assert.equal(t.flow,'passed');assert.equal(t.report?.status,expected,JSON.stringify(t.report));assert.equal(t.revision,revision)};
async function project(title,text,responses,answers,expected){
  row={title,text,replays:[],turns:[],pid:(await req('/api/projects',{title})).project.id};results.projects.push(row);queue=responses.slice();
  let turn=await submit({intent:'requirements',quickPrototype:true,requestId:'first',text});
  for(const a of answers){assert.equal(turn.status,'intake-clarification',JSON.stringify(row));const qs=turn.result.intake.questions;assert.equal(qs.length,1);turn=await answer(turn,typeof a==='number'?qs[0].options[a].text:a);}
  assert.equal(turn.status,'prototype',JSON.stringify(row));assert.equal(queue.length,0);
  row.trial=snapshot(await trial());need(row.trial,expected);assert.equal(turn.result.readiness.businessStatus,expected);console.log(title,row.pid,row.trial.report.checks.map(c=>[c.path,c.status,c.reason,c.probes]));
}
try{
 const live=JSON.parse(readFileSync(join(dir,(process.argv[3]??'fresh')+'.json'),'utf8'));
 const answer=live.calls[0].content,text=live.turns[0].body.text;
 await project('花圃配货 · 实发回复',text,[answer],[],'passed');
 const original=row.trial;assert.deepEqual(original.report.checks.map(c=>c.path),['unitRate','quantityRange','singleCompletion']);
 const changeText='上限改为8份。';
 const changeRules=JSON.parse(answer);for(const a of changeRules.rules.actions){for(const c of a.checks??[]){c.when=c.when.replaceAll('<= 5','<= 8');c.message=c.message.replaceAll('至5','至8')}}
 for(const c of changeRules.rules.invariants??[]){c.when=c.when.replaceAll('<= 5','<= 8');c.label=c.label.replaceAll('至5','至8')}
 changeRules.rules.summary=changeRules.rules.summary.replaceAll('至5','至8');
 const before=await trial();
 for(const [name,content,expected] of [['preview',JSON.stringify(changeRules),'passed'],['wrong',answer,'failed']]){
   const {hash,revision}=before.working;queue=[content];const change=await req(root()+'/linked-display',{mode:'preview',working:{hash,revision},text:changeText});
   const preview=snapshot(await trial('?comparison='+change.comparison+'&side=new'));row[name]={id:change.comparison,text:changeText,preview};
   console.log('change',name,preview.report.checks.map(c=>[c.path,c.status,c.reason,c.condition?.samples,c.condition?.quote]));
   need(preview,expected,1);assert.equal(preview.world,original.world);assert.equal(change.checks.businessStatus,preview.report.status);
   assert.deepEqual(preview.report.checks[0].condition.samples,[4,8]);assert.notEqual(preview.report.subjectKey,original.report.subjectKey);
   assert.deepEqual(snapshot(await trial()),original);assert.equal(queue.length,0);
 }
 write();
 const broken=JSON.parse(answer);broken.rules.invariants=[];
 const bill=broken.rules.actions.at(-1);bill.checks[1].when='actualQty >= 4';
 await project('反例 · 漏掉上限',text,[JSON.stringify(broken)],[],'failed');
 assert.equal(row.trial.report.checks.find(c=>c.path==='quantityRange').at,'above');
 await project('未核实 · 通知客户',text+'交付后必须通知客户。交付后不能再改价。',[answer],[],'unmeasured');
 assert.equal(row.trial.report.checks.filter(c=>c.path==='unverifiedClause').length,2);
 const repeat=JSON.parse(answer);repeat.rules.examples=repeat.rules.examples.filter(e=>!e.name.includes('重复'));
 const op=repeat.rules.actions.at(-1);op.checks[0].when=op.checks[0].when.replace("== '备好'","!= '待配'");
 await project('反例 · 可以重复交付',text,[JSON.stringify(repeat)],[],'failed');
 assert.equal(row.trial.report.checks.find(c=>c.path==='singleCompletion').at,'repeat');
 const stray=load('independent-checks','final-live');
 await project('寄存后通知 · 尚未核实',stray.turns[0].body.text+'逾期后必须通知寄存人。',[stray.calls[0].content],[],'unmeasured');
 assert.equal(row.trial.report.checks[0].status,'passed');
 await app.close();app=await open();
 for(row of results.projects){
   const before=row.replays.length;assert.deepEqual(snapshot(await trial()),row.trial);assert.equal(row.replays.length,before);row.restored=true;
   for(const side of [row.preview,row.wrong])if(side)assert.deepEqual(snapshot(await trial('?comparison='+side.id+'&side=new')),side.preview);
 }
 results.ok=true;
}catch(e){results.error=e.message.slice(0,1100);results.stack=e.stack.split('\n').filter(l=>l.includes('http.mjs')).slice(0,2);console.error(results.error,results.stack);process.exitCode=1;}
finally{write();await app.close();}


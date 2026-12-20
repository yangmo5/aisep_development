import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {projectUnderstanding} from '../../../code/agent-v1/ui/studio/trial-guide.js';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
const dir=import.meta.dirname,tag=process.argv[2];assert(/^[a-z][a-z0-9-]+$/.test(tag));
const dataRoot=resolve('tmp/independent-1219',tag);assert(!existsSync(dataRoot));mkdirSync(dataRoot);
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
 await project('晾制记录',archive.turns[0].body.text,archive.calls.map(c=>c.content),[archive.turns[1].body.answers[0].text],'passed');
 const altered=JSON.parse(prior('free-tests').calls[0].content);
 for(const wrong of [false,true]){
   if(wrong){const guard=altered.rules.actions[1].checks.find(x=>x.when.includes('today'));guard.when=guard.when.replace('>= 21','>= 20');
     altered.rules.examples=altered.rules.examples.map(x=>({...x,steps:x.steps.filter(s=>s.expect!=='denied')}));}
   queue=[wrong?JSON.stringify(altered):prior('free-tests').calls[0].content];
   const {hash,revision}=(await trial()).working;
   const change=await req(root()+'/linked-display',{mode:'preview',working:{hash,revision},text:item.change});
   const preview=snapshot(await trial('?comparison='+change.comparison+'&side=new'));row[wrong?'wrong':'preview']={id:change.comparison,preview};
   console.log('change',wrong,preview.report.checks.map(c=>[c.path,c.status,c.reason,c.probes]));
   need(preview,wrong?'failed':'passed',1);assert.equal(preview.world,row.trial.world);assert.equal(change.checks.businessStatus,preview.report.status);
   assert.equal(preview.report.checks.length,2);assert.notEqual(preview.report.subjectKey,row.trial.report.subjectKey);
   assert.deepEqual(snapshot(await trial()),row.trial);
 }
 write();
 await project('按实际打印页数结算',printing.text,[printing.calls[0].content],[],'passed');
 const mutated=JSON.parse(printing.calls[0].content);mutated.rules.invariants=[];mutated.rules.actions.at(-1).effects[0].set.amount='pages * 3';
 await project('核对反例 · 错收单价',printing.text,[JSON.stringify(mutated)],[],'failed');
 await project('按实际离场时间释放',booking.text,[booking.calls[0].content],[],'passed');
 await project('保留预约 · 错误释放',initial+'\n'+pricing,[booking.calls[0].content],[1],'failed');
 const ask={decisions:[{text:'离开时按什么方式收费？',options:['按实际使用时长收费。','按原预约时长收费。'],reason:'提前离开可以按用时结算。'}]};
 await project('计费与提前离场分开决定',initial,[JSON.stringify(ask),booking.calls[0].content],[pricing,0],'passed');
 assert.equal(row.turns[1].question[0].recommendation.kind,'ai');assert.equal(row.replays.length,2);
 const pottery=load('independent-checks','retry');
 await project('陶艺作品寄存',pottery.turns[0].body.text,[pottery.calls[0].content],[],'passed');
 assert.equal(row.trial.report.checks[0].condition.offset,6);
 await app.close();app=await open();
 for(row of results.projects){
   const before=row.replays.length;assert.deepEqual(snapshot(await trial()),row.trial);assert.equal(row.replays.length,before);row.restored=true;
   for(const side of [row.preview,row.wrong])if(side)assert.deepEqual(snapshot(await trial('?comparison='+side.id+'&side=new')),side.preview);
 }
 results.ok=true;
}catch(e){results.error=e.message.slice(0,1100);results.stack=e.stack.split('\n').filter(l=>l.includes('http.mjs')).slice(0,2);console.error(results.error,results.stack);process.exitCode=1;}
finally{write();await app.close();}

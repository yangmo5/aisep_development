// Public example only. No model provider is called. Start a temporary Studio with fixed JSON responses.
import {canonicalHash} from '../../../code/agent-v1/server/requirements/identity.mjs';
import {studioReply} from '../../../code/agent-v1/ui/shared/conversation-content.js';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {createTempDir,removeTempDir,httpJson} from '../../../code/agent-v1/tests/helpers.mjs';
import {projectUnderstanding} from '../../../code/agent-v1/ui/studio/trial-guide.js';
import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {deriveClaims} from '../../../code/agent-v1/server/requirements/space/hci/business-claims.mjs';
import {withUnifiedIntake} from '../../../code/agent-v1/server/core/unified-intake.mjs';
import {sheetValues,inputUnits} from '../../../code/agent-v1/server/requirements/space/worksheet.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const live=JSON.parse(readFileSync(join(import.meta.dirname,'live.json'),'utf8'));
const {text:intro,answer:facts}=live,text=intro+'\n'+facts;
const [question,combined]=live.calls.map(step=>JSON.parse(step.content));
const {allocation:booking,tool:bill}=combined;
const reservation={allocation:booking}, calculation={tool:bill};
assert.equal(bill.inputs[0].key,'actual');assert.equal(bill.outputs.at(-1).key,'fee');
const {gapMinutes,...withoutGap}=booking;
const archived=JSON.parse(readFileSync(join(import.meta.dirname,'../2026-12-19-decisions/held-candidate/6.json'),'utf8'));
const cases=[
 ['unified-reserve',false,text,[reservation]],
 ['open-reserve',true,text,[reservation]],
 ['open-calc',true,text,[calculation]],
 ['open-clarified-reserve',true,intro,[question,reservation],facts],
 ['open-clarified-calc',true,intro,[question,calculation],facts],
 ['open-clarified-expand',true,intro,[question,{expand:true},{allocation:withoutGap}],facts.replace('留 5 分钟','留出 5 分钟')],
 ['open-print',true,'打印店的订单按待印→印好→取走的顺序走，取走时按实际打印页数收钱，每页 2 元。',[{tool:{kind:'sequenceFlow',title:'打印店订单',item:'订单',states:['待印','印好','取走'],reason:false,reopen:0}}]],
 ['open-omitted-gap',true,text,[{allocation:withoutGap}]],
 ['open-reworded-gap',true,text.replace('留 5 分钟','留出 5 分钟'),[{allocation:withoutGap}]],
 ['old-real-replay',true,archived.text,[JSON.parse(archived.calls[0].output)]],
 ['control-reserve',true,'我要预约琴房，两次预约间隔 5 分钟。',[reservation]],
 ['control-calc',true,'我想做个计费计算器，按实际使用时长，每半小时 20 元，不足半小时算半小时。',[calculation]],
];
const matrix=[];
async function run([label,openDecisions,input,outputs,answer]){
 const dataRoot=createTempDir('diagnose-intake-');const row={label,mode:openDecisions?'open':'unified',input,answer,outputs,calls:[],turns:[]};matrix.push(row);
 const modelClient={defaultSelection:{},async chat(messages){const index=row.calls.length;row.calls.push({index,sameRequestAsLive:canonicalHash(messages)===live.calls[index]?.request,userText:messages.at(-1).content,receivedAnswer:answer?messages.at(-1).content.includes(answer):undefined});if(!outputs[index])throw Error('No more fixture responses');return {content:JSON.stringify(outputs[index])}}};
 const app=await startServer({dataRoot,port:0,env:{},loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},unifiedIntake:true,openDecisions});
 try{
  const request=async(path,body)=>{const result=await httpJson(app.baseUrl,path,body?{method:'POST',body}:{});assert.equal(result.status,200,JSON.stringify([result.status,result.json?.error,result.json?.message]).slice(0,200));return result.json};
  const id=(await request('/api/projects',{title:'公开测试'})).project.id,base='/api/projects/'+id+'/requirement-space';
  const submit=async body=>{const {turn}=await request(base+'/conversation',body);row.turns.push({status:turn.status,reply:studioReply(turn,'zh-CN'),method:turn.result?.review?.method,readiness:turn.result?.readiness,prompt:turn.result?.meta?.promptVersion,gate:turn.result?.validation?.ok,questions:turn.result?.intake?.questions.map(q=>q.text)});return turn;};
  let turn=await submit({requestId:'first.case',intent:'requirements',quickPrototype:true,text:input});
  if(answer&&turn.result?.intake){const {questions,hash}=turn.result.intake;turn=await submit({requestId:'answer.case',intent:'confirm-intake',intakeRequestId:turn.requestId,intakeHash:hash,answers:questions.map(q=>({questionId:q.id,text:answer}))});}
  if(turn.status!=='prototype')return;
  const space=readSpaceRecord(app.store.projectDir(id)).space;
  row.rawUserText=space.sources.filter(s=>['user_stated','user_answer','user_confirmed'].includes(s.kind)).map(s=>s.text);
  row.claims=deriveClaims({messages:space.sources}).map(c=>c.kind);
  row.actions=space.base.model.actions.map(a=>a.id);row.entities=space.base.model.entities.map(e=>e.name);row.queries=space.base.queryModule?.queries?.map(q=>q.id);
  const read=()=>request(base+'/trials');let trial=await read(),i=0;
  const action=async body=>{trial=await request(base+'/trials',{...body,version:trial.version,expectedRevision:trial.revision,requestId:'check.'+(++i)})};
  await action({kind:'role',roleId:trial.roles[0].id});trial=await read();
  const plan=trial.surface.plan;row.plan=plan;row.flow=trial.flowCheck?.status;row.scenarios=trial.flowCheck?.scenarios.map(s=>({name:s.name,status:s.status,independent:!!s.independent}));row.businessCheck=trial.businessCheck??null;
  row.summary=projectUnderstanding(trial,trial.working,{locale:'zh-CN'});
  if(plan.kind==='interval'){
   row.attempts=[];const reserve=async(id,resource,start,end,group='2026-12-22')=>{
    const values={id,group,resource,start,end,...(plan.stepMinutes?{blocks:(end-start)/plan.stepMinutes}:{})};const before=trial.worldHash;
    await action({kind:'command',actionId:'action.allocation.reserve',input:Object.fromEntries(Object.entries(values).map(([k,v])=>['reserve.'+k,v]))});
    row.attempts.push({values,status:trial.last.status,changed:trial.worldHash!==before});
   };
   if(label==='old-real-replay'){await reserve('a','A',840,870);await reserve('b','A',870,900);await reserve('c','A',880,910)}
   else {await reserve('a','A',840,871);await reserve('early','A',875,906);await reserve('other','B',875,906);await reserve('next','A',876,907);}
   row.readBack=(await read()).surface.rows;
  }else if(plan.kind==='sequenceFlow'){
   row.attempts=[];
   for(const [op,values] of [['create',{id:'a',name:'一号'}],['advance',{id:'a',target:'取走'}],['advance',{id:'a',target:'印好'}],['advance',{id:'a',target:'取走'}]]){
    const before=trial.worldHash;
    await action({kind:'command',actionId:'action.interaction.'+op,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]))});
    row.attempts.push({values,status:trial.last.status,changed:trial.worldHash!==before});
   }
   row.readBack=(await read()).surface.rows;
  }else if(plan.kind==='worksheet'){
   row.calculations=[30,31].map(minutes=>({minutes,value:sheetValues(plan,{actual:inputUnits(minutes)}).text.fee}));
  }
 }catch(e){row.scriptError=e.message;console.log(label,e.stack.slice(0,400));process.exitCode=1}
 finally{await app.close();removeTempDir(dataRoot);}
}
for(const c of cases){await run(c);const r=matrix.at(-1);console.log(c[0],r.calls.length,r.turns.map(t=>t.status),r.actions,r.flow,r.businessCheck?.status??null,r.attempts?.map(a=>a.status)??r.calculations);}
// Stop precisely where the ordinary full workflow would take over. No fallback is simulated as a success or a product failure.
const routes=[];
for(const mode of ['unified','open'])for(const [name,value] of Object.entries({reservation,calculation,both:combined,nested:{allocation:{...booking,billing:bill}},unsupported:{unsupported:true}})){
 const fallback=p=>({handoff:true,reason:p.shortcut?.reason,rawPreserved:p.text===text,missingOperations:p.shortcut?.missingOperations??[]});
 const api=withUnifiedIntake({modelClient:{chat:async()=>({content:JSON.stringify(value)})},prepareIntake:fallback,draft:fallback},{openDecisions:mode==='open'});
 const result=await api.prepareIntake({text});let review=null;
 if(!result.handoff&&!result.questions?.length){const built=await api.draft({text,sourceBundle:{userMessages:[{id:'source.user.1',text}]}});const audit=await api.reviewCandidate({draft:built.draft});review={ok:audit.ok,method:audit.method,semanticAudit:audit.semanticAudit,operations:built.draft.actions.map(a=>a.id)};}
 routes.push({mode,name,value,route:result.handoff?'full-analysis':review?'quick-trial':'ask',reason:result.reason,rawPreserved:result.rawPreserved,missingOperations:result.missingOperations,review});
}
console.log(routes.map(({mode,name,route,reason})=>[mode,name,route,reason]));
const recorded=label=>matrix.find(r=>r.label===label);
// These are observations of the version under review, not acceptance criteria for a future implementation.
for(const label of ['open-clarified-reserve','open-clarified-calc']) {
 const observation=recorded(label);
 assert.ok(observation.calls[1].receivedAnswer);assert.deepEqual(observation.calls.map(c=>c.sameRequestAsLive),[true,true]);
 assert.deepEqual(observation.rawUserText,[text]);
 assert.equal(observation.turns[1].readiness.passed,1);
}
const status=label=>recorded(label).attempts.map(x=>x.status);
assert.deepEqual(status('open-clarified-reserve'),['allowed','denied','allowed','allowed']);
assert.deepEqual(recorded('open-clarified-calc').calculations.map(x=>x.value),['20.00','40.00']);
assert.deepEqual(status('old-real-replay'),['allowed','denied','allowed']);
assert.ok(recorded('open-clarified-expand').calls[2].receivedAnswer);
assert.equal(recorded('open-clarified-expand').plan.gapMinutes,5);
assert.equal(recorded('open-omitted-gap').attempts[1].changed,true);
assert.equal(recorded('open-reworded-gap').attempts[1].changed,false);
assert.deepEqual(status('open-print'),['allowed','denied','allowed','allowed']);
const json=JSON.stringify({scope:'Injected model responses. Actual Studio HTTP, trial, compiler and summary function. Direct adapter only for handoff observation.',matrix,routes},null,2)+'\n';
if(process.argv[2])writeFileSync(process.argv[2],json,{flag:'wx'});else console.log(json);


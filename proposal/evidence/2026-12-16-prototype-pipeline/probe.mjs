// Run from the repository root. Isolate the compiler and the native trial by fixing the model's reply.
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const fromRoot=p=>import(pathToFileURL(resolve('code/agent-v1',p)).href);
const {startServer}=await fromRoot('server/index.mjs');
const {httpJson}=await fromRoot('tests/helpers.mjs');
const {readSpaceRecord}=await fromRoot('server/requirements/space/space-store.mjs');
const {readPrototypeDetail}=await fromRoot('server/requirements/space/hci/prototype-trials.mjs');
const owner='布展员';
const record=(name,parent)=>({name,...(parent?{parent}:{}),fields:[{label:name+'名称',kind:'text',required:true}],read:[owner],add:{label:'登记'+name,roles:[owner]}});
const {displayRequest}=await fromRoot('ui/shared/linked-display.js');
const replay=process.argv.includes('--control-replay');
const response=replay?JSON.parse(JSON.parse(readFileSync(join(import.meta.dirname,'first-free.json'),'utf8')).answer):{workspace:{title:'布展登记',summary:'选择展柜查看展品',roles:[owner],records:[record('展柜'),record('展品','展柜')]}};
const base='布展员登记展柜，选中展柜只看对应展品，可以往里面登记展品。';
const variants=[{id:'free',text:base,expected:'allowed'},{id:'capped',text:base+'每个展柜最多放两件展品，第三件拒绝登记。',expected:'denied'},{id:'canFitThree',text:base+'每个展柜最多放三件展品，第四件拒绝登记。',expected:'allowed'}];
const tests=[];const calls=[];
const modelClient={defaultSelection:{},chat:async(messages,tools,options)=>{calls.push({systemChars:messages[0].content.length,original:messages[1].content,format:options.responseFormat});return {content:JSON.stringify(response)}}};
const dataRoot=mkdtempSync(join(tmpdir(),'aisep-flow-review-'));
const app=await startServer({port:0,dataRoot,env:{},unifiedIntake:true,loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
try{
 const send=async(path,body)=>{const res=await httpJson(app.baseUrl,path,body?{method:'POST',body}:{});assert.equal(res.status,200,res.text.slice(0,450));return res.json;};
 for(const item of variants){
  const startCalls=calls.length;
  const project=(await send('/api/projects',{title:'隔离测试'})).project.id;
  const dir=app.store.projectDir(project),api=`/api/projects/${project}/requirement-space`,trials=api+'/trials';
  const {turn}=await send(api+'/conversation',{requestId:'turn.first',intent:'requirements',quickPrototype:true,text:item.text});
  const r={...item,status:turn.status,rawTextReachedModel:calls[startCalls].original===item.text,systemChars:calls[startCalls].systemChars,modelStubCalls:calls.length-startCalls,code:turn.result.code};tests.push(r);
  if(turn.status!=='prototype')continue;
  const {space}=readSpaceRecord(dir);
  const {totalClauses,coveredClauses,uncoveredClauseIds}=space.sourceLedger.coverage;
  let t=await send(trials);
  r.readiness=turn.result.readiness.status;r.flows=t.flowCheck.scenarios.map(s=>[s.name,s.status]);r.ledger={totalClauses,coveredClauses,uncoveredClauseIds};
  const op=async(id,values)=>{const before=t.worldHash;t=await send(trials,{kind:'command',version:t.version,expectedRevision:t.revision,requestId:'test.'+randomUUID(),roleId:t.roleId,actionId:'action.work.'+id,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[id+'.'+k,v]))});return {status:t.last.status,changed:before!==t.worldHash}};
  for(const id of ['a','b'])assert.equal((await op('add0',{id,f1:'同名展柜'})).status,'allowed');
  const put=(id,parentId='a')=>op('add1',{id,f1:'展品'+id,parentId});
  r.invalidParent=await put('orphan','x');r.first=await put('first');r.second=await put('second');r.third=await put('third');r.fourth=await put('fourth');r.other=await put('other','b');
  t=await send(trials);
  const rows=id=>readPrototypeDetail(dir,{}, {table:'query.work.q0',key:JSON.stringify(id),revision:String(t.revision),version:t.version}).related[0].rows.length;
  r.afterReread=[rows('a'),rows('b')];r.stillPass=t.flowCheck.status;r.businessMatchesThird=r.third.status===item.expected;r.businessMatchesLimit=r.afterReread[0]===({free:4,capped:2,canFitThree:3}[item.id]);
  r.callsDuringTrial=calls.length-startCalls-r.modelStubCalls;
  if(replay&&item.id==='free'){
   const {revision,hash}=t.working,working={revision,hash};
   r.previews=[];
   for(const text of ['在展柜列表显示各自的展品数量。','今后每个展柜最多放两件展品。旧记录保留，已满的展柜拒绝新登记。']){
    const predicted=displayRequest(text,t);const n=calls.length;
    const res=await httpJson(app.baseUrl,api+'/linked-display',{method:'POST',body:{mode:'preview',working,text}});
    const again=await send(trials);
    r.previews.push({text,predictedLocalRoute:predicted,localEndpointOnly:true,http:res.status,rule:res.json?.rule,error:res.json?.error,unchanged:again.worldHash===t.worldHash&&again.working.hash===hash,newModelStubCalls:calls.length-n});
   }
  }
  r.builds=app.store.listRuns(project).filter(x=>x.scope!=='requirements_candidate_only').length;
 }
 console.log(JSON.stringify({mode:replay?'replay the real uncapped reply against all three inputs, live local Studio HTTP and native trials. No further analysis or approval.':'simulated model reply, live local Studio HTTP and native trials',realModelCalls:0,reply:response,tests},null,2));
}finally{await app.close()}

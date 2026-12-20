import assert from 'node:assert/strict';import {test}from'node:test';
import {withUnifiedIntake,isUnifiedQuestion}from'../../../code/agent-v1/server/core/unified-intake.mjs';
import {validateNewRecurringQuestions}from'../../../code/agent-v1/server/requirements/space/hci/recurring-clarification.mjs';
import {initialIntakeSources}from'../../../code/agent-v1/server/requirements/space/hci/initial-intake.mjs';
const prompt='At our archive, collect customer tapes, hold them in numbered storage, book a restoration station, check identity twice before processing and hand the masters back to their owners.';
test('a custody workflow can ask four linked choices once and omit already covered decisions',async()=>{
 const first=ask=>withUnifiedIntake({modelClient:{chat:async()=>({content:JSON.stringify({tool:{kind:'custody',ask}})})},prepareIntake:async()=>({fallback:true})},{}).prepareIntake({text:prompt});
 const result=await first(['intake','resources','identity','settlement']);assert.equal(result.questions?.length,4);
 validateNewRecurringQuestions(result.questions,prompt);assert.ok(result.questions.every(q=>isUnifiedQuestion(q.id)));
 const fewer=await first(['resources','identity']);assert.equal(fewer.questions.length,2);assert.ok((await first(['resources','resources'])).fallback);
 const {userMessages,questions}=initialIntakeSources({result:{intake:{requestId:'request',questions:fewer.questions}}},fewer.questions.map((q,i)=>({questionId:q.id,text:['Release the slot at pickup.','Require a second clerk.'][i]})));
 let count=0;const flow=withUnifiedIntake({modelClient:{chat:async([sys,user])=>{count++;assert.ok(sys.content.includes(fewer.questions[0].text));assert.ok(user.content.includes(userMessages[0].text));return {content:'{"unsupported":true}'};}},draft:async()=>({fallback:true})},{});
 const bundle={userMessages:[{id:'source.user.1',text:prompt},...userMessages],knowledge:questions};await flow.draft({text:prompt+'\n'+userMessages[0].text,sourceBundle:bundle});assert.equal(count,1);
 questions[0].text+='modified';await flow.draft({text:prompt,sourceBundle:bundle});assert.equal(count,1);
});
import {randomUUID}from'node:crypto';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {validateDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-schema.mjs';
import {validateCompiledSpace} from '../../../code/agent-v1/server/requirements/space/drafting/draft-gate.mjs';
import {createSpaceRecord}from'../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial}from'../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir}from'../../../code/agent-v1/tests/helpers.mjs';
import {custodyDraft}from'../../../code/agent-v1/server/core/custody-draft.mjs';
const design={kind:'custody',title:'Archive recovery',prefix:'AR',item:'Tape',customer:'Donor',service:'Transfer',storage:'Cabinet',equipment:'Station',process:'Restore',result:'Master',roles:['Desk','Courier','Operator','Supervisor'],duplicate:'warn',release:'checkout',verifier:'peer',pickupFee:35,days:12,escalate:20,shipping:true};
async function setup(t,amend={}){
 const {draft}=custodyDraft(prompt,{...design,...amend}),v=validateDraft(draft,{inputText:prompt});assert.ok(v.valid,JSON.stringify(v.diagnostics.slice(0,4)));
 const {space}=compileDraft(draft),gate=validateCompiledSpace(space,{trajectoryId:space.trajectories[0].id});assert.ok(gate.ok,JSON.stringify(gate.diagnostics?.slice(0,4)));
 const dir=createTempDir('custody-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 const state=()=>readPrototypeTrial(dir);let s=state();assert.equal(s.flowCheck.status,'passed',JSON.stringify(s.flowCheck).slice(0,1000));
 function send(values){s=updatePrototypeTrial(dir,{}, {version:s.version,expectedRevision:s.revision,requestId:randomUUID(),...values});return s;}
 const role=(name,participant=1)=>send({kind:'role',roleId:'role.'+name,participant}).surface;
 let at=110;
 function run(op,id,values={},allow=true){const input=Object.fromEntries(Object.entries({id,event:randomUUID(),at:at++,...values}).map(([k,v])=>[op+'.'+k,v]));const before=s.worldHash;
  const result=send({kind:'command',roleId:s.roleId,participant:s.participant,actionId:'action.interaction.'+op,input});
  assert.equal(result.last.status,allow?'allowed':'denied',op+': '+JSON.stringify(result.last.reasonCodes));if(!allow)assert.equal(result.worldHash,before);return result.surface;}
 const deny=(...args)=>run(...args,false);
 const data={customer:'Dana',item:'Master',type:'Tape',phone:'12345678',tail:'5678',address:'North',day:'20261215',start:100,end:160,service:'Basic',memo:'',extras:'',confirmed:false};
 const book=(id,changes={})=>run('book',id,{...data,...changes});
 const deliver=id=>{role('owner');run('assign',id,{person:'Sam',reason:''});role('carrier');for(const event of ['depart','collect','deliver'])run('travel',id,{step:event,reason:''});role('owner');};
 const check=(id,changes={})=>({order:id,item:'Master',tail:'5678',tag:'tag-'+id,...changes});
 return {role,run,deny,data,book,deliver,check,state:()=>s};
}

test('perf',async t=>{const time=Date.now();const {book,run,role,deny,deliver}=await setup(t);console.log("setup",Date.now()-time);book("AA");console.log("book",Date.now()-time);role("manager");run("cancel","AA",{storageCost:0,reason:"Wrong"});console.log("cancel",Date.now()-time);});
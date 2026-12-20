import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {changeSurface} from '../server/core/surface-change.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

export async function exercise(t,design,build){
 const {draft}=build('在本地工作版中试用。',design);
 const v=validateDraft(draft,{inputText:draft.inputText});assert.ok(v.valid,JSON.stringify(v.diagnostics.slice(0,3)));
 const compiled=compileDraft(draft);assert.ok(compiled.space,JSON.stringify(compiled.diagnostics)?.slice(0,500));
 const dir=createTempDir('interaction-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,compiled.space);
 const read=()=>readPrototypeTrial(dir);let state=read();assert.equal(state.flowCheck.status,'passed',JSON.stringify(state.flowCheck).slice(-800));
 function post(body){state=updatePrototypeTrial(dir,{}, {version:state.version,expectedRevision:state.revision,requestId:randomUUID(),...body});return state;}
 const role=(roleId,participant=1)=>post({kind:'role',roleId,...(state.participants?.length?{participant}:{})});
 function run(op,values,ok=true){const before=state.worldHash;
  const input=Array.isArray(values)?null:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]));
  const result=post({kind:'command',roleId:state.roleId,actionId:'action.interaction.'+op,...(input?{input}:{batch:values})});
  assert.equal(result.last.status,ok?'allowed':'denied',op+' '+JSON.stringify(result.last).slice(-420));if(!ok)assert.equal(state.worldHash,before);return result.surface;}
 async function revise(text,rule){const old=read(),{hash,revision}=old.working,working={hash,revision};const params={projectId:'trial',modelClient:{chat:async(messages,tools,options)=>{assert.equal(options.responseFormat,'json_object');assert.match(messages[0].content,/json/i);return {content:JSON.stringify(rule)};}}};
  const {receipt}=await changeSurface(dir,{mode:'preview',working,text},params);assert.equal(read().working.hash,hash);assert.equal(read().worldHash,old.worldHash);
  await changeSurface(dir,{mode:'adopt',working,text,requestId:'test.'+randomUUID(),receipt},params);state=read();assert.notEqual(state.working.hash,hash);assert.equal(state.worldHash,old.worldHash);return state.surface;}
 return {dir,role,run,revise,refresh:()=>{state=read();},state:()=>read().surface};
}

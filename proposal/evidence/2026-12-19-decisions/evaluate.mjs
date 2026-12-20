import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';import assert from 'node:assert/strict';
import {createTempDir,removeTempDir} from '../../../code/agent-v1/tests/helpers.mjs';
import {createModelClient,resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';import {readStudioConfig} from '../../../code/studio-config.mjs';
const load=p=>JSON.parse(fs.readFileSync(path.join(import.meta.dirname,p+'.json'),'utf8'));
const frozen=load('frozen').cases,client=createModelClient(resolveModelConfig(readStudioConfig().options.env),{maxRetries:0});
const folder=path.join(import.meta.dirname,process.argv[2]);fs.mkdirSync(folder);
for(const group of ['old','candidate']){
 const src='../../../tmp/20261219-decisions-'+(group==='old'?'base':'candidate')+'/code/agent-v1/server/';
 const {withUnifiedIntake}=await import(src+'core/unified-intake.mjs'),{practiceEntries}=await import(src+'knowledge/practices.mjs'),{compileDraft}=await import(src+'requirements/space/drafting/draft-compiler.mjs');
 const {createSpaceRecord}=await import(src+'requirements/space/space-store.mjs'),{readPrototypeTrial,updatePrototypeTrial}=await import(src+'requirements/space/hci/prototype-trials.mjs'),{sheetValues,inputUnits}=await import(src+'requirements/space/worksheet.mjs'),{changeSurface}=await import(src+'core/surface-change.mjs');
 for(let i=1;i<=12;i++){
 const {text,change}=frozen[i-1],first=load('held-'+group+'/'+i);const r={group,i,initial:first.initial,expectedAsk:[2,5,8,11].includes(i),calls:first.calls.length,usage:first.calls.reduce((s,c)=>s+c.usage.total_tokens,0),ms:first.ms};const out=path.join(folder,group+'-'+i+'.json'),save=()=>fs.writeFileSync(out,JSON.stringify(r,null,2));
 if(first.initial!=='candidate'){
  r.blocker=first.reason??'no related facts';if(group==='candidate'&&[2,11].includes(i)){const follow=load('held-answer/'+i+'_fact');r.calls+=follow.calls.length-1;r.usage+=follow.calls.slice(1).reduce((s,c)=>s+c.usage.total_tokens,0);r.blocker=follow.reason;r.ms+=follow.ms;}
  save();continue;
 }
 let j=0;const api=withUnifiedIntake({modelClient:{chat:async()=>{const c=first.calls[j++];return {content:c.output,usage:c.usage}}},prepareIntake:async()=>({fallback:true})},{openDecisions:group==='candidate',deferWorkspaceView:true,projectId:'sample-'+i});
 const start=Date.now(),dir=createTempDir('held-decision-');try{
 const prep=await api.prepareIntake({text,useTemplateDefaults:true,knowledgeEntries:practiceEntries(text)});assert.equal(prep.receipt.draftHash,first.receipt.draftHash);const build=await api.draft({text,sourceBundle:{userMessages:[{id:'source.user.1',text}]}});
 const {space}=compileDraft(build.draft);createSpaceRecord(dir,space);const read=()=>readPrototypeTrial(dir),post=body=>{const {version,revision}=read();return updatePrototypeTrial(dir,{},{version,expectedRevision:revision,requestId:randomUUID(),...body})};
 const role=(n=1)=>post({kind:'role',roleId:read().roles[0].id,...(read().participants?.length?{participant:n}:{})});role();r.operations=[];r.replayMs=Date.now()-start;
 const cmd=(domain,op,values)=>{const before=read(),after=post({kind:'command',actionId:'action.'+domain+'.'+op,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]))});r.operations.push({op,values,status:after.last.status,changed:before.worldHash!==after.worldHash});return after;};
 if([1,3].includes(i)){
  const plan=read().surface.plan,k=plan.inputs[0].key,row={id:'first',name:'Trial',[k]:inputUnits(i===1?15:8)};
  cmd('interaction','run',row);r.before=sheetValues(plan,read().surface.rows[0]).text;
  for(const v of [0,-3]){try{cmd('interaction','run',{...row,id:'edge'+v,[k]:inputUnits(v)});}catch(e){r.operations.push({v,exception:e.code})}}
 }else if([5,6].includes(i)){
  const reserve=(id,start,end)=>cmd('allocation','reserve',{id,group:'2026-12-22',resource:'A',start,end});
  if(i===6){reserve('one',840,870);reserve('early',870,900);reserve('two',880,910);r.before=read().surface;}else{reserve('one',1140,1170);r.commands=read().commands.map(c=>c.id);r.before=read().surface;}
 }else if([7,8,9].includes(i)){
  const c=build.meta.collection;const add=n=>cmd('collection','add',Object.fromEntries(c.fields.map(f=>[f.id,f.kind==='date'?'2026-12-22':'test'+n]))),set=(rowId,s)=>cmd('collection','stage',{rowId,status:c.states[s]});
  add(1);add(2);set(1,1);set(1,2);if(i===7)set(2,2);else{set(1,1);if(i===8){set(1,2);set(1,1);}else set(2,1);}
  r.actions=read().commands.map(c=>c.id);r.blocker='Free status selection. No distinct transition guard/history or permitted revision of the requested transition.';
 }else if([11,12].includes(i)){
  r.actions=read().commands.map(c=>c.id);cmd('work','add0',{id:'one',f1:'A',f2:'Submitted text'});role(2);r.peer=read().linkedRecords.tables[0].rows;r.peerActions=read().commands.map(c=>c.id);r.blocker='Missing edit or draft operation in this workspace.';
 }
 if(read().surface){const {revision,hash}=read().working,working={revision,hash},params={projectId:'held',modelClient:{chat:async(messages)=>{const start=Date.now();r.calls++;try{const answer=await client.chat(messages,[],{responseFormat:'json_object',reasoningEffort:'high',temperature:0,requestTimeoutMs:120000});r.changeResponse=answer.content;r.changeUsage=answer.usage.total_tokens;r.usage+=r.changeUsage;return answer;}finally{r.changeMs=Date.now()-start}}},openDecisions:group==='candidate'};
   const before=read();const p=await changeSurface(dir,{mode:'preview',working,text:change},params);r.previewUnchanged=read().worldHash===before.worldHash&&read().working.hash===hash;
   if(!p.receipt)r.blocker='additional question';else{
   await changeSurface(dir,{mode:'adopt',working,text:change,receipt:p.receipt,requestId:'test.'+randomUUID()},params);const {plan,rows}=read().surface;r.after=plan.kind==='worksheet'?sheetValues(plan,rows[0]).text:read().surface;
   if(plan.kind==='worksheet'){cmd('interaction','run',{...Object.fromEntries(plan.inputs.map(f=>[f.key,rows[0][f.key]])),name:'Second',id:'second'});r.newValue=sheetValues(plan,read().surface.rows.at(-1)).text;}
   }
 }
 }catch(e){r.failure=[e.code??e.name,e.message.slice(0,182),e.stack.split('\n')[1]?.slice(-120)];}finally{save();removeTempDir(dir);console.log(group,i,r.operations?.length,r.failure?.[0],r.after??r.blocker?.slice(0,32));}
 }
}

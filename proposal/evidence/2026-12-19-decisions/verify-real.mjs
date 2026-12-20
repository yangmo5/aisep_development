import {readFileSync,writeFileSync} from 'node:fs';import {randomUUID} from 'node:crypto';import {join} from 'node:path';import assert from 'node:assert/strict';
import {sheetValues,inputUnits} from '../../../code/agent-v1/server/requirements/space/worksheet.mjs';
import {createTempDir,removeTempDir} from '../../../code/agent-v1/tests/helpers.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {worksheetDraft} from '../../../code/agent-v1/server/core/worksheet-draft.mjs';
import {withUnifiedIntake} from '../../../code/agent-v1/server/core/unified-intake.mjs';
import {changeSurface} from '../../../code/agent-v1/server/core/surface-change.mjs';
import {createModelClient,resolveModelConfig} from '../../../code/agent-v1/server/model.mjs';import {readStudioConfig} from '../../../code/studio-config.mjs';
const client=createModelClient(resolveModelConfig(readStudioConfig().options.env),{maxRetries:0});
const load=name=>JSON.parse(readFileSync(join(import.meta.dirname,name+'.json'),'utf8'));
const results={at:new Date().toISOString(),cases:[],calls:[]};
const dest=join(import.meta.dirname,process.argv[2]+'.json');writeFileSync(dest,'{}',{flag:'wx'});
const frozen=load('frozen').cases;
for(const id of ['price_1','price_2','price_custom','explicit','discount_1','discount_2','discount_custom','discount2','seen4','seen2-replay']){
 const dir=createTempDir('seen-'),r={id,steps:[]};results.cases.push(r);
 try{
 const orig=id==='seen2-replay'?load('held-answer/2_fact'):load((id.includes('_')?'check-answers/':'check/')+id);
 const response=JSON.parse(orig.calls.at(-1).output);let plan=orig.plan;
 if(id==='seen2-replay'){
  const api=withUnifiedIntake({modelClient:{chat:async()=>({content:JSON.stringify(response)})},prepareIntake:async()=>({fallback:true})},{openDecisions:true});const text=orig.text+'\n'+orig.answers[0].text;
  const prep=await api.prepareIntake({text,useTemplateDefaults:true});assert.ok(prep.receipt);const built=await api.draft({text,sourceBundle:{userMessages:[{id:'source.user.1',text}]}});plan=built.meta.surface;
 }
 const read=()=>readPrototypeTrial(dir),post=body=>{const {version,revision}=read();return updatePrototypeTrial(dir,{},{version,expectedRevision:revision,requestId:randomUUID(),...body})};
 const cmd=(kind,op,vs,expected='allowed')=>{const prev=read();const actual=post({kind:'command',actionId:`action.${kind}.${op}`,input:Object.fromEntries(Object.entries(vs).map(([k,v])=>[`${op}.${k}`,v]))});r.steps.push({vs,status:actual.last.status,changed:prev.worldHash!==actual.worldHash});assert.equal(actual.last.status,expected);if(expected==='denied')assert.equal(prev.worldHash,actual.worldHash);};
 async function modify(text){const {revision,hash}=read().working,working={revision,hash},old=read().worldHash;const params={openDecisions:true,projectId:'example',modelClient:{chat:async msgs=>{const start=Date.now();const call={id,text};results.calls.push(call);try{const reply=await client.chat(msgs,[],{temperature:0,reasoningEffort:'high',responseFormat:'json_object',requestTimeoutMs:120000});call.usage=reply.usage;call.output=reply.content;return reply}finally{call.ms=Date.now()-start}}}};
 const preview=await changeSurface(dir,{mode:'preview',text,working},params);r.impact=preview.impact;assert.equal(read().worldHash,old);assert.ok(preview.receipt);
 await changeSurface(dir,{mode:'adopt',working,text,receipt:preview.receipt,requestId:'test.'+randomUUID()},params);r.after=read().surface.plan;}
 if(id==='seen4'){
 const {compileAllocation}=await import('../../../code/agent-v1/server/core/allocation-draft.mjs');createSpaceRecord(dir,compileDraft(compileAllocation(orig.text,response.allocation).draft).space);post({kind:'role',roleId:'role.owner'});
 const add=(id,start,end,status)=>cmd('allocation','reserve',{id,group:'2026-12-22',resource:'1',start,end},status);add('one',840,885);add('two',885,930);add('bad',870,915,'denied');await modify(frozen[3].change);add('new',930,960);assert.equal(read().surface.rows[0].end,885);
 }else{
 const mapped=values=>Object.fromEntries(Object.entries(values).map(([k,v])=>[k,inputUnits(v)]));
 const {space}=compileDraft(worksheetDraft(orig.text+'\n'+(orig.answers?.[0].text??''),{...plan,title:'试算'}).draft);createSpaceRecord(dir,space);post({kind:'role',roleId:'role.owner'});
 const save=(input,status)=>{const row={...mapped(input),id:String(r.steps.length),name:'Case '+r.steps.length};cmd('interaction','run',row,status);if(!status){const live=read().surface;r.steps.at(-1).result=sheetValues(live.plan,live.rows.at(-1)).text;return Number(Object.values(r.steps.at(-1).result).at(-1));}};
 if(id==='seen2-replay'){
  const x={length:4,width:3.2,height:2.5,doors:0,windows:0};assert.equal(save(x),8);assert.equal(save({...x,doors:1,windows:1}),7);save({...x,doors:-1},'denied');await modify(frozen[1].change+'只影响新试算，旧结果不变。');assert.equal(save(x),7);const live=read().surface;assert.equal(sheetValues(live.plan,live.rows[0]).text.rolls,'8');
 }else if(id.startsWith('price')||id==='explicit'){
  const x={effective:20807,created:20806,fulfilled:20807,agreed:80,current:90},price=(created,paid)=>save({...x,created,...(plan.inputs.some(f=>f.key==='paid')?{paid}:{})});
  assert.deepEqual([price(20806,1),price(20806,0),price(20807,1)],id==='price_1'?[80,80,90]:id==='price_custom'?[80,90,90]:[90,90,90]);
  if(id==='price_1'){
   await modify('改成只有已付定金的旧单才保留原价。其余按取货日的价格。添加一个是否已付定金的选项，旧单没填之前保留原结果。');const live=read().surface,key=live.plan.pendingFlag.key;assert.ok(live.rows.every(row=>row[key]===-1000));
   for(const [i,paid] of [1,0,1].entries())cmd('interaction','edit',{id:String(i),name:'Case '+i,...mapped({...x,created:i===2?20807:20806,[key]:paid})});const q=read().surface;r.repriced=q.rows.map(row=>Number(Object.values(sheetValues(q.plan,row).text).at(-1)));assert.deepEqual(r.repriced,[80,90,90]);
  }
 }else{
  const a=x=>save({[plan.inputs[0].key]:x}); assert.deepEqual([a(100),a(10),a(12.5)],id==='discount_1'?[70,0,0]:id==='discount_custom'?[70,1,1]:[70,8,0]);
 }
 }
 r.ok=true;
 }catch(e){r.ok=false;r.error=[e.code,e.message.slice(0,255),e.stack.split('\n')[1]];process.exitCode=1;}finally{removeTempDir(dir);writeFileSync(dest,JSON.stringify(results,null,2));console.log(id,r.ok,r.error??'');}
}

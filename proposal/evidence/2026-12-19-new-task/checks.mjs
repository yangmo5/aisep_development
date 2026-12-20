import {load,save,temp,client,model,reasoningEffort,hash} from './common.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';import {projectUnderstanding} from '../../../code/agent-v1/ui/studio/trial-guide.js';
import {mock} from 'node:test';import {randomUUID} from 'node:crypto';import {join} from 'node:path';import {cpSync,existsSync} from 'node:fs';import assert from 'node:assert/strict';
const [name,tag,mode='offline']=process.argv.slice(2);const info=load(name),item=load('sealed').item,real=mode==='live',clientAPI=real?client():null;
const row={case:name,tag,mode,commands:[],calls:[],simulatedClock:true,adopted:false};save(tag,row);const write=()=>save(tag,row,'w');
const modelClient={defaultSelection:{provider:'deepseek-official',model,reasoningEffort},async chat(messages,tools,opts){
 const call={kind:messages[0].content.slice(0,49),hash:hash(JSON.stringify(messages))};row.calls.push(call);write();assert.equal(row.calls.length,1);assert.ok(messages[0].content.startsWith('Revise an existing'));
 if(!real){call.replay=mode;return {content:load(mode).calls[0].content}}const t=performance.now();try{const reply=await clientAPI.chat(messages,tools,{...opts,model,reasoningEffort});call.tokens=reply.usage?.total_tokens;call.content=reply.content;return reply;}finally{call.ms=Math.round(performance.now()-t);write();}
}};
const storage=join(temp,'checks',tag);assert(!existsSync(storage));cpSync(join(temp,'trials',name),storage,{recursive:true});
const base='/api/projects/'+info.pid+'/requirement-space';let app;
const start=async()=>app=await startServer({port:0,dataRoot:storage,env:{},loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},unifiedIntake:true,openDecisions:info.mode==='open'});
const request=async(path,body)=>{const r=await fetch(app.baseUrl+base+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const out=await r.json();assert(r.ok,JSON.stringify(out).slice(0,820));return out};
const read=async(side='')=>request('/trials'+side);let date;
const clock=day=>{date=day;mock.timers.setTime(+new Date(day+'T12:00:00'))};
const plan=JSON.parse(info.calls.at(-1).content).rules;
const [create,mark]=plan.actions;const dateKey=create.inputs.find(f=>f.type==='date').key;const status=plan.tables[0].fields.find(f=>f.key==='status').default;
const rows=r=>r.linkedRecords.tables[0].rows;const verify=(t,expected)=>{assert.equal(t.businessDate,date);assert.deepEqual(Object.fromEntries(rows(t).map(r=>[r.id,r.status])),expected)};
async function run(op,fields,expected='allowed',side=''){
 const t=await read(side),prefix='rules.'+op.key;assert.equal(t.businessDate,date);const payload={requestId:'ind.'+randomUUID(),kind:'command',version:t.version,expectedRevision:t.revision,actionId:'action.'+prefix,input:Object.fromEntries(Object.entries(fields).map(([k,v])=>[prefix+'.'+k,v]))};
 const out=await request('/trials'+side,payload),saved=await read(side);const step={date,action:op.label,fields,expected,status:out.last.status,unchanged:saved.worldHash===t.worldHash,notices:out.last.notices,rows:rows(saved),preview:!!side};row.commands.push(step);write();assert.equal(step.status,expected);assert.equal(step.unchanged,expected==='denied');assert.equal(out.worldHash,saved.worldHash);return saved;
}
const add=(id,day,result='allowed',side='')=>run(create,{id,...Object.fromEntries(create.inputs.filter(f=>f.type==='text'&&f.key!=='id').map(f=>[f.key,id])),[dateKey]:day},result,side);const sell=(id,result='allowed',side='',extra={})=>run(mark,{[mark.inputs[0].key]:id,...extra},result,side);
const a='青柠皂-001',b='艾草皂-002',c='燕麦皂-003',d='新皂-004',e='老皂-005',f='小样-006';
try{await start();mock.timers.enable({apis:['Date'],now:+new Date('2025-05-27T12:00:00')});clock('2025-05-27');const first=await read();row.guide=projectUnderstanding(first,first.working,{locale:'zh-CN'});row.flowCheck=first.flowCheck?.status;const recommended=info.type==='option';assert.equal(first.businessRules.find(x=>x.kind==='calendarGate').offset,recommended?29:27);assert(!first.commands.some(c=>c.inputs.some(i=>i.type==='integer')));
 await add(a,'2025-05-01');await add(b,'2025-05-01');await sell(b,'denied');await sell(a,'denied','',{'system.today':'2030-01-01'});await add('假日期','2025-02-29','denied');verify(await read(),{[a]:status,[b]:status});
 if(recommended){clock('2025-05-29');await sell(a,'denied');}
 clock(recommended?'2025-05-30':'2025-05-28');verify(await read(),{[a]:status,[b]:status});verify(await sell(a),{[a]:'可售',[b]:status});
 clock('2025-06-10');await add(c,'2025-06-10');const saved=await read();await app.close();await start();const restored=await read();assert.equal(restored.worldHash,saved.worldHash);verify(restored,{[a]:'可售',[b]:status,[c]:status});row.restart=rows(restored);assert.equal(row.calls.length,0);
 if(mode!=='offline'){
  await add(e,'2025-03-01');await sell(e);await add(f,'2025-05-21');await sell(f,'denied');const current=await read();const {revision,hash}=current.working;
  const change=await request('/linked-display',{working:{revision,hash},text:item.change,mode:'preview'});row.preview=change.checks;const side='?comparison='+change.comparison+'&side=new';const changed=await read(side);row.previewGuide=projectUnderstanding(changed,changed.working,{locale:'zh-CN'});assert.equal(changed.businessRules.find(x=>x.kind==='calendarGate')?.offset,20);
  assert.deepEqual(rows(changed),rows(current));const after=await sell(f,'allowed',side);assert.equal(rows(after).find(r=>r.id===e).status,'可售');assert.equal(rows(after).find(r=>r.id===f).status,'可售');
  await add('边界','2025-05-22','allowed',side);await sell('边界','denied',side);clock('2025-06-11');await sell('边界','allowed',side);
  clock('2025-05-22');await add(d,'2025-05-01','allowed',side);await sell(d,'allowed',side);
  assert.equal((await read()).worldHash,current.worldHash);assert.equal((await read()).working.hash,hash);assert.equal(rows(await read(side)).find(r=>r.id===e).status,'可售');row.unchanged=true;assert.equal(row.calls.length,1);
 }
 row.ok=true;
}catch(e){row.ok=false;row.failure=e.message.slice(0,840);row.location=e.stack.split('\n').filter(l=>l.includes('checks.mjs')).slice(0,2);process.exitCode=1}finally{mock.timers.reset();await app?.close();write();console.log(name,tag,row.ok,row.commands.map(c=>c.status),row.calls.map(c=>[c.ms,c.tokens]),row.failure??'',row.location??'');}

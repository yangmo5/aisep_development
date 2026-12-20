// The answer key was frozen in cases.json before model generation. This replay
// only uses generated field ordering as a driver, never the generated examples.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {startServer} from '../../agent-v1/server/index.mjs';
import {readStudioConfig} from '../../studio-config.mjs';
import {worksheet} from '../../agent-v1/server/requirements/space/worksheet.mjs';
import {readTrialContract} from '../../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {configureTrialBackend} from '../../agent-v1/server/core/rdl-v2/storage.mjs';
const [run='local',mode='verify']=process.argv.slice(2);
assert.match(run,/^\w+$/);assert.ok(['verify','studio'].includes(mode));
const root=resolve(import.meta.dirname,'../../..'),ev=join(root,'proposal/evidence/2026-12-20-rdl-v2');
const read=p=>readFileSync(p,'utf8');const load=p=>JSON.parse(read(p));
const hash=x=>createHash('sha256').update(x).digest('hex');
const cases=read(join(import.meta.dirname,'cases.json')),suite=JSON.parse(cases);
const dataRoot=join(root,'tmp/rdl-v2',run);mkdirSync(dataRoot);
const results=[];const save=(p,obj)=>writeFileSync(join(ev,p+'.json'),JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
const config=readStudioConfig({root:join(root,'code'),env:{AISEP_STUDIO_INTAKE:'unified'}});
let current;
const wrapper={defaultSelection:{provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:'high'},async chat(messages){
 current.calls++;assert.equal(current.calls,1,'No extra model request during replay');
 current.samePrompt=hash(JSON.stringify(messages))===current.original.promptHash;
 return {content:read(join(ev,'responses',current.file+'.json'))};
}};
const app=await startServer({...config.options,dataRoot,port:0,modelClient:wrapper,enableTitleGeneration:false,newTrialBackend:'legacy'});
async function req(url,body){
 const r=await fetch(app.baseUrl+url,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
 const json=await r.json();assert.equal(r.status,200,json.error?.code??json.error??String(r.status));return json;
}
async function verify(item,arm){
 const file=`a-${arm}-${item.id}`,original=load(join(ev,file+'.json'));
 assert.equal(original.suite,hash(cases));assert.equal(original.request,hash(item.text));
 const result={file,originalStatus:original.status,checks:[],calls:0,live:0};results.push(result);
 if(original.status!=='prototype')result.recoveredOutput=true;
 current={file,original,calls:0};
 const {project}=await req('/api/projects',{title:JSON.parse(read(join(ev,'responses',file+'.json'))).rules?.title??item.id});
 const base='/api/projects/'+project.id+'/requirement-space',dir=app.store.projectDir(project.id);
 if(arm==='V2')configureTrialBackend(dir,'rdl-v2');
 const {turn}=await req(base+'/conversation',{intent:'requirements',quickPrototype:true,text:item.text,requestId:'baseline.start'});
 result.project=project.id;result.samePrompt=current.samePrompt;assert.equal(turn.status,'prototype');
 const ir=readTrialContract(dir);if(arm==='V2'){assert.equal(ir.version,'rdl/2');result.spec=ir.spec;result.acceptance=ir.A.length;if(mode==='verify')save(run+'-ir-'+item.id,ir);}
 else assert.equal(ir,null);
 let v=await req(base+'/trials');result.peerCheck=v.contract?.peerCheck;const table=()=>v.linkedRecords.tables[0],rows=()=>table().rows;
 const send=async fields=>{v=await req(base+'/trials',{requestId:randomUUID(),expectedRevision:v.revision,version:v.version,...fields});};
 const role=async (name,participant=1)=>{const roleId=v.roles.find(r=>r.name===name)?.id;assert.ok(roleId);await send({kind:'role',roleId,...(v.participants?{participant}:{})});assert.equal(v.roleId,roleId);};
 const execute=async (n,args,expect='allowed')=>{
  const c=v.commands[n],prev=v.worldHash;assert.equal(c.inputs.length,args.length);
  const input=Object.fromEntries(c.inputs.map((f,i)=>[f.id,args[i]]));
  await send({kind:'command',actionId:c.id,input});assert.equal(v.last?.status,expect,c.name+' '+JSON.stringify(v.last?.reasonCodes));
  if(expect==='denied')assert.equal(prev,v.worldHash);else {assert.notEqual(prev,v.worldHash);if(arm==='V2')assert.equal(v.last.execution,'direct');}
 };
 const check=async (index,action)=>{const c={expect:item.checks[index],passed:false};result.checks.push(c);await action();c.passed=true;};
 const refresh=async()=>{const before=v.worldHash;v=await req(base+'/trials');assert.equal(v.worldHash,before);};
 if(mode==='studio'){
  result.status='ready';result.calls=current.calls;
  if(item.id==='kiln'){
   await role('学员',2);await execute(0,[randomUUID(),'白瓷碟',36]);await role('学员',1);await execute(0,[randomUUID(),'青釉杯',17]);await role('窑主');
  }
  return;
 }
 if(item.id==='kiln'){
  await check(0,async()=>{await role('学员',1);await execute(0,['cup','青釉杯',17]);assert.equal(rows()[0].feeYuan??rows()[0].fee,46);});
  await check(1,async()=>{await role('学员',2);await execute(0,['bowl','白瓷碟',36]);assert.deepEqual(rows().map(r=>r.id),['bowl']);await execute(1,['cup'],'denied');});
  await check(2,async()=>{await role('窑主');assert.equal(rows().length,2);await execute(1,['cup']);await execute(1,['cup'],'denied');
   if(ir){const link=table().links.find(l=>l.actionId===v.commands[1].id);assert.deepEqual(link?.capability?.allowed,['bowl']);}});
  await check(3,async()=>{await role('学员',2);assert.deepEqual(rows().map(r=>r.id).sort(),['bowl','cup']);assert.equal(rows().find(r=>r.id==='cup').workName,'青釉杯');});
  await check(4,async()=>{await execute(0,['neg','未成形',-2],'denied');await execute(0,['zero','未成形',0],'denied');await refresh();assert.equal(rows().length,2);});
 }else if(item.id==='cues'){
  await check(0,()=>execute(0,['a','第一场',9]));await check(1,()=>execute(0,['b','第一场',9],'denied'));
  await check(2,()=>execute(0,['c','第二场',9]));await check(3,async()=>{await execute(0,['d','第三场',-1],'denied');assert.equal(rows().length,2);});
 }else if(item.id==='seed'){
  await check(0,async()=>{await execute(0,['mi','薄荷',5]);assert.equal(rows()[0].remainingBags,5);});
  await check(1,async()=>{await execute(1,['mi',4]);assert.equal(rows()[0].remainingBags,1);});
  await check(2,async()=>{await execute(1,['mi',2],'denied');assert.equal(rows()[0].remainingBags,1);});
  await check(3,async()=>{await execute(1,['mi',1]);await refresh();assert.equal(rows()[0].remainingBags,0);});
 }else if(item.id==='subtitle'){
  await check(0,async()=>{await role('录入员');await execute(0,['s','片头','初雪']);});await check(1,()=>execute(1,['s'],'denied'));
  await check(2,async()=>{await role('校对员');assert.equal(rows()[0].originalText??rows()[0].f2,'初雪');await execute(1,['s']);assert.equal(rows()[0].status??rows()[0].flag1,ir?'已校对':true);});
  await check(3,()=>execute(1,['s'],'denied'));
 }else if(item.id==='loom'&&arm==='B2'){
  const totals=()=>worksheet(v.surface.plan,v.surface.rows).entries.map(e=>Number(e.text.total));
  const simulate=(id,widths,expect)=>execute(0,[id,'梅花',20700,widths*1000,8000],expect);
  await check(0,async()=>{await simulate('f',2);assert.deepEqual(totals(),[19]);});
  await check(1,()=>simulate('g',-1,'denied'));
  await check(2,async()=>{await simulate('h',3);await refresh();assert.deepEqual(totals().sort(),[19,27]);});
 }else if(item.id==='loom'){
  await check(0,async()=>{await execute(0,['f','梅花',2,8]);assert.equal(rows()[0].totalMeters,19);});
  await check(1,()=>execute(0,['g','牡丹',-1,8],'denied'));await check(2,async()=>{await execute(0,['h','梅花',3,8]);await refresh();assert.deepEqual(rows().map(r=>r.totalMeters).sort(),[19,27]);});
 }
 assert.equal(item.checks.length,result.checks.length);assert.equal(current.calls,1);result.calls=current.calls;result.status='passed';
}
try{for(const arm of mode==='studio'?['V2']:['B2','V2'])for(const item of suite){
 try{await verify(item,arm);}catch(e){const r=results.at(-1);r.status='failed';r.error=e.message.slice(0,500);process.exitCode=1;}
 const r=results.at(-1);console.log(r.file,r.status,r.samePrompt,r.checks.length,r.error??'');
}}finally{await app.close();save(run,{mode,source:'recorded model outputs, new isolated Studio projects, no model calls or approvals',suite:hash(cases),results});}

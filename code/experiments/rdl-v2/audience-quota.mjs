// Independent, pre-written expectations. Only the field bindings depend on the returned declaration.
import assert from 'node:assert/strict';
import {cpSync,readFileSync,writeFileSync,mkdtempSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {startServer} from '../../agent-v1/server/index.mjs';
import {readStudioConfig} from '../../studio-config.mjs';
const root=resolve(import.meta.dirname,'../../..'),ev=join(root,'proposal/evidence/2026-12-20-audience');
const load=name=>JSON.parse(readFileSync(join(ev,name+'.json'),'utf8'));
const [run,source='cold']=process.argv.slice(2);for(const p of [run,source])assert.match(p,/^\w+$/);
const {pid}=load(source+'-quota'),{checks,input}=load('holdout');
const dataRoot=mkdtempSync(join(root,'tmp/audience/holdout-'));
cpSync(join(root,'tmp/audience',source+'-quota','projects',pid),join(dataRoot,'projects',pid),{recursive:true});
const record={source:source+'-quota.json',input,approvals:0,calls:0,checks:[],steps:[]};
const app=await startServer({...readStudioConfig({root:join(root,'code')}).options,dataRoot,port:0,enableTitleGeneration:false,modelClient:{async chat(){record.calls++;throw Error('Unexpected model request');}}});
const request=async body=>{const r=await fetch(app.baseUrl+'/api/projects/'+pid+'/requirement-space/trials',body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});const t=await r.json();assert.equal(r.status,200,t.error?.code??t.error);assert.equal(t.contract.version,'rdl/2');return t;};
let t;
const rows=i=>t.linkedRecords.tables[i].rows;
const balance=()=>Object.fromEntries(rows(0).map(r=>[r.name,r.remaining]));
const act=async (n,args,expected='allowed')=>{
 const op=t.commands[n],hash=t.worldHash;
 const input=Object.fromEntries(op.inputs.map(f=>[f.id,args[f.id.split('.').at(-1)]??(f.managed&&f.id.endsWith('.id')?randomUUID():undefined)]));
 assert.ok(!Object.values(input).includes(undefined),JSON.stringify(op.inputs));
 t=await request({kind:'command',requestId:randomUUID(),actionId:op.id,version:t.version,expectedRevision:t.revision,input});
 record.steps.push({reason:t.last.reasonCodes,action:op.name,args,status:t.last.status,hashUnchanged:hash===t.worldHash,remaining:balance(),registrations:rows(1).length});
 assert.equal(t.last.status,expected);assert.equal(hash===t.worldHash,expected==='denied');
};
const check=async fn=>{const row={expect:checks[record.checks.length],passed:false};record.checks.push(row);await fn();row.passed=true;};
try{
 t=await request();assert.equal(rows(0).length,0);assert.equal(rows(1).length,0);
 await check(async()=>{await act(0,{name:'甲',capacity:8});await act(0,{name:'乙',capacity:6});assert.deepEqual(balance(),{甲:8,乙:6});});
 const id=name=>rows(0).find(r=>r.name===name).id;
 const register=(name,group,headcount,expect)=>act(1,{activityId:id(name),group,headcount},expect);
 await check(async()=>{await register('甲','一组',3);assert.deepEqual(balance(),{甲:5,乙:6});assert.equal(rows(1)[0].activity,id('甲'));});
 await check(async()=>{await register('甲','二组',6,'denied');assert.deepEqual(balance(),{甲:5,乙:6});assert.equal(rows(1).length,1);});
 await check(async()=>{await register('甲','二组',5);const prev=t.worldHash;t=await request();assert.equal(t.worldHash,prev);assert.deepEqual(balance(),{甲:0,乙:6});assert.deepEqual(rows(1).map(r=>r.headcount).sort(),[3,5]);});
 await check(async()=>{await register('乙','三组',0,'denied');assert.deepEqual(balance(),{甲:0,乙:6});assert.equal(rows(1).length,2);});
 assert.equal(record.calls,0);assert.equal(record.checks.length,checks.length);record.status='passed';
}catch(e){record.error=e.message;record.status='failed';throw e;}
finally{await app.close();writeFileSync(join(ev,run+'.json'),JSON.stringify(record,null,2)+'\n',{flag:'wx'});console.log(record.status,record.checks.length);}



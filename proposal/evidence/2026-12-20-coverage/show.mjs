// The app opens a copy of the original DeepSeek project with its actual turn
// timings. Deliberately different replies live in other, clearly named copies.
import {load,save,temp} from './common.mjs';
import {join} from 'node:path';import {mkdirSync,cpSync} from 'node:fs';import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {refreshBusinessEvidence} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
const [tag='show',http='final-http']=process.argv.slice(2),dataRoot=join(temp,tag);mkdirSync(dataRoot);
const original=load('fresh'),cases=load(http).projects;
const projects=[{title:'花圃配货 · 实发',pid:original.pid},...cases.slice(1)];
for(const {pid} of projects){const base=pid===original.pid?join(temp,'trials','fresh'):join(temp,http);
 cpSync(join(base,'projects',pid),join(dataRoot,'projects',pid),{recursive:true,errorOnExist:true,force:false});}
let calls=0;const modelClient={defaultSelection:{},async chat(){calls++;throw Error('unexpected model request')}};
const app=await startServer({port:0,dataRoot,env:{},loadEnv:false,modelClient,engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},unifiedIntake:true});
try{
 for(const [i,p] of projects.entries()){
  const {pid,title}=p;app.store.updateProject(pid,project=>({...project,title}));
  const endpoint=app.baseUrl+'/api/projects/'+pid+'/requirement-space/trials';
  const req=async body=>{const r=await fetch(endpoint,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});assert(r.ok);return r.json()};
  let t=await req();const before=t.worldHash;p.before=t.businessCheck?.status;assert.equal(t.revision,0);
  if(i===0){refreshBusinessEvidence(app.store.projectDir(pid));t=await req();assert.equal(t.worldHash,before);assert.equal(t.working.hash,load('fresh-trial').working.hash);}
  p.status=t.businessCheck.status;p.key=t.businessCheck.subjectKey;p.working=t.working.hash;assert.equal(p.status,cases[i].trial.report.status);assert.equal(t.flowCheck.status,'passed');
  const submit=async (op,inputs)=>{const prefix='rules.'+op;t=await req({kind:'command',version:t.version,expectedRevision:t.revision,requestId:'fixture.'+randomUUID(),actionId:'action.'+prefix,input:Object.fromEntries(Object.entries(inputs).map(([k,v])=>[prefix+'.'+k,v]))});assert.equal(t.last?.status,'allowed')};
  if(i<4){for(const n of [301,302,303]){
    const id=randomUUID();await submit('create',{id,orderNo:'HP-'+n});if(n!==303)await submit('ready',{orderId:id});
    if(n===301)await submit('deliver',{orderId:id,actualQty:4});
   }}
  t=await req();p.rows=t.linkedRecords.tables[0].rows;p.revision=t.revision;p.world=t.worldHash;assert.equal(t.businessCheck.subjectKey,p.key);
  if(i<4){assert.equal(p.rows.length,3);assert.equal(p.rows.find(x=>x.orderNo==='HP-301').amount,12);assert.equal(p.rows.find(x=>x.orderNo==='HP-302').status,'备好');assert.equal(p.rows.find(x=>x.orderNo==='HP-303').status,'待配');}
  console.log(title,pid,p.before,p.status,p.revision);
 }
 assert.equal(calls,0);save(tag,{http,projects,original:'fresh',adopted:false,modelCalls:calls});
}finally{await app.close()}

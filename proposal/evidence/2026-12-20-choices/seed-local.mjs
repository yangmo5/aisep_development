// Prepare genuine copies for Studio, not a static showcase. Only synthetic
// projects created by this project's test runners can enter this directory.
import {load,save,temp} from './common.mjs';import {verify} from './verify.mjs';
import {join} from 'node:path';import {mkdirSync,cpSync} from 'node:fs';import assert from 'node:assert/strict';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {refreshBusinessEvidence} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {projectUnderstanding} from '../../../code/agent-v1/ui/studio/trial-guide.js';
const [tag,source,snapshot]=process.argv.slice(2);for(const x of [tag,source,snapshot])assert.match(x,/^[\w-]+$/);
const cases=load(source).items;const out={tag,source,revision:verify(snapshot),modelCalls:0,adopted:false,projects:[]};const root=join(temp,tag);mkdirSync(root);save(tag,out);
for(const {project,title,commands} of cases){
 assert.match(project,/^[\w-]+$/);const r=load(project);const {pid}=r;assert.equal(r.approved,false);assert.equal(r.turns.at(-1)?.status,'prototype');assert.match(pid,/^p_\w+$/);
 cpSync(join(temp,'trials',project,'projects',pid),join(root,'projects',pid),{recursive:true,errorOnExist:true,force:false});
 out.projects.push({project,title,pid,commands,live:r.liveCalls>0,originalRevision:r.revision,turns:r.turns.map(t=>t.status),checks:[]});
}
const start=()=>startServer({port:0,dataRoot:root,env:{},loadEnv:false,modelClient:{defaultSelection:{},async chat(){out.modelCalls++;throw Error('No model for preparing trial copies')}},engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},unifiedIntake:true});
let app=await start();
try{
 for(const p of out.projects){
  const {pid,title}=p;app.store.updateProject(pid,x=>({...x,title}));const dir=app.store.projectDir(pid);
  const endpoint=app.baseUrl+'/api/projects/'+pid+'/requirement-space/trials';
  const request=async body=>{const res=await fetch(endpoint,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const t=await res.json();assert(res.ok,res.status+' '+JSON.stringify(t).slice(0,210));return t};
  let t=await request();const initial=t.worldHash;p.working=t.working.hash;p.before=t.businessCheck?.status??null;assert.equal(t.revision,0);
  refreshBusinessEvidence(dir);t=await request();assert.equal(t.working.hash,p.working);assert.equal(t.worldHash,initial);
  p.flow=t.flowCheck?.status;p.business=t.businessCheck?.status??null;p.guide=projectUnderstanding(t,t.working,{locale:'zh-CN'});
  for(const [i,[op,args,number]] of p.commands.entries()){
   const maybe={version:t.version,expectedRevision:t.revision,requestId:`trial.seed.${i+1}`};let body;
   if(op==='as'){body={kind:'role',roleId:args,...(t.participants?.length?{participant:number??1}:{})}}
   else {const cmd=t.commands.find(c=>c.id===op);assert(cmd,op);const input={};for(const [k,v]of Object.entries(args)){
    const f=cmd.inputs.filter(f=>f.id===k||f.id.split('.').at(-1)===k);assert.equal(f.length,1,op+' '+k);input[f[0].id]=v;
   }body={kind:'command',actionId:cmd.id,input}}
   const before=t.worldHash;t=await request({...maybe,...body});if(op==='as')assert.equal(t.roleId,args);else{assert.equal(t.last?.status,'allowed',JSON.stringify(t.last));assert.notEqual(t.worldHash,before)}
   p.checks.push({op,world:t.worldHash,as:t.roleId,who:t.participant,revision:t.revision});assert.equal(t.working.hash,p.working);
  }
  const again=await request();p.world=again.worldHash;p.revision=again.revision;assert.equal(again.worldHash,t.worldHash);p.rows=again.linkedRecords?.tables?.map(tab=>tab.rows?.length);console.log(p.title,p.pid,p.business,p.revision,p.rows);
 }
 await app.close();app=await start();
 for(const p of out.projects){const t=await (await fetch(`${app.baseUrl}/api/projects/${p.pid}/requirement-space/trials`)).json();assert.equal(t.worldHash,p.world);assert.equal(t.working.hash,p.working);assert.equal(t.businessCheck?.status??null,p.business);p.restart=true;}
 assert.equal(out.modelCalls,0);out.ok=true;
}finally{await app.close();save(tag,out,'w')}

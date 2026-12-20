// Test only. Uses public trial HTTP operations with synthetic projects in separate directories.
import {load,save,temp} from './common.mjs';
import {cpSync,existsSync,mkdirSync} from 'node:fs';import {join} from 'node:path';import assert from 'node:assert/strict';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
export async function isolated(tag,source,run){
 for(const n of [tag,source])assert.match(n,/^[\w-]+$/);const prior=load(source),pid=prior.pid;assert.match(pid,/^p_\w+$/);
 const dataRoot=join(temp,'checks',tag);assert(!existsSync(dataRoot));mkdirSync(dataRoot,{recursive:true});cpSync(join(temp,'trials',source,'projects',pid),join(dataRoot,'projects',pid),{recursive:true});
 const report={tag,source,pid,revision:prior.revision,started:new Date().toISOString(),calls:0,approved:false,steps:[]};save(tag,report);const flush=()=>save(tag,report,'w');
 const start=()=>startServer({dataRoot,port:0,env:{},loadEnv:false,modelClient:{defaultSelection:{},async chat(){report.calls++;throw Error('No model for trials')}},engine:'v2',enableTitleGeneration:false,canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},unifiedIntake:true});
 let app=await start(),seq=0,trial;const base='/api/projects/'+pid+'/requirement-space';
 async function req(path,body){const r=await fetch(app.baseUrl+base+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});const j=await r.json();assert(r.ok,r.status+' '+JSON.stringify(j).slice(0,240));return j}
 const read=async()=>trial=await req('/trials');const update=async body=>trial=await req('/trials',{version:trial.version,requestId:'http.'+(++seq),expectedRevision:trial.revision,...body});
 const restart=async()=>{await app.close();app=await start();return read()};
 try{await read();await run({report,flush,req,read,current:()=>trial,update,restart});assert.equal(report.calls,0);report.ok=true;}
 catch(e){report.error=e.message.slice(0,350);report.ok=false;throw e}finally{report.finished=new Date().toISOString();flush();await app.close();console.log(tag,report.ok,report.steps.length,'HTTP steps, models:',report.calls);}
}

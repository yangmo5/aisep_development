import fs from 'node:fs';
import path from 'node:path';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {pathToFileURL} from 'node:url';
import {DEVELOPMENT_PROMPT} from '../../../code/experiments/tier0-oneagent-vs-dsh-2026-12-12/a-group.mjs';
import {measuredAdapter,code,dir,read} from './meter.mjs';
const [source,run,flag,snapshot]=process.argv.slice(2),origin=read(source),release=snapshot??origin.release;
if(flag!=='--live'||!/^[a-zA-Z0-9-]+$/.test(release)||!/^[a-zA-Z0-9-]+$/.test(run)||fs.existsSync(path.join(dir,run+'.json')))throw Error('Provide a unique live run and frozen release');
const {startServer}=await import(pathToFileURL(path.join(code,'../tmp/cross-'+release+'/code/agent-v1/server/index.mjs')).href);
if(!origin.ok || !origin.simulated||!/^cross-[a-zA-Z0-9-]+$/.test(origin.dataDir))throw Error('Only isolated releases');
const dataDir=path.join(code,'data',origin.dataDir);
const {config,adapter,stats,env,controller}=measuredAdapter(run,{cap:70,tokens:950000,wall:2400000});
const {options}=readStudioConfig({overrides:{dataDir,port:0},env});
const server=await startServer({...options,env,harnessConfig:config,harnessAdapter:adapter,loadEnv:false,enableTitleGeneration:false,modelClient:{defaultSelection:{},async chat(){throw Error('Only budgeted Harness calls allowed');}}});
const base=server.baseUrl+'/api/projects/'+origin.id;
const meta={source,run,project:origin.id,dataDir:origin.dataDir,approval:"simulated review in isolated copy",release,reviewedWith:origin.release,stats,started:Date.now()};
function save(){fs.writeFileSync(path.join(dir,run+'.json'),JSON.stringify(meta,null,2)+'\n');}
const http=async(route,body)=>{const r=await fetch(base+route,body?{method:'POST',headers:{connection:'close','content-type':'application/json'},body:JSON.stringify(body)}:{headers:{connection:'close'}});const data=await r.json();if(!r.ok)throw Error(`HTTP ${r.status} ${data.error??''} ${data.message?.slice(0,160)??''}`);return data;};
try{
 const life=await http('/lifecycle'),inputHash=life.development?.inputHash;
 meta.preflight={inputHash,current:life.development?.current,start:life.permittedActions?.start,active:life.execution?.activeRun?.id,busy:life.execution?.busy};
 if(process.argv.includes('--inspect')){console.log(JSON.stringify(meta.preflight).slice(0,1600));throw Error('Inspection only');}
 if(inputHash!==origin.developmentInputHash || !life.development?.current || !inputHash || life.execution?.activeRun || !life.permittedActions?.start)throw Error('Adopted development input not current');
 const start=await http('/messages',{text:`${DEVELOPMENT_PROMPT}\nDevelopment input: ${inputHash}`,expectedDevelopmentInputHash:inputHash});
 meta.runId=start.runId;meta.inputHash=inputHash;save();console.log(run,'started',meta.runId);
 let last;
 while(Date.now()-meta.started<2440000){
  await new Promise(r=>setTimeout(r,2000));
  const active=server.store.readRun(origin.id,meta.runId);
  if(last!==active?.status){last=active?.status;console.log('status',last);}
  meta.status=last;meta.elapsedMs=Date.now()-meta.started;save();
  if((active?.id??active?.runId)===meta.runId && ['completed','stopped','cancelled','failed','interrupted','blocked','aborted','error'].includes(last))break;
 }
 if(meta.status!=='completed'){controller.abort();process.exitCode=1;}
 const receipt=path.join(dataDir,'projects',origin.id,'runs',meta.runId,'harness','attempt-1','attempt.json');
 if(fs.existsSync(receipt)){
  const {applicationCertified,published,revision,status}=JSON.parse(fs.readFileSync(receipt));meta.receipt={applicationCertified,published,revision,status};
 }
}catch(e){meta.error=e.code??e.message.slice(0,220);console.log('Engineering failure',meta.error);process.exitCode=1;}
finally{meta.elapsedMs=Date.now()-meta.started;save();await server.close();console.log(JSON.stringify(meta));}

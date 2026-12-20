import fs from 'node:fs';
import path from 'node:path';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {DEVELOPMENT_PROMPT} from '../../../code/experiments/tier0-oneagent-vs-dsh-2026-12-12/a-group.mjs';
import {measuredAdapter,code,dir,read} from './meter.mjs';
const [source,run]=process.argv.slice(2),origin=read('release-'+source);
if(!origin.ok || !/^overnight-release-[a-zA-Z0-9]+$/.test(origin.dataDir))throw Error('Only isolated releases');
const dataDir=path.join(code,'data',origin.dataDir);
const {config,adapter,stats,env,controller}=measuredAdapter(run,{cap:6,tokens:52000,wall:780000});
const {options}=readStudioConfig({overrides:{dataDir,port:0},env});
const server=await startServer({...options,env,harnessConfig:config,harnessAdapter:adapter,loadEnv:false,enableTitleGeneration:false,modelClient:{defaultSelection:{},async chat(){throw Error('Only budgeted Harness calls allowed');}}});
const base=server.baseUrl+'/api/projects/'+origin.id;
const meta={source,run,project:origin.id,dataDir:origin.dataDir,approval:origin.approval,stats,started:Date.now()};
function save(){fs.writeFileSync(path.join(dir,run+'.json'),JSON.stringify(meta,null,2)+'\n');}
const http=async(route,body)=>{const r=await fetch(base+route,body?{method:'POST',headers:{connection:'close','content-type':'application/json'},body:JSON.stringify(body)}:{headers:{connection:'close'}});const data=await r.json();if(!r.ok)throw Error(`HTTP ${r.status} ${data.error??''} ${data.message?.slice(0,160)??''}`);return data;};
try{
 const life=await http('/lifecycle'),inputHash=life.development?.inputHash;
 if(!life.development?.current || !inputHash || life.execution?.activeRun || !life.permittedActions?.start)throw Error('Adopted development input not current');
 const start=await http('/messages',{text:`${DEVELOPMENT_PROMPT}\nDevelopment input: ${inputHash}`,expectedDevelopmentInputHash:inputHash});
 meta.runId=start.runId;meta.inputHash=inputHash;save();console.log(run,'started',meta.runId);
 let last;
 while(Date.now()-meta.started<840000){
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

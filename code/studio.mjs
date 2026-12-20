import {parseArgs} from 'node:util';
import {readStudioConfig} from './studio-config.mjs';

// A repeated launch may reuse this Studio only if it serves the same data and workflow.
async function existingStudio({port,host,studioInstanceId}) {
  if(!port)return null;
  const url=`http://${host}:${port}`;
  try {
    const response=await fetch(`${url}/api/health`,{redirect:'error',signal:AbortSignal.timeout(2000)});
    const health=response.ok && await response.json();
    if(health?.ok===true && health.studioInstanceId===studioInstanceId)return url;
  } catch(error) {
    if(error.cause?.code==='ECONNREFUSED')return null;
  }
  throw new Error(`Port ${port} is busy or runs a different configuration. Choose another port or stop that instance first.`);
}

async function main() {
  const {values}=parseArgs({options:{port:{type:'string'},'data-dir':{type:'string'},workflow:{type:'string'},
    'check-config':{type:'boolean'},reuse:{type:'boolean'}}});
  const {options,summary}=readStudioConfig({overrides:{...values,dataDir:values['data-dir']}});
  if(values['check-config']) {
    console.log(JSON.stringify(summary,null,2));
    return;
  }
  if(values.reuse) {
    const existing=await existingStudio(options);
    if(existing){console.log(`AISEP Studio ${existing} · already running`);return;}
  }
  const {startServer}=await import('./agent-v1/server/index.mjs');
  const app=await startServer(options);
  console.log(`AISEP Studio ${app.baseUrl} · requirements workflow ${summary.workflow} · narrative gate ${summary.narrativeGate}`);
  console.log(`Studio project store ${app.dataRoot} · model configured ${app.modelConfigured}`);
  if(!app.modelConfigured)console.log('To enable live generation, configure a provider in code/.env or Model settings.');
  const shutdown=async()=>{
    process.off('SIGINT',shutdown);
    process.off('SIGTERM',shutdown);
    await app.close();
  };
  process.on('SIGINT',shutdown);
  process.on('SIGTERM',shutdown);
}

main().catch(error=>{console.error(`Studio startup failed. ${error.message}`);process.exitCode=1;});

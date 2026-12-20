import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {code,dir,read} from './meter.mjs';
import {locateAisepApp} from '../../../code/experiments/tier0-oneagent-vs-dsh-2026-12-12/a-group.mjs';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
const run=process.argv[2],meta=read(run);
assert.equal(meta.status,'completed');assert.equal(meta.receipt.published,true);assert.equal(meta.receipt.applicationCertified,true);assert.match(meta.dataDir,/^overnight-release-[A-Za-z0-9]+$/);
const dataDir=path.join(code,'data',meta.dataDir);
const result={run,modelCalls:0,started:Date.now(),humanAcceptance:false};
const {options}=readStudioConfig({overrides:{dataDir,port:0},env:{}});
const server=await startServer({...options,loadEnv:false,enableTitleGeneration:false,modelClient:{defaultSelection:{},async chat(){result.modelCalls++;throw Error('No model');}}});
const base=server.baseUrl+'/api/projects/'+meta.project;
const http=async(route,body)=>{const r=await fetch(base+route,{method:body?'POST':'GET',headers:{connection:'close','content-type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();if(!r.ok)throw Error(`HTTP ${r.status} ${data.error??''} ${data.message?.slice(0,160)??''}`);return data;};
try{
 let current=await http('/deployment');result.before=current.status;console.log(run,current.status);
 if(current.status!=='ready'){
  const checks=await http('/hard-checks',{});assert.ok(checks.ok);current=await http('/deployment');
 }
 const preview=(await http('/lifecycle')).preview??{};
 const deployment=await http('/deployment',{expectedInputHash:current.inputHash??meta.inputHash,expectedRevision:current.revision??preview.revision,expectedBuildHash:current.buildHash??preview.buildHash});
 const {status,revision,buildHash,inputHash,url}=deployment;Object.assign(result,{status,revision,buildHash,inputHash});console.log(status,revision);
 assert.equal(status,'running');assert.equal(revision,meta.receipt.revision);
 const connected=await locateAisepApp({projectDir:server.store.projectDir(meta.project),deployment,recorder:{record(){}}});
 assert.ok(connected.dbPath,'Deployment database was not located');
 const verify=spawn(process.execPath,[path.join(dir,'formal-browser.mjs'),run],{env:{...process.env,CHECK_DEPLOYMENT:'1',DEPLOYED_URL:url,DEPLOYED_DB_PATH:connected.dataDirectory},windowsHide:true,stdio:'inherit'});
 const [statusCode]=await once(verify,'exit');assert.equal(statusCode,0);result.browser=read('app-'+run).ok;result.after=(await http('/deployment')).status;assert.equal(result.after,'running');
}catch(e){result.error=e.message.slice(0,280);console.log(result.error);process.exitCode=1;}
finally{await server.close();result.elapsedMs=Date.now()-result.started;fs.writeFileSync(path.join(dir,'deployment-'+run+'.json'),JSON.stringify(result,null,2)+'\n');}

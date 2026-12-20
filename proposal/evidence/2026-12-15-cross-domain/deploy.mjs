import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {code,dir,read} from './meter.mjs';
import {locateAisepApp} from '../../../code/experiments/tier0-oneagent-vs-dsh-2026-12-12/a-group.mjs';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {pathToFileURL} from 'node:url';
const run=process.argv[2],meta=read(run),tag=process.argv[3]??run;
assert.match(tag,/^[A-Za-z0-9-]+$/);assert.ok(!fs.existsSync(path.join(dir,'deployment-'+tag+'.json')));
const {startServer}=await import(pathToFileURL(path.join(code,'../tmp/cross-'+(process.argv[6]??meta.release)+'/code/agent-v1/server/index.mjs')).href);
assert.equal(meta.status,'completed');assert.equal(meta.receipt.published,true);assert.equal(meta.receipt.applicationCertified,true);assert.match(meta.dataDir,/^cross-[A-Za-z0-9-]+$/);
const dataDir=path.join(code,'data',meta.dataDir);
const result={run,serverVersion:process.argv[6]??meta.release,modelCalls:0,started:Date.now(),humanAcceptance:false};
const {options}=readStudioConfig({overrides:{dataDir,port:0},env:{}});
const server=await startServer({...options,loadEnv:false,enableTitleGeneration:false,modelClient:{defaultSelection:{},async chat(){result.modelCalls++;throw Error('No model');}}});
const base=server.baseUrl+'/api/projects/'+meta.project;
const http=async(route,body)=>{const r=await fetch(base+route,{method:body?'POST':'GET',headers:{connection:'close','content-type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();if(!r.ok)throw Error(`HTTP ${r.status} ${data.error??''} ${data.message?.slice(0,160)??''}`);return data;};
try{
 let current=await http('/deployment');result.before=current.status;console.log(run,current.status);
 if(!['ready','stopped'].includes(current.status)){
  const checks=await http('/hard-checks',{});assert.ok(checks.ok);current=await http('/deployment');
 }
 const preview=(await http('/lifecycle')).preview??{};
 const deployment=await http('/deployment',{expectedInputHash:current.inputHash??meta.inputHash,expectedRevision:current.revision??preview.revision,expectedBuildHash:current.buildHash??preview.buildHash});
 const {status,revision,buildHash,inputHash,url}=deployment;Object.assign(result,{status,revision,buildHash,inputHash});console.log(status,revision);
 assert.equal(status,'running');assert.equal(revision,meta.receipt.revision);
 const connected=await locateAisepApp({projectDir:server.store.projectDir(meta.project),deployment,recorder:{record(){}}});
 const projectRoot=server.store.projectDir(meta.project),init=path.join(projectRoot,'deployment-application-initializations');
 const state=JSON.parse(fs.readFileSync(path.join(projectRoot,'deployment-application-state.json')));
 const records=fs.readdirSync(init).filter(x=>x.endsWith('.json')).map(x=>JSON.parse(fs.readFileSync(path.join(init,x)))).filter(x=>x.packageKey===state.packageKey&&x.identity?.revision===revision);
 assert.equal(records.length,1);const [record]=records;assert.equal(record.identity.buildHash,buildHash);
 if(record.continuation){
   const earlier=fs.readdirSync(dir).filter(name=>/^deployment-.*\.json$/.test(name)).map(name=>read(name.slice(0,-5))).filter(d=>d.browser&&d.revision==='rev_001'&&d.after==='running'&&d.run&&fs.existsSync(path.join(dir,d.run+'.json'))).filter(d=>{const receipt=read(d.run);return receipt.project===meta.project&&receipt.dataDir===meta.dataDir&&receipt.receipt.revision===d.revision&&receipt.inputHash===d.inputHash;});
   assert.ok(earlier.length,'Prior deployment of this exact project must be verified');assert.equal(new Set(earlier.map(d=>d.dataDirectory)).size,1);
   const prior=earlier.sort((a,b)=>b.started-a.started)[0];result.originalDeployment=prior.run;
   assert.equal(path.relative(projectRoot,record.dataDirectory),prior.dataDirectory);result.continuedFrom=prior.revision;
   connected.dataDirectory=record.dataDirectory;connected.dbPath=path.join(record.dataDirectory,'application.sqlite');
 }
 assert.equal(connected.dataDirectory,record.dataDirectory);
 assert.ok(connected.dbPath&&fs.existsSync(connected.dbPath),'Deployment database was not located');
 result.dataDirectory=path.relative(server.store.projectDir(meta.project),connected.dataDirectory);
 const verify=spawn(process.execPath,[path.join(dir,'formal-browser.mjs'),run,tag,...process.argv.slice(4)],{env:{...process.env,CHECK_DEPLOYMENT:'1',DEPLOYED_URL:url,DEPLOYED_DB_PATH:connected.dataDirectory},windowsHide:true,stdio:'inherit'});
 const [statusCode]=await once(verify,'exit');assert.equal(statusCode,0);result.browser=read('app-'+tag).ok;result.after=(await http('/deployment')).status;assert.equal(result.after,'running');
}catch(e){result.error=e.message.slice(0,280);console.log(result.error);process.exitCode=1;}
finally{await server.close();result.elapsedMs=Date.now()-result.started;fs.writeFileSync(path.join(dir,'deployment-'+tag+'.json'),JSON.stringify(result,null,2)+'\n');}



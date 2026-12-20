// Run from the repository root with Node and the existing Playwright/Chrome installation.
// All browser writes are restricted to a freshly cloned temporary project store.
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {spawn} from 'node:child_process';import {fileURLToPath} from 'node:url';
const base=process.cwd(),dir=path.dirname(fileURLToPath(import.meta.url));
const tmp=fs.realpathSync(os.tmpdir()),scratch=fs.mkdtempSync(path.join(tmp,'aisep-role-view-'));
const projects=path.join(scratch,'projects'),source=path.join(base,'code/data/studio-roles-1216/projects');
let app;
try{
 fs.cpSync(source,projects,{recursive:true});process.chdir(path.join(base,'code'));
 const {options}=readStudioConfig({overrides:{port:'4362',dataDir:scratch}});
 app=await startServer(options);
 if(path.resolve(app.dataRoot)!==scratch||app.baseUrl!=='http://127.0.0.1:4362')throw Error('Expected isolated server');
 const jobs=process.argv.slice(2);for(const job of (jobs.length?jobs:['browser','preview','clinic','stale'])){
  if(!['browser','preview','clinic','stale'].includes(job))throw Error('Unknown browser check');
  const child=spawn(process.execPath,[path.join(dir,job+'.cjs')],{cwd:base,stdio:'inherit',env:{...process.env,ROLE_PORT:'4362',ROLE_ISOLATED:'yes',ROLE_PROJECTS:projects}});
  const status=await new Promise((resolve,reject)=>{child.on('exit',resolve);child.on('error',reject)});if(status!==0)throw Error(job+' did not complete');
 }
}finally{
 await app?.close();process.chdir(base);
 if(fs.realpathSync(scratch)===scratch && path.dirname(scratch)===tmp && path.basename(scratch).startsWith('aisep-role-view-'))fs.rmSync(scratch,{recursive:true,force:true,maxRetries:3});
}

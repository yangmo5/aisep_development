// Restart verified local copies without replacing any trial or application data.
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {file,read,sha,now} from './shared.mjs';
import {revisionBuildHash} from '../../../code/agent-v1/server/engine2/workspace.mjs';
import {readStudioConfig} from '../../../code/studio-config.mjs';
const code=file('../../../code'),home=path.join(code,'data','cross-showcase-apps');
const apps=process.argv.includes('--studio')?[]:read('showcase-apps.json').apps;
const probe=async(url,test)=>{
 try{const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(4000)});if(!res.ok||!(await test(res)))throw Error('端口已被其他程序占用，请检查地址 '+url);return true;}
 catch(e){if(e.cause?.code==='ECONNREFUSED')return false;throw e;}
};
async function serve({run,title,cwd,args,url,check,env}){
 if(await check()){console.log(title,url,'已在运行');return;}
 const log=path.join(home,run+'.log'),fd=fs.openSync(log,'a');
 let child;try{child=spawn(process.execPath,args,{cwd,env,windowsHide:true,detached:true,stdio:['ignore',fd,fd]});}finally{fs.closeSync(fd);}
 let problem;child.on('error',e=>problem=e);child.unref();
 for(let i=0;i<60;i++){
  await delay(250);if(problem)throw problem;if(child.exitCode!=null)break;
  if(await check()){
   fs.writeFileSync(path.join(home,run+'.instance.json'),JSON.stringify({run,pid:child.pid,started:now(),url})+'\n');console.log(title,url,'已启动');return;
  }
 }
 throw Error('未能启动，请检查 '+log);
}
async function launchApp(a){
 const {run,host,port,rev,url}=a;assert.match(run,/^[a-z]+[0-9]+$/);assert.match(host,/^127\.0\.0\.1[1-4]$/);assert.equal(url,`http://${host}:${port}/`);
 const root=path.join(home,run),cwd=path.join(root,'revisions',rev,'application'),state=path.join(root,'state');
 assert.equal(revisionBuildHash(root,rev),a.build);assert.ok(fs.statSync(path.join(state,'application.sqlite')).size>0);
 await serve({...a,cwd,args:['server.mjs','--host',host,'--port',String(port),'--data-dir',state],env:{SystemRoot:process.env.SystemRoot},check:()=>probe(url+'app.js',async res=>sha(Buffer.from(await res.arrayBuffer()))===a.client)});
}
async function launchStudio(){
 const dataDir='data/studio-cross-showcase',port=4346;const {options}=readStudioConfig({overrides:{port,dataDir}});
 const url=`http://127.0.0.1:${port}/`;assert.ok(fs.existsSync(path.join(options.dataRoot,'projects')));
 await serve({run:'studio',title:'AISEP Studio',cwd:code,args:['studio.mjs','--port',String(port),'--data-dir',dataDir],url,check:()=>probe(url+'api/health',async res=>(await res.json()).studioInstanceId===options.studioInstanceId)});
}
const results=await Promise.allSettled([...apps.map(launchApp),...process.argv.includes('--apps')?[]:[launchStudio()]]);
for(const r of results)if(r.status==='rejected'){console.error(r.reason?.message);process.exitCode=1;}

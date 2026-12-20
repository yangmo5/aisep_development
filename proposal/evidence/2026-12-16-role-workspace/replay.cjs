// From repository root. Run with NODE_PATH set to the installed Playwright package.
// One disposable service owns the project copies. No trial data is brought back.
const fs=require('node:fs'),path=require('node:path'),{spawn,spawnSync}=require('node:child_process'),{randomUUID}=require('node:crypto');
const root=process.cwd(),name='studio-check-'+randomUUID(),tmp=path.resolve(root,'code/data',name),port='4360';
const base='http://127.0.0.1:'+port;
(async()=>{
 if(await fetch(base+'/api/health').catch(()=>null))throw Error('Test port already in use');
 fs.cpSync('code/data/studio-roles-1216',tmp,{recursive:true,errorOnExist:true,force:false});
 const service=spawn(process.execPath,['studio.mjs','--port',port,'--data-dir','data/'+name],{cwd:path.resolve(root,'code'),windowsHide:true,stdio:['ignore','pipe','pipe']});
 try{
  let ready=false;for(let i=0;i<90&&!ready;i++){
   if(service.exitCode!==null)throw Error('Isolated Studio did not start');
   await new Promise(resolve=>setTimeout(resolve,500));ready=(await fetch(base+'/api/health').catch(()=>null))?.ok;
  }
  if(!ready)throw Error('Isolated Studio did not respond');
  for(const file of ['role-clinic.cjs','role-multi.cjs','role-lang.cjs']){
   const result=spawnSync(process.execPath,[path.join(__dirname,file)],{env:{...process.env,ROLE_PORT:port,ROLE_ISOLATED:'yes'},windowsHide:true,stdio:'inherit'});
   if(result.status!==0)throw Error('Failed '+file);
  }
 }finally{
  if(service.exitCode===null){const exit=new Promise(r=>service.once('exit',r));service.kill();await exit;}
  if(path.dirname(tmp)===path.resolve(root,'code/data')&&path.basename(tmp)===name)fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
 }
})().catch(e=>{console.error(e);process.exitCode=1});

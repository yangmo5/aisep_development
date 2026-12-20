import fs from 'node:fs';import path from 'node:path';import {spawn} from 'node:child_process';import {once} from 'node:events';import {randomUUID} from 'node:crypto';import {pathToFileURL} from 'node:url';import assert from 'node:assert/strict';
const [source,tag=source,options='both']=process.argv.slice(2);for(const v of [source,tag])assert.match(v,/^[a-z0-9-]+$/);
const here=import.meta.dirname,meta=JSON.parse(fs.readFileSync(path.join(here,source+'-unpack.json')));
const folder=path.resolve('code/data/studio-engineering-1217'+meta.suffix,'downloads',meta.source),dir=path.join(folder,meta.directory),cwd=path.join(dir,'application'),credentials=path.join(folder,'test-accounts-'+source+'.json');
const {DECLARED_ROLES}=await import(pathToFileURL(path.join(cwd,'lib/auth.mjs')));
const outcome={tag,source,id:meta.id,sha256:meta.sha256,scriptTest:true,simulated:true,started:new Date().toISOString(),roleCount:DECLARED_ROLES.length,events:[]};
const report=path.join(here,tag+'-run.json');assert.ok(!fs.existsSync(report));const save=()=>fs.writeFileSync(report,JSON.stringify(outcome,null,2)+'\n');save();
const env={SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,TEMP:process.env.TEMP,TMP:process.env.TMP,ComSpec:process.env.ComSpec};
const proc=(args,exe=process.execPath,where=cwd,e=env)=>spawn(exe,args,{cwd:where,windowsHide:true,env:e,stdio:'pipe'});
const pkg=JSON.parse(fs.readFileSync(path.join(cwd,'package.json')));assert.equal(pkg.scripts.start,'node server.mjs --desktop');assert.equal(pkg.scripts.setup,'node manage.mjs setup');
const roles=[];
async function setup(role,i){
 const password=randomUUID(),username='desktop'+(i+1),answers=[username,String(DECLARED_ROLES.indexOf(role)+1),password,password,'y'];
 const c=proc(['/d','/c','01-setup.cmd'],process.env.ComSpec,dir);let index=0,history='',err='';const time=setTimeout(()=>c.kill(),25000);
 const prompts=[/用户名|Username/,/角色编号|Role number/,/新密码|New password/,/请再次输入密码|Repeat password/,/创建此账号|Create this account/,/账号已开通|Account created/];
 c.stdout.on('data',b=>{history+=b;if(index>=prompts.length||!prompts[index].test(history))return;
  if(index===5){index++;c.stdin.end('\r\n');}else c.stdin.write(answers[index++]+'\r\n');
 });c.stderr.on('data',b=>err+=b);const [code]=await once(c,'close');clearTimeout(time);
 assert.ok(!history.includes(password)&&!err.includes(password));outcome.events.push({role,lang:history.includes('用户名')?'zh':'en',index,code,hidden:true});save();assert.equal(index,6);assert.equal(code,0);roles.push({username,roles:[role],password});
}
async function run(mode){
 const desktop=process.argv.includes('--cmd');
 const c=desktop?proc(['/d','/c','02-start.cmd'],process.env.ComSpec,dir):proc(['server.mjs','--desktop']);outcome.launchedVia=desktop?'02-start.cmd':'node server.mjs --desktop';const timer=setTimeout(()=>c.kill(),35000);let text='',url;try{
 for await(const b of c.stdout){text+=b;url=text.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];if(url)break;}
 clearTimeout(timer);assert.ok(url,'no desktop address');const health=await fetch(url+'health',{signal:AbortSignal.timeout(10000)});assert.equal(health.status,200);
 const script=({'9c0f43':'clinic','08b8b7':mode.endsWith('v2')?'printing-v2':'printing','541567':'personal-v2','f4faa7':'sound','4a183e':'transfer','7ac2c1':'proof','b9997e':'lens','ffb91a':'votes','4ac0e2':'water','77ee60':'level-live','c94444':'flow-live'})[meta.id.slice(-6)]+'.mjs';
 const t=proc([path.join(here,script),meta.suffix,tag+'-'+mode,mode],process.execPath,process.cwd(),{...process.env,UNPACKED_URL:url,UNPACKED_APP:source});t.stdout.pipe(process.stdout);t.stderr.pipe(process.stderr);
 const [code]=await once(t,'close');outcome.events.push({mode,url,health:health.status,code,startLang:text.includes('浏览器打开')?'zh':'en'});save();assert.equal(code,0);
 }finally{clearTimeout(timer);if(c.exitCode===null&&c.signalCode===null){const wait=once(c,'close');if(desktop){
  const stop=proc(['/PID',String(c.pid),'/T','/F'],path.join(process.env.SystemRoot,'System32/taskkill.exe'));await once(stop,'close');
 }else c.kill();await wait}}
}
try{if(options==='both'){
 assert.ok(!fs.existsSync(credentials));assert.ok(!fs.existsSync(path.join(dir,'data')));for(const [i,r]of (meta.id==='p_20261216_c94444'?Array(4).fill('role.owner'):DECLARED_ROLES).entries())await setup(r,i);
 fs.writeFileSync(credentials,JSON.stringify(roles),{mode:0o600,flag:'wx'});await run(process.argv.includes('--v2')?'empty-v2':'first');}
 await run(process.argv.includes('--v2')?'read-v2':'read');outcome.ok=true;
}finally{outcome.end=new Date().toISOString();save()}

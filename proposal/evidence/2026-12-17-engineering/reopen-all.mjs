import {spawn} from 'node:child_process';import {once} from 'node:events';import path from 'node:path';import fs from 'node:fs';import assert from 'node:assert/strict';
const [suffix,backup,tag='restore']=process.argv.slice(2);for(const s of [suffix,backup,tag])assert.match(s,/^[a-z0-9-]+$/);
const checks={'9c0f43':['clinic','clinic','after'],'08b8b7':['print','printing-v2','read'],'541567':['read','personal-v2','read'],'f4faa7':['sound','sound','read'],'7ac2c1':['proof','proof','read'],'4a183e':['move','transfer','read'],'4ac0e2':['water','water','read'],'ffb91a':['votes','votes','read'],'b9997e':['lens','lens','read']};
const base=import.meta.dirname,list=JSON.parse(fs.readFileSync(path.join(base,'backup-'+backup+'.json'))),report=path.join(base,tag+'-'+backup+'.json');assert.ok(!fs.existsSync(report));
const results=[];
for (const item of list){
 const [key,script,mode]=checks[item.id.slice(-6)],name=tag+'-'+key+'-'+suffix;
 const r={name,project:item.id,port:item.port,studioPort:item.studioPort,started:new Date().toISOString()};results.push(r);
 try{
  assert.equal(await fetch('http://127.0.0.1:'+item.studioPort+'/api/health').then(()=>true).catch(()=>false),false);
  const response=await fetch('http://127.0.0.1:'+item.port+'/health');assert.equal(response.status,200);r.health=200;
  const c=spawn(process.execPath,[path.join(base,script+'.mjs'),suffix,name,mode],{stdio:'inherit',windowsHide:true,env:{...process.env,RESTORED_APP:backup}});const [code]=await once(c,'exit');assert.equal(code,0);
  const result=JSON.parse(fs.readFileSync(path.join(base,name,'result.json')));assert.ok(result.studioOffline&&result.ok&&result.independent);assert.deepEqual(result.final,result.initial);r.ok=true;
 }catch(e){r.error=e.message.slice(0,200);r.ok=false;process.exitCode=1}finally{r.ended=new Date().toISOString();console.log(name,r.ok);fs.writeFileSync(report,JSON.stringify(results,null,2))}
}

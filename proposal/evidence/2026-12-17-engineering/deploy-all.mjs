import fs from 'node:fs';import path from 'node:path';import {spawn} from 'node:child_process';import {once}from'node:events';import assert from 'node:assert/strict';
const [backup,tag,...indices]=process.argv.slice(2);assert.match(tag,/^[a-z0-9-]+$/);assert.match(backup,/^[a-z0-9-]+$/);
const dir=import.meta.dirname,list=JSON.parse(fs.readFileSync(path.join(dir,'backup-'+backup+'.json'))),log=path.join(dir,'deploy-'+tag+'.json');assert.ok(!fs.existsSync(log));const records=[];
for(const [i,entry]of list.entries()){
 if(indices.length&&!indices.includes(String(i)))continue;
 const {id,studioPort}=entry,name=tag+'-'+id.slice(-6),rec={project:id,started:new Date().toISOString()};records.push(rec);
 const lifecycle=async()=>{const r=await fetch('http://127.0.0.1:'+studioPort+'/api/projects/'+id+'/lifecycle');const l=await r.json(),v=l.lifecycle??l;return {status:r.status,phase:v.phase,deploy:v.permittedActions?.deploy,open:v.permittedActions?.openSystem,running:v.deployment?.status,version:v.deployment?.revision}};
 try{rec.before=await lifecycle();console.log(id,rec.before);assert.ok(rec.before.deploy||rec.before.open);
 const c=spawn(process.execPath,[path.join(dir,'walk.cjs'),name,id,'--deploy'],{stdio:'inherit',windowsHide:true,env:{...process.env,STUDY_PORT:String(studioPort)}});const [code]=await once(c,'exit');assert.equal(code,0);
 const run=JSON.parse(fs.readFileSync(path.join(dir,name,'walk.json')));assert.ok(run.opened);rec.url=run.app;rec.after=await lifecycle();assert.equal(rec.after.running,'running');rec.ok=true;
 }catch(e){rec.ok=false;rec.error=e.message.slice(0,132);process.exitCode=1}finally{rec.ended=new Date().toISOString();fs.writeFileSync(log,JSON.stringify(records,null,2))}
}

import {spawnSync} from 'node:child_process';import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
const [suffix,tag,port,...cases]=process.argv.slice(2),root=import.meta.dirname;
for(const v of [suffix,tag,port,...cases])assert.match(v,/^[a-z0-9-]+$/);
const log=path.join(root,'portable-'+tag+'.json');assert.ok(!fs.existsSync(log));
const runs=[];
for(const name of cases.length?cases:['clinic','print','read','sound','proof','move']){
 const bundle='portable-'+name+'-'+tag,r={name,bundle,begin:new Date().toISOString()};runs.push(r);
 try{
  const run=(exe,script,...args)=>spawnSync(exe,[path.join(root,script),...args],{stdio:'inherit',windowsHide:true,env:{...process.env,STUDY_PORT:port}}).status;
  assert.equal(run('python','unpack.py','download-'+name+'-'+suffix,bundle),0);
  const code=run(process.execPath,'portable.mjs',bundle,bundle,'both','--cmd',...(['lens','votes','water','level','flow'].includes(name)?[]:['--v2']));assert.equal(code,0);
  const proof=JSON.parse(fs.readFileSync(path.join(root,bundle+'-run.json')));assert.equal(proof.ok,true);assert.equal(proof.events.filter(e=>e.health===200).length,2);r.sha256=proof.sha256;r.ok=true;
 }catch(e){r.ok=false;r.error=e.message.slice(0,170);process.exitCode=1}finally{r.end=new Date().toISOString();fs.writeFileSync(log,JSON.stringify(runs,null,2));console.log(r.name,r.ok)}
}

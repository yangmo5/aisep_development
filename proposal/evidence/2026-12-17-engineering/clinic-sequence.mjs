import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import assert from 'node:assert/strict';
const [suffix,profile]=process.argv.slice(2),port=process.env.STUDY_PORT||'4367';assert.match(suffix,/^[a-z]+$/);assert.match(profile,/^\d+$/);const base=import.meta.dirname;
let ok=false;
for(let start=Date.now();Date.now()-start<240000;){
 const r=JSON.parse(fs.readFileSync(path.join(base,'clinic-'+suffix,'walk.json')));if(r.failure)throw Error(r.failure.slice(0,160));
 if(r.opened){ok=true;break}await new Promise(resolve=>setTimeout(resolve,2000));
}
assert.ok(ok);const step=(command,args)=>{console.log(new Date().toISOString(),command,args);const out=spawnSync(process.execPath,[path.join(base,command),...args],{stdio:'inherit',windowsHide:true});assert.equal(out.status,0)};
const mark=tag=>fs.writeFileSync(path.resolve('tmp/profile-study-'+profile),tag);
mark(suffix+'-timing');step('timing.mjs',[suffix+'-timing','9c0f43',port]);mark('');step('clinic.mjs',[suffix,'clinic-business-'+suffix]);
step('change.cjs',['clinic-change-'+suffix,port]);step('previous.mjs',[suffix,'clinic-'+suffix,'old-'+suffix]);step('clinic.mjs',[suffix,'previous-business-'+suffix,'read']);

import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import assert from 'node:assert/strict';
const [suffix,port='4367',from='print-'+suffix]=process.argv.slice(2);assert.match(suffix,/^[a-z]+$/);const base=import.meta.dirname;
let launched=false;
for(let start=Date.now();Date.now()-start<240000;){
 const r=JSON.parse(fs.readFileSync(path.join(base,from,'walk.json')));if(r.failure)throw Error(r.failure.slice(0,160));
 if(r.opened){launched=true;break}await new Promise(resolve=>setTimeout(resolve,1500));
}
assert.ok(launched);const run=(command,args)=>{console.log(new Date().toISOString(),command,args);const out=spawnSync(process.execPath,[path.join(base,command),...args],{stdio:'inherit',windowsHide:true});assert.equal(out.status,0)};
run('printing.mjs',[suffix,'print-business-'+suffix]);run('print-preview.cjs',['print-preview-'+suffix,port]);

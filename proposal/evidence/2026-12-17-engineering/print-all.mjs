import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import assert from 'node:assert/strict';
const [suffix,port='4367']=process.argv.slice(2);assert.match(suffix,/^[a-z]+$/);const base=import.meta.dirname;
const run=(command,args)=>{console.log(new Date().toISOString(),command,args);const out=spawnSync(process.execPath,[path.join(base,command),...args],{stdio:'inherit',windowsHide:true,env:{...process.env,STUDY_PORT:port}});assert.equal(out.status,0)};
run('print-sequence.mjs',[suffix,port]);const tag='print-next-'+suffix;
const receipt=JSON.parse(fs.readFileSync(path.join(base,'print-preview-'+suffix,'result.json')));assert.ok(receipt.ok);
run('walk.cjs',[tag,'p_20261216_08b8b7','--live','--change']);
const second=JSON.parse(fs.readFileSync(path.join(base,tag,'walk.json')));assert.ok(second.opened);assert.ok(second.simulatedPolicyReason);assert.ok(second.updatedCriteria);
run('printing-v2.mjs',[suffix,'print-v2-business-'+suffix]);

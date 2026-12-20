import {spawn} from 'node:child_process';import {once} from 'node:events';import path from 'node:path';import assert from 'node:assert/strict';
const [suffix,port='4387',phase='start']=process.argv.slice(2);assert.match(suffix,/^[a-z]+$/);const id='p_20261216_7ac2c1';
const run=async(file,...args)=>{console.log(new Date().toISOString(),file,args);const c=spawn(process.execPath,[path.join(import.meta.dirname,file),...args],{stdio:'inherit',windowsHide:true,env:{...process.env,STUDY_PORT:port}});const [status]=await once(c,'exit');assert.equal(status,0,file)};
if(phase==='start')await run('shape.cjs','proof-'+suffix,port,'N3');
if(['start','applied'].includes(phase))await run('proof.mjs',suffix,'proof-trial-'+suffix,'first',port);
if(['start','applied','build'].includes(phase)){
 await run('walk.cjs','proof-build-'+suffix,id,'--live');
 await run('proof.mjs',suffix,'proof-business-'+suffix,'first');
}
if(phase!=='next'){
 await run('shape.cjs','proof-change-'+suffix,port,'N3','change');
 await run('proof.mjs',suffix,'proof-trial2-'+suffix,'second',port);
}
await run('walk.cjs','proof-next-'+suffix,id,'--live','--change');
await run('proof.mjs',suffix,'proof-v2-'+suffix,'second');
await run('download.cjs',suffix,id,'download-proof-'+suffix,'zh-CN','1280',port);

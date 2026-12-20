import {spawn} from 'node:child_process';import {once} from 'node:events';import path from 'node:path';import assert from 'node:assert/strict';
const [suffix,port='4389',phase='start']=process.argv.slice(2);assert.match(suffix,/^[a-z]+$/);const id='p_20261216_4a183e';
const run=async(file,...args)=>{console.log(new Date().toISOString(),file,args);const c=spawn(process.execPath,[path.join(import.meta.dirname,file),...args],{stdio:'inherit',windowsHide:true,env:{...process.env,STUDY_PORT:port}});const [status]=await once(c,'exit');assert.equal(status,0,file)};
if(phase==='start')await run('shape.cjs','move-'+suffix,port,'N4');
if(['start','applied'].includes(phase))await run('transfer.mjs',suffix,'move-trial-'+suffix,'first',port);
if(['start','applied','build'].includes(phase)){
 await run('walk.cjs','move-build-'+suffix,id,'--live');
 await run('transfer.mjs',suffix,'move-business-'+suffix,'first');
}
if(phase!=='next'){
 await run('shape.cjs','move-change-'+suffix,port,'N4','change');
 await run('transfer.mjs',suffix,'move-trial2-'+suffix,'second',port);
}
await run('walk.cjs','move-next-'+suffix,id,'--live','--change');
await run('transfer.mjs',suffix,'move-v2-'+suffix,'second');
await run('download.cjs',suffix,id,'download-move-'+suffix,'zh-CN','1280',port);

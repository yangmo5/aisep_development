import {spawn} from 'node:child_process';import {once} from 'node:events';import path from 'node:path';import assert from 'node:assert/strict';
const [suffix,port='4378']=process.argv.slice(2);assert.match(suffix,/^[a-z]+$/);const id='p_20261216_541567';
const run=async(file,...args)=>{console.log(new Date().toISOString(),file,args);const c=spawn(process.execPath,[path.join(import.meta.dirname,file),...args],{stdio:'inherit',windowsHide:true,env:{...process.env,STUDY_PORT:port}});const [status]=await once(c,'exit');assert.equal(status,0,file)};
await run('walk.cjs','read-'+suffix,id,'--live');
await run('personal.mjs',suffix,'personal-'+suffix);
await run('read-flow.cjs','read-flow-'+suffix,port,'both');
await run('walk.cjs','read-next-'+suffix,id,'--live','--change');
await run('personal-v2.mjs',suffix,'personal-v2-'+suffix);
await run('download.cjs',suffix,id,'download-read-'+suffix,'zh-CN','1280',port);

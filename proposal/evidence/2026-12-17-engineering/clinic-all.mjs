import {spawn} from 'node:child_process';import {once} from 'node:events';import path from 'node:path';import assert from 'node:assert/strict';import fs from 'node:fs';
const [suffix,port,mode='all']=process.argv.slice(2);assert.match(suffix,/^[a-z]+$/);assert.ok(/^43\d{2}$|^44\d{2}$/.test(port));const id='p_20261216_9c0f43';
const run=async(file,...args)=>{console.log(new Date().toISOString(),file,args);const c=spawn(process.execPath,[path.join(import.meta.dirname,file),...args],{stdio:'inherit',windowsHide:true,env:{...process.env,STUDY_PORT:port}});const [status]=await once(c,'exit');assert.equal(status,0,file)};
if(mode!=='deployed'){
 if(mode!=='upgrade'){
  await run('walk.cjs','clinic-'+suffix,id,'--live');
  await run('clinic.mjs',suffix,'clinic-business-'+suffix);
  await run('change.cjs','clinic-change-'+suffix,port);
  await run('previous.mjs',suffix,'clinic-'+suffix,'old-'+suffix);
  await run('clinic.mjs',suffix,'previous-business-'+suffix,'read');
 }
 await run('walk.cjs','clinic-next-'+suffix,id,'--live','--change',...(mode==='fault'?['--expect-precheck']:[]));
}
if(mode==='fault'){
 const check=JSON.parse(fs.readFileSync(path.join(import.meta.dirname,'clinic-next-'+suffix,'walk.json')));
 assert.ok(check.retained&&check.precheck?.http>=400);assert.ok(fs.existsSync(path.join(import.meta.dirname,'test-history-'+suffix+'.json')));
 await run('clinic.mjs',suffix,'after-interrupt-'+suffix,'read');
 await run('walk.cjs','clinic-retry-'+suffix,id,'--deploy');
}
await run('clinic.mjs',suffix,'clinic-v2-business-'+suffix,'second');
await run('download.cjs',suffix,id,'download-clinic-'+suffix,'zh-CN','1280',port);

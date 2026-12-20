import {spawn} from 'node:child_process';import {once} from 'node:events';import path from 'node:path';import fs from 'node:fs';import assert from 'node:assert/strict';
const [suffix,port,mode]=process.argv.slice(2);assert.match(suffix,/^[a-z]+$/);const id='p_20261216_f4faa7';
const run=async(file,...args)=>{console.log(new Date().toISOString(),file,args);const c=spawn(process.execPath,[path.join(import.meta.dirname,file),...args],{stdio:'inherit',windowsHide:true,env:{...process.env,STUDY_PORT:port}});const [status]=await once(c,'exit');assert.equal(status,0,file)};
if(mode==='start')await run('walk.cjs','sound-'+suffix,id,'--live');
const file=path.join(import.meta.dirname,'sound-'+suffix,'walk.json');let one;
for(let i=0;i<240;i++){
 if(fs.existsSync(file)){one=JSON.parse(fs.readFileSync(file));if(one.failure)throw Error(one.failure.slice(0,150));if(one.opened)break;}
 await new Promise(res=>setTimeout(res,1000));
}
assert.ok(one?.opened);await run('sound.mjs',suffix,'sound-business-'+suffix);
await run('sound-change.cjs','sound-change-'+suffix,port);
await run('sound.mjs',suffix,'sound-prior-'+suffix,'before');
await run('walk.cjs','sound-next-'+suffix,id,'--live','--change');
await run('sound.mjs',suffix,'sound-v2-'+suffix,'second');
await run('download.cjs',suffix,id,'download-sound-'+suffix,'zh-CN','1280',port);

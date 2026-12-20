import path from 'node:path';import {spawn} from 'node:child_process';import {once} from 'node:events';import assert from 'node:assert/strict';
const [suffix,port,mode]=process.argv.slice(2);assert.match(suffix,/^[a-z0-9-]+$/);assert.match(port,/^4\d{3}$/);
const run=async(...args)=>{const c=spawn(process.execPath,[path.join(import.meta.dirname,args.shift()),...args],{stdio:'inherit',windowsHide:true,env:{...process.env,STUDY_PORT:port}});const [code]=await once(c,'exit');assert.equal(code,0)};
if(mode!=='built'){
 await run('level-change.cjs','level-'+suffix+'-feedback',port);
 await run('walk.cjs','dogs-'+suffix,'p_20261216_77ee60','--live');
}
await run('level-live.mjs',suffix,'level-'+suffix+'-app');

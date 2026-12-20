// Exercise the six projects through one Studio. Keep each failed result and
// continue independent cases. Never write deployment outcomes directly.
import {spawn} from 'node:child_process';import {once} from 'node:events';import path from 'node:path';import fs from 'node:fs';import assert from 'node:assert/strict';
const [suffix,port,...selection]=process.argv.slice(2);assert.match(suffix,/^z[a-z]+$/);assert.ok(/^43\d{2}$|^44\d{2}$/.test(port));
const base=import.meta.dirname,tag='check-six-'+suffix+(selection.length?'-'+selection.join('-'):'');assert.match(tag,/^[a-z0-9-]+$/);
const log=path.join(base,tag+'.json');assert.ok(!fs.existsSync(log));
const out={suffix,port,started:new Date().toISOString(),simulation:true,humanApproval:false,results:[]};const save=()=>fs.writeFileSync(log,JSON.stringify(out,null,2));
const run=async(file,...args)=>{console.log(new Date().toISOString(),file,args);const c=spawn(process.execPath,[path.join(base,file),...args],{stdio:'inherit',windowsHide:true,env:{...process.env,STUDY_PORT:port}});const [status]=await once(c,'exit');assert.equal(status,0,file)};
const print='p_20261216_08b8b7';const tasks={print:async()=>{
 await run('walk.cjs','print-'+suffix,print,'--live');
 await run('print-all.mjs',suffix,port);
 await run('download.cjs',suffix,print,'download-print-'+suffix,'zh-CN','1280',port);
},clinic:()=>run('clinic-all.mjs',suffix,port),proof:()=>run('proof-all.mjs',suffix,port),move:()=>run('move-all.mjs',suffix,port),sound:()=>run('sound-all.mjs',suffix,port,'start'),read:()=>run('read-all.mjs',suffix,port)};
for(const name of selection.length?selection:Object.keys(tasks)){
 const row={name,started:new Date().toISOString()};out.results.push(row);save();
 try{await tasks[name]();row.ok=true}catch(e){row.failure=e.message.slice(0,160);row.ok=false;process.exitCode=1}finally{row.ended=new Date().toISOString();save()}
}
out.ended=new Date().toISOString();save();

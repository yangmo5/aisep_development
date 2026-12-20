// Launches the independent package restored to a new data directory. It uses
// only the copied app and rdl/generated, never Studio's server or trial models.
import {spawn} from 'node:child_process';import fs from 'node:fs';import path from 'node:path';import readline from 'node:readline';import {once} from 'node:events';import assert from 'node:assert/strict';
const [suffix,tag]=process.argv.slice(2);assert.match(tag,/^[a-z0-9-]+$/);assert.match(suffix,/^[a-z]+$/);
const root=path.resolve('code/data/studio-engineering-1217'+suffix);
const entries=JSON.parse(fs.readFileSync(path.join(import.meta.dirname,'backup-'+tag+'.json')));
const children=[];const stop=async()=>{for(const c of children)if(c.exitCode===null&&c.signalCode===null){const wait=once(c,'exit');c.kill();await wait}};
try{
 for(const [i,entry] of entries.entries()){
  const data=path.dirname(path.join(root,entry.recovered)),cwd=path.join(path.dirname(data),'application');
  assert.ok(data.startsWith(root+path.sep));assert.ok(fs.existsSync(path.join(data,'application.sqlite')));
  const child=spawn(process.execPath,['server.mjs','--host','127.0.0.1','--port',String(entry.port??4368+i),'--data-dir',data],{cwd,stdio:['ignore','pipe','ignore'],windowsHide:true,env:{SystemRoot:process.env.SystemRoot}});
  children.push(child);const rl=readline.createInterface({input:child.stdout});
  const [line]=await once(rl,'line',{signal:AbortSignal.timeout(12000)});const note=JSON.parse(line);assert.equal(note.port,entry.port??4368+i);console.log('running',entry.id,note.port,entry.revision);
 }
 const marker=path.resolve('tmp/stop-standalone-'+process.pid);
 await new Promise(resolve=>{const t=setInterval(()=>{if(fs.existsSync(marker)){clearInterval(t);resolve()}},1000)});
}finally{await stop()}

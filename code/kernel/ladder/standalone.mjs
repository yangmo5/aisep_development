import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';

const env = Object.fromEntries(['SystemRoot','SYSTEMROOT','TMP','TEMP','TMPDIR','HOME','PATH'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
export const sha = data => createHash('sha256').update(data).digest('hex');
export const node = (cwd,args,input) => {
  const child=spawnSync(process.execPath,args,{cwd,env,input,timeout:120000,encoding:'utf8',windowsHide:true});
  if (input) assert.ok(![child.stdout,child.stderr].some(s=>s?.includes(input.trim())));
  assert.equal(child.status,0,`${args[0]} ${args[1]??''} failed`);
  return child.stdout;
};
export async function serve(cwd,task) {
  const child=spawn(process.execPath,['app/server.mjs','--port','0'],{cwd,env,stdio:['ignore','pipe','pipe'],windowsHide:true});
  const exited=once(child,'exit');
  const output=createInterface({input:child.stdout});
  try {
    const {value:url}=await output[Symbol.asyncIterator]().next();
    assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/);
    await task(url);
  } finally {
    output.close();
    if (child.exitCode===null) child.kill();
    await exited;
  }
}
export function client(url) {
  const sessions=new Map();
  return async (who,path,input,key) => {
    const response=await fetch(url+'/api/'+path,{method:input===undefined?'GET':'POST',
      headers:{...(key && {'idempotency-key':key}),...(sessions.has(who) && {cookie:sessions.get(who)}),'content-type':'application/json'},body:JSON.stringify(input)});
    if (path==='login') {
      assert.equal(response.status,200);
      const cookie=response.headers.get('set-cookie');
      for (const flag of ['HttpOnly','SameSite=Strict','Path=/']) assert.ok(cookie.includes(flag));
      sessions.set(who,cookie.split(';')[0]);
    }
    return {status:response.status,value:await response.json()};
  };
}

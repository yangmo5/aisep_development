import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

function runtime() {
  const root=mkdtempSync(path.join(tmpdir(),'aisep-current-control-'));
  const dir=path.join(root,'tools');
  mkdirSync(dir);
  for (const name of ['control.mjs','service.mjs']) copyFileSync(new URL(name,import.meta.url),path.join(dir,name));
  copyFileSync(new URL('../live-studio/process.ps1',import.meta.url),path.join(dir,'process.ps1'));
  writeFileSync(path.join(root,'runtime.json'),JSON.stringify({codeSha:'0'.repeat(40),nativeEnabled:false}));
  return root;
}
function control(root, command) {
  return spawnSync(process.execPath,[fileURLToPath(new URL('control.mjs',import.meta.url)),command,`--root=${root}`],
    {encoding:'utf8',windowsHide:true,timeout:30000});
}

test('an occupied Studio port rejects startup without changing the listener', {skip:process.platform!=='win32'}, async t => {
  const server=createServer();
  const owned=await new Promise(resolve=>{
    server.once('error',error=>{ if (error.code==='EADDRINUSE') resolve(false); else throw error; });
    server.listen(4338,'127.0.0.1',()=>resolve(true));
  });
  if (owned) t.after(()=>new Promise(resolve=>server.close(resolve)));
  const result=control(runtime(),'start');
  assert.equal(result.status,1);
  assert.match(result.stderr,/port is occupied/);
});

test('a mismatched process identity is never stopped and makes restart fail', {skip:process.platform!=='win32'}, async t => {
  const root=runtime();
  const unrelated=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore',windowsHide:true});
  t.after(()=>{ if (unrelated.exitCode===null) unrelated.kill(); });
  writeFileSync(path.join(root,'state.json'),JSON.stringify({version:1,root,services:[{
    name:'studio',port:4338,pid:unrelated.pid,creation:'0',commandHash:'not-the-owned-process',
  }]}));
  for (const command of ['stop','restart']) {
    const result=control(root,command);
    assert.equal(result.status,1);
    assert.match(result.stderr,/identity changed/);
    assert.doesNotThrow(()=>process.kill(unrelated.pid,0));
  }
});

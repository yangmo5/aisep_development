import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { cpSync, existsSync, mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rowHashes } from '../../row-hashes.mjs';
import { desktop } from './export-browser.mjs';

const read = path => readFileSync(path,'utf8');
const spec = JSON.parse(read(new URL('../board/L4.json',import.meta.url)));
// Fixed interface correspondence for the archived V4. The expectations come from L4.json.
const binding = { roles:{t:'teacher',a:'student',b:'student',x:'visitor'}, actions:{发布:'postMessage',删除:'deleteMessage',通过:'approveMessage'}, query:'messages' };
const env = Object.fromEntries(['SystemRoot','SYSTEMROOT','TMP','TEMP','TMPDIR','HOME','PATH'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
const sha = data => createHash('sha256').update(data).digest('hex');
const node = (cwd,args,input) => {
  const child=spawnSync(process.execPath,args,{cwd,env,input,timeout:120000,encoding:'utf8',windowsHide:true});
  if (input) assert.ok(![child.stdout,child.stderr].some(s=>s?.includes(input.trim())));
  assert.equal(child.status,0,`${args[0]} ${args[1]??''} failed`);
  return child.stdout;
};
async function serve(cwd,task) {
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
function client(url) {
  const sessions=new Map();
  return async (who,path,input) => {
    const response=await fetch(url+'/api/'+path,{method:input===undefined?'GET':'POST',
      headers:{...(sessions.has(who) && {cookie:sessions.get(who)}),'content-type':'application/json'},body:JSON.stringify(input)});
    if (path==='login') {
      assert.equal(response.status,200);
      const cookie=response.headers.get('set-cookie');
      for (const flag of ['HttpOnly','SameSite=Strict','Path=/']) assert.ok(cookie.includes(flag));
      sessions.set(who,cookie.split(';')[0]);
    }
    return {status:response.status,value:await response.json()};
  };
}
async function checkHttp(request,report,rows) {
  const saved=new Map();
  for (const [i,step] of spec.checks.entries()) {
    const before=rows();
    const label=`L4 #${i+1}`;
    const check={number:i+1,step,passed:false};
    report.checks.push(check);
    if (step.do) {
      const input=step.target ? {messageId:saved.get(step.target).id} : {content:step.text};
      const {status,value}=await request(step.by,'cmd/'+binding.actions[step.do],input);
      check.actual={httpStatus:status,...value};
      if (step.reject) {
        assert.equal(status,403,label);
        assert.equal(value.code,step.reject==='空正文'?'GUARD':step.reject,label);
      } else {
        assert.equal(status,200,label);
        assert.ok(Number.isSafeInteger(value.id),label);
        if (step.target) assert.equal(value.id,input.messageId,label);
        if (step.save) saved.set(step.save,{id:value.id,text:step.text});
      }
    } else {
      const suffix=step.detail?`?_id=${saved.get(step.detail).id}`:'';
      const {status,value}=await request(step.by,`q/${binding.query}${suffix}`);
      if (step.outside) { assert.equal(status,403,label); assert.equal(value.code,'ROLE',label); }
      else assert.equal(status,200,label);
      const expected=step.list ?? (step.visible?[step.detail]:[]);
      const actual=(value.rows??[]).map(r=>({id:r._id,text:r.content}));
      assert.deepEqual(actual,expected.map(k=>saved.get(k)),label);
      check.actual={httpStatus:status,code:value.code,rows:actual};
    }
    if (step.reject || step.outside) {
      assert.deepEqual(rows(),before,label);
      check.unchanged=true;
    }
    check.passed=true;
  }
}

export async function verifyDelivery(out) {
  const report={highest:null, binding,checks:[],modelCalls:0};
  const phase=name=>{ report.phase=name; console.log(name); };
  const start=performance.now();
  using scratch=mkdtempDisposableSync(join(tmpdir(),'k7-clean-'));
  const cwd=join(scratch.path,'application');
  const projectRoot=fileURLToPath(new URL('../../../../',import.meta.url));
  assert.ok(!resolve(cwd).startsWith(resolve(projectRoot)));
  try {
    phase('Studio');
    {
      using studio=mkdtempDisposableSync(join(tmpdir(),'k7-studio-'));
      const child=spawnSync(process.execPath,[fileURLToPath(new URL('export-studio.mjs',import.meta.url)),studio.path,out],{windowsHide:true,timeout:90000,encoding:'utf8'});
      assert.equal(child.status,0,child.stderr);
      report.studioExited=true;
      const {path,report:result}=JSON.parse(read(join(studio.path,'handoff.json')));
      report.studio=result;
      cpSync(join(studio.path,path),cwd,{recursive:true,errorOnExist:true,force:false});
    }
    phase('Isolated app');
    const db=join(cwd,'data','app.sqlite'), rows=()=>rowHashes(db);
    assert.ok(!existsSync(db));
    const version=JSON.parse(read(join(cwd,'version.json')));
    assert.deepEqual(version,{number:spec.version,hash:report.studio.hash});
    const files={};
    for (const file of readdirSync(cwd,{recursive:true,withFileTypes:true})) {
      assert.ok(!file.isSymbolicLink());
      if (!file.isFile()) continue;
      const path=join(file.parentPath,file.name), source=read(path);
      assert.ok(!source.includes(projectRoot) && !source.includes('仅存于试用库的独立样本'));
      assert.doesNotMatch(file.name,/\.sqlite|\.env|usage\.jsonl/);
      files[relative(cwd,path).replaceAll('\\','/')]=sha(readFileSync(path));
    }
    writeFileSync(join(out,'files.json'),JSON.stringify(files,null,2)+'\n');
    const guide=read(join(cwd,'README.md'));
    for (const command of ['node app/cli.mjs add','node app/cli.mjs backup snapshot.sqlite','node app/cli.mjs restore snapshot.sqlite','node app/server.mjs','node tests/acceptance.mjs']) assert.ok(guide.includes(command));
    await serve(cwd,async url=>{
      using local=new DatabaseSync(db,{readOnly:true});
      report.initialRows=Object.values(rows()).flat().length;
      report.initialAccounts=local.prepare('SELECT count(*) AS n FROM _accounts').get().n;
      assert.equal(report.initialRows,0);assert.equal(report.initialAccounts,0);
      const api=client(url);
      report.anonymous={};
      for (const path of ['me','caps','q/messages','cmd/postMessage','logout']) {
        const {status}=await api(null,path,path.startsWith('cmd') || path==='logout'?{}:undefined);
        assert.equal(status,401); report.anonymous[path]=status;
      }
    });
    phase('Four local accounts');
    const users={};
    for (const [id,role] of Object.entries(binding.roles)) {
      const login=spec.actors[id], password=randomBytes(20).toString('hex');
      node(cwd,['app/cli.mjs','add',login,role],password+'\n');
      users[id]={login,password};
    }
    await serve(cwd,async url=>{
      const api=client(url);
      for (const [key,user] of Object.entries(users)) {
        await api(key,'login',user);
        assert.deepEqual((await api(key,'me')).value,{id:user.login,roles:[binding.roles[key]]});
      }
      phase('HTTP'); await checkHttp(api,report,rows);
      phase('Chrome'); report.browser=await desktop({url,users,out,rows,level:spec});
      report.backup=rows();
      assert.equal(report.backup.message.length,4);
    });
    phase('Backup and restart');
    node(cwd,['app/cli.mjs','backup','snapshot.sqlite']);
    await serve(cwd,async url=>{
      const api=client(url);
      await api('t','login',users.t);
      assert.equal((await api('t','q/messages')).value.rows.length,4);
      report.restarted=rows(); assert.deepEqual(report.restarted,report.backup);
      assert.equal((await api('t','cmd/postMessage',{content:'备份之后新增'})).status,200);
      report.beforeRestore=rows(); assert.equal(report.beforeRestore.message.length,5);
    });
    phase('Restore');
    node(cwd,['app/cli.mjs','backup','before-restore.sqlite']);
    node(cwd,['app/cli.mjs','restore','snapshot.sqlite']);
    await serve(cwd,async url=>{
      const api=client(url);
      await api('b','login',users.b);
      assert.equal((await api('b','q/messages')).value.rows.length,4);
      report.restored=rows(); assert.deepEqual(report.restored,report.backup);
    });
    phase('Packaged acceptance');
    const before=sha(readFileSync(db));
    report.acceptance=JSON.parse(node(cwd,['tests/acceptance.mjs']));
    assert.equal(report.acceptance.passed,true);
    assert.equal(sha(readFileSync(db)),before);
    report.acceptance.formalDatabaseUnchanged=true;
    report.highest=spec.id;
    phase('Complete');
    return report;
  } finally {
    report.ms=Math.round(performance.now()-start);
    writeFileSync(join(out,'summary.json'),JSON.stringify(report,null,2)+'\n');
  }
}

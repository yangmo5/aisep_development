import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { tempFile, rowHashes } from './database.mjs';
import { example } from './example.mjs';
import { ranking } from './fixtures/board/ranking.mjs';
import { digest } from '../runtime/storage.mjs';

const html = '<!doctype html><html><head><title>库存</title></head><body><h1>库存</h1></body></html>';
const fixture = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url)));
async function create(t, contract = example(), extern = {}, verification) {
  const dir = join(dirname(tempFile(t)), 'new app');
  const spec = { number:4, contract, extern, verification, html, selection:{quote:'private-sample'}, filename:'working.sqlite' };
  const { exportApplication } = await import('../export/index.mjs').catch(e => { if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e; return {}; });
  assert.equal(typeof exportApplication, 'function', 'standalone exporter required');
  const receipt = exportApplication(spec, dir);
  const db = join(dir, 'data', 'app.sqlite');
  const load = name => import(pathToFileURL(join(dir, 'app', `${name}.mjs`)));
  const run = (args, input = '') => spawnSync(process.execPath, args, { cwd:dir, input, encoding:'utf8', env:{ ...process.env, NODE_PATH:'', NODE_OPTIONS:'' }, timeout:90000 });
  const cli = (args, password = '', ok = true) => {
    const r = run(['app/cli.mjs', ...args], password+'\n');
    if (password) assert.ok(![r.stdout,r.stderr].some(s => s.includes(password)));
    assert.equal(r.status === 0, ok, r.stderr);
    return r.stdout;
  };
  return { dir, db, receipt, spec, load, cli, run, exportApplication };
}

test('the isolated bundle is an allowlist of adopted sources, never a copy of trial state or an overwrite', async t => {
  const {dir, db, receipt, spec, exportApplication} = await create(t);
  assert.equal(receipt.hash, digest(spec.contract));
  assert.equal(receipt.number,4);
  assert.equal(receipt.directory,dir);
  for (const path of ['runtime/runtime.mjs','runtime/contract.schema.json','ui/aisep-client.js','ui/aisep-base.css','app/server.mjs','app/cli.mjs','tests/acceptance.mjs','README.md']) assert.ok(existsSync(join(dir,path)),path);
  assert.deepEqual(JSON.parse(readFileSync(join(dir,'contract.json'))),spec.contract);
  assert.equal(readFileSync(join(dir,'ui/index.html'),'utf8'),html);
  assert.ok(!existsSync(db));
  for (const file of readdirSync(dir,{recursive:true,withFileTypes:true}).filter(e=>e.isFile())) {
    assert.doesNotMatch(file.name,/sqlite|\.env|usage|package\.json/);
    assert.doesNotMatch(readFileSync(join(file.parentPath,file.name),'utf8'),/private-sample|agent-v1|test\/fixtures|playwright|working\.sqlite/);
  }
  assert.throws(()=>exportApplication(spec,dir));
  const invalid = join(dirname(dir),'invalid');
  assert.throws(()=>exportApplication({...spec,extern:{unbound:'anything'}},invalid));
  assert.throws(()=>exportApplication({...spec,contract:{...spec.contract,gaps:['incomplete']}},invalid));
  assert.ok(!existsSync(invalid));
});

test('the CLI creates salted local accounts without echo, rejects invalid roles and restores only matching SQLite backups', async t => {
  const {db,dir,cli,load} = await create(t);
  const secret = randomBytes(18).toString('hex');
  cli(['add','a','member'], secret);
  cli(['add','b','member'], secret);
  cli(['add','c','missing'], secret, false);
  cli(['add','a','viewer'],secret,false);
  cli(['add','c','viewer','invalid-role'],secret,false);
  cli(['add','c','viewer'],'',false);
  {
    using local = new DatabaseSync(db,{readOnly:true});
    const users = local.prepare('SELECT salt, hash FROM _accounts').all();
    assert.equal(users.length,2);
    assert.notDeepEqual(users[0].salt, users[1].salt);
    assert.notDeepEqual(users[0].hash, users[1].hash);
  }
  assert.ok(!readFileSync(db).includes(secret));
  const { authenticate } = await load('accounts');
  assert.deepEqual(await authenticate(db,'a',secret),{id:'a',roles:['member']});
  assert.equal(await authenticate(db,'a',secret+'x'),null);
  assert.deepEqual(rowHashes(db),{item:[]});
  cli(['backup','snapshot.sqlite']);
  cli(['backup','snapshot.sqlite'],'',false);
  cli(['add','c','viewer'],secret);
  writeFileSync(join(dir,'broken.sqlite'),'invalid');
  cli(['restore','broken.sqlite'],'',false);
  assert.ok(await authenticate(db,'c',secret));
  const unrelated = await create(t,fixture('repair/contract'));
  unrelated.cli(['add','other','employee'],secret);
  const unchanged=readFileSync(db);
  cli(['restore',unrelated.db],'',false);
  assert.deepEqual(readFileSync(db),unchanged);
  cli(['restore','snapshot.sqlite']);
  assert.equal(await authenticate(db,'c',secret),null);
  assert.ok(await authenticate(db,'a',secret));
});

test('formal HTTP requires sign-in, binds roles on the server, caps request size, and invalidates logout', async t => {
  const { cli, load, db } = await create(t);
  const password = randomBytes(17).toString('hex');
  cli(['add','a','member'], password);
  cli(['add','b','viewer'], password);
  const {start} = await load('server');
  const app = await start({port:0});
  await using handle = { [Symbol.asyncDispose]: () => app.close() };
  let cookie;
  const get = path => fetch(app.url + path,{headers: cookie ? {cookie} : {}});
  const post = (path,value,extra={}) => fetch(app.url+path, {method:'POST',headers:{ cookie:cookie??'', 'content-type':'application/json',...extra },body:JSON.stringify(value)});
  const home = await (await get('/')).text();
  assert.match(home,/type="password"/);
  assert.doesNotMatch(home,/试用身份|AISEP/);
  assert.doesNotMatch(home,/<h1>库存<\/h1>/);
  for (const path of ['/api/caps','/api/me','/api/q/own','/api/cmd/create','/api/anything']) assert.equal((await get(path)).status,401);
  assert.equal((await post('/api/login',{login:'a',password:'incorrect'})).status,401);
  const sign = async login => {
    const result = await post('/api/login',{login,password});
    assert.equal(result.status,200);
    const header = result.headers.get('set-cookie');
    for(const flag of ['HttpOnly','SameSite=Strict','Path=/']) assert.ok(header.includes(flag));
    cookie = header.split(';')[0];
    assert.equal((await (await get('/api/me')).json()).id, login);
  };
  await sign('a');
  assert.match(await (await get('/')).text(),/库存/);
  assert.equal((await post('/api/cmd/create',{qty:1},{'idempotency-key':'1'})).status,200);
  assert.equal((await post('/api/cmd/create',{qty:1},{'idempotency-key':'1'})).status,200);
  const saved = rowHashes(db);
  assert.equal(saved.item.length,1);
  assert.equal((await post('/api/cmd/create',{qty:'多'.repeat(25000)})).status,413);
  assert.equal((await post('/api/cmd/create',{qty:1,actor:{id:'b'}})).status,400);
  assert.equal((await post('/api/logout',{})).status,200);
  assert.equal((await get('/api/me')).status,401);
  cookie = undefined;
  await sign('b');
  assert.equal((await post('/api/cmd/create',{qty:1})).status,403);
  assert.equal((await get('/api/q/own')).status,403);
  assert.deepEqual(rowHashes(db),saved);
});

test('slow external writes time out in isolation while another real authenticated read completes', async t => {
  const c=example(), op=structuredClone(c.commands[0]);
  delete op.effects; op.id='slow'; op.impl={extern:'delay'}; c.commands.push(op);
  const { cli, load, db } = await create(t,c,{delay:'export default function () { while (true) {} }'});
  const password=randomBytes(22).toString('hex');
  cli(['add','a','member'], password);
  const {start}=await load('server');
  const app=await start({port:0}); await using handle = { [Symbol.asyncDispose]: () => app.close() };
  const headers={'content-type':'application/json'};
  const post = (path, input) => fetch(app.url+path,{method:'POST',headers,body:JSON.stringify(input)}).then(async r => ({r,value:await r.json()}));
  const {r} = await post('/api/login',{login:'a',password});
  headers.cookie=r.headers.get('set-cookie').split(';')[0];
  const done=[];
  const slow=post('/api/cmd/slow',{qty:1}).then(({value})=>{done.push('timeout');return value;});
  // Wait for the write transaction itself, not a guessed wall clock delay.
  const limit=Date.now()+4000;
  for (;;) {
    await new Promise(resolve=>setTimeout(resolve,15));
    using db2=new DatabaseSync(db);
    try { db2.exec('BEGIN IMMEDIATE;ROLLBACK'); } catch(e) { if (e.errcode===5) break; throw e; }
    assert.ok(Date.now()<limit,'slow command never took the writer lock');
  }
  const next=post('/api/cmd/create',{qty:2});
  const result=await fetch(app.url+'/api/q/own',{headers});
  assert.deepEqual((await result.json()).rows,[]); done.push('read');
  assert.equal((await slow).code,'EXTERN_TIMEOUT');
  assert.deepEqual(done,['read','timeout']);
  assert.equal((await next).value.id,1);
  assert.equal(rowHashes(db).item.length,1);
});

test('standalone HTTP acceptance replays seeded scenarios, detects incorrect expectations and leaves the real database alone', async t => {
  const { dir, run, cli, db } = await create(t,fixture('board/L3'));
  cli(['add','local','student'],randomBytes(20).toString('hex'));
  const before=readFileSync(db);
  const r=run(['tests/acceptance.mjs']);
  assert.equal(r.status,0,r.stderr);
  const result=JSON.parse(r.stdout);
  assert.equal(result.steps,fixture('board/L3').scenarios.flatMap(s=>s.steps).length);
  assert.ok(result.independent>=4);
  assert.deepEqual(readFileSync(db),before);
  const bad=fixture('board/L3');
  bad.scenarios[0].steps[0].expect={status:'ok',id:500};
  const other=await create(t,bad);
  const failed=other.run(['tests/acceptance.mjs']);
  assert.ifError(failed.error);
  assert.equal(failed.status,1);
  assert.equal(failed.stdout,'');
  assert.deepEqual(JSON.parse(failed.stderr),{passed:false,scenario:'vision_2_3',step:1,code:'ERR_ASSERTION'});
  assert.ok(!existsSync(other.db));
});

for (const [name, data, extern] of [
  ['repair', fixture('repair/contract')],
  ['signup', fixture('signup/contract')],
  ['ranking', ranking(), {heat:readFileSync(new URL('./fixtures/board/extern/heat.mjs',import.meta.url),'utf8')}],
]) test(`the exported ${name} contract runs all acceptance steps with built-ins alone`,async t=>{
  const {run, db}=await create(t,data,extern);
  const result=run(['tests/acceptance.mjs']);
  assert.equal(result.status,0,result.stderr);
  const report=JSON.parse(result.stdout);
  assert.equal(report.steps,data.scenarios.flatMap(s=>s.steps).length);
  assert.equal(report.passed,true);
  assert.equal(existsSync(db),false);
});


test('exported acceptance embeds and executes passed independent expectations', async t => {
  const contract = example();
  const verification = {
    aligned: true,
    now: '2026-12-21T00:00:00.000Z',
    sources: [{ id:'s1', text:'只读自己的库存记录。' }],
    scenarios: [{ id:'independentOwnRead', sources:['s1'], initial:{ item:[{
      _id:1, _rev:1, _createdAt:'2026-12-21T00:00:00.000Z', _createdBy:'a', qty:3, active:true,
    }] }, steps:[
      { actor:{id:'a',roles:['member']}, query:'own', id:1,
        expect:{status:'ok',rows:[{_id:1,_rev:1,_createdAt:'2026-12-21T00:00:00.000Z',_createdBy:'a',qty:3,active:true}] } },
      { actor:{id:'b',roles:['member']}, query:'own', id:1, expect:{status:'ok',rows:[]} },
    ] }],
    passedIds:['independentOwnRead'],
  };
  const { dir, run } = await create(t, contract, {}, verification);
  const path = join(dir,'tests/expectations.json');
  const plan = JSON.parse(readFileSync(path));
  assert.deepEqual(plan.scenarios,verification.scenarios);
  assert.deepEqual(JSON.parse(readFileSync(join(dir,'contract.json'))),contract);
  const result = run(['tests/acceptance.mjs']);
  assert.equal(result.status,0,result.stderr);
  const report=JSON.parse(result.stdout);
  assert.equal(report.independentScenarios,1);
  assert.equal(report.independentSteps,2);
  assert.equal(report.independentTransport,'HTTP');
  plan.scenarios[0].steps[1].expect.rows = plan.scenarios[0].steps[0].expect.rows;
  writeFileSync(path,JSON.stringify(plan));
  const failure = run(['tests/acceptance.mjs']);
  assert.equal(failure.status,1);
  assert.deepEqual(JSON.parse(failure.stderr),{passed:false,scenario:'independentOwnRead',step:2,group:'expectation',code:'ERR_ASSERTION'});
});


test('a partial export runs passing cases only and reports the unresolved remainder separately', async t => {
  const actor = {id:'a',roles:['member']};
  const scenario = {id:'readEmpty',sources:['s1'],steps:[{actor,query:'own',expect:{status:'ok',rows:[]}}]};
  const verification = {aligned:false, sources:[{id:'s1',text:'read'}],passedIds:['readEmpty'],
    scenarios:[scenario,{...scenario,id:'unresolvedCase'}],disagreements:[{scenario:'unresolvedCase',step:1,actual:{rows:[{secret:'do-not-export-this-record'}]}}]};
  const {dir,run,db}=await create(t,example(),{},verification);
  const plan=JSON.parse(readFileSync(join(dir,'tests/expectations.json')));
  assert.deepEqual(plan.scenarios,[scenario]);
  const result=run(['tests/acceptance.mjs']);
  assert.equal(result.status,1);
  const report=JSON.parse(result.stderr);
  assert.equal(report.code,'UNRESOLVED_RULES');
  assert.equal(report.passed,false);
  assert.equal(report.independentSteps,1);
  assert.equal(report.unresolved,1);
  assert.deepEqual(report.unresolvedScenarios,[{scenario:'unresolvedCase',steps:[1]}]);
  assert.ok(!JSON.stringify(plan).includes('do-not-export-this-record'));
  assert.equal(report.strictAligned,false);
  assert.ok(!existsSync(db));
});


test('packaged HTTP checks retain an independently proven denial difference without claiming an exact match',async t=>{
  const {verifyExpectations}=await import('../gen/expectation.mjs');
  const contract=example(),actor={id:'a',roles:['member']};
  contract.commands[0].guard=['gt',['input','qty'],0];
  contract.queries[0].fields=['_id','qty'];
  const sample=(id,qty,expect,rows)=>({id,sources:['s1'],steps:[
    {actor,command:'create',input:{qty},expect},{actor,query:'own',expect:{status:'ok',rows}},
  ]});
  const scenarios=[sample('control',2,{status:'ok',id:1},[{_id:1,qty:2}]),
    sample('bound',0,{status:'invalid',code:'TYPE',ruleId:'create'},[])];
  const {verification}=await verifyExpectations({dir:dirname(tempFile(t)),candidate:{contract},sources:contract.sources,
    ask:async()=>JSON.stringify({scenarios}),revise:async()=>assert.fail('Unexpected revision')});
  assert.equal(verification.aligned,true);
  assert.equal(verification.strictAligned,false);
  const {dir,run,db}=await create(t,contract,{},verification);
  const path=join(dir,'tests/expectations.json'),plan=JSON.parse(readFileSync(path));
  const difference={scenario:'bound',step:1,expectedCode:'TYPE',actualCode:'GUARD'};
  assert.deepEqual(plan.denialDifferences,[difference]);
  const result=run(['tests/acceptance.mjs']);
  assert.equal(result.status,0,result.stderr);
  const report=JSON.parse(result.stdout);
  assert.equal(report.passed,true);assert.equal(report.strictAligned,false);
  assert.equal(report.independentSteps,4);
  assert.deepEqual(report.denialDifferences,[difference]);
  assert.ok(!existsSync(db));
  // A difference reported by Studio does not excuse a later HTTP mismatch.
  plan.scenarios[1].steps[0].expect=scenarios[1].steps[0].expect;
  writeFileSync(path,JSON.stringify(plan));
  const changed=run(['tests/acceptance.mjs']);
  assert.equal(changed.status,1);
  assert.deepEqual(JSON.parse(changed.stderr),{passed:false,scenario:'bound',step:1,group:'expectation',code:'ERR_ASSERTION'});
});

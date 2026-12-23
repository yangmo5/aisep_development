import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { exportApplication } from '../export/index.mjs';
import { tempFile } from './database.mjs';
import { example, alice } from './example.mjs';

// Exercise the actual release in isolation. No worker handles or fault hooks in the public API.
function release(t) {
  const filename=tempFile(t), root=join(dirname(filename),'release');
  exportApplication({number:1,contract:example(),html:'<html><head></head><body></body></html>'},root);
  const load=name=>import(pathToFileURL(join(root,'app',`${name}.mjs`)));
  const open=async (file=filename)=>(await load('worker')).openWorkers({filename:file});
  return {load,open};
}

async function exercise(start,check) {
  const threads=[], track=thread=>threads.push(thread);
  process.on('worker',track);
  let pool;
  try { pool=await start(); }
  finally { process.off('worker',track); }
  try { await check(pool,threads); }
  finally {
    await pool.close();
    for (const thread of threads) {
      assert.equal(thread.threadId,-1);
      for (const event of ['message','error','exit']) assert.equal(thread.listenerCount(event),0);
    }
  }
}

const create=(pool,qty,key)=>pool.call('command','create',alice,{qty},{idempotencyKey:key});
const read=pool=>pool.call('query','own',alice);
const caps=pool=>pool.call('caps',alice);
const unavailable=action=>assert.rejects(async()=>action(),/Kernel unavailable/);

test('an exported HTTP app keeps serving query and caps after its first reader exits, and reports total reader loss',async t=>{
  const {load}=release(t);
  const {start}=await load('server'), {addAccount}=await load('accounts'), {filename}=await load('local');
  await exercise(()=>start({port:0}),async ({url},threads)=>{
    assert.equal(threads.length,3);
    const [writer,first,second]=threads;
    const password=randomBytes(16).toString('hex');
    await addAccount(filename,alice.id,password,alice);
    const login=await fetch(url+'/api/login',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({login:alice.id,password})});
    assert.equal(login.status,200);
    await login.json();
    const headers={cookie:login.headers.get('set-cookie').split(';')[0],'content-type':'application/json'};
    const api=async (path,input)=>{
      const response=await fetch(url+'/api/'+path,{headers,method:input?'POST':'GET',body:JSON.stringify(input)});
      return {status:response.status,value:await response.json()};
    };
    assert.equal((await api('cmd/create',{qty:3})).status,200);
    assert.equal((await api('q/own')).value.rows[0].qty,3);
    await first.terminate();
    const responses=await Promise.all(['q/own','caps','q/own','caps'].map(path=>api(path)));
    assert.deepEqual(responses.map(r=>r.status),[200,200,200,200]);
    assert.equal(responses[0].value.rows[0].qty,3);
    assert.equal(responses[1].value.queries[0].id,'own');
    await second.terminate();
    for (const path of ['q/own','caps']) {
      assert.deepEqual(await api(path),{status:500,value:{error:{code:'INTERNAL_ERROR'}}});
    }
    assert.ok(writer.threadId>0);
    assert.equal((await api('me')).status,200);
  });
});

test('loss of the second reader under load preserves single-writer order and idempotent receipts',async t=>{
  const {open}=release(t);
  await exercise(open,async (pool,[writer,first,second])=>{
    await second.terminate();
    const results=await Promise.all([create(pool,2,'same'),create(pool,2,'same'),
      pool.call('command','change',alice,{id:1,delta:3}),create(pool,4,'next')]);
    assert.deepEqual(results.map(r=>r.id),[1,1,1,2]);
    assert.equal((await create(pool,3,'same')).code,'IDEMPOTENCY');
    const [rows,allowed]=await Promise.all([read(pool),caps(pool)]);
    assert.deepEqual(rows.rows.map(r=>r.qty),[5,4]);
    assert.equal(allowed.queries[0].id,'own');
    // All dispatches occur before yielding to the worker, so the queue limit is deterministic.
    const queued=Promise.all(Array.from({length:128},()=>read(pool)));
    await unavailable(()=>caps(pool));
    assert.ok((await queued).every(result=>result.status==='ok'));
    assert.equal((await caps(pool)).queries[0].id,'own');
    await first.terminate();
    await unavailable(()=>read(pool));
    await unavailable(()=>caps(pool));
    assert.ok(writer.threadId>0);
    assert.equal((await create(pool,1,'explicit')).id,3);
  });
});

// Drop one real reply after SQLite has finished. Terminating before dispatch would not test
// the ambiguous case where a write committed but the caller never saw its receipt.
function loseReply(t,thread) {
  const emit=thread.emit.bind(thread);
  let receipt;
  t.mock.method(thread,'emit',(event,...args)=>{
    if (event!=='message') return emit(event,...args);
    receipt=args[0].result;
    void thread.terminate();
    return true;
  });
  return ()=>receipt;
}

test('an interrupted read fails visibly, then the survivor handles fresh requests',async t=>{
  await exercise(release(t).open,async (pool,[,first])=>{
    const receipt=loseReply(t,first);
    await unavailable(()=>read(pool));
    assert.equal(receipt().status,'ok');
    assert.deepEqual((await read(pool)).rows,[]);
  });
});

test('a lost write receipt is not silently retried or delegated to a reader',async t=>{
  const {open}=release(t);
  await exercise(open,async (pool,threads)=>{
    const sent=threads.map(w=>t.mock.method(w,'postMessage').mock);
    const receipt=loseReply(t,threads[0]);
    await unavailable(()=>create(pool,3,'original'));
    assert.equal(receipt().id,1);
    await unavailable(()=>create(pool,4,'later'));
    assert.deepEqual(sent.map(m=>m.callCount()),[1,0,0]);
    assert.deepEqual((await read(pool)).rows.map(r=>r.qty),[3]);
  });
  await exercise(open,async pool=>{
    assert.deepEqual(await create(pool,3,'original'),{status:'ok',id:1});
    assert.equal((await read(pool)).rows.length,1);
  });
});

test('explicit close drains accepted work and stops new dispatch immediately on disk and in memory',async t=>{
  const {open}=release(t);
  for (const file of [undefined,':memory:']) await exercise(()=>open(file),async (pool,threads)=>{
    assert.equal(threads.length,file ? 1 : 3);
    const sent=threads.map(w=>t.mock.method(w,'postMessage').mock);
    const accepted=create(pool,1,'last');
    const closing=pool.close(), again=pool.close();
    await unavailable(()=>read(pool));
    await unavailable(()=>create(pool,2,'too-late'));
    assert.deepEqual(await accepted,{status:'ok',id:1});
    await Promise.all([closing,again]);
    assert.deepEqual(sent.map(m=>m.calls.map(c=>c.arguments[0].method)),
      threads.map((_,i)=>i===0 ? ['command','close'] : ['close']));
    await unavailable(()=>caps(pool));
  });
});

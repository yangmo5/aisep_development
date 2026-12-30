import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { topic, adapters } from './bench-simulation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { bench } from '../ladder/bench.mjs';
import { tempFile } from './database.mjs';
import { archivedAdapters, archivedTopics } from './ladder-archives.mjs';

const read = file=>JSON.parse(readFileSync(file,'utf8'));
function options(t,topics,adapterFactory) {
  const dir=dirname(tempFile(t)), set=join(dir,'set'), out=join(dir,'out');
  mkdirSync(set);
  writeFileSync(join(set,'batch.json'),JSON.stringify(topics));
  return {set,out,runs:3,adapterFactory};
}
test('external batches start fresh projects, share budgets with changes, and distinguish 2/3 from 3/3',async t=>{
  const logs=[];
  const opts=options(t,[topic, {...topic,id:'X02'}],({topic,run})=>{
    const log=[];logs.push(log);
    return adapters(topic.id==='X02' && run===2?'browser':undefined,log);
  });
  const result=await bench(opts);
  assert.deepEqual(result,read(join(opts.out,'summary.json')));
  assert.equal(result.mode,'simulated');
  assert.equal(result.overall.singlePassRate,5/6);
  assert.equal(result.overall.threeRunPassRate,1/2);
  assert.equal(result.overall.passedRuns,5);
  assert.equal(result.overall.calls,5*7+4);
  assert.equal(result.overall.tokens,390);
  assert.equal(result.overall.product.calls,5*5+3);
  assert.equal(result.overall.binding.calls,11);
  assert.equal(result.overall.failureCounts.browser,1);
  assert.equal(result.topics[0].threeRunPassRate,1);
  assert.equal(result.topics[1].singlePassRate,2/3);
  assert.equal(result.topics[1].threeRunPassRate,0);
  assert.equal(result.topics[1].runs[1].firstFailureLayer,'browser');
  assert.equal(result.topics[1].runs[1].firstFailureLevel,'L0');
  for (const item of result.topics) for (const run of item.runs) {
    assert.ok(run.ms>=0 && run.tokens<=400000 && run.calls<=20);
    assert.equal(run.levels[0].checks.passed,4);
    if (run.passed) assert.equal(run.levels[1].checks.passed,3);
  }
  assert.equal(logs.length,6);
  for (const log of logs) {
    assert.deepEqual(log[0],{text:topic.say});
    assert.ok(log.every(data=>!JSON.stringify(data).includes(topic.notes) && !JSON.stringify(data).includes(topic.answer)));
    assert.ok(log.filter(data=>!data.caps).every(data=>!data.checks && !data.actors));
  }
  assert.doesNotMatch(JSON.stringify(result),/private notes|Share entries|Disallow empty|alpha/);
  await assert.rejects(bench(opts),/empty/);
});

test('the first actual failing stage is recorded and disagreements cannot pass a benchmark',async t=>{
  const expected={question:'question',contract:'contract',expectation:'expectation',disagreement:'expectation',
    ui:'ui',binding:'binding',check:'check',browser:'browser',transport:'binding',limit:'expectation'};
  const batch=Object.keys(expected).map(id=>{
    const task=structuredClone({...topic,id});
    if (id==='question') task.mustAsk=['Who?'];
    if (id==='check') task.change.checks.at(-1).value=2;
    return task;
  });
  const result=await bench({...options(t,batch,({topic})=>adapters(topic.id)),runs:1});
  assert.equal(result.overall.singlePassRate,0);
  assert.equal(result.overall.threeRunPassRate,null);
  assert.equal(result.overall.tokens,null);
  assert.ok(result.overall.knownTokens>400000);
  for (const item of result.topics) {
    const [run]=item.runs;
    assert.equal(run.firstFailureLayer,expected[item.id],JSON.stringify(run));
    assert.equal(run.firstFailureLevel,item.id==='check'?'L1':'L0');
    if (item.id==='question') assert.equal(run.calls,1);
    if (item.id==='transport') assert.equal(run.tokens,null);
    if (item.id==='disagreement') assert.equal(run.stop,'EXPECTATION_MISMATCH');
    if (item.id==='limit') {
      assert.equal(run.stop,'TOKEN_LIMIT');
      assert.equal(run.calls,2);
    }
  }
});

test('bad and duplicate topics, empty checks, escaping names and missing simulated clients fail before model use',async t=>{
  for (const batch of [[],[topic,topic],[topic,{...topic,id:'x01'}],[{...topic,id:'../escape'}],
    [{...topic,checks:[]}],[{...topic,change:{...topic.change,checks:[]}}]]) {
    let called=false;
    const opts=options(t,batch,()=>{called=true;return adapters()});
    await assert.rejects(bench(opts));
    assert.equal(called,false);
    assert.equal(existsSync(join(opts.out,'summary.json')),false);
  }
  await assert.rejects(bench(options(t,[topic],()=>({}))),/client/iu);
});

test('every archived topic uses the same strict evaluator with per-run metering',async t=>{
  const out=join(dirname(tempFile(t)),'archive');
  const result=await bench({set:archivedTopics,out,runs:1,adapterFactory:args=>archivedAdapters(args)});
  // Preserve the underlying UI diagnostic when this simulated replay fails;
  // tempFile removes the run directory after the original assertion returns.
  for (const item of result.topics) if (!item.runs[0].passed) {
    const folder=join(out,item.id,'run-1',item.runs[0].firstFailureLevel || 'L0');
    for (const name of ['ui-failure-1.json','ui-failure-2.json']) {
      const file=join(folder,name);
      if (existsSync(file)) console.error('archive UI failure',item.id,name,JSON.stringify(read(file).failure));
    }
  }
  assert.equal(result.overall.passedRuns,3,JSON.stringify(result.overall));
  assert.equal(result.overall.calls,33);
  assert.deepEqual(result.topics.map(topic=>topic.runs[0].levels.reduce((n,l)=>n+l.checks.passed,0)),[73,54,40]);
});

test('the CLI records each isolated run without a configured model, including the nonzero exit code', t=>{
  const {set,out}=options(t,[topic]);
  const cli=fileURLToPath(new URL('../ladder/bench.mjs',import.meta.url));
  const block='data:text/javascript,'+encodeURIComponent('globalThis.fetch=()=>{throw Error("offline")}');
  const result=spawnSync(process.execPath,['--import',block,cli,'--set',set,'--runs','3','--out',out],
    {env:{SystemRoot:process.env.SystemRoot ?? '',DEEPSEEK_API_KEY:''},encoding:'utf8'});
  assert.equal(result.status,1);
  const {topics,overall}=read(join(out,'summary.json'));
  assert.deepEqual(JSON.parse(result.stdout),overall);
  assert.equal(overall.totalRuns,3);
  assert.equal(overall.singlePassRate,0);
  assert.equal(overall.threeRunPassRate,0);
  assert.equal(overall.calls,0);
  for(const run of topics[0].runs) assert.equal(run.stop,'MODEL_NOT_CONFIGURED');
});

test('the 20-call ceiling is shared across levels, then cleared on the next run',async t=>{
  const {topicLevels}=await import('../ladder/format.mjs');
  const first=topicLevels(topic)[0];
  const levels=Array.from({length:6},(_,index)=>({...first,id:`L${index}`}));
  const out=join(dirname(tempFile(t)),'limits');
  const result=await bench({set:[{id:'X',levels}],out,runs:2,adapterFactory:()=>adapters()});
  for (const run of result.topics[0].runs) {
    assert.equal(run.stop,'CALL_LIMIT');
    assert.equal(run.firstFailureLevel,'L5');
    assert.equal(run.calls,20);
  }
});

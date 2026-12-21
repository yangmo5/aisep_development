import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { digest } from '../../runtime/storage.mjs';
import { replay } from '../../runtime/replay.mjs';
import { exportApplication } from '../../export/index.mjs';
import { verificationSummary } from '../../gen/expectation.mjs';
import { parseHtml } from '../../gen/pipeline.mjs';
import { node, serve, sha } from '../standalone.mjs';
import { baseline, database, httpChecks, seed } from './checks.mjs';
import { archivedVerification, generate, inspect } from './generate.mjs';
import { bindRevision, validateBinding } from './binding.mjs';
import { original } from './base.mjs';
import { desktop } from './browser.mjs';
import level from '../board/L5.json' with { type:'json' };

const bytes=file=>sha(readFileSync(file));
const json=file=>JSON.parse(readFileSync(file));
const cli=(cwd,...args)=>JSON.parse(node(cwd,['app/cli.mjs',...args]));
const read=file=>readFileSync(file,'utf8');

async function release(old,out,archive,report) {
  let contract,html,extern;
  const generatedDir=join(out,'generation');
  if (!archive) await generate(old,generatedDir);
  const folders=archive ? (existsSync(join(archive,'generation')) ? [join(archive,'generation')] :
    ['live','ui-revision','binding'].map(dir=>join(archive,dir))) : [generatedDir];
  const calls=folders.flatMap(dir=>read(join(dir,'usage.jsonl')).trim().split('\n').map(line=>({...JSON.parse(line),dir})));
  const raw=stage=>{
    const call=calls.findLast(c=>c.stage===stage && c.event==='call');
    assert.equal(call.mode,'live');
    assert.equal(call.finish,'stop');
    assert.match(call.output,/^raw\/\d+\.txt$/u);
    return read(join(call.dir,call.output));
  };
  const hash=json(join(folders[0],'generation.json')).hash;
  // A rejected alignment revision can be the last raw reply. Use the accepted, self-tested candidate.
  for (const call of calls.filter(c=>c.stage==='contract' && c.finish==='stop').reverse()) {
    assert.equal(call.mode,'live');
    assert.match(call.output,/^raw\/\d+\.txt$/u);
    let generated;
    try { generated=JSON.parse(read(join(call.dir,call.output))); } catch { continue; }
    const candidate=generated?.contract ?? generated;
    if (digest(candidate)!==hash) continue;
    contract=candidate;
    extern=generated.extern;
    break;
  }
  assert.ok(contract);
  html=parseHtml(raw('ui'));
  assert.equal(digest(contract),hash);
  assert.equal(html,read(join(calls.findLast(c=>c.stage==='ui').dir,'ui/index.html')));
  assert.ok(calls.every(c=>c.event==='call' && Number.isSafeInteger(c.tokens)));
  report.modelCalls=archive?0:calls.length;
  report.generation={calls:calls.length,tokens:calls.reduce((n,c)=>n+c.tokens,0)};
  assert.ok(report.generation.calls<=level.budget.calls && report.generation.tokens<=level.budget.tokens);
  if (archive) {
    report.binding=await bindRevision({ask:async()=>raw('binding'),dir:out,contract,html,externDir:join(folders[0],'extern')});
  } else {
    const {binding,controls}=json(join(generatedDir,'bindings.json'));
    report.binding=validateBinding(binding,contract,controls);
  }
  assert.ok(contract.sources.some(s=>s.text.includes(level.text)));
  report.release={version:level.version,hash:digest(contract),html:sha(html)};
  let verification;
  if (calls.some(c=>c.stage==='expectation')) {
    verification={...json(join(folders[0],'expectations.json')),...json(join(folders[0],'comparison.json'))};
    assert.deepEqual(verification.scenarios,JSON.parse(raw('expectation')).scenarios);
  } else if (archive) verification=archivedVerification(contract);
  report.verification=verificationSummary(verification);
  return {number:level.version,contract,html,extern,verification};
}

// Repeat refusal paths on copies of the very same 200-row source, including real sidecars.
function negatives(dir,old,app) {
  const checks=[];
  for (const kind of ['mapping','invariant','stale','version','journal','wal']) {
    using trial=mkdtempDisposableSync(join(dir,'reject-'));
    const src=join(trial.path,'V4'), dest=join(trial.path,'V5');
    cpSync(old,src,{recursive:true});
    const spec=structuredClone(app);
    if (kind==='invariant') spec.contract.invariants.push({id:'never',sources:[spec.contract.sources[0].id],check:false});
    exportApplication(spec,dest);
    const file=database(src);
    let active;
    try {
      let args=['preview',src];
      if (kind==='mapping') {
        writeFileSync(join(dest,'bad.json'),JSON.stringify({sql:'DROP TABLE message'}));
        args.push('bad.json');
      } else if (kind!=='invariant') {
        const {proof}=cli(dest,'preview',src);
        args=['upgrade',src,proof];
        if (kind==='version') {
          const path=join(src,'version.json');
          writeFileSync(path,JSON.stringify({...json(path),number:9}));
        } else {
          active=new DatabaseSync(file);
          if (kind==='journal') active.exec('BEGIN IMMEDIATE');
          if (kind==='wal') active.exec('PRAGMA journal_mode=WAL');
          active.exec(`INSERT INTO message(_rev,_createdAt,_createdBy,content,approved)
            VALUES(1,'2026-12-21T11:00:00Z','学生甲','预演后写入',0)`);
        }
      }
      const before=bytes(file);
      const child=spawnSync(process.execPath,['app/cli.mjs',...args],{cwd:dest,windowsHide:true,encoding:'utf8',timeout:10000});
      assert.equal(child.status,1);
      const {code}=JSON.parse(child.stderr.trim().split('\n').find(line=>line.startsWith('{')));
      assert.equal(code,['wal','journal'].includes(kind)?'SIDECAR':kind.toUpperCase());
      assert.equal(bytes(file),before);
      if (active) assert.equal(active.prepare('SELECT content FROM message WHERE _id=201').get().content,'预演后写入');
      assert.ok(!existsSync(database(dest)));
      checks.push({kind,code,unchanged:true,noTarget:true});
    } finally {active?.close();}
  }
  return checks;
}

export async function verifyUpgrade({out,base,archive}) {
  const start=performance.now();
  using scratch=mkdtempDisposableSync(join(tmpdir(),'l5-'));
  const dir=scratch.path, old=join(dir,'V4'), next=join(dir,'V5'), browser=join(dir,'desktop');
  const report={mode:archive?'archive':'live',highest:null,checks:level.checks.map(({id})=>({id,passed:false}))};
  const step=phase=>{report.phase=phase;console.log(phase);};
  function pass(id) {
    assert.equal(report.checks.find(c=>!c.passed)?.id,id);
    report.checks.find(c=>c.id===id).passed=true;
    console.log(id);
  }
  try {
    step('K7');
    report.base=await original(base,old);
    const {before,users}=await seed(old);
    const initial=bytes(database(old));
    pass('L5.1');
    step('Generation');
    const app=await release(old,out,archive,report);
    exportApplication(app,next);
    const externDir=join(next,'extern');
    assert.equal(replay(app.contract,app.contract.scenarios,{externDir}).passed,true);
    report.ui=await inspect(app.contract,app.html,{externDir});
    step('Rehearsal');
    const review=cli(next,'preview',old);
    assert.equal(bytes(database(old)),initial);
    assert.ok(!existsSync(database(next)));
    assert.equal(review.stats.rows.message,200);
    assert.equal(review.stats.accounts,4);
    assert.equal(review.stats.sequences.message,200);
    assert.equal(review.stats.integrity,'ok');
    assert.equal(review.stats.foreignKeyErrors,0);
    assert.equal(review.stats.invariants,app.contract.invariants.length);
    report.preview={from:review.from,to:review.to,stats:review.stats,originalUnchanged:true};
    step('Fail-closed checks');
    report.rejections=negatives(dir,old,app);
    step('Cutover');
    const result=cli(next,'upgrade',old,review.proof);
    assert.deepEqual(result.stats,review.stats);
    assert.equal(result.version,5);
    assert.equal(bytes(database(old)),initial);
    const backup=join(next,result.backup);
    assert.equal(bytes(backup),initial);
    const restored=join(dir,'restore');
    await original(old,restored);
    node(restored,['app/cli.mjs','restore',backup]);
    assert.equal(bytes(database(restored)),initial);
    report.backup={exactCopy:true,restoredWithV4:true};
    pass('L5.2');pass('L5.3');
    cpSync(next,browser,{recursive:true,filter:path=>!['backups','rehearsals'].includes(relative(next,path))});
    assert.equal(bytes(database(browser)),bytes(database(next)));
    step('HTTP');
    await serve(next,url=>httpChecks({url,users,before,file:database(next),contract:app.contract,binding:report.binding,report,pass}));
    step('Chrome');
    await serve(browser,async url=>{report.browser=await desktop(url,users,out,report.binding);});
    assert.equal(baseline(database(browser)).rows[0].content,level.seed.samples[0].edit);
    pass('L5.9');
    step('Packaged acceptance');
    const final=bytes(database(next));
    report.acceptance=JSON.parse(node(next,['tests/acceptance.mjs']));
    assert.equal(report.acceptance.passed,true);
    assert.equal(bytes(database(next)),final);
    assert.equal(bytes(database(old)),initial);
    assert.ok(report.checks.every(c=>c.passed));
    report.highest='L5';
    step('Complete');
    return report;
  } finally {
    report.ms=Math.round(performance.now()-start);
    writeFileSync(join(out,'summary.json'),JSON.stringify(report,null,2)+'\n');
  }
}

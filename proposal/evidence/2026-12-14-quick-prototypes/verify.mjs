// Validate the archived experiment without a model, browser or running server.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const dir=import.meta.dirname,code=path.resolve(dir,'../../../code');
const read=file=>fs.readFileSync(path.resolve(dir,file),'utf8').replace(/^\uFEFF/u,'').trim();
const json=f=>JSON.parse(read(f));
const lines=f=>read(f+'.jsonl').split(/\r?\n/u).map(line=>JSON.parse(line));
const hash=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const cases=json('cases.json'),pilots=json('pilots.json'),direct=json('direct-runs.json'),downloads=lines('downloads');
const counts={};
for(const name of ['studio','offline','direct','replay']) {
  const rows=lines(name).filter(r=>r.system);
  let passed=0,failed=0,unreachable=0;
  for(const c of cases) {
    const checks=rows.filter(r=>r.id===c.id);
    const seen=[];
    for(const row of checks) {
      assert.equal(row.system,name==='replay'?'studio':name);
      if(row.unreachable){seen.push(...row.unreachable);unreachable+=row.unreachable.length;continue;}
      assert.equal(row.label,c.checks[row.check-1]);assert.equal(typeof row.pass,'boolean');
      seen.push(row.check);if(row.pass)passed++;else failed++;
    }
    assert.deepEqual(seen.sort((a,b)=>a-b),c.checks.map((_,i)=>i+1));
  }
  counts[name]={passed,failed,unreachable};
  assert.deepEqual([passed,failed,unreachable],name==='direct'?[15,1,7]:[23,0,0]);
}
let tokens=0;
for(const [index,c] of cases.entries()) {
  const p=pilots.find(p=>p.id===c.id),d=direct.find(d=>d.id===c.id),file=downloads.find(f=>f.id===c.id);
  const run=lines('model').find(row=>row.id===c.id && row.trial);
  assert.equal(p.text,c.text);assert.equal(p.calls,1);assert.equal(p.status,'prototype');assert.equal(run.draftHash,p.draftHash);
  assert.equal(run.meta.usage.total_tokens,p.totalTokens);assert.equal(run.trial.working.hash,p.hash);assert.equal(run.trial.count,0);
  assert.equal(file.project,p.project);assert.ok(d.prompt.startsWith(c.text+'\n\n'));assert.equal(d.options.maxTokens,200000);
  if(index<2){assert.ok(d.ok && d.hasScript);assert.equal(d.usageSummary.total,d.usageSummary.input+d.usageSummary.output+d.usageSummary.cacheHit);}
  else {assert.equal(d.code,'DSH_TOKEN_LIMIT');assert.ok(!d.hasScript && d.detail.includes('221728'));}
  tokens+=p.totalTokens;
  if(process.argv.includes('--local')) {
    assert.equal(hash(path.join(code,'data/quick-direct-UBMaWk',c.id,'index.html')),d.sha256);
    assert.equal(hash(path.join(code,'data/studio-collections-ZmtqvP/exports',c.id+'.html')),file.sha256);
  }
}
assert.equal(tokens,2025);
for(const p of pilots)assert.equal(p.totalTokens,p.usage.reduce((n,e)=>n+e.totalTokens,0));
const reading=pilots.find(p=>p.id==='reading');assert.equal(reading.revision,3);
assert.deepEqual(reading.simulatedAdoption.objects,['action.collection.add','action.collection.edit']);
assert.equal(pilots.find(p=>p.id==='short-first').status,'intake-clarification');
assert.equal(pilots.find(p=>p.id==='short').status,'prototype');
assert.equal(lines('replay').filter(r=>r.identicalDraft===true).length,4);
assert.equal(lines('language').length,8);assert.equal(lines('reading-change').length,4);
assert.match(read('regression-summary.txt'),/tests 750[\s\S]*pass 749[\s\S]*fail 0[\s\S]*skipped 1/u);
assert.match(read('additional-tests.txt'),/pass 6[\s\S]*fail 0/u);
console.log(JSON.stringify({counts,tokens,checkedLocalFiles:process.argv.includes('--local')}));

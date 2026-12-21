// Reproduce G1/G2 evidence offline. The adapter is mandatory and has no network fallback.
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bench } from '../ladder/bench.mjs';
import { archivedAdapters, archivedTopics, compareArchive } from './ladder-archives.mjs';
import { simulation } from './ladder-simulation.mjs';
import { simulate } from './sister-simulation.mjs';

function simulated({topic}) {
  const client=topic.id==='board' ? simulation((value,stage)=>{
    if (stage!=='binding') return value;
    const {roles,actions,topics,button}=value;
    return {roles,entities:{留言:'message'},topics,button,ambiguous:[],
      actions:Object.fromEntries(Object.entries(actions).map(([name,{id}])=>[name,{id,inputs:id==='publish'?{正文:'body'}:{}}])),
      queries:[{id:'browse',fields:{正文:'body'}}]};
  }) : simulate(topic.id);
  return {client,
    inspect:async()=>({controls:['提交']}),smoke:async()=>({passed:true,simulated:true})};
}
const out=process.argv[2];
if (!out) throw new Error('Supply a new scratch directory');
mkdirSync(out,{recursive:true});
assert.deepEqual(readdirSync(out),[]);
const evidence={modelCalls:0,billedTokens:0,runs:3,topics:[]};
for (const [mode,adapterFactory] of [['simulation',simulated],['archive',args=>archivedAdapters(args,true)]]) {
  const result=await bench({set:archivedTopics,out:join(out,mode),runs:3,adapterFactory});
  console.log(mode,JSON.stringify(result.overall));
  assert.equal(result.overall.passedRuns,9);
  assert.equal(result.overall.threeRunPassRate,1);
  for (const topic of result.topics) {
    const {id,runs,singlePassRate,threeRunPassRate}=topic;
    const samples=runs.map(({run,calls,tokens,ms,levels})=>{
      const observed=levels.map(({id,checks})=>({id,...checks}));
      if (mode==='archive') {
        const reference=archivedTopics.find(x=>x.id===id);
        const matched=compareArchive(reference,join(out,mode,id,`run-${run}`));
        assert.ok(matched.every(c=>c.desktop && c.matched===c.passed));
        for (const [i,row] of observed.entries()) row.matched=matched[i].matched;
      }
      return {run,calls,tokens,ms,levels:observed};
    });
    evidence.topics.push({mode,id,singlePassRate,threeRunPassRate,samples});
  }
  evidence[mode]=result.overall;
}

// Also exercise the public directory loader with the brief's first-round + change format.
// This is a separate smoke sample. The full historical step sequences above stay untouched.
const input=join(out,'input');
mkdirSync(input);
const batch=archivedTopics.map(({id,levels:[first,next]})=>{
  const {say,answer,mustAsk,actors,checks}=first;
  // The historical first two levels used separate databases. With continuity, keep the original row visible.
  const after=id==='board' ? [checks.at(-1), ...next.checks.filter(s=>Object.hasOwn(actors,s.by) && !s.list)] :
    next.checks.slice(next.checks.findIndex(s=>s.adopt)+1).filter(s=>s.by || s.reopen);
  const plain=rows=>rows.map(({codes,...step})=>step);
  return {id,category:id==='signup'?'C':'B',say,answer,mustAsk,actors,checks:plain(checks),
    change:{say:next.say,answer:next.answer,checks:plain(after)}};
});
writeFileSync(join(input,'batch.json'),JSON.stringify(batch));
const disk=await bench({set:input,out:join(out,'from-disk'),runs:3,adapterFactory:simulated});
console.log('from-disk',JSON.stringify(disk.overall));
assert.equal(disk.overall.passedRuns,9);
assert.equal(disk.overall.threeRunPassRate,1);
for (const item of disk.topics) for (const run of item.runs) {
  const path=join(out,'from-disk',item.id,`run-${run.run}`,'L1/change.json');
  const change=JSON.parse(readFileSync(path,'utf8'));
  assert.deepEqual(change.versions,[1,2]);
  assert.equal(change.previews[0].clearedRows,0);
}
evidence.directorySmoke={...disk.overall,checksPerRun:Object.fromEntries(disk.topics.map(t=>
  [t.id,t.runs[0].levels.map(l=>l.checks.passed)]))};
writeFileSync(join(out,'offline.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'});

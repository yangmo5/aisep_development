// Reproduce G1/G2 evidence offline. The adapter is mandatory and has no network fallback.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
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
writeFileSync(join(out,'offline.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'});

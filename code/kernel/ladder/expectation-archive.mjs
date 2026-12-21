// Recompute independent expectations from the original confirmed conversation, never from the authored tests.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateContract } from '../gen/pipeline.mjs';
import { createMeter } from '../gen/usage.mjs';
import { digest } from '../runtime/storage.mjs';
import levels from './board/levels.json' with {type:'json'};
import change from './board/L3.json' with {type:'json'};
import upgrade from './board/L5.json' with {type:'json'};

const out=process.argv[2];
mkdirSync(out,{recursive:true});
assert.deepEqual(readdirSync(out),[]);
const meter=createMeter(out), report={levels:[]};
const read=path=>readFileSync(new URL(`../../../proposal/evidence/2026-12-21-${path}`,import.meta.url),'utf8');
const k6=id=>read(`K6/live-2/raw/0${id}.txt`);
let sources=[];
try {
  for (const [index,level] of [...levels,change,upgrade].entries()) {
    const dir=join(out,level.id), live=meter.forLevel(level.id);
    mkdirSync(dir);
    const raw=index===4 ? read('K8/integrated/generation/raw/01.txt') : k6(2*(index+1));
    const parsed=JSON.parse(raw), original=parsed.contract??parsed;
    const resume=index===0 ? {decisions:JSON.parse(k6(1)).decisions,answer:level.answer.replace('，','，\n')} : undefined;
    const result=await generateContract({dir,sources,text:level.say??level.text,resume,
      ask:(stage,prompt,data,retry=0)=>stage==='contract' && !retry ? raw : live(stage,prompt,data,retry)});
    sources=result.verification.sources;
    const {aligned,passedIds,scenarios}=result.verification;
    const summary={level:level.id,candidate:index===4?'K8 integrated':'K6 live-2',hash:digest(original),
      unchanged:digest(original)===digest(result.contract),aligned,passed:passedIds.length,total:scenarios.length};
    report.levels.push(summary);
    console.log(JSON.stringify(summary));
  }
} finally {
  report.usage=meter.summary();
  writeFileSync(join(out,'summary.json'),JSON.stringify(report,null,2)+'\n');
}

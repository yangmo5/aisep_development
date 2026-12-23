// Deliberately opt-in. Running the node:test suite cannot dispatch paid requests.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { join, resolve } from 'node:path';
import { loadEnvFile, resolveModelConfig } from '../../agent-v1/server/model.mjs';
import { runSemanticExperiment } from '../gen/semantic-draft.mjs';
import { createMeter } from '../gen/usage.mjs';

export const examples = {
  score:{text:'我想做个自己用的乒乓球记分牌，左右两边都能一键加一分，能把比分清零重新开始。',
    answer:'按 11 分制，10 平后必须领先 2 分才获胜。决出胜者后停止双方加分，清零即可重新开始。'},
  list:{text:'我想做个自己用的购物清单，输入物品名称就能添加，可以勾选已买，也能取消勾选。',
    answer:'同名物品允许重复添加，勾选或取消只影响点的那一条。每个人只能查看和修改自己添加的物品。'},
};
// Sequences and terminal observations fixed before asking the model. Scoring
// expectations never come from the submitted formula or its built-in scenarios.
export const plans = [
  ['L'.repeat(11),[11,0]], ['R'.repeat(11),[0,11]],
  ['LR'.repeat(9)+'LL',[11,9]], ['RL'.repeat(9)+'RR',[9,11]],
  ['LR'.repeat(10)+'LL',[12,10]], ['RL'.repeat(10)+'RR',[10,12]],
  ['LR'.repeat(10)+'LRRLLL',[14,12]], ['RL'.repeat(10)+'RLLRRR',[12,14]],
];
const save=(file,data)=>writeFileSync(file,JSON.stringify(data,null,2)+'\n',{flag:'wx'});

// Reserve before dispatch. Both domains, manual reruns and model corrections
// share the same eight slots even if a process dies before writing usage.jsonl.
export function liveAsk(root,run,ask,limit=8) {
  if (![2,8].includes(limit)) throw new Error('Invalid slot cap');
  return async (stage,prompt,data,retry=0)=>{
    for(let slot=1;slot<=limit;slot++) {
      try { save(join(root,`slot-${slot}.json`),{run,stage,retry}); }
      catch(e) { if (e.code==='EEXIST') continue; throw e; }
      return ask(stage,prompt,data,retry);
    }
    throw Object.assign(new Error('LIVE_LIMIT'),{code:'LIVE_LIMIT'});
  };
}

export function archivedDraft(dir,source) {
  const read=file=>readFileSync(join(dir,file),'utf8');
  const entry=JSON.parse(read('usage.jsonl').split(/\r?\n/u)[0]);
  if (!isDeepStrictEqual(JSON.parse(read('request.json')),source) || entry.event!=='call' || entry.mode!=='live' ||
      entry.model!=='deepseek-flash' || entry.stage!=='semanticDraft' || entry.output!=='raw/01.txt' || entry.finish!=='stop') {
    throw new Error('Mismatched draft or sources');
  }
  return read('raw/01.txt');
}

if (import.meta.main) {
  const [flag,root,name,run,...options]=process.argv.slice(2);
  const source=options.find(option=>option.startsWith('--draft='))?.slice(8);
  const allowRevision=!options.includes('--single');
  const mapOnly=options.includes('--map-only');
  if (mapOnly && !source) throw new Error('A separate mapping check requires a metered live draft');
  if (source!==undefined && !/^[a-z]+-[1-9]\d*$/u.test(source)) throw new Error('Invalid draft run ID');
  if (flag!=='--live' || !root || !Object.hasOwn(examples,name) || !/^[a-z]+-[1-9]\d*$/u.test(run ?? '')) {
    throw new Error('Use --live <shared-output-root> <score|list> <unique-run-id>');
  }
  const config=resolveModelConfig(loadEnvFile(resolve(import.meta.dirname,'../../.env'),{...process.env}));
  if (config.model!=='deepseek-flash' || !config.apiKey) throw new Error('DeepSeek Flash is not configured');
  const dir=join(root,run);
  mkdirSync(root,{recursive:true});
  mkdirSync(dir);
  save(join(dir,'request.json'),examples[name]);
  const meter=createMeter(dir);
  const archived=source && archivedDraft(join(root,source),examples[name]);
  // A separately authorized mapping check has its own two reservations and
  // an inspectable prompt. Never reopen slots in an earlier experiment.
  const dispatch=meter.forLevel(name);
  const send=liveAsk(mapOnly?dir:root,run,(stage,prompt,data,retry)=>{
    if (mapOnly) {
      if (stage!=='semanticMap') throw new Error('Expected mapping only');
      save(join(dir,`input-${retry+1}.json`),{stage,prompt,data,retry});
    }
    return dispatch(stage,prompt,data,retry);
  },mapOnly?2:8);
  const ask=(stage,...args)=>stage==='semanticDraft' && archived ? archived : send(stage,...args);
  const start=performance.now();
  let result;
  try { result=await runSemanticExperiment({...examples[name],ask,allowRevision}); }
  catch(e) { result={ok:false,interrupted:e.code ?? 'UNKNOWN'}; }
  const elapsedMs=Math.round(performance.now()-start);
  const usage=meter.summary();
  save(join(dir,'semantic.json'),{...result,draftSource:source,allowRevision,elapsedMs,usage});
  console.log(JSON.stringify({run,ok:result.ok,interrupted:result.interrupted,diagnostic:result.diagnostic,elapsedMs,usage}));
  if(!result.ok) process.exitCode=1;
}

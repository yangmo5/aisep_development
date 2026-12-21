import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep, isAbsolute } from 'node:path';
import { parseArgs } from 'node:util';
import { limits } from '../gen/usage.mjs';
import { parseUnique, topicLevels } from './format.mjs';
import { empty, runLadder, save } from './runner.mjs';

const stages=['question','contract','expectation','ui','binding','check','browser'];
const safeId = id => typeof id==='string' && /^[\p{L}\p{N}_-]+$/u.test(id) && !/^(?:con|prn|aux|nul|com\d|lpt\d)$/iu.test(id);

// Read the entire batch up front. Only known authoring fields reach the evaluator, never notes or file names.
function loadSet(path,out) {
  const root=resolve(path);
  const directory=statSync(root).isDirectory();
  const rel=relative(root,out);
  if (directory && rel!=='..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) throw new Error('Output must be outside the input set');
  const files=directory ? readdirSync(root,{withFileTypes:true}).filter(f=>f.isFile() && /\.json$/iu.test(f.name))
    .map(f=>join(root,f.name)).sort() : [root];
  return files.flatMap(file=>{
    let batch;
    try { batch=parseUnique(readFileSync(file,'utf8').replace(/^\uFEFF/u,'')); }
    catch { throw new Error('Invalid JSON in topic set'); }
    if (!Array.isArray(batch)) batch=[batch];
    if (!batch.length) throw new Error('Empty topic batch');
    return batch.map(entry=>({id:entry.id,levels:topicLevels(entry)}));
  });
}

function summarizeRun(report,run,ms) {
  const {usage,levels,highest,to,stop}=report;
  const failed=levels.find(level=>!level.passed);
  const passed=highest===to && !failed && !stop && usage.complete && !usage.stopped;
  return {run,passed,ms,highest,stop:stop ?? null,
    firstFailureLevel:failed?.id ?? null,firstFailureLayer:failed?.failureLayer ?? null,
    calls:usage.calls,tokens:usage.tokens,knownTokens:usage.knownTokens,product:usage.product,binding:usage.binding,
    levels:levels.map(({id,passed,checks,ms,product,binding,failureLayer})=>({id,passed,checks,ms,
      calls:product.calls+binding.calls,tokens:product.unknown || binding.unknown ? null : product.tokens+binding.tokens,
      failureLayer:failureLayer ?? null}))};
}

function totals(items) {
  const sum=key=>items.reduce((total,item)=>total+item[key],0);
  return {calls:sum('calls'),tokens:items.every(item=>item.tokens!==null) ? sum('tokens') : null,knownTokens:sum('knownTokens'),ms:sum('ms')};
}
function metrics(runs) {
  const passedRuns=runs.filter(r=>r.passed).length;
  const first=runs.find(r=>!r.passed);
  const failureCounts=Object.fromEntries(stages.map(key=>[key,runs.filter(r=>r.firstFailureLayer===key).length]));
  return {totalRuns:runs.length,passedRuns,singlePassRate:passedRuns/runs.length,
    firstFailureLevel:first?.firstFailureLevel ?? null,firstFailureLayer:first?.firstFailureLayer ?? null,failureCounts,
    ...totals(runs),product:totals(runs.map(r=>r.product)),binding:totals(runs.map(r=>r.binding))};
}

export async function bench({set,out,runs=3,adapterFactory,authoring='rdl'}) {
  if (!['rdl','thin'].includes(authoring)) throw new Error('Unknown authoring mode. Use rdl or thin.');
  if (!set || !out || !Number.isSafeInteger(runs) || runs<1) throw new Error('Use --set <directory> --runs 3 --out <empty-directory>');
  out=resolve(out);
  // Only the offline test harness supplies already frozen level sequences. CLI input always goes through topicLevels.
  const topics=Array.isArray(set) && adapterFactory ? set : loadSet(set,out);
  if (!topics.length) throw new Error('No topics');
  const ids=new Set();
  for (const {id,levels} of topics) {
    if (!safeId(id) || ids.has(id.toLowerCase())) throw new Error('Invalid or duplicate topic id');
    ids.add(id.toLowerCase());
    if (!levels.length || levels.some(l=>!safeId(l.id) || !l.checks.length)) throw new Error('Invalid levels');
  }
  empty(out);
  const summaries=[];
  for (const topic of topics) {
    const dir=join(out,topic.id), samples=[];
    for (let run=1;run<=runs;run++) {
      const folder=join(dir,`run-${run}`);
      const adapters=adapterFactory ? await adapterFactory({topic,run,out:folder}) : {};
      if (adapterFactory && typeof adapters?.client?.chat!=='function') throw new Error('Offline adapter requires a client');
      const {client,inspect,smoke}=adapters;
      const started=performance.now();
      const report=await runLadder({suite:topic.id,levels:structuredClone(topic.levels),to:topic.levels.at(-1).id,
        out:folder,strict:true,client,inspect,smoke,authoring});
      const sample=summarizeRun(report,run,Math.round(performance.now()-started));
      samples.push(sample);
      writeFileSync(join(folder,'bench.json'),JSON.stringify(sample,null,2)+'\n');
    }
    const summary={id:topic.id,...metrics(samples),threeRunPassRate:runs===3 ? Number(samples.every(r=>r.passed)) : null,runs:samples};
    summaries.push(summary);
    save(dir,summary);
  }
  const stable=runs===3 ? summaries.filter(s=>s.threeRunPassRate===1).length : null;
  const result={format:'aisep-bench/1',authoring,mode:adapterFactory?'simulated':'live',runs,limits,topics:summaries,
    overall:{topics:topics.length,...metrics(summaries.flatMap(s=>s.runs)),threeRunPassedTopics:stable,
      threeRunPassRate:stable===null ? null : stable/topics.length}};
  save(out,result);
  return result;
}

if (import.meta.main) {
  const {values}=parseArgs({options:{authoring:{type:'string'},set:{type:'string'},runs:{type:'string',default:'3'},out:{type:'string'}}});
  const result=await bench({...values,runs:Number(values.runs)});
  console.log(JSON.stringify(result.overall));
  if (result.overall.passedRuns!==result.overall.totalRuns) process.exitCode=1;
}

import assert from 'node:assert/strict';
import {existsSync,readFileSync,readdirSync,statSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {isDeepStrictEqual as same} from 'node:util';
import {evidence,hash,readJson,repo,repoPath,writeJson} from '../visual.mjs';

// Read receipts, never create a meter or submit a model request. A later browser pass
// may supply a subset of cells. Keep every pass in chronological order in the report.
const [folder,layout,...checks]=process.argv.slice(2);
const root=resolve(folder);
assert.ok(dirname(root)===evidence && /^live-second-/.test(basename(root)));
const manifest=readJson(join(root,'manifest.json')), summary=readJson(join(root,'summary.json'));
assert.ok(manifest.mode==='live' && manifest.round===2 && manifest.effort==='low' && manifest.configConsistent && manifest.preflight);
const pre=resolve(repo,dirname(dirname(manifest.preflight)));
const digest=file=>hash(readFileSync(file));
const lines=file=>readFileSync(file,'utf8').split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s));
const receipts=readdirSync(join(evidence,'live-requests')).map(name=>[name.slice(0,-5),readJson(join(evidence,'live-requests',name))]);
const seen=new Set(), cells=[];
const views=checks.map(name=>{
  assert.ok(/^check-[\w-]+$/.test(name));
  const report=readJson(join(root,name,'summary.json'));
  assert.ok(report.mode==='live' && report.generation===basename(root));
  for(const [file,value] of Object.entries(report.styleHashes)) {
    const source=Object.keys(manifest.sources).find(p=>p.endsWith('/'+file));
    assert.ok(manifest.sources[source]===value);
  }
  return {name,report};
});
assert.ok(views.length && /^layout-[\w-]+$/.test(layout));
const renders=readJson(join(root,layout,'summary.json'));
assert.ok(renders.actualCalls===0 && renders.cssHash===manifest.sources['code/kernel/client/aisep-base.css']);
const sum=(entries,field)=>entries.reduce((s,r)=>s+(r[field]??0),0);
function totals(rows){
  const events=rows.flatMap(row=>row.calls), screens=rows.flatMap(row=>row.latest);
  return {cells:rows.length,generated:rows.filter(r=>r.status==='generated').length,firsts:events.filter(c=>!c.retry).length,
    calls:events.length,retries:sum(events,'retry'),knownTokens:sum(events,'tokens'),unknown:events.filter(c=>c.tokens==null).length,
    input:sum(events,'promptTokens'),output:sum(events,'completionTokens'),ms:sum(events,'ms'),
    passed:screens.filter(r=>r.passed).length,strictPassed:screens.filter(r=>r.passed && !r.supplemental && !r.protocolGaps).length,checked:screens.length,shots:sum(screens,'shots'),writes:sum(screens,'writes'),
    enter:sum(screens,'enter'),clicks:sum(screens,'clicks'),focusVisible:sum(screens,'focusVisible'),
    denials:sum(screens,'denials'),reloads:sum(screens,'reloads'),overflow:sum(screens,'overflow')};
}
for(const spec of manifest.plan){
  const {case:id,arm}=spec, dir=join(root,id,arm),result=readJson(join(dir,'result.json'));
  const first=join(dir,'request-1.json');
  assert.ok(digest(first)===digest(join(pre,id,arm,'request-1.json')) && digest(first)===digest(join(repo,manifest.sourceProof.authorInputs,id,arm,'request-1.json')));
  const usage=join(dir,'usage.jsonl');
  const calls=existsSync(usage)?lines(usage).filter(row=>row.event==='call'):[];
  assert.ok(result.calls===calls.length && calls.length<=2 && (spec.mode==='candidate' || calls.length===0));
  if(calls.length)assert.ok(result.modelConfigConsistent);
  for(const call of calls){
    assert.ok(call.mode==='live' && call.stage==='ui' && call.reasoningEffort==='low' && [0,1].includes(call.retry));
    const request=readJson(join(dir,`request-${call.retry+1}.json`));
    const k=hash(JSON.stringify([call.model,request.effort,request.prompt,request.data]));
    assert.ok(!seen.has(k) && request.retry===call.retry && request.effort==='low' && !('scenarios' in request.data.contract));
    assert.ok(receipts.some(([key,c])=>key===k && c.run===repoPath(dir) && c.attempt===call.retry+1));
    if(!call.retry) assert.ok(k===spec.requestHash);
    else {
      const {previousOutput,failure,...common}=request.data;
      const firstRequest=readJson(first);
      assert.ok(same(common,firstRequest.data) && firstRequest.prompt===request.prompt && ['OUTPUT_TRUNCATED','UI_INVALID'].includes(failure.code));
    }
    seen.add(k);
    call.requestDigest=k;
    if(call.output){call.outputHash=digest(join(dir,call.output));call.bytes=statSync(join(dir,call.output)).size;}
  }
  const history=[];
  for(const {name,report} of views)for(const s of report.cells.filter(v=>v.case===id && v.arm===arm && v.checked)){
    const path=[name,id,arm,s.surface].join('/'), doc=readJson(join(root,path,'result.json'));
    assert.equal(doc.passed,s.passed);
    const actions=doc.steps.flatMap(step=>step.actions);
    const shots=readdirSync(join(root,path)).filter(f=>f.endsWith('.png'));
    const keyboard=actions.filter(a=>a.method==='Tab+Enter'),clicks=actions.filter(a=>a.method==='click');
    if(doc.passed)assert.ok(actions.length===doc.writes && actions.length===keyboard.length+clicks.length && doc.steps.every(step=>!step.screenshot||shots.includes(step.screenshot)));
    history.push({path,surface:s.surface,passed:s.passed,startedAt:doc.startedAt,finishedAt:doc.finishedAt,failure:doc.failure?.split('\n')[0],
      supplemental:report.supplemental,protocolGaps:doc.protocolGaps?.length||0,
      writes:doc.writes,enter:keyboard.length,clicks:clicks.length,focusVisible:keyboard.filter(a=>a.keyboard.focusVisible).length,
      denials:doc.steps.filter(s=>s.denial).length,reloads:doc.steps.filter(s=>s.reload&&s.visible).length,
      viewport:doc.steps.find(s=>s.css)?.css.viewport,shots:shots.length,files:shots,overflow:doc.steps.filter(s=>s.css?.documentHorizontalOverflow).length});
  }
  const latest=['studio','standalone'].map(s=>history.findLast(r=>r.surface===s)).filter(Boolean);
  const strict=['studio','standalone'].map(s=>history.findLast(r=>r.surface===s && !r.supplemental)).filter(Boolean);
  if(result.status==='generated')assert.ok(latest.length===2 && strict.length===2);
  for(const r of latest.filter(r=>r.supplemental))assert.ok(r.protocolGaps && strict.some(s=>s.surface===r.surface&&!s.passed));
  const computed=renders.cells.find(r=>r.case===id && r.arm===arm);
  const failures=readdirSync(dir).filter(name=>/^ui-failure-\d+\.json$/.test(name));
  cells.push({...spec,status:result.status,code:result.code,startedAt:result.startedAt,finishedAt:result.finishedAt,failures,calls,
    archive:result.archive,reuse:result.reused,htmlHash:result.htmlHash,history,strict,latest,layout:computed});
}
assert.ok(seen.size===summary.actualCalls && receipts.filter(([,v])=>v.run.startsWith(repoPath(root)+'/')).length===seen.size);
const fresh=cells.filter(r=>r.mode==='candidate');
assert.ok(fresh.length===6 && totals(fresh).firsts<=6 && totals(fresh).retries<=6);
const result={generation:basename(root),startedAt:summary.startedAt,finishedAt:summary.finishedAt,wallMs:Date.parse(summary.finishedAt)-Date.parse(summary.startedAt),
  configConsistent:manifest.configConsistent,effort:manifest.effort,maxParallel:manifest.maxParallel,uniquePaid:seen.size,layout,
  browsers:views.map(({name,report})=>({name,chrome:report.chromeVersion,styleHashes:report.styleHashes,checkerHash:report.checkerHash})),
  all:totals(cells),fresh:totals(fresh),archived:totals(cells.filter(c=>c.mode!=='candidate')),
  byVariant:Object.fromEntries([...new Set(fresh.map(v=>v.variant))].map(v=>[v,totals(fresh.filter(r=>r.variant===v))])),cells};
console.log(JSON.stringify({...result,cells:undefined},null,2));
writeJson(join(root,`audit-${checks.at(-1)}.json`),result);

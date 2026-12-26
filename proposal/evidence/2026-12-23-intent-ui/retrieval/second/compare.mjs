// An automatic text comparison and a separate, manually grounded operation test.
// The latter evaluates whether a choice preserves required differences, not NLP quality.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bind, compact, hash, json, read, relax, verifyInputs } from './versions.mjs';
import { distinguish, makeLookup } from './contrast.mjs';

verifyInputs();
const replay=json('replay.json');
for(const [path,expected] of Object.entries(replay.pins))assert.equal(hash(path),expected,path);
const identity='record-identity';
const sets=['controls','additional'];
const inputs=sets.flatMap(set=>json(set+'.json').groups.flatMap(({concepts,cases})=>cases.map(([key,text,expected,practice])=>
  ({set,key,text,concepts,expected,practice}))));
const hasIdentity=out=>out.practices.includes(identity);
if (process.argv[2]==='--old') {
  const {productReviewContext}=await bind('v1');
  console.log(JSON.stringify(inputs.map(({text,concepts})=>compact(productReviewContext(text,{concepts})))));
  process.exit(0);
}
assert.ok(!process.argv[2]||process.argv[2]==='--write');
const v1=JSON.parse(execFileSync(process.execPath,[fileURLToPath(import.meta.url),'--old'],{encoding:'utf8'}));
const {productReviewContext:context,probe,draftNotes}=await bind('v2');
const lookup=makeLookup(json('card.json'));
const manual=json('observations.json');
const manualById=new Map(manual.controls.flatMap(g=>g.ids.map(key=>[key,g])));
assert.deepEqual([...manualById.keys()].sort(),inputs.map(r=>r.key).sort());
const controls=inputs.map(({set,key,text,concepts,expected,practice},i)=>{
  const v2=compact(context(text,{concepts}));
  const automatic={v1:v1[i],v2,...relax(probe,text,concepts,v2)};
  if(set==='controls')for(const [name,v] of Object.entries(automatic))assert.deepEqual(v,replay.controls[i][name]);
  // No access to the annotations, labels or expected outputs for any of these runs.
  const incoming=Object.fromEntries(Object.entries(automatic).map(([k,v])=>[k,hasIdentity(v)]));
  const hints=lookup(text);
  incoming.card=incoming.shared&&hints.vote==='unit';
  incoming.veto=incoming.shared&&!['pool','event'].includes(hints.vote);
  const none=hasIdentity(compact(context(text,{concepts:[]})));
  const {display,rows,afterRelease}=manualById.get(key);
  const semantic=distinguish(rows,display);
  if(afterRelease) assert.equal(distinguish(afterRelease,display).exclusive,false);
  return {set,key,expected,practice,none,incoming,hints,semantic,otherPractices:v2.practices.filter(id=>id!==identity),
    v2Checks:v2.checks,eligible:v2.eligible};
});
function summarize(items) {
  const results={};
  for(const method of Object.keys(items[0].incoming)) {
    const direct=items.filter(x=>x.practice&&x.incoming[method]).map(x=>x.key);
    const wrong=items.filter(x=>!x.practice&&x.incoming[method]).map(x=>x.key);
    const missed=items.filter(x=>x.practice&&!x.incoming[method]).map(x=>x.key);
    results[method]={hit:direct.length,sent:direct.length+wrong.length,total:direct.length+missed.length,direct,wrong,missed};
  }
  return {n:items.length,results,semanticMismatch:items.filter(x=>x.semantic.result!==x.expected||x.semantic.identityPractice!==x.practice).map(x=>x.key),
    noConcept:items.filter(x=>x.none).map(x=>x.key),falsePositivesByKind:Object.fromEntries(['pool','event','unit','unknown'].map(k=>[k,items.filter(x=>x.expected===k&&!x.practice&&x.incoming.v2).map(x=>x.key)]))};
}
const summaries=Object.fromEntries([...sets,'combined','zh','en'].map(k=>[k,summarize(controls.filter((r,i)=>
  k==='combined'||r.set===k||k===(/\p{Script=Han}/u.test(inputs[i].text)?'zh':'en')))]));
const dev=json('../../dev.json');
const real=manual.real.map(r=>{
  const text=dev.find(x=>x.id===r.id).text;
  const draft=read(`../../second/dev/C/${r.id}/product-draft.md`);
  assert.ok(text.includes(r.source)&&draft.includes(r.draft),r.id);
  return {id:r.id,test:r.test,observation:distinguish(r.rows,r.display),
    afterRelease:r.afterRelease?distinguish(r.afterRelease,r.display):undefined};
});
const languageTest={};
for(const wave of ['first','second'])languageTest[wave]=dev.map(({id,text},i)=>{
  const draft=read(`../../${wave}/dev/C/${id}/product-draft.md`);
  const body=draft.split('\n').filter(line=>{const n=draftNotes(line);return !n.concepts.length&&!n.open.length;}).join('\n');
  const {shared,v2}=replay.rows[wave][i].predictions;
  const source=lookup(text),proposal=lookup(body);
  return {id,v2:hasIdentity(v2),shared:hasIdentity(shared),source,proposal,
    sourceOnly:hasIdentity(shared)&&source.vote==='unit',
    sourceVeto:hasIdentity(shared)&&!['event','pool'].includes(source.vote),
    proposalOnly:hasIdentity(shared)&&proposal.vote==='unit'};
});
// Initial conditions A and B share a display value. Prefix and probe use
// DIFFERENT event ids. Do not assume the user chose any option or label format.
function execute(model,targets) {
  const left=new Set(['A','B']);
  return targets.map((target,i)=>{
    const next=model==='bound'?target:[...left][0];
    const accepted=left.delete(next);
    return {target,event:'e'+(i+1),accepted,remaining:left.size,
      boundTarget:accepted&&model!=='total'?next:null, visibleUnits:model==='total'?null:[...left]};
  });
}
const histories=['AA','AB','BA','BB'].map(path=>{
  const targets=[...path];
  const expected=targets[0]!==targets[1];
  const projections={};
  for(const model of ['total','nextAvailable','bound']) {
    const events=execute(model,targets);
    const valid=events[1].accepted===expected && events[1].remaining===(expected?0:1);
    const exactBindings=events.every(e=>!e.accepted||e.boundTarget===e.target);
    projections[model]={events,valid,exactBindings};
  }
  return {path,expected,projections};
});
const decisions=[];
for(const wave of ['first','second'])for(const group of ['C','D']) {
  const dir=`../../${wave}/dev/${group}/05/`;
  const intake=json(dir+'intake.json');
  const row=replay.rows[wave].find(r=>r.id==='05');
  const {reused,review}=row.evidence[group];
  const file=group==='C'||reused?`../../${wave}/dev/C/05/raw/02.txt`:dir+'raw/01.txt';
  assert.equal(hash(file),review);
  const raw=json(file);
  assert.deepEqual(raw.decisions.map(x=>x.options),intake.decisions.map(x=>x.options));
  assert.equal(raw.brief,intake.brief);
  const q=wave==='first'?0:1;
  const data=json(dir+'input-2.json').data;
  const sent=data.practices.find(p=>p.id===identity);
  decisions.push({wave,group,reused,question:q+1,rawHash:review,referenceFields:Object.keys(sent??{}),
    checks:data.checks.length,options:raw.decisions[q].options,choices:raw.choices});
}
const pins=Object.fromEntries(['replay.json','additional.json','card.json','observations.json','contrast.mjs','compare.mjs'].map(f=>[f,hash(f)]));
const output=JSON.parse(JSON.stringify({pins,summaries,controls,real,languageTest,histories,decisions}));
if(process.argv[2]==='--write')writeFileSync(new URL('comparison.json',import.meta.url),JSON.stringify(output,null,2)+'\n',{flag:'wx'});
else assert.deepEqual(output,json('comparison.json'));
for(const [key,{n,results,semanticMismatch}] of Object.entries(summaries))console.log(key,n, Object.entries(results).map(([k,r])=>`${k} ${r.hit}/${r.total} +${r.wrong.length} FP`).join(' | '),'manual mismatch',semanticMismatch);
for(const [k,rows] of Object.entries(languageTest))console.log(k,'05',rows[4]);
console.log('History conflicts',histories.map(r=>[r.path,Object.keys(r.projections).filter(k=>!r.projections[k].valid)]));

// Offline only. The only run paths constructed below are first/dev and second/dev.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { bind, compact, digest, explain, hash, json, read, relax, verifyInputs } from './versions.mjs';

const pins = verifyInputs();
const waves = ['first','second'];
const dev = json('../../dev.json');
const ids = Array.from({length:16},(_,i) => String(i+1).padStart(2,'0'));
assert.deepEqual(dev.map(x=>x.id), ids);
assert.ok(dev.every(x=>x.split==='dev'));
const synthetic = json('controls.json').groups.flatMap(({concepts,cases}) => cases.map(([key,text,kind,practice]) =>
  ({key,text,concepts,kind,practice})));
const identity = 'record-identity';
const worker = process.argv[2];
if (['v1','v2'].includes(worker)) {
  const { productReviewContext: context, draftNotes, retrieveForProductReview, probe } = await bind(worker);
  function compare(text, concepts) {
    const result = compact(context(text, {concepts}));
    return { [worker]: result, ...(probe && relax(probe, text, concepts, result)) };
  }
  const records = {};
  for (const wave of waves) {
    const live = wave === (probe ? 'second' : 'first');
    records[wave] = dev.map(({id,text}) => {
      const path = group => `../../${wave}/dev/${group}/${id}/`;
      const draft = read(path('C')+'product-draft.md');
      const {concepts,open} = draftNotes(draft);
      const ctx = context(text,{concepts});
      const predictions = compare(text,concepts);
      const diagnostics = retrieveForProductReview(text,concepts).diagnostics;
      const evidence = {};
      if (live) for (const group of ['C','D']) {
        const dir = path(group), at = file => json(dir+file);
        const request = at('input-2.json'), intake = at('intake.json'), result = at('result.json');
        const { data } = request;
        assert.equal(at('input-1.json').data.text,text);
        assert.equal(request.stage,'productReview');
        assert.equal(request.retry,0);
        assert.equal(data.text,text);
        assert.equal(read(dir+'product-draft.md'),draft);
        assert.equal(read(path('C')+'raw/01.txt'),draft);
        assert.equal(data.draft,draft);
        assert.deepEqual(intake.understanding.concepts,concepts);
        assert.deepEqual(data.open ?? [],open.map((text,i)=>({n:i+1,text})));
        assert.deepEqual(data.checks,ctx.checks);
        assert.deepEqual(data.practices,group==='C'?[]:ctx.practices);
        assert.deepEqual(intake.knowledge,group==='C'?ctx.trace.filter(t=>!t.version):ctx.trace);
        assert.deepEqual(result.knowledge,intake.knowledge);
        const reused = result.shared.find(x=>x.num===2);
        if(group==='D') assert.equal(Boolean(reused), isDeepStrictEqual(request,json(path('C')+'input-2.json')));
        const raw = group==='C'||reused ? path('C')+'raw/02.txt':dir+'raw/01.txt';
        if(reused) {
          assert.equal(reused.group,'C');
          assert.equal(reused.sourceCall,2);
          if(wave==='second') {
            assert.equal(reused.scope,wave+'/dev');
            assert.equal(reused.id,id);
            assert.equal(reused.inputSha256,digest(JSON.stringify(request)));
          }
          assert.equal(reused.rawSha256,hash(raw));
          assert.deepEqual(intake.decisions,json(path('C')+'intake.json').decisions);
        }
        const files=['input-1.json','input-2.json','product-draft.md','intake.json','result.json','source.json'];
        const hashes = Object.fromEntries(files.map(f=>[f,hash(dir+f)]));
        evidence[group]={ hashes, review:hash(raw), prompt:digest(request.instruction), reused:Boolean(reused),
          practices:data.practices.map(r=>r.id), checkCount:data.checks.length,
          trace:intake.knowledge.map(t=>[t.id,t.status,t.purpose]) };
      }
      return {id, concepts,open:open.length,predictions,evidence,
        matches:diagnostics.practices.filter(r=>r.reason!=='no-match').map(r=>[r.id,r.reason,r.matchedConcepts]),
        ...(probe&&{unsent:diagnostics.checks.filter(r=>r.status!=='provided').map(r=>[r.id,r.reason])})};
    });
  }
  const controls=synthetic.map(({key,text,concepts})=>({key,...compare(text,concepts)}));
  const focus=dev.find(r=>r.id==='05');
  const find = wave => records[wave].find(r=>r.id===focus.id).concepts;
  const a=find('first'), b=find('second');
  const inspect = concepts => {
    const ctx = context(focus.text,{concepts});
    return { concepts, ...compact(ctx), ...(probe && {why:explain(probe,focus.text,concepts,identity)}) };
  };
  const interventions={ original:inspect([]), first:inspect(a), second:inspect(b),
    removeIdentifier:inspect(a.filter(x=>x!==a[3])), addIdentifier:inspect([...b,a[3]]),
    exchangeSynonym:inspect(b.map(x=>x===b[3]?a[4]:x)), exchangeBack:inspect(a.map(x=>x===a[4]?b[3]:x)) };
  const subsets = {};
  for (const wave of waves) {
    const concepts=find(wave), n=2**concepts.length, hits=[];
    for(let mask=0;mask<n;mask++) {
      const subset=concepts.filter((_,i)=>mask&(1<<i));
      if(inspect(subset).practices.includes(identity)) hits.push(mask);
    }
    const minimal=hits.filter(m=>!hits.some(x=>x!==m&&(m&x)===x));
    subsets[wave]={tested:n,hits:hits.length,minimal:minimal.map(mask=>concepts.filter((_,i)=>mask&(1<<i)))};
  }
  const swapped={};
  for (const wave of waves) {
    swapped[wave]=[];
    for(const row of dev) for(const donor of records[wave]) {
      if(row.id===donor.id||!donor.concepts.length)continue;
      swapped[wave].push({id:row.id,donor:donor.id,predictions:compare(row.text,donor.concepts)});
    }
  }
  await new Promise(done=>process.stdout.write(JSON.stringify({records,controls,interventions,subsets,swapped}),done));
  process.exit(0);
}
assert.ok(!worker||worker==='--write');
const run = version => JSON.parse(execFileSync(process.execPath,[fileURLToPath(import.meta.url),version],{encoding:'utf8',maxBuffer:8*1024*1024}));
const v1=run('v1'),v2=run('v2');
const scores={}, swaps={}, rows={};
const rubric=json('../rubric.json').cases;
assert.deepEqual(rubric.map(r=>r.id),ids);
const versions=['v1','v2','loose','shared'];
const columns=['practices','checks'];
function score(sample, version, column) {
  const direct=[], adjacent=[], wrong=[], missed=[];
  for(const row of sample) {
    const expected=rubric.find(r=>r.id===row.id);
    const adjacentIds=expected[column==='practices'?'adjacent':'adjacentChecks']??[];
    const sent=row.predictions[version][column], needed=expected[column];
    for(const x of sent) (needed.includes(x)?direct:adjacentIds.includes(x)?adjacent:wrong).push(row.id+'/'+x);
    missed.push(...needed.filter(x=>!sent.includes(x)).map(x=>row.id+'/'+x));
  }
  return {hit:direct.length,total:direct.length+missed.length,sent:direct.length+adjacent.length+wrong.length,
    direct,adjacent,wrong,missed};
}
const firstAudit=json('../audit.json'), lastReplay=json('../production-retest.json');
for(const wave of waves) {
  rows[wave]=v1.records[wave].map((r,i)=>{
    const s=v2.records[wave][i];
    assert.equal(r.id,s.id);
    assert.deepEqual(r.concepts,s.concepts);
    const predictions={...r.predictions,...s.predictions};
    if(wave==='first') {
      assert.deepEqual(predictions.v1,firstAudit.rows[i].replay);
      assert.deepEqual(predictions.v2,lastReplay.rows[i].production);
      for(const g of ['C','D'])assert.deepEqual(r.evidence[g].hashes,firstAudit.rows[i][g].hashes);
    }
    for(const key of ['loose','shared']) assert.deepEqual(predictions[key].eligible,predictions.v2.eligible);
    return {id:r.id,concepts:r.concepts,open:r.open,evidence:wave==='first'?r.evidence:s.evidence,
      predictions, v1Matches:r.matches, v2Matches:s.matches, v2ChecksOmitted:s.unsent};
  });
  scores[wave]={}; swaps[wave]={};
  for(const key of versions) {
    scores[wave][key]=Object.fromEntries(columns.map(col=>[col,score(rows[wave],key,col)]));
    const items=(key==='v1'?v1:v2).swapped[wave];
    swaps[wave][key]={pairs:items.length};
    for(const col of columns) {
      const errors=items.flatMap(r=>{const {wrong}=score([r],key,col);return wrong.length?[[r.id,r.donor,wrong]]:[];});
      swaps[wave][key][col]={n:errors.length,errors};
    }
  }
}
const controls=synthetic.map(({key,kind,practice},i)=>{
  const row={...v1.controls[i],...v2.controls[i]};assert.equal(row.key,key);
  return {...row,kind,practice};
});
const byVersion={};
for(const v of versions) {
  const hits=controls.filter(x=>x[v].practices.includes(identity));
  byVersion[v]={direct:hits.filter(x=>x.practice).map(x=>x.key),wrong:hits.filter(x=>!x.practice).map(x=>x.key),
    missed:controls.filter(x=>x.practice&&!hits.includes(x)).map(x=>x.key),
    eligible:controls.filter(x=>x[v].eligible.includes(identity)).map(x=>x.key)};
}
const result={pins:{...pins,...Object.fromEntries(['controls.json','versions.mjs','replay.mjs'].map(name=>[name,hash(name)]))},
  scores,rows,swaps,byVersion,controls,focus:Object.fromEntries([['v1',v1],['v2',v2]].map(([key,x])=>[key,{interventions:x.interventions,subsets:x.subsets}]))};
if(worker==='--write')writeFileSync(new URL('replay.json',import.meta.url),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
else assert.deepEqual(result,json('replay.json'));
for(const wave of waves) {
  console.log(wave, 'C reused for review',rows[wave].filter(r=>r.evidence.D.reused).length);
  for(const v of versions)console.log(v,columns.map(k=>{const m=scores[wave][v][k];return `${k} ${m.hit}/${m.total} sent ${m.sent}, adjacent ${m.adjacent.length}, wrong ${m.wrong.length}, swaps ${swaps[wave][v][k].n}`;}));
}
console.log('Independent-item controls',byVersion,'Minimal concept sets',JSON.stringify(result.focus.v2.subsets));

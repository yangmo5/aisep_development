import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const json = file=>JSON.parse(readFileSync(file,'utf8'));
const root=resolve(import.meta.dirname,'../../../proposal/evidence');
const suites={board:'K5/live',repair:'K5-check/repair',signup:'K5-check/signup'};
export const archivedTopics=Object.entries(suites).map(([id,path])=>{
  const dir=resolve(import.meta.dirname,'../ladder',id);
  const levels=json(join(dir,'levels.json'));
  if (id==='board') levels.push(json(join(dir,'L3.json')));
  return {id,levels,archive:join(root,`2026-12-21-${path}`)};
});

// K5 predates independent expectations. Insert a synthetic, zero-cost round trip using only public signatures.
function probe({sources,roles,commands,queries}) {
  const actor={id:'a',roles:[roles[0]]}, command=commands[0], query=queries[0];
  const input={[command.input[0].id]:'sample'};
  const values={_id:1,...input,_createdBy:'a',status:'pending',closed:false,closedBy:null};
  const row=Object.fromEntries(query.fields.map(f=>[f,values[f]]));
  return {scenarios:[{id:'probe',sources:[sources.at(-1).id],steps:[
    {actor,command:command.id,input,expect:{status:'ok',id:1}},
    {actor,query:query.id,id:1,expect:{status:'ok',rows:[row]}},
    {actor,query:query.id,id:2,expect:{status:'ok',rows:[]}},
  ]}]};
}

export function archivedAdapters({topic:{archive}}, realDesktop=false) {
  const log=readFileSync(join(archive,'usage.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  let index=0;
  const client={model:'offline',async chat(turns) {
    const data=JSON.parse(turns[1].content);
    if (data.sources) return {content:JSON.stringify(probe(data)),usage:{total_tokens:0},finishReason:'stop'};
    const call=log[index++];
    assert.equal(call.stage,data.caps?'binding':data.contract?'ui':'contract');
    return {content:readFileSync(join(archive,call.output),'utf8'),finishReason:call.finish,usage:{total_tokens:call.tokens}};
  }};
  if (realDesktop) return {client};
  return {client,inspect:async()=>json(join(archive,log[index].level,'ui-check.json')),
    smoke:async({level})=>({passed:json(join(archive,'summary.json')).levels.find(l=>l.id===level.id).browser.passed,archived:true})};
}

// Compare more than pass counts. A new clock changes raw hashes, so compare their equality within each run.
function observation(row,term) {
  const {step,passed,unchanged}=row;
  let {actual}=row;
  if (step.list || step.detail) actual=actual.map(r=>({id:r.id,text:r[term] ?? r.text}));
  if (step.preserve) actual=[actual[0].map(id=>Number(String(id).split('/').at(-1))),actual[1]];
  if (step.unchanged) actual=[actual[0],actual[1]===row.expected[1]];
  return {passed,unchanged,actual};
}
export function compareArchive({archive,levels},out) {
  const old=json(join(archive,'summary.json')), current=json(join(out,'summary.json'));
  assert.equal(current.highest,old.highest,JSON.stringify(current.levels.at(-1)));
  assert.equal(current.usage.tokens,old.usage.tokens);
  assert.equal(current.usage.calls,old.usage.calls+levels.length);
  return levels.map(({id,checks,compare:[term]},i)=>{
    const recorded=json(join(archive,id,'checks.json')), replayed=json(join(out,id,'checks.json'));
    assert.equal(replayed.length,checks.length);
    assert.deepEqual(replayed.map(row=>observation(row,term)),recorded.map(row=>observation(row,term)));
    assert.deepEqual(current.levels[i].checks,old.levels[i].checks);
    assert.equal(current.levels[i].browser.passed,old.levels[i].browser.passed);
    return {id,matched:recorded.length,passed:current.levels[i].checks.passed,desktop:current.levels[i].browser.passed};
  });
}

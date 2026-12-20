// Deterministic roll-up; review the user question, behavior and working interpretation separately.
import {load,save,hash,dir} from './common.mjs';import {verify} from './verify.mjs';import {readFileSync,existsSync} from 'node:fs';import {join} from 'node:path';import assert from 'node:assert/strict';
const [output='pair-score',assessment='pair-judgement',version='candidate18']=process.argv.slice(2);
const data=load('pair6'),review=load(assessment),result={at:new Date().toISOString(),revision:verify(version),protocol:data.protocol,items:[],summaries:[]};
assert.equal(data.revision,result.revision);assert.equal(data.seal,hash(JSON.stringify(data.items)));for(const [file,key] of [['protocol-next','protocol'],['pair-review','criteria']])assert.equal(hash(readFileSync(join(dir,file+'.md'),'utf8')),data[key]);
const exists=s=>existsSync(join(dir,s+'.json'));
for(const {key,first,facts} of data.items){
 for(const prefix of ['pu','pi']){
  const source=prefix+'-'+key,initial=load(source),second=prefix+'-q'+key,final=exists(second)?load(second):initial;
  const questions=initial.turns[0]?.questions??[],judgement=review[source],attempts=final===initial?[initial]:[initial,final];
  assert.equal(initial.turns[0]?.body?.text??first,first);assert.equal(initial.config.intake,initial.mode);assert.equal(final.revision,data.revision);assert.equal(initial.revision,data.revision);
  if(questions.length)assert.equal(final.from,initial.tag);
  assert.equal(final.combined.calls,attempts.reduce((n,r)=>n+r.liveCalls,0));assert.equal(final.combined.tokens,attempts.reduce((n,r)=>n+r.knownTokens,0));
  const responses=attempts.flatMap(r=>r.calls);assert(responses.every(c=>!c.sourceHash));assert(final.combined.calls<=3);
  const proto=!!final.space,passed=judgement.intent&&proto&&judgement.business&&judgement.guide&&judgement.arrival;
  for(const name of ['intent','business','guide','arrival'])assert.equal(typeof judgement[name],'boolean',source+' '+name);
  const expected=facts.length;assert(judgement.hits<=expected&&judgement.hits<=questions.length&&judgement.hits>=0,source);
  if(judgement.intent)assert.equal(judgement.hits,expected,source);
  const http=judgement.http&&load(judgement.http);if(http){assert.equal(http.source,final.tag);assert.equal(http.calls,0);assert.equal(http.revision,data.revision)}
  if(judgement.business){assert(http?.ok&&http.steps.some(s=>s.op==='restart'),source+' missing restart');assert(http.steps.length>=3);}
  if(judgement.arrival){const views=load(judgement.desktop+'/receipt');assert.equal(views.length,2);for(const v of views){assert(v.steps.some(s=>s.name===final.tag&&s.ok));assert.equal(v.models.length,0);}}
  result.items.push({key,mode:initial.mode,source,final:final.tag,expected,asked:questions.length,questions:questions.map(q=>[q.text,q.recommendation?.kind??null]),...judgement,proto,passed,httpSteps:http?.steps.length??0,internal:final.businessCheck??null,firstMs:initial.ms,...final.combined,unknown:responses.filter(c=>c.tokens==null).length,exhausted:attempts.some(r=>r.exhausted),first:initial.turns[0]?.status??initial.error,answer:final===initial?null:final.turns[0]?.status??final.error});
 }
}
for(const mode of ['unified','intent']){const list=result.items.filter(i=>i.mode===mode);const row={mode};for(const k of ['expected','hits','asked','intent','proto','business','guide','arrival','passed','httpSteps','calls','tokens','unknown','ms','exhausted'])row[k]=list.reduce((n,x)=>n+Number(x[k]),0);row.firstMedianMs=Math.round(list.map(x=>x.firstMs).sort((a,b)=>a-b).slice(2,4).reduce((a,b)=>a+b)/2);result.summaries.push(row)}
console.table(result.summaries);save(output,result);

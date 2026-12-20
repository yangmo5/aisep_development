// Score only independent first attempts in one experimental condition. Keep
// the fixed cohort even when the runner was interrupted before a case began.
import assert from 'node:assert/strict';
const checks=['firstAction','counterexample','revision'],fields=[...checks,'delivery'];
const states=['passed','failed','aborted','untested'];
function select(rows,fixedIds){
  const ids=new Set(fixedIds),first=new Map();
  assert.ok(ids.size&&ids.size===fixedIds.length&&fixedIds.every(id=>typeof id==='string'&&id.trim()),'Invalid frozen cohort');
  for(const row of rows){
    assert.ok(ids.has(row.id)&&Number.isSafeInteger(row.attempt)&&row.attempt>=1,'Unknown case or invalid attempt');
    if(row.attempt!==1)continue;
    assert.ok(!first.has(row.id),'Repeated first attempt for '+row.id);
    for(const key of fields)assert.ok(row[key]===undefined||states.includes(row[key]),'Invalid '+key+' for '+row.id);
    first.set(row.id,row);
  }
  const selected=[...first.values()];
  for(const row of selected){
    if(row.condition!==undefined)assert.ok(typeof row.condition==='string'&&row.condition.trim(),'Missing condition');
    if(row.revision==='passed')assert.ok(row.firstAction==='passed'&&row.counterexample==='passed','Revision requires both earlier checks');
  }
  assert.ok(new Set(selected.map(r=>r.condition)).size<=1,'Different conditions must be scored separately');
  return selected;
}
export function score(rows,fixedIds){
  const first=select(rows,fixedIds);
  const passed=first.filter(row=>checks.every(field=>row[field]==='passed')).length;
  return {passed,total:fixedIds.length,missing:fixedIds.length-first.length};
}
export function breakdown(rows,fixedIds){
  const first=select(rows,fixedIds),complete=score(first,fixedIds);
  const result={complete};
  for(const field of fields){
    const totals={passed:0,failed:0,aborted:0,untested:0,missing:complete.missing};
    for(const row of first)totals[row[field]??'untested']++;
    result[field]=totals;
  }
  const stops=new Map(),cost={knownCalls:0,unknownCalls:0,knownTokens:0,unknownTokens:0};
  for(const row of first){
    if(row.stop)stops.set(row.stop,(stops.get(row.stop)??0)+1);
    for(const [name,label] of [['calls','Calls'],['tokens','Tokens']]){
      const value=row.usage?.[name];
      if(value==null){cost['unknown'+label]++;continue;}
      assert.ok(Number.isSafeInteger(value)&&value>=0,'Invalid '+name+' for '+row.id);
      cost['known'+label]+=value;
      if(name==='tokens'&&row.usage?.missing>0)cost.unknownTokens++;
    }
  }
  return {...result,stops:Object.fromEntries(stops),cost};
}

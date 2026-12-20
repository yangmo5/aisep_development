// Read-only, offline comparison of an archived formula with a hand-authored expression.
// No Studio project, account, command transaction or generated application is used.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {rowExpression} from '../../../code/agent-v1/server/requirements/space/worksheet.mjs';
import {compileExpression} from '../../../code/agent-v1/server/requirements/space/drafting/draft-schema.mjs';
import {evaluateExpressionV2} from '../../../code/agent-v1/server/requirements/value-language-v2.mjs';
import {int, str, read, match, update} from '../../../code/agent-v1/server/core/process-kit.mjs';
const source = JSON.parse(readFileSync(new URL('../2026-12-19-intake-review/live.json',import.meta.url),'utf8'));
const sheet = JSON.parse(source.calls[1].content).tool;
const formula = sheet.outputs.find(x=>x.key==='fee').formula;
assert.equal(formula,'ceil(actual/30)*20');
const calculate = rowExpression(formula,[{key:'actual',type:'integer'}],2);
const cases = [[1,20],[29,20],[30,20],[31,40],[59,40],[60,40],[61,60]];
const worksheet = cases.map(([actual,expected])=>{
  const observed=calculate.evaluate({actual}); assert.equal(observed,expected); return {actual,expected,observed};
});
const field=(id,valueType)=>({id,valueType,nonEmpty:false,nullable:false});
const integer={kind:'integer',unit:'1'}, text={kind:'text'};
const fields=new Map([['rows',{...field('rows',{kind:'list',elementType:{kind:'record',fields:[field('id',text),field('name',text),field('actual',integer),field('fee',integer)]}}),kind:'field'}]]);
const before=[{id:'A',name:'same',actual:31,fee:0},{id:'B',name:'same',actual:31,fee:0}];
const target=match('rows',{id:str('A')}), actual=read(target,'actual');
function compile(fee){return compileExpression(update(target,{fee}).expr,{fields});}
function run(fee){
  const {ast,diagnostics}=compile(fee);assert.deepEqual(diagnostics,[]);
  const evaluated=evaluateExpressionV2(ast,{symbols:fields,values:{rows:{kind:'known',value:structuredClone(before)}}});
  assert.equal(evaluated.kind,'value',JSON.stringify(evaluated));return evaluated.value.value;
}
// A per-unit price is a distinct, intentionally simple positive control.
const simple=run({mul:[actual,int(20)]});
assert.deepEqual(simple,[{...before[0],fee:620},before[1]]);
// These two names are probes, not registered operators or actual model output.
const quotient={div:[actual,int(30)]};
const unavailable=[{mul:[{ceil:quotient},int(20)]},quotient].map((expr,i)=>{
  const {ast,diagnostics}=compile(expr);assert.equal(ast,null);
  const key=['ceil','div'][i];assert.ok(diagnostics.some(d=>d.message==='Unregistered expression operator '+key));return {key,diagnostics};
});
// A precomputed amount also fits. This does not prove how it was calculated.
const externalValue=run(int(calculate.evaluate(before[0])));
assert.deepEqual(externalValue,[{...before[0],fee:40},before[1]]);
const wrongValue=run(int(20));assert.deepEqual(wrongValue,[{...before[0],fee:20},before[1]]);
// Independently test whether existing integer expressions can CHECK a proposed count.
// For a positive quantity x, a full or partial group of size s needs n groups iff
// (n - 1) * s < x <= n * s. This is a hand-written test, not a production translator.
const unitsFormula=sheet.outputs.find(x=>x.key==='units').formula;
const units=rowExpression(unitsFormula,[{key:'actual',type:'integer'}],0);
const symbols=new Map(fields);
for(const id of ['blocks','step'])symbols.set(id,{...field(id,integer),kind:'field'});
const n={field:'blocks'},size={field:'step'};
const check=compileExpression({and:[{compare:['gt',size,int(0)]},{compare:['gt',actual,int(0)]},
  {compare:['lt',{mul:[{sub:[n,int(1)]},size]},actual]},
  {compare:['lte',actual,{mul:[n,size]}]}]},{fields:symbols});
assert.deepEqual(check.diagnostics,[]);
const known=value=>({kind:'known',value});
const checked=cases.map(([minutes,expected])=>{
  const candidate=units.evaluate({actual:minutes});assert.equal(candidate*20,expected);
  const rows=[{...before[0],actual:minutes},before[1]];
  const observations=[-1,0,1].map(delta=>{
    const blocks=candidate+delta;
    const res=evaluateExpressionV2(check.ast,{symbols,values:{rows:known(rows),blocks:known(blocks),step:known(30)}});
    assert.equal(res.kind,'value',JSON.stringify(res));assert.equal(res.value.value,delta===0);
    return {blocks,matches:res.value.value};
  });
  return {minutes,observations};
});
console.log(JSON.stringify({scope:'Offline expression evaluation only. No command guards, persistence, full analysis, application or model request.',formula,worksheet,before,simple,unavailable,externalValue,wrongValue,checked},null,2));

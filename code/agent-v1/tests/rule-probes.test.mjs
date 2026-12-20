import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {compileComposableRules} from '../server/core/composable-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../server/requirements/space/drafting/draft-gate.mjs';

function compile(plan) {
  const {draft}=compileComposableRules('记录试算结果',plan);
  const {space,diagnostics}=compileDraft(draft);
  assert.deepEqual(diagnostics,[]);
  return space;
}
function allocation(checks=[], min, formula='divFloor(100, qty)') {
  return {title:'分摊',summary:'按份数分摊材料',tables:[{key:'parts',label:'材料',fields:[{key:'share',label:'每份',type:'integer'}]}],
    actions:[{key:'split',label:'分摊',inputs:[{key:'qty',type:'integer',label:'份数',...(min===undefined?{}:{min})}],checks,
      effects:[{op:'insert',table:'parts',values:{share:formula}}]}],
    examples:[{name:'五份',steps:[{action:'split',input:{id:'a',qty:5},expect:'allowed'}]}]};
}
function deadline(when='today() <= find(cases, r => r.id == item).due') {
  return {title:'收件',summary:'按截止日签收',tables:[{key:'cases',label:'包裹',fields:[
    {key:'due',type:'date',label:'截止日'}, {key:'done',type:'bool',label:'已收',default:false}]}],
    actions:[{key:'register',label:'登记',inputs:[{key:'due',type:'date',label:'截止日'}],effects:[{op:'insert',table:'cases',values:{due:'due'}}]},
      {key:'accept',label:'签收',inputs:[{key:'item',type:'text',ref:'cases',label:'包裹'}],checks:[{when,message:'已过期'}],
        effects:[{op:'update',table:'cases',where:'id == item',set:{done:true}}]}],
    examples:[{name:'闰年',steps:[{action:'register',input:{id:'x',due:'2024-02-29'},expect:'allowed'},
      {action:'accept',today:'2024-03-01',input:{item:'x'},expect:'denied'},
      {action:'accept',today:'2024-02-29',input:{item:'x'},expect:'allowed'}]}]};
}

test('ordered calendar comparisons preserve inclusive boundaries in either direction and in row scope',()=>{
  for(const when of [undefined,'find(cases, r => r.id == item).due >= today()',
    'exists(cases, r => r.id == item && r.due >= today())', 'exists(cases, id == item && due >= today())']) {
    const gate=validateCompiledSpace(compile(deadline(when)));
    assert.ok(gate.ok,JSON.stringify(gate.diagnostics));
    assert.deepEqual(gate.smoke.steps.map(s=>s.status),['allowed','denied','allowed']);
    if(!when?.startsWith('exists'))assert.deepEqual(gate.smoke.boundaries.map(p=>[p.value,p.status]),
      [['2024-02-28','allowed'],['2024-03-01','denied']]);
  }
});
test('only declared dates compare in order, never text keys or amounts',()=>{
  for(const when of ['today() <= item','today() > 123','find(cases, r => r.id == item).id <= today()']) {
    assert.throws(()=>compile(deadline(when)));
  }
});
test('the install gate finds a zero divisor absent from the declared examples without changing the draft',()=>{
  const space=compile(allocation()),original=structuredClone(space);
  const gate=validateCompiledSpace(space);
  assert.deepEqual(space,original);
  assert.equal(gate.ok,false);
  const issue=gate.diagnostics.find(d=>d.code==='DRAFT_BOUNDARY_BLOCKED');
  assert.match(issue.message,/split.*qty.*0/);
  assert.equal(gate.smoke.steps.length,1);
});
test('boundary probes permit actual business denials, valid conditional arithmetic and positive-only domains',()=>{
  const gate=validateCompiledSpace(compile(allocation([{when:'qty > 0',message:'份数须为正'}])));
  assert.ok(gate.ok,JSON.stringify(gate.diagnostics));
  assert.deepEqual(gate.smoke.boundaries.map(p=>[p.value,p.status]).sort(),[[-1,'denied'],[0,'denied'],[1,'allowed']].sort());
  for(const plan of [allocation([],1),allocation([],undefined,'qty == 0 ? 0 : divFloor(100, qty)')]) {
    const g=validateCompiledSpace(compile(plan));
    assert.ok(g.ok,JSON.stringify(g.diagnostics));
    const zero=g.smoke.boundaries.find(p=>p.value===0);
    assert.equal(zero.status,plan.actions[0].inputs[0].min ? 'denied' : 'allowed');
    assert.ok(g.smoke.boundaries.every(p=>p.status!=='blocked'));
  }
});

test('date inputs support aliases, leap day and reverse strict order, invalid values fail without inventing a date',()=>{
  const plan=deadline();
  const a=plan.actions[0];a.let={start:'since'};
  a.inputs.push({key:'since',type:'date',label:'开始日',required:false});
  a.checks=[{when:'due > start',message:'先开始再截止'}];
  const steps=plan.examples[0].steps;
  steps[0].input.since='2024-02-28';
  steps.unshift({action:'register',input:{id:'x',due:'2024-02-29',since:''},expect:'denied'});
  const g=validateCompiledSpace(compile(plan));
  assert.ok(g.ok,JSON.stringify(g.diagnostics));
  assert.equal(g.smoke.boundaries.find(p=>p.inputId==='rules.register.since'&&p.value==='2024-02-29').status,'denied');
});

test('thresholds from formula branches are sampled once, bounded and not presented as additional user examples',()=>{
  const plan=allocation([],undefined,'qty >= 8 ? 12 : (qty >= 8 ? 2 : 1)');
  plan.examples[0].steps=Array.from({length:12},(_,i)=>({action:'split',input:{id:`a${i}`,qty:5},expect:'allowed'}));
  const g=validateCompiledSpace(compile(plan));assert.ok(g.ok);
  assert.equal(g.smoke.steps.length,12);
  assert.deepEqual(g.smoke.boundaries.slice(0,3).map(p=>p.value),[8,7,9]);
  assert.equal(g.smoke.boundaries.length,24);
});

test('unified intake rechecks a narrow zero-divisor fix once and rejects edits to the amount, original checks or sample',async()=>{
  async function attempt(change){
    const declaration=allocation([{when:'qty < 80',message:'份数太多'}]);
    const fixed=structuredClone(declaration);fixed.actions[0].checks.unshift({when:'qty != 0',message:'份数不能为零'});
    change(fixed);const calls=[];
    const api=withUnifiedIntake({modelClient:{async chat(messages){calls.push(messages);return {content:JSON.stringify({rules:calls.length===1?declaration:fixed})}}},
      prepareIntake:async packet=>({fallback:true,shortcut:packet.shortcut})});
    const text='把100件材料按份数平均分摊，结果向下取整，记录每份的数量。份数不能为零且要少于80份。';
    const result=await api.prepareIntake({text});assert.equal(calls.length,2);
    assert.match(calls[1][1].content,/DRAFT_BOUNDARY_BLOCKED/);
    return result;
  }
  assert.ok((await attempt(()=>{})).receipt?.draftHash);
  for(const change of [p=>p.actions[0].effects[0].values.share='0',p=>p.actions[0].checks.pop(),
    p=>p.examples[0].steps[0].input.qty=9,p=>p.actions[0].checks[0].when='qty > 0',p=>p.actions[0].checks.shift()]) {
    assert.equal((await attempt(change)).fallback,true);
  }
});

test('a long setup must not exhaust the probe budget before a later divide or modulo',()=>{
  const plan=allocation([],undefined,'qty >= 8 ? 12 : 1');
  const later=allocation([],undefined,'mod(100, qty)').actions[0];later.key='pack';later.label='装箱';plan.actions.push(later);
  const steps=Array.from({length:12},(_,i)=>({action:'split',input:{id:`x${i}`,qty:5},expect:'allowed'}));
  steps.push({action:'pack',input:{id:'z',qty:4},expect:'allowed'});plan.examples[0].steps=steps;
  const g=validateCompiledSpace(compile(plan));
  assert.ok(g.smoke.boundaries.length<=24);
  assert.ok(g.diagnostics.some(d=>d.actionId==='action.rules.pack' && d.innerCode==='DIVISION_BY_ZERO' && d.zeroDivisor));
});

test('a zero failure inside a branch cannot authorize a global ban',()=>{
  const plan=allocation([],undefined,'qty >= 0 ? divCeil(100,qty) : 0');
  const g=validateCompiledSpace(compile(plan));
  assert.equal(g.diagnostics.find(d=>d.innerCode==='DIVISION_BY_ZERO')?.zeroDivisor,false);
});

test('unified intake skips an impossible repair when only a conditional branch needs a decision',async()=>{
  let calls=0;
  const api=withUnifiedIntake({modelClient:{async chat(){calls++;return {content:JSON.stringify({rules:allocation([],undefined,'qty >= 0 ? divCeil(100,qty) : 0')})}}},
    prepareIntake:async packet=>({fallback:true,shortcut:packet.shortcut})});
  const output=await api.prepareIntake({text:'把100件材料按份数分摊，记录每份的数量。'});
  assert.equal(output.fallback,true);assert.equal(output.shortcut.issues[0].code,'DRAFT_BOUNDARY_BLOCKED');assert.equal(calls,1);
});

test('a conditional deadline needs dates on both branches and checks only the chosen date',()=>{
  const plan=deadline();
  const a=plan.actions[1];
  a.inputs.push({key:'special',type:'bool',label:'加急'},{key:'override',type:'date',label:'指定日期',required:false});
  a.checks[0].when='today() <= (special ? override : find(cases, r => r.id == item).due)';
  const steps=plan.examples[0].steps;
  for (const s of steps.slice(1))Object.assign(s.input,{special:false,override:''});
  steps.splice(1,0,{action:'accept',today:'2024-02-28',input:{item:'x',special:true,override:''},expect:'denied'},
    {action:'accept',today:'2024-02-28',input:{item:'x',special:true,override:'2024-02-27'},expect:'denied'});
  const g=validateCompiledSpace(compile(plan));assert.ok(g.ok,JSON.stringify(g.diagnostics));
  a.checks[0].when='today() <= (special ? override : item)';
  assert.throws(()=>compile(plan));
});

test('a required guard division supports a reversed nonzero repair, not weakening its threshold',async()=>{
  const plan=allocation([{when:'divFloor(100,qty) >= 2',message:'每份至少两件'}],undefined,'qty');
  const g=validateCompiledSpace(compile(plan));assert.equal(g.diagnostics.find(d=>d.innerCode==='DIVISION_BY_ZERO')?.zeroDivisor,true);
  const fixed=structuredClone(plan);fixed.actions[0].checks.unshift({when:'0 != qty',message:'请不要填零'});
  const {sameRepairContract}=await import('../server/core/composable-draft.mjs');
  assert.ok(sameRepairContract(plan,fixed,g.diagnostics));
  const checked=validateCompiledSpace(compile(fixed));assert.ok(checked.ok,JSON.stringify(checked.diagnostics));
  assert.equal(checked.smoke.boundaries.find(p=>p.value===0).status,'denied');
  fixed.actions[0].checks[1].when='qty >= 1';assert.equal(sameRepairContract(plan,fixed,g.diagnostics),false);
});

test('the same action can enter a divisor branch only in a later successful example',()=>{
  const plan=allocation([],undefined,'splitNow ? divFloor(100, qty) : (qty >= 8 ? 12 : 1)');
  plan.actions[0].inputs.push({key:'splitNow',type:'bool',label:'立即分摊'});
  plan.examples[0].steps=Array.from({length:12},(_,i)=>({action:'split',input:{id:`a${i}`,qty:5,splitNow:i===11},expect:'allowed'}));
  const g=validateCompiledSpace(compile(plan));
  assert.equal(g.smoke.steps.length,12);assert.ok(g.smoke.boundaries.length<=24);
  const zeros=g.smoke.boundaries.filter(p=>p.value===0 && p.inputId==='rules.split.qty');
  assert.equal(zeros[0].status,'allowed');
  assert.equal(zeros.at(-1).failure,'DIVISION_BY_ZERO');
  assert.equal(g.ok,false);
  assert.equal(g.diagnostics.find(d=>d.innerCode==='DIVISION_BY_ZERO')?.zeroDivisor,false);
});

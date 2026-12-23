// Offline black-box checks. A human-readable local binding supplies public IDs
// and value spellings only. No formulas, model scenarios or writes to a project.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileSemanticDraft } from '../gen/semantic-draft.mjs';
import { validateContract } from '../runtime/contract.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { replay } from '../runtime/replay.mjs';
import { examples, plans } from './semantic-live.mjs';

export function winner(left,right) {
  if (Math.max(left,right)<11 || Math.abs(left-right)<2) return null;
  return left>right?'L':'R';
}
export function strictDenial(outcome,code,ruleId,before,after) {
  assert.deepEqual(outcome,{status:'denied',code,ruleId});
  assert.equal(after,before,'state digest changed after a denied operation');
}
function fresh(contract) {
  // The public replay context exposes a digest. Only use an empty context;
  // no initial rows are injected and no scenario instructions are executed.
  const empty=contract.scenarios.find(s=>!Object.values(s.initial ?? {}).some(rows=>rows.length));
  assert.ok(empty,'no empty replay context');
  return openKernel(contract,{scenarioId:empty.id});
}
function rows(app,query,actor,id) {
  const result=app.query(query,actor,{}, {id});
  assert.equal(result.status,'ok',query);
  return result.rows;
}
function write(app,command,actor,input) {
  const result=app.command(command,actor,input);
  assert.equal(result.status,'ok',`${command} ${result.code ?? ''}`);
  assert.ok(Number.isSafeInteger(result.id) && result.id>0);
  return result.id;
}
function deny(app,command,actor,input,code) {
  const before=app.stateDigest(), result=app.command(command,actor,input);
  strictDenial(result,code,command,before,app.stateDigest());
  return {command,code:result.code,unchanged:true};
}
function scenario(name,run) {
  const log={name};
  try {run(log);return {...log,passed:true};}
  catch(e) {return {...log,passed:false,reason:e.message,expected:e.expected,actual:e.actual};}
}

function scoreCase(contract,b,sequence,end) {
  return scenario(sequence,log=>{
    using app=fresh(contract);
    const actor={id:'self',roles:[b.role]};
    const other={id:'other',roles:[b.role]};
    assert.deepEqual(rows(app,b.query,actor),[]);
    let left=0,right=0,id;
    log.reads=[];
    const target=()=>({[b.key]:id});
    const observe=()=>{
      const all=rows(app,b.query,actor);
      assert.equal(all.length,1);
      const row=all[0];
      const side=winner(left,right);
      const observed=[row[b.left],row[b.right],row[b.winner]];
      log.reads.push(observed);
      assert.deepEqual(observed,[left,right,b.values[side ?? 'none']]);
      assert.equal(row._id,id);
      if (b.finished) assert.equal(row[b.finished],!!side);
      assert.deepEqual(rows(app,b.query,actor,id),all);
    };
    const add=side=>{
      const command=(id ? b.add : b.first)[side];
      log.at=command;
      const cap=app.caps(actor).commands.find(c=>c.id===command);
      if (id) assert.ok(cap?.ids?.includes(id));
      else assert.equal(cap?.availability,'available');
      const result=write(app,command,actor,id ? target():{});
      if (id) assert.equal(result,id); else id=result;
      if (side==='L') left++; else right++;
      observe();
    };
    for (const side of sequence) add(side);
    assert.deepEqual([left,right],end);
    assert.ok(winner(left,right));
    log.terminal=end;
    log.denials=[];
    for (const side of ['L','R']) {
      for (const group of ['add','first']) {
        const command=b[group][side];
        log.at=command;
        log.denials.push(deny(app,command,actor,group==='add'?target():{},'GUARD'));
        observe();
      }
    }
    assert.deepEqual(rows(app,b.query,other),[]);
    assert.deepEqual(rows(app,b.query,other,id),[]);
    log.at=b.reset;
    assert.equal(write(app,b.reset,actor,target()),id);
    left=right=0; observe();
    add('R'); add('L');
    assert.equal(write(app,b.reset,actor,target()),id);
    left=right=0; observe();
    add('L'); add('R');
    delete log.at;
  });
}

function listCase(contract,b) {
  return scenario('duplicate names, reversible edits, and identity isolation',log=>{
    using app=fresh(contract);
    const a={id:'owner',roles:[b.role]},other={id:'peer',roles:[b.role]};
    const name='青柠';
    log.states=[];
    const target=id=>({[b.key]:id});
    const observe=(actor,want)=>{
      const all=rows(app,b.query,actor).sort((x,y)=>x._id-y._id);
      const got=all.map(row=>[row._id,row[b.name],row[b.done]]);
      log.states.push({actor:actor.id,got});
      assert.deepEqual(got,want);
      for (const row of all) assert.deepEqual(rows(app,b.query,actor,row._id),[row]);
    };
    observe(a,[]);
    const first=write(app,b.add,a,{[b.input]:name});
    const second=write(app,b.add,a,{[b.input]:name});
    assert.notEqual(first,second);
    const own=write(app,b.add,other,{[b.input]:name});
    const forA=(x,y)=>observe(a,[[first,name,x],[second,name,y]]);
    forA(b.open,b.open);
    observe(other,[[own,name,b.open]]);
    assert.equal(write(app,b.buy,a,target(second)),second);
    forA(b.open,b.bought);
    log.denials=[];
    for (const [id,command] of [[first,b.buy],[second,b.undo]]) {
      assert.deepEqual(rows(app,b.query,other,id),[]);
      log.denials.push(deny(app,command,other,target(id),'TARGET'));
    }
    forA(b.open,b.bought);
    observe(other,[[own,name,b.open]]);
    assert.equal(write(app,b.undo,a,target(second)),second);
    forA(b.open,b.open);
    assert.equal(write(app,b.buy,a,target(first)),first);
    forA(b.bought,b.open);
    assert.deepEqual(rows(app,b.query,a,own),[]);
    observe(other,[[own,name,b.open]]);
  });
}

function separateOwners(contract,b) {
  return scenario('two owners each have their own current object',log=>{
    using app=fresh(contract);
    const a={id:'first',roles:[b.role]}, z={id:'second',roles:[b.role]};
    const id1=write(app,b.first.L,a,{}), id2=write(app,b.first.R,z,{});
    assert.notEqual(id1,id2);
    log.firstId=id1; log.secondId=id2;
    log.secondList=rows(app,b.query,z);
    log.foreignDetail=rows(app,b.query,z,id1);
    const before=app.stateDigest();
    const attempt=app.command(b.add.L,z,{[b.key]:id1});
    const after=app.stateDigest();
    log.crossWrite={attempt,unchanged:before===after};
    assert.deepEqual(log.secondList.map(row=>row._id),[id2]);
    assert.deepEqual(log.foreignDetail,[]);
    strictDenial(attempt,'TARGET',b.add.L,before,after);
    assert.deepEqual(rows(app,b.query,a).map(row=>row._id),[id1]);
    assert.deepEqual(rows(app,b.query,a,id2),[]);
  });
}

function exercise({contract,report},b,accepted) {
  validateContract(contract);
  assert.ok(Object.hasOwn(examples,b.sample));
  assert.deepEqual(contract.sources.map(s=>s.text),[examples[b.sample].text,examples[b.sample].answer]);
  assert.deepEqual(replay(contract),report);
  const cases=b.sample==='score' ? [...plans.map(([seq,end])=>scoreCase(contract,b,seq,end)),separateOwners(contract,b)] : [listCase(contract,b)];
  return {sample:b.sample,accepted,verified:accepted && report.passed && cases.every(c=>c.passed),
    selfTests:report.scenarios.length,selfSteps:report.scenarios.reduce((n,s)=>n+s.steps.length,0),
    selfStepsPassed:report.scenarios.reduce((n,s)=>n+s.steps.filter(step=>step.passed).length,0),
    passed:cases.filter(c=>c.passed).length,total:cases.length,cases};
}

// Only for a failed, archived contract. Run the rejected control unchanged,
// then intersect exactly one read with an explicit, manually selected scope.
// Never replace the paid result, change an expectation, or dispatch a model.
function compareScope(read,result,b) {
  assert.equal(result.ok,false);
  const mapping=read('raw/01.txt'), source=read('request.json');
  let observed;
  const control=compileSemanticDraft(result.draft,mapping,{...source,observeReplay:s=>{observed=s;}});
  assert.equal(control.ok,false);
  assert.deepEqual(control.report,result.report);
  const baseline=exercise(observed,b,false);
  const matches=Object.entries(mapping.rules).filter(([,op])=>op.id===b.query && op.kind==='read');
  assert.equal(matches.length,1);
  const [rule,query]=matches[0];
  assert.equal(query.scope,undefined);
  query.scope='own';
  const changed=compileSemanticDraft(result.draft,mapping,source);
  assert.equal(changed.ok,true,JSON.stringify(changed.diagnostic));
  const expected=structuredClone(observed.contract);
  const original=expected.queries.find(q=>q.id===b.query);
  original.where=['and',['eq',['row','_createdBy'],['actor.id']],original.where];
  assert.deepEqual(changed.contract,expected,'a change beyond the single owner scope would invalidate the comparison');
  return {baseline,offline:{mode:'offline-manual-scope',modelCalls:0,patch:{path:`rules.${rule}.scope`,value:'own'},
    onlyChangeVerified:true,checks:exercise(changed,b,true),candidate:changed}};
}

if (import.meta.main) {
  const [dir,...flags]=process.argv.slice(2);
  const read=name=>JSON.parse(readFileSync(join(dir,name),'utf8'));
  const save=(name,value)=>{
    if(flags.includes('--save')) writeFileSync(join(dir,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
  };
  const display=({cases,...summary})=>console.log(JSON.stringify({...summary,
    failed:cases.filter(c=>!c.passed).map(({name,at,reason})=>({name,at,reason}))},null,2));
  const result=read('semantic.json'), b=read('binding.json');
  if (flags.includes('--compare-own')) {
    const {baseline,offline}=compareScope(read,result,b);
    save('checks.json',baseline);
    save('own-scope-offline.json',offline);
    display(baseline);
    console.log('Separate manual owner-scope experiment');
    display(offline.checks);
    if (!offline.checks.verified) process.exitCode=1;
  } else {
    assert.equal(result.ok,true,'no accepted candidate');
    const checked=exercise(result,b,true);
    save('checks.json',checked);
    display(checked);
    if(!checked.verified) process.exitCode=1;
  }
}

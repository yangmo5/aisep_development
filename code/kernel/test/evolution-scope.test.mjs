import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compileContractDelta, summarizePreviousContract } from '../dsl/modular-compiler.mjs';
import { createCandidateChecker } from '../gen/contract-helpers.mjs';
import { replay } from '../runtime/replay.mjs';
import { testContract } from '../runtime/replay.mjs';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { priorScenarioControls } from '../gen/expectation.mjs';
import { alice, example } from './example.mjs';

const changeText = 'Track whether this item has been processed.';
const read = qty => ({ actor:alice, query:'own', input:{}, expect:{ status:'ok', rows:[{ _id:1, qty }] } });
const create = { actor:alice, command:'create', input:{qty:2}, expect:{status:'ok',id:1} };
const change = { actor:alice, command:'change', input:{id:1,delta:1}, expect:{status:'ok',id:1} };

function base() {
  const c=example();
  c.queries[0].fields=['_id','qty'];
  c.scenarios=[{id:'oldFlow',sources:['request'],steps:[create,read(2),change,read(3)]}];
  return c;
}
function delta() {
  const c=base(), command=structuredClone(c.commands[1]), query=structuredClone(c.queries[0]);
  command.effects[0].set.processed=true;
  command.modifies.push('item.processed');
  query.fields.push('processed');
  return { extendEntities:[{id:'item',addFields:[{id:'processed',type:'boolean',default:false}]}],
    replaceCommands:[command],replaceQueries:[query] };
}

test('an increment author can inspect the complete retained scenarios and their sources',()=>{
  const previous=base();
  const summary=summarizePreviousContract({contract:previous});
  assert.deepEqual(summary.scenarios,previous.scenarios);
});

test('the independent verifier receives bounded prior calls without their expectations or candidate outcomes',()=>{
  const previous=base();
  const controls=priorScenarioControls(previous);
  assert.equal(controls.length,1);
  assert.deepEqual(controls[0].steps.map(({command,query})=>command ?? query),['create','own','change','own']);
  assert.ok(controls[0].steps.every(step=>!Object.hasOwn(step,'expect')));
  assert.equal(JSON.stringify(controls).includes('actual'),false);
  const huge=base(); huge.scenarios=[{...huge.scenarios[0],steps:[{...create,input:{qty:'x'.repeat(50000)}}]}];
  assert.deepEqual(priorScenarioControls(huge),[]);
});

test('a default is not invented as the expected result after a command can change the new field',()=>{
  const compiled=compileContractDelta(base(),delta(),[changeText]).contract;
  const steps=compiled.scenarios[0].steps;
  assert.equal(steps[1].expect.rows[0].processed,false); // no earlier command sets it
  assert.equal(Object.hasOwn(steps[3].expect.rows[0],'processed'),false);
  const report=replay(compiled);
  assert.equal(report.passed,false);
  assert.equal(report.scenarios[0].steps.findIndex(step=>!step.passed),3);
});

test('an explicit replacement fixes the changed scope without weakening old assertions',()=>{
  const c=base(), d=delta(), replacement=structuredClone(c.scenarios[0]);
  replacement.steps[1].expect.rows[0].processed=false;
  replacement.steps[3].expect.rows[0].processed=true;
  d.replaceScenarios=[replacement];
  const result=compileContractDelta(c,d,[changeText]).contract;
  assert.equal(replay(result).passed,true);
  assert.equal(result.scenarios[0].steps[3].expect.rows[0].qty,3);
});

test('delta replay identifies carried and authored scenarios separately',()=>{
  const previous={contract:base()}, d=delta();
  const extra=structuredClone(previous.contract.scenarios[0]);
  extra.id='newFlow';
  extra.steps[1].expect.rows[0].qty=999;
  d.addScenarios=[extra];
  const dir=mkdtempSync(join(tmpdir(),'aisep-evolution-scope-'));
  const check=createCandidateChecker({previous,text:changeText,data:{},state:{},dir,now:'2026-01-01T00:00:00Z'});
  assert.throws(()=>check({contractDelta:d},1), error=>{
    assert.equal(error.code,'REPLAY_FAILED');
    assert.deepEqual(error.diagnostic.conflicts.map(c=>[c.key,c.origin]),[['oldFlow','previous'],['newFlow','submitted']]);
    return true;
  });
});

function interfaceFixture() {
  const before=base();
  before.scenarios[0].steps.push({actor:alice,command:'change',input:{id:1,delta:0},
    expect:{status:'denied',code:'GUARD',ruleId:'change'}},read(3));
  const after=structuredClone(before);
  after.commands[1].input.push({id:'explanation',type:'text',required:true});
  const witness=structuredClone(before.scenarios[0]);
  witness.id='independent';
  witness.sources=['current'];
  witness.steps[2].input.explanation='routine';
  witness.steps[4].input.explanation='rejected';
  const verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'current',text:changeText}],
    scenarios:[witness],passedIds:['independent'],aligned:true,disagreements:[]};
  assert.equal(replay(before).passed,true);
  assert.equal(replay(testContract(after,verification)).passed,true);
  return {before,after,verification};
}

test('an independently replayed same-context call can supply a changed interface while preserving every old assertion',()=>{
  const {before,after,verification}=interfaceFixture();
  const result=preserveBusiness({contract:before},{contract:after,verification},{originals:[changeText]});
  assert.deepEqual(result.preservation.adaptedCalls,[{scenario:'oldFlow',step:3,by:'independent',fields:['explanation']},
    {scenario:'oldFlow',step:5,by:'independent',fields:['explanation']}]);
  assert.ok(result.preservation.held>=before.scenarios[0].steps.length);
});

test('an old initial row matches a replayed interface witness after its new default is applied',()=>{
  const {before,after,verification}=interfaceFixture();
  const initial={_id:1,_rev:1,_createdAt:'2026-01-01T00:00:00.000Z',_createdBy:'a',qty:2,active:true};
  after.entities[0].fields.push({id:'note',type:'text',default:'none'});
  before.scenarios[0].initial={item:[initial]};
  before.scenarios[0].steps=before.scenarios[0].steps.slice(2);
  verification.scenarios[0].initial={item:[{...initial,note:'none'}]};
  verification.scenarios[0].steps=verification.scenarios[0].steps.slice(2);
  assert.equal(replay(before).passed,true);
  assert.equal(replay(testContract(after,verification)).passed,true);
  const result=preserveBusiness({contract:before},{contract:after,verification},{originals:[changeText]});
  assert.deepEqual(result.preservation.adaptedCalls,[{scenario:'oldFlow',step:1,by:'independent',fields:['explanation']},
    {scenario:'oldFlow',step:3,by:'independent',fields:['explanation']}]);
});

test('a field added to a query may itself be a required input recovered from a replayed control',()=>{
  const before=base();
  const after=structuredClone(before);
  after.queries[0].input=[{id:'id',type:'integer',required:true}];
  const witness=structuredClone(before.scenarios[0]);
  witness.id='independent'; witness.sources=['current'];
  for (const step of witness.steps) if (step.query) step.input={id:1};
  const verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'current',text:changeText}],
    scenarios:[witness],passedIds:['independent'],aligned:true,disagreements:[]};
  assert.equal(replay(before).passed,true);
  assert.equal(replay(testContract(after,verification)).passed,true);
  const result=preserveBusiness({contract:before},{contract:after,verification},{originals:[changeText]});
  assert.deepEqual(result.preservation.adaptedCalls,[{scenario:'oldFlow',step:2,by:'independent',fields:['id']},
    {scenario:'oldFlow',step:4,by:'independent',fields:['id']}]);
});

test('a query input cannot be borrowed from a failed, unpassed, or different control',()=>{
  for (const kind of ['unpassed','broken','actor','uncited']) {
    const before=base(), after=structuredClone(before), witness=structuredClone(before.scenarios[0]);
    after.queries[0].input=[{id:'id',type:'integer',required:true}];
    witness.id='independent'; witness.sources=['current'];
    for (const step of witness.steps) if (step.query) step.input={id:1};
    const verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'current',text:changeText}],
      scenarios:[witness],passedIds:['independent'],aligned:true,disagreements:[]};
    if (kind==='unpassed') verification.passedIds=[];
    if (kind==='broken') witness.steps[3].expect.rows[0].qty=99;
    if (kind==='actor') witness.steps[1].actor={id:'other',roles:['member']};
    if (kind==='uncited') verification.sources[0].text='An unrelated instruction.';
    assert.throws(()=>preserveBusiness({contract:before},{contract:after,verification},{originals:[changeText]}),
      error=>error.code==='BUSINESS_REGRESSION' && error.diagnostic.reason==='INTERFACE_INPUT_MISSING',kind);
  }
});

test('old calls cannot borrow an input from another identity, context, failing or uncited evidence',()=>{
  for (const kind of ['actor','input','unpassed','source','broken']) {
    const {before,after,verification}=interfaceFixture();
    const scene=verification.scenarios[0];
    if (kind==='actor') scene.steps[2].actor={id:'other',roles:['member']};
    if (kind==='input') scene.steps[2].input.id=2;
    if (kind==='unpassed') verification.passedIds=[];
    if (kind==='source') verification.sources[0].text='An unrelated instruction.';
    if (kind==='broken') scene.steps[3].expect.rows[0].qty=99;
    assert.throws(()=>preserveBusiness({contract:before},{contract:after,verification},{originals:[changeText]}),
      error=>error.code==='BUSINESS_REGRESSION' && error.diagnostic.reason==='INTERFACE_INPUT_MISSING',kind);
  }
});

test('a witnessed new input cannot hide an unrelated changed result or denial',()=>{
  const {before,after,verification}=interfaceFixture();
  after.commands[1].effects[0].set.qty=['add',['row','qty'],2];
  verification.scenarios[0].steps[3].expect.rows[0].qty=4;
  verification.scenarios[0].steps[5].expect.rows[0].qty=4;
  assert.equal(replay(testContract(after,verification)).passed,true);
  assert.throws(()=>preserveBusiness({contract:before},{contract:after,verification},{originals:[changeText]}),
    error=>error.code==='BUSINESS_REGRESSION' && error.diagnostic.rule==='oldFlow');
});

test('a separately verified earlier policy change does not prevent later witnessed interface recovery',()=>{
  const words='New items begin at zero instead of the requested quantity; other actions stay the same.';
  const before=base();
  before.scenarios[0].steps=before.scenarios[0].steps.slice(0,3);
  const after=structuredClone(before);
  after.commands[0].effects[0].set.qty=0;
  after.commands[1].input.push({id:'explanation',type:'text',required:true});
  const witness=structuredClone(before.scenarios[0]);
  witness.id='independent'; witness.sources=['current'];
  witness.steps[1].expect.rows[0].qty=0;
  witness.steps[2].input.explanation='routine';
  const verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'current',text:words}],
    scenarios:[witness],passedIds:['independent'],aligned:true,disagreements:[]};
  assert.equal(replay(testContract(after,verification)).passed,true);
  const result=preserveBusiness({contract:before},{contract:after,verification},{originals:[words]});
  assert.deepEqual(result.preservation.adaptedCalls,[{scenario:'oldFlow',step:3,by:'independent',fields:['explanation']}]);
  assert.deepEqual(result.preservation.replaced,[{scenario:'oldFlow',step:2,by:'independent'}]);
});

// A different business: previously booked sessions have already used credit;
// new sessions use it only when attended. Expectations are fixed from these words.
const creditWords='Previously booked sessions already used credit and must not use it again. New sessions use credit only when attended.';
const sys=(id,creator='a')=>({_id:id,_rev:1,_createdAt:'2026-01-01T00:00:00.000Z',_createdBy:creator});
const credits = rows => ({actor:alice,query:'credits',input:{},expect:{status:'ok',rows}});
const attend = () => ({actor:alice,command:'attend',input:{id:1},expect:{status:'ok',id:1}});
const deniedAgain = () => ({actor:alice,command:'attend',input:{id:1},expect:{status:'denied',code:'GUARD',ruleId:'attend'}});
const amounts = first => [{_id:1,remaining:first},{_id:2,remaining:8}];
function creditContracts() {
  const rule={roles:['member'],sources:['old']};
  const before={version:'rdl-k/1',roles:['member','viewer'],sources:[{id:'old',text:'Book a session and use the credit once.'}],
    entities:[{id:'account',fields:[{id:'remaining',type:'integer',required:true,min:0}]},
      {id:'session',fields:[{id:'accountId',type:'ref(account)',required:true},{id:'units',type:'integer',required:true},
        {id:'status',type:'enum',values:['booked','attended'],required:true}]}],
    commands:[{...rule,id:'book',input:[{id:'accountId',type:'ref(account)',required:true},{id:'units',type:'integer',required:true}],
      guard:['gt',['input','units'],0],effects:[
        {op:'insert',entity:'session',set:{accountId:['input','accountId'],units:['input','units'],status:'booked'}},
        {op:'update',entity:'account',id:['input','accountId'],set:{remaining:['sub',['row','remaining'],['input','units']]}}],
      modifies:['session.accountId','session.units','session.status','account.remaining'],ensures:[]},
      {...rule,id:'attend',target:{entity:'session',by:'id'},input:[{id:'id',type:'integer',required:true}],
        guard:['eq',['row','status'],'booked'],effects:[{op:'update',entity:'session',set:{status:'attended'}}],
        modifies:['session.status'],ensures:[]}],
    queries:[{...rule,id:'credits',entity:'account',where:true,fields:['_id','remaining']},
      {...rule,id:'sessions',entity:'session',where:true,fields:['_id','accountId','units','status']}],
    invariants:[],qualityContracts:[],gaps:[],
    scenarios:[{id:'oldCompleted',sources:['old'],initial:{account:[{...sys(1),remaining:7},{...sys(2),remaining:8}],
      session:[{...sys(1),accountId:1,units:3,status:'booked'}]},
      steps:[credits(amounts(7)),attend(),credits(amounts(7)),deniedAgain(),credits(amounts(7))]}]};
  const d={extendEntities:[{id:'session',addFields:[{id:'charged',type:'boolean',default:true}]}],
    replaceCommands:[
      {...structuredClone(before.commands[0]),effects:[{op:'insert',entity:'session',
        set:{accountId:['input','accountId'],units:['input','units'],status:'booked',charged:false}}],
        modifies:['session.accountId','session.units','session.status','session.charged']},
      {...structuredClone(before.commands[1]),effects:[
        {op:'update',entity:'session',set:{status:'attended',charged:true}},
        {op:'update',entity:'account',id:['row','accountId'],set:{remaining:['if',['row','charged',1],['row','remaining'],
          ['sub',['row','remaining'],['row','units',1]]]}}],
        modifies:['session.status','session.charged','account.remaining']} ]};
  const after=compileContractDelta(before,d,[creditWords]).contract;
  const oldScene=structuredClone(after.scenarios[0]);
  oldScene.id='independentHistory'; oldScene.sources=['current'];
  const newScene={id:'independentNew',sources:['current'],initial:{account:[{...sys(1),remaining:10},{...sys(2),remaining:8}]},
    steps:[{actor:alice,command:'book',input:{accountId:1,units:3},expect:{status:'ok',id:1}},
      credits(amounts(10)),attend(),credits(amounts(7)),deniedAgain(),credits(amounts(7))]};
  const verification={now:'2026-01-01T00:00:00.000Z',sources:[{id:'current',text:creditWords}],
    scenarios:[oldScene,newScene],passedIds:[oldScene.id,newScene.id],aligned:true,disagreements:[]};
  return {before,after,verification};
}

test('credit use evolves for new sessions while a historically charged session cannot be charged twice',()=>{
  const {before,after,verification}=creditContracts();
  assert.equal(replay(before).passed,true);
  assert.equal(replay(testContract(after,verification)).passed,true);
  const result=preserveBusiness({contract:before},{contract:after,verification},{originals:[creditWords]});
  assert.ok(result.preservation.held>=5);
  assert.ok(result.verification.passedIds.includes('independentHistory'));
});

test('the changed booking-time outcome is replaced by a source-based independently replayed control',()=>{
  const {before,after,verification}=creditContracts();
  const original=structuredClone(verification.scenarios.find(scene=>scene.id==='independentNew'));
  original.id='oldBookingFlow'; original.sources=['old'];
  original.steps[1].expect.rows=amounts(7);
  before.scenarios.push(original);
  assert.equal(replay(before).passed,true);
  assert.equal(replay(testContract(after,verification)).passed,true);
  const result=preserveBusiness({contract:before},{contract:after,verification},{originals:[creditWords]});
  assert.ok(result.preservation.replaced.some(item=>item.scenario==='oldBookingFlow' && item.step===2 && item.by==='independentNew'));
  assert.ok(result.preservation.held>=9);
});

test('historical double charging and an unrelated new operator are rejected',()=>{
  const {before,after,verification}=creditContracts();
  const wrong=structuredClone(after);
  wrong.commands[1].effects[1].set.remaining=['sub',['row','remaining'],['row','units',1]];
  assert.equal(replay(testContract(wrong,verification)).passed,false);
  assert.throws(()=>preserveBusiness({contract:before},{contract:wrong,verification},{originals:[creditWords]}),
    error=>error.code==='BUSINESS_REGRESSION');
  const expanded=structuredClone(after);
  expanded.commands[1].roles.push('viewer');
  assert.throws(()=>preserveBusiness({contract:before},{contract:expanded,verification},{originals:[creditWords]}),
    error=>error.diagnostic?.reason==='UNVERIFIED_ROLE');
});

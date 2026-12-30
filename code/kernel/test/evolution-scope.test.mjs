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

test('non-1:1 role split with commutative author guard and intervening denied delete recovers without rewriting contract and passes checkReview', async t => {
  const { openKernel } = await import('../runtime/runtime.mjs');
  const { createCoordLedger } = await import('../gen/coord-ledger.mjs');
  const { healPreservationRegression } = await import('../gen/plan-and-revise.mjs');
  const { reusableRoleCommands } = await import('../gen/expectation-role-evidence.mjs');
  const { tempFile } = await import('./database.mjs');

  const ts = '2026-01-01T00:00:00.000Z';
  const oldBaseWords = 'Members publish entries and view all entries.';
  const oldDeleteWords = 'Authors may delete only their own entry.';
  const l2Words = 'Split members into students and reviewers. Student entries start pending and are visible only to the author and reviewers until approved; reviewers publish directly and approve student entries; existing entries stay visible; keep author self-deletion.';
  const ownGuard = ['eq', ['row', '_createdBy'], ['actor.id']];
  const swappedOwnGuard = ['eq', ['actor.id'], ['row', '_createdBy']];
  const rowOf = (id, by, body, status) => ({ _id: id, _rev: 1, _createdAt: ts, _createdBy: by, body, ...(status !== undefined && { status }) });

  const before = {
    version: 'rdl-k/1',
    roles: ['member'],
    sources: [{ id: 's1', text: oldBaseWords }, { id: 's6', text: oldDeleteWords }],
    entities: [{ id: 'entry', fields: [{ id: 'body', type: 'text', required: true }] }],
    commands: [
      { id: 'publish', roles: ['member'], sources: ['s1'],
        input: [{ id: 'body', type: 'text', required: true }],
        guard: ['gt', ['len', ['trim', ['input', 'body']]], 0],
        effects: [{ op: 'insert', entity: 'entry', set: { body: ['input', 'body'] } }],
        modifies: ['entry.body'], ensures: [] },
      { id: 'deleteEntry', roles: ['member'], sources: ['s6'],
        target: { entity: 'entry', by: 'id' },
        input: [{ id: 'id', type: 'integer', required: true }],
        guard: ownGuard,
        effects: [{ op: 'delete', entity: 'entry' }],
        modifies: ['entry.body'], ensures: [] },
    ],
    queries: [
      { id: 'listEntries', roles: ['member'], sources: ['s1'], entity: 'entry', input: [],
        where: true, fields: ['_id', '_createdBy', 'body'], order: [{ field: '_id', direction: 'asc' }] },
    ],
    invariants: [], qualityContracts: [], gaps: [],
    scenarios: [{
      id: 'oldDeleteFlow', sources: ['s1', 's6'],
      initial: { entry: [rowOf(1, 'm1', 'old-one'), rowOf(2, 'm2', 'old-two')] },
      steps: [
        // Intervening denied delete between before-read and author delete (exact real-world pattern)
        { actor: { id: 'm1', roles: ['member'] }, query: 'listEntries', expect: { status: 'ok', rows: [
          { _id: 1, _createdBy: 'm1', body: 'old-one' }, { _id: 2, _createdBy: 'm2', body: 'old-two' },
        ] } },
        { actor: { id: 'm2', roles: ['member'] }, command: 'deleteEntry', input: { id: 1 }, expect: { status: 'denied', code: 'GUARD', ruleId: 'deleteEntry' } },
        { actor: { id: 'm1', roles: ['member'] }, command: 'deleteEntry', input: { id: 1 }, expect: { status: 'ok', id: 1 } },
        { actor: { id: 'm1', roles: ['member'] }, query: 'listEntries', expect: { status: 'ok', rows: [
          { _id: 2, _createdBy: 'm2', body: 'old-two' },
        ] } },
      ],
    }],
  };
  assert.equal(replay(before).passed, true);
  const previous = {
    contract: before,
    verification: { now: ts, aligned: true, sources: before.sources, scenarios: before.scenarios, passedIds: ['oldDeleteFlow'], disagreements: [] },
  };

  const after = {
    version: 'rdl-k/1',
    roles: ['student', 'reviewer'],
    sources: [{ id: 's1', text: oldBaseWords }, { id: 's6', text: oldDeleteWords }, { id: 's7', text: l2Words }],
    entities: [{ id: 'entry', fields: [
      { id: 'body', type: 'text', required: true },
      { id: 'status', type: 'enum', values: ['pending', 'approved'], required: true, default: 'approved' },
    ] }],
    commands: [
      { id: 'publish', roles: ['student', 'reviewer'], sources: ['s1', 's7'],
        input: [{ id: 'body', type: 'text', required: true }],
        guard: ['gt', ['len', ['trim', ['input', 'body']]], 0],
        effects: [{ op: 'insert', entity: 'entry', set: {
          body: ['input', 'body'],
          status: ['if', ['actor.hasRole', 'reviewer'], 'approved', 'pending'],
        } }],
        modifies: ['entry.body', 'entry.status'], ensures: [] },
      { id: 'approveEntry', roles: ['reviewer'], sources: ['s7'],
        target: { entity: 'entry', by: 'id' },
        input: [{ id: 'id', type: 'integer', required: true }],
        guard: ['eq', ['row', 'status'], 'pending'],
        effects: [{ op: 'update', entity: 'entry', set: { status: 'approved' } }],
        modifies: ['entry.status'], ensures: [] },
      { id: 'deleteEntry', roles: ['student', 'reviewer'], sources: ['s6', 's7'],
        target: { entity: 'entry', by: 'id' },
        input: [{ id: 'id', type: 'integer', required: true }],
        guard: swappedOwnGuard,
        effects: [{ op: 'delete', entity: 'entry' }],
        modifies: ['entry.body', 'entry.status'], ensures: [] },
    ],
    queries: [
      { id: 'listEntries', roles: ['student', 'reviewer'], sources: ['s1', 's7'], entity: 'entry', input: [],
        where: ['or', ['eq', ['row', 'status'], 'approved'], ['eq', ['row', '_createdBy'], ['actor.id']], ['actor.hasRole', 'reviewer']],
        fields: ['_id', '_createdBy', 'body', 'status'], order: [{ field: '_id', direction: 'asc' }] },
    ],
    invariants: [], qualityContracts: [], gaps: [], scenarios: [],
  };

  const sA = { id: 'stu-a', roles: ['student'] };
  const sB = { id: 'stu-b', roles: ['student'] };
  const rev = { id: 'rev-1', roles: ['reviewer'] };
  const sources = [{ text: oldBaseWords }, { text: oldDeleteWords }, { text: l2Words }];
  const proofSources = sources.map((s, i) => ({ id: `s${i + 1}`, ...s }));
  const reviewScene = {
    id: 'reviewAndDeleteStudent', sources: ['s2', 's3'],
    initial: { entry: [rowOf(1, 'old-author', 'legacy-control', 'approved')] },
    steps: [
      { actor: sA, command: 'publish', input: { body: 'pending-A' }, expect: { status: 'ok', id: 2 } },
      { actor: sB, query: 'listEntries', expect: { status: 'ok', rows: [{ _id: 1, _createdBy: 'old-author', body: 'legacy-control', status: 'approved' }] } },
      { actor: sA, query: 'listEntries', expect: { status: 'ok', rows: [
        { _id: 1, _createdBy: 'old-author', body: 'legacy-control', status: 'approved' },
        { _id: 2, _createdBy: 'stu-a', body: 'pending-A', status: 'pending' },
      ] } },
      { actor: sB, command: 'approveEntry', input: { id: 2 }, expect: { status: 'denied', code: 'ROLE', ruleId: 'approveEntry' } },
      { actor: rev, command: 'approveEntry', input: { id: 2 }, expect: { status: 'ok', id: 2 } },
      { actor: sB, query: 'listEntries', expect: { status: 'ok', rows: [
        { _id: 1, _createdBy: 'old-author', body: 'legacy-control', status: 'approved' },
        { _id: 2, _createdBy: 'stu-a', body: 'pending-A', status: 'approved' },
      ] } },
      { actor: sB, command: 'deleteEntry', input: { id: 2 }, expect: { status: 'denied', code: 'GUARD', ruleId: 'deleteEntry' } },
      { actor: sA, command: 'deleteEntry', input: { id: 2 }, expect: { status: 'ok', id: 2 } },
      { actor: rev, command: 'publish', input: { body: 'rev-direct' }, expect: { status: 'ok', id: 3 } },
      { actor: sB, query: 'listEntries', expect: { status: 'ok', rows: [
        { _id: 1, _createdBy: 'old-author', body: 'legacy-control', status: 'approved' },
        { _id: 3, _createdBy: 'rev-1', body: 'rev-direct', status: 'approved' },
      ] } },
      { actor: rev, query: 'listEntries', expect: { status: 'ok', rows: [
        { _id: 1, _createdBy: 'old-author', body: 'legacy-control', status: 'approved' },
        { _id: 3, _createdBy: 'rev-1', body: 'rev-direct', status: 'approved' },
      ] } },
    ],
  };
  const candidate = {
    contract: after, extern: {}, report: { passed: true },
    verification: { now: ts, aligned: true, sources: proofSources, scenarios: [reviewScene], passedIds: [reviewScene.id], disagreements: [] },
  };
  assert.equal(replay(testContract(after, candidate.verification)).passed, true);

  // Initial preservation detects UNVERIFIED_ROLE for reviewer on commands.deleteEntry
  let initialErr;
  try { preserveBusiness(previous, candidate, { originals: [l2Words] }); } catch (e) { initialErr = e; }
  assert.equal(initialErr?.diagnostic?.reason, 'UNVERIFIED_ROLE');
  assert.equal(initialErr?.diagnostic?.rule, 'commands.deleteEntry');
  assert.deepEqual(initialErr?.diagnostic?.roles, ['reviewer']);

  // Reusable command evidence MUST survive commutative guard reorder & intervening denied delete
  const reusable = reusableRoleCommands(previous, candidate, initialErr.diagnostic);
  assert.equal(reusable.length, 1);
  assert.equal(reusable[0].role, 'reviewer');
  assert.equal(reusable[0].scenario, 'oldDeleteFlow');

  // Recover via independent supplemental verifier citing s2 (historical author rule) + blind command review
  const preservation = { status: 'rejected', reason: initialErr };
  const healed = await healPreservationRegression({
    preservation, ledger: createCoordLedger(), lane: 'lane-4-structural',
    totalPeerFixes: 0, maxFixRounds: 1, checked: candidate, initial: candidate, previous, sources,
    dir: mkdtempSync(join(tmpdir(), 'aisep-l2-recover-')),
    orchestration: { preserve: checked => preserveBusiness(previous, checked, { originals: [l2Words] }) },
    execution: { ask: () => async (_stage, _prompt, input) => {
      if (input.kind === 'role-command-source-review') {
        return JSON.stringify({
          policies: [
            { role: 'reviewer', operation: 'deleteEntry', effects: [{ op: 'delete', entity: 'entry' }],
              decision: 'allow', scope: ownGuard, citations: [{ source: 's2', quote: oldDeleteWords }] },
            { role: 'reviewer', operation: 'deleteEntry', effects: [{ op: 'delete', entity: 'entry' }],
              decision: 'unchanged', citations: [{ source: 's3', quote: 'keep author self-deletion' }] },
          ],
          identities: [{ role: 'reviewer', citations: [{ source: 's3', quote: 'reviewers publish directly' }] }],
        });
      }
      return JSON.stringify({
        actors: { r: { roles: ['reviewer'] }, s: { roles: ['student'] } },
        roleEvidence: [{ role: 'reviewer', effect: 'allow', source: 's2', quote: oldDeleteWords }],
        scenarios: [{
          id: 'reviewerDeleteOwn', sources: ['s2', 's3'],
          initial: { entry: [rowOf(1, 'r', 'rev-own', 'approved'), rowOf(2, 's', 'stu-own', 'approved')] },
          steps: [
            { actor: 'r', query: 'listEntries', expect: { rows: [
              { _id: 1, _createdBy: 'r', body: 'rev-own', status: 'approved' },
              { _id: 2, _createdBy: 's', body: 'stu-own', status: 'approved' },
            ] } },
            { actor: 'r', command: 'deleteEntry', input: { id: 2 }, expect: { reject: 'GUARD' } },
            { actor: 'r', command: 'deleteEntry', input: { id: 1 }, expect: { id: 1 } },
            { actor: 'r', query: 'listEntries', expect: { rows: [
              { _id: 2, _createdBy: 's', body: 'stu-own', status: 'approved' },
            ] } },
          ],
        }],
      });
    } },
    async revise() { throw new Error('must not rewrite contract during role evidence recovery'); },
  });
  assert.equal(healed.healed, true, JSON.stringify(preservation.reason?.diagnostic));
  assert.deepEqual(healed.final.contract, candidate.contract);

  // Real SQLite checkReview + reload control on the verified evolved contract
  const dbFile = tempFile(t);
  let k = openKernel(after, { filename: dbFile });
  const controlId = k.command('publish', rev, { body: 'control-B' }).id;
  const pendingId = k.command('publish', sA, { body: 'pending-A' }).id;
  const studentB = {
    before: k.query('listEntries', sB).rows.map(r => r._id),
    after: null,
    deleteDenied: false,
    afterDenied: null,
  };
  assert.equal(k.command('approveEntry', sB, { id: pendingId }).code, 'ROLE');
  assert.equal(k.command('approveEntry', rev, { id: pendingId }).status, 'ok');
  studentB.after = k.query('listEntries', sB).rows.map(r => r._id);
  const delRes = k.command('deleteEntry', sB, { id: pendingId });
  studentB.deleteDenied = delRes.status === 'denied' && delRes.code === 'GUARD';
  studentB.afterDenied = k.query('listEntries', sB).rows.map(r => r._id);
  assert.notEqual(pendingId, controlId);
  assert.ok(studentB.before.includes(controlId));
  assert.ok(!studentB.before.includes(pendingId));
  assert.ok(studentB.after.includes(controlId));
  assert.ok(studentB.after.includes(pendingId));
  assert.equal(studentB.deleteDenied, true);
  assert.deepEqual(studentB.afterDenied, studentB.after);
  k.close();
  // Reload SQLite and re-verify persisted state
  k = openKernel(after, { filename: dbFile });
  assert.deepEqual(k.query('listEntries', sB).rows.map(r => r._id), [controlId, pendingId]);
  k.close();
});

test('1-to-N duty split maps each step to its authorized verified successor role and fails closed on regressions', () => {
  const splitWords = 'Split member into submitter (creates requests) and approver (finalizes requests); both can read requests.';
  const before = {
    version: 'rdl-k/1',
    roles: ['member'],
    sources: [{ id: 's1', text: 'Members create and finalize requests.' }],
    entities: [{ id: 'req', fields: [{ id: 'done', type: 'boolean', required: true, default: false }] }],
    commands: [
      { id: 'createReq', roles: ['member'], sources: ['s1'], input: [], guard: true,
        effects: [{ op: 'insert', entity: 'req', set: { done: false } }], modifies: ['req.done'], ensures: [] },
      { id: 'finalizeReq', roles: ['member'], sources: ['s1'], target: { entity: 'req', by: 'id' },
        input: [{ id: 'id', type: 'integer', required: true }], guard: ['eq', ['row', 'done'], false],
        effects: [{ op: 'update', entity: 'req', set: { done: true } }], modifies: ['req.done'], ensures: [] },
    ],
    queries: [
      { id: 'listReqs', roles: ['member'], sources: ['s1'], entity: 'req', input: [], where: true, fields: ['_id', 'done'] },
    ],
    invariants: [], qualityContracts: [], gaps: [],
    scenarios: [{
      id: 'memberCycle', sources: ['s1'], steps: [
        { actor: { id: 'u1', roles: ['member'] }, command: 'createReq', input: {}, expect: { status: 'ok', id: 1 } },
        { actor: { id: 'u2', roles: ['member'] }, command: 'finalizeReq', input: { id: 1 }, expect: { status: 'ok', id: 1 } },
        { actor: { id: 'u1', roles: ['member'] }, query: 'listReqs', expect: { status: 'ok', rows: [{ _id: 1, done: true }] } },
      ],
    }],
  };
  assert.equal(replay(before).passed, true);

  const after = structuredClone(before);
  after.roles = ['submitter', 'approver'];
  after.sources.push({ id: 's2', text: splitWords });
  after.commands[0].roles = ['submitter'];
  after.commands[0].sources.push('s2');
  after.commands[1].roles = ['approver'];
  after.commands[1].sources.push('s2');
  after.queries[0].roles = ['submitter', 'approver'];
  after.queries[0].sources.push('s2');
  const sub = { id: 's1', roles: ['submitter'] }, app = { id: 'a1', roles: ['approver'] };
  const verification = {
    now: '2026-01-01T00:00:00.000Z',
    sources: [{ id: 's2', text: splitWords }],
    passedIds: ['splitCycle'],
    aligned: true, disagreements: [],
    scenarios: [{
      id: 'splitCycle', sources: ['s2'], steps: [
        { actor: sub, command: 'createReq', input: {}, expect: { status: 'ok', id: 1 } },
        { actor: sub, command: 'finalizeReq', input: { id: 1 }, expect: { status: 'denied', code: 'ROLE', ruleId: 'finalizeReq' } },
        { actor: app, command: 'finalizeReq', input: { id: 1 }, expect: { status: 'ok', id: 1 } },
        { actor: sub, query: 'listReqs', expect: { status: 'ok', rows: [{ _id: 1, done: true }] } },
        { actor: app, query: 'listReqs', expect: { status: 'ok', rows: [{ _id: 1, done: true }] } },
      ],
    }],
  };
  assert.equal(replay(testContract(after, verification)).passed, true);
  const res = preserveBusiness({ contract: before }, { contract: after, verification }, { originals: [splitWords] });
  assert.ok(res.preservation.held >= 3);

  // Fail closed: if approver's finalizeReq silently fails to update done=true, preservation MUST block
  const broken = structuredClone(after);
  broken.commands[1].effects[0].set.done = false;
  assert.throws(() => preserveBusiness({ contract: before }, { contract: broken, verification }, { originals: [splitWords] }),
    { code: 'BUSINESS_REGRESSION' });
});

test('procurement V1->V2 partial-receiving evolution preserves legacy stock and enforces 20->26->reject->30 across SQLite reload', async t => {
  const { openKernel } = await import('../runtime/runtime.mjs');
  const { startTrial, previewChange } = await import('../gen/change.mjs');
  const { tempFile } = await import('./database.mjs');

  const ts = '2026-01-01T00:00:00.000Z';
  const v1Words = 'Credit material stock when a purchase order is approved.';
  const v2Words = 'New orders credit stock only upon partial receiving without over-receiving; previously approved credited orders must never be credited again.';
  const buyer = { id: 'buyer-1', roles: ['buyer'] };
  const manager = { id: 'mgr-1', roles: ['manager'] };
  const warehouse = { id: 'wh-1', roles: ['warehouse'] };

  const before = {
    version: 'rdl-k/1',
    roles: ['buyer', 'manager', 'warehouse'],
    sources: [{ id: 's1', text: v1Words }],
    entities: [
      { id: 'material', fields: [{ id: 'name', type: 'text', required: true }, { id: 'stock', type: 'integer', required: true, min: 0 }] },
      { id: 'order', fields: [
        { id: 'materialId', type: 'ref(material)', required: true },
        { id: 'qty', type: 'integer', required: true, min: 1 },
        { id: 'status', type: 'enum', values: ['draft', 'approved'], required: true },
      ] },
    ],
    commands: [
      { id: 'addMaterial', roles: ['warehouse'], sources: ['s1'],
        input: [{ id: 'name', type: 'text', required: true }, { id: 'stock', type: 'integer', required: true }],
        guard: ['gte', ['input', 'stock'], 0],
        effects: [{ op: 'insert', entity: 'material', set: { name: ['input', 'name'], stock: ['input', 'stock'] } }],
        modifies: ['material.name', 'material.stock'], ensures: [] },
      { id: 'createOrder', roles: ['buyer'], sources: ['s1'],
        input: [{ id: 'materialId', type: 'ref(material)', required: true }, { id: 'qty', type: 'integer', required: true }],
        guard: ['gt', ['input', 'qty'], 0],
        effects: [{ op: 'insert', entity: 'order', set: { materialId: ['input', 'materialId'], qty: ['input', 'qty'], status: 'draft' } }],
        modifies: ['order.materialId', 'order.qty', 'order.status'], ensures: [] },
      { id: 'approveOrder', roles: ['manager'], sources: ['s1'],
        target: { entity: 'order', by: 'id' },
        input: [{ id: 'id', type: 'integer', required: true }],
        guard: ['eq', ['row', 'status'], 'draft'],
        effects: [
          { op: 'update', entity: 'order', set: { status: 'approved' } },
          { op: 'update', entity: 'material', id: ['row', 'materialId'], set: { stock: ['add', ['row', 'stock'], ['row', 'qty', 1]] } },
        ],
        modifies: ['order.status', 'material.stock'], ensures: [] },
    ],
    queries: [
      { id: 'materials', roles: ['buyer', 'manager', 'warehouse'], sources: ['s1'], entity: 'material', input: [],
        where: true, fields: ['_id', 'name', 'stock'], order: [{ field: '_id', direction: 'asc' }] },
      { id: 'orders', roles: ['buyer', 'manager', 'warehouse'], sources: ['s1'], entity: 'order', input: [],
        where: true, fields: ['_id', 'materialId', 'qty', 'status'], order: [{ field: '_id', direction: 'asc' }] },
    ],
    invariants: [], qualityContracts: [], gaps: [],
    scenarios: [{
      id: 'v1ApproveCredits', sources: ['s1'],
      initial: { material: [
        { _id: 1, _rev: 1, _createdAt: ts, _createdBy: 'wh-1', name: 'Bolt-A', stock: 20 },
        { _id: 2, _rev: 1, _createdAt: ts, _createdBy: 'wh-1', name: 'Nut-B', stock: 15 },
      ] },
      steps: [
        { actor: buyer, command: 'createOrder', input: { materialId: 1, qty: 10 }, expect: { status: 'ok', id: 1 } },
        { actor: manager, command: 'approveOrder', input: { id: 1 }, expect: { status: 'ok', id: 1 } },
        { actor: warehouse, query: 'materials', expect: { status: 'ok', rows: [
          { _id: 1, name: 'Bolt-A', stock: 30 }, { _id: 2, name: 'Nut-B', stock: 15 },
        ] } },
      ],
    }],
  };
  assert.equal(replay(before).passed, true);

  const after = {
    version: 'rdl-k/1',
    roles: ['buyer', 'manager', 'warehouse'],
    sources: [{ id: 's1', text: v1Words }, { id: 's2', text: v2Words }],
    entities: [
      before.entities[0],
      { id: 'order', fields: [
        { id: 'materialId', type: 'ref(material)', required: true },
        { id: 'qty', type: 'integer', required: true, min: 1 },
        { id: 'status', type: 'enum', values: ['draft', 'approved', 'receiving', 'completed'], required: true },
        { id: 'receivedQty', type: 'integer', required: true, default: 0 },
        { id: 'credited', type: 'boolean', required: true, default: true },
      ] },
    ],
    commands: [
      before.commands[0],
      { id: 'createOrder', roles: ['buyer'], sources: ['s1', 's2'],
        input: [{ id: 'materialId', type: 'ref(material)', required: true }, { id: 'qty', type: 'integer', required: true }],
        guard: ['gt', ['input', 'qty'], 0],
        effects: [{ op: 'insert', entity: 'order', set: {
          materialId: ['input', 'materialId'], qty: ['input', 'qty'], status: 'draft', receivedQty: 0, credited: false,
        } }],
        modifies: ['order.materialId', 'order.qty', 'order.status', 'order.receivedQty', 'order.credited'], ensures: [] },
      { id: 'approveOrder', roles: ['manager'], sources: ['s2'],
        target: { entity: 'order', by: 'id' },
        input: [{ id: 'id', type: 'integer', required: true }],
        guard: ['eq', ['row', 'status'], 'draft'],
        effects: [{ op: 'update', entity: 'order', set: { status: 'approved' } }],
        modifies: ['order.status'], ensures: [] },
      { id: 'receiveOrder', roles: ['warehouse'], sources: ['s2'],
        target: { entity: 'order', by: 'id' },
        input: [{ id: 'id', type: 'integer', required: true }, { id: 'amount', type: 'integer', required: true }],
        guard: ['and',
          ['eq', ['row', 'credited'], false],
          ['or', ['eq', ['row', 'status'], 'approved'], ['eq', ['row', 'status'], 'receiving']],
          ['gt', ['input', 'amount'], 0],
          ['lte', ['add', ['row', 'receivedQty'], ['input', 'amount']], ['row', 'qty']],
        ],
        effects: [
          { op: 'update', entity: 'order', set: {
            receivedQty: ['add', ['row', 'receivedQty'], ['input', 'amount']],
            status: ['if', ['eq', ['add', ['row', 'receivedQty'], ['input', 'amount']], ['row', 'qty']], 'completed', 'receiving'],
            credited: ['eq', ['add', ['row', 'receivedQty'], ['input', 'amount']], ['row', 'qty']],
          } },
          { op: 'update', entity: 'material', id: ['row', 'materialId'], set: {
            stock: ['add', ['row', 'stock'], ['input', 'amount']],
          } },
        ],
        modifies: ['order.receivedQty', 'order.status', 'order.credited', 'material.stock'], ensures: [] },
    ],
    queries: [
      before.queries[0],
      { ...before.queries[1], fields: ['_id', 'materialId', 'qty', 'status', 'receivedQty', 'credited'] },
    ],
    invariants: [], qualityContracts: [], gaps: [], scenarios: [],
  };

  const v2Scene = {
    id: 'v2PartialReceivingAndLegacyGuard', sources: ['s2'],
    initial: {
      material: [
        { _id: 1, _rev: 1, _createdAt: ts, _createdBy: 'wh-1', name: 'Bolt-A', stock: 20 },
        { _id: 2, _rev: 1, _createdAt: ts, _createdBy: 'wh-1', name: 'Nut-B', stock: 15 },
      ],
      order: [
        { _id: 1, _rev: 1, _createdAt: ts, _createdBy: 'buyer-1', materialId: 1, qty: 10, status: 'approved', receivedQty: 0, credited: true },
      ],
    },
    steps: [
      // Legacy credited order #1 cannot be credited again
      { actor: warehouse, command: 'receiveOrder', input: { id: 1, amount: 5 }, expect: { status: 'denied', code: 'GUARD', ruleId: 'receiveOrder' } },
      // New order #2 approved does NOT increase stock (remains 20)
      { actor: buyer, command: 'createOrder', input: { materialId: 1, qty: 10 }, expect: { status: 'ok', id: 2 } },
      { actor: manager, command: 'approveOrder', input: { id: 2 }, expect: { status: 'ok', id: 2 } },
      { actor: warehouse, query: 'materials', expect: { status: 'ok', rows: [
        { _id: 1, name: 'Bolt-A', stock: 20 }, { _id: 2, name: 'Nut-B', stock: 15 },
      ] } },
      // Receive 6 -> 26, over-receive 5 -> GUARD still 26, receive 4 -> 30
      { actor: warehouse, command: 'receiveOrder', input: { id: 2, amount: 6 }, expect: { status: 'ok', id: 2 } },
      { actor: warehouse, query: 'materials', expect: { status: 'ok', rows: [
        { _id: 1, name: 'Bolt-A', stock: 26 }, { _id: 2, name: 'Nut-B', stock: 15 },
      ] } },
      { actor: warehouse, command: 'receiveOrder', input: { id: 2, amount: 5 }, expect: { status: 'denied', code: 'GUARD', ruleId: 'receiveOrder' } },
      { actor: warehouse, query: 'materials', expect: { status: 'ok', rows: [
        { _id: 1, name: 'Bolt-A', stock: 26 }, { _id: 2, name: 'Nut-B', stock: 15 },
      ] } },
      { actor: warehouse, command: 'receiveOrder', input: { id: 2, amount: 4 }, expect: { status: 'ok', id: 2 } },
      { actor: warehouse, query: 'materials', expect: { status: 'ok', rows: [
        { _id: 1, name: 'Bolt-A', stock: 30 }, { _id: 2, name: 'Nut-B', stock: 15 },
      ] } },
    ],
  };
  const v2ApproveControl = {
    id: 'v2ApproveDoesNotCredit', sources: ['s2'],
    initial: { material: [
      { _id: 1, _rev: 1, _createdAt: ts, _createdBy: 'wh-1', name: 'Bolt-A', stock: 20 },
      { _id: 2, _rev: 1, _createdAt: ts, _createdBy: 'wh-1', name: 'Nut-B', stock: 15 },
    ] },
    steps: [
      { actor: buyer, command: 'createOrder', input: { materialId: 1, qty: 10 }, expect: { status: 'ok', id: 1 } },
      { actor: manager, command: 'approveOrder', input: { id: 1 }, expect: { status: 'ok', id: 1 } },
      { actor: warehouse, query: 'materials', expect: { status: 'ok', rows: [
        { _id: 1, name: 'Bolt-A', stock: 20 }, { _id: 2, name: 'Nut-B', stock: 15 },
      ] } },
    ],
  };
  const verification = {
    now: ts, aligned: true, disagreements: [],
    sources: [{ id: 's1', text: v1Words }, { id: 's2', text: v2Words }],
    scenarios: [v2Scene, v2ApproveControl],
    passedIds: [v2Scene.id, v2ApproveControl.id],
  };
  assert.equal(replay(testContract(after, verification)).passed, true);

  // Preservation holds old commands and replaces the changed approve-time stock assertion via independent evidence
  const preserved = preserveBusiness({ contract: before }, { contract: after, verification }, { originals: [v2Words] });
  assert.ok(preserved.preservation.replaced.some(item => item.scenario === 'v1ApproveCredits' && item.step === 3));

  // Real SQLite V1->V2 migration + partial-receiving + reload persistence check
  const dbFile = tempFile(t);
  let k = openKernel(before, { filename: dbFile });
  // Seed V1: Bolt-A starts at 10, V1 approved order #1 (qty 10) brings Bolt-A stock to 20; Nut-B stock 15
  assert.equal(k.command('addMaterial', warehouse, { name: 'Bolt-A', stock: 10 }).id, 1);
  assert.equal(k.command('addMaterial', warehouse, { name: 'Nut-B', stock: 15 }).id, 2);
  const oldOrderId = k.command('createOrder', buyer, { materialId: 1, qty: 10 }).id;
  assert.equal(k.command('approveOrder', manager, { id: oldOrderId }).status, 'ok');
  assert.equal(k.query('materials', warehouse).rows.find(r => r._id === 1).stock, 20);
  k.close();
  startTrial(dbFile, { contract: before, html: '<!doctype html><html><body>v1</body></html>' });
  const migration = previewChange({ filename: dbFile, candidate: { contract: after, html: '<!doctype html><html><body>v2</body></html>' }, actors: [], preserveRows: true });
  migration.adopt('v2-partial-receiving');

  k = openKernel(after, { filename: dbFile });
  assert.equal(k.command('receiveOrder', warehouse, { id: oldOrderId, amount: 5 }).code, 'GUARD');
  const order2 = k.command('createOrder', buyer, { materialId: 1, qty: 10 }).id;
  assert.equal(k.command('approveOrder', manager, { id: order2 }).status, 'ok');
  assert.equal(k.query('materials', warehouse).rows.find(r => r._id === 1).stock, 20);
  assert.equal(k.command('receiveOrder', warehouse, { id: order2, amount: 6 }).status, 'ok');
  assert.equal(k.query('materials', warehouse).rows.find(r => r._id === 1).stock, 26);
  assert.equal(k.command('receiveOrder', warehouse, { id: order2, amount: 5 }).code, 'GUARD');
  assert.equal(k.query('materials', warehouse).rows.find(r => r._id === 1).stock, 26);
  assert.equal(k.command('receiveOrder', warehouse, { id: order2, amount: 4 }).status, 'ok');
  assert.equal(k.query('materials', warehouse).rows.find(r => r._id === 1).stock, 30);
  assert.equal(k.query('materials', warehouse).rows.find(r => r._id === 2).stock, 15);
  k.close();
  // Reopen SQLite and verify stock & legacy non-duplication survive restart
  k = openKernel(after, { filename: dbFile });
  assert.deepEqual(k.query('materials', warehouse).rows, [
    { _id: 1, name: 'Bolt-A', stock: 30 }, { _id: 2, name: 'Nut-B', stock: 15 },
  ]);
  assert.equal(k.command('receiveOrder', warehouse, { id: oldOrderId, amount: 1 }).code, 'GUARD');
  k.close();
});

test('removing a final action preserves earlier independent reads', () => {
  const before = base();
  before.scenarios[0].steps = [create, read(2), change];
  const after = structuredClone(before);
  after.commands = after.commands.filter(c => c.id !== 'change');
  after.scenarios = [];
  const verification = { now: '2026-01-01T00:00:00.000Z', sources: [], scenarios: [],
    passedIds: [], aligned: true, disagreements: [] };
  const result = preserveBusiness({ contract: before }, { contract: after, verification },
    { originals: ['Remove the change action.'], authorizedRemovals: new Set(['commands.change']) });
  assert.ok(result.preservation.held >= 2);
  assert.ok(result.verification.scenarios.some(s => s.steps.some(step =>
    step.query === 'own' && step.expect.rows?.[0]?.qty === 2)));
});

test('authorized removal still rejects regressions in unaffected earlier or trailing steps with original step numbers', () => {
  // 1) Breaking create (qty=3 instead of expected 2) when change is removed MUST fail at original step 2
  {
    const before = base();
    before.scenarios[0].steps = [create, read(2), change];
    const after = structuredClone(before);
    after.commands = after.commands.filter(c => c.id !== 'change');
    after.commands[0].effects[0].set.qty = 3;
    after.scenarios = [];
    const verification = { now: '2026-01-01T00:00:00.000Z', sources: [], scenarios: [],
      passedIds: [], aligned: true, disagreements: [] };
    assert.throws(() => preserveBusiness({ contract: before }, { contract: after, verification },
      { originals: ['Remove the change action.'], authorizedRemovals: new Set(['commands.change']) }),
      error => error.code === 'BUSINESS_REGRESSION' && error.diagnostic.rule === 'oldFlow' && error.diagnostic.step === 2);
  }

  // 2) Removing a middle command preserves an unrelated trailing step (and rejects if that trailing step regresses at original step 4)
  {
    const before = base();
    before.entities.push({ id: 'note', fields: [{ id: 'code', type: 'integer', required: true }] });
    before.commands.push({
      id: 'addNote', roles: ['member'], sources: ['request'],
      input: [{ id: 'code', type: 'integer', required: true }], guard: ['gt', ['input', 'code'], 0],
      effects: [{ op: 'insert', entity: 'note', set: { code: ['input', 'code'] } }],
      modifies: ['note.code'], ensures: [],
    });
    before.queries.push({
      id: 'notes', roles: ['member'], sources: ['request'], entity: 'note', input: [],
      where: true, fields: ['_id', 'code'], order: [{ field: '_id', direction: 'asc' }],
    });
    const addNote = { actor: alice, command: 'addNote', input: { code: 7 }, expect: { status: 'ok', id: 1 } };
    const readNote = { actor: alice, query: 'notes', input: {}, expect: { status: 'ok', rows: [{ _id: 1, code: 7 }] } };
    before.scenarios[0].steps = [create, read(2), change, addNote, readNote];
    assert.equal(replay(before).passed, true);

    const after = structuredClone(before);
    after.commands = after.commands.filter(c => c.id !== 'change');
    after.scenarios = [];
    const verification = { now: '2026-01-01T00:00:00.000Z', sources: [], scenarios: [],
      passedIds: [], aligned: true, disagreements: [] };
    const okResult = preserveBusiness({ contract: before }, { contract: after, verification },
      { originals: ['Remove the change action.'], authorizedRemovals: new Set(['commands.change']) });
    assert.ok(okResult.preservation.held >= 4);
    assert.ok(okResult.verification.scenarios.some(s => s.steps.some(step =>
      step.query === 'notes' && step.expect.rows?.[0]?.code === 7)));

    const brokenTrailing = structuredClone(after);
    brokenTrailing.commands.find(c => c.id === 'addNote').effects[0].set.code = 99;
    assert.throws(() => preserveBusiness({ contract: before }, { contract: brokenTrailing, verification },
      { originals: ['Remove the change action.'], authorizedRemovals: new Set(['commands.change']) }),
      error => error.code === 'BUSINESS_REGRESSION' && error.diagnostic.rule === 'oldFlow' && error.diagnostic.step === 5);
  }

  // 3) Trailing step depending on the removed command's output fails closed without same-context independent evidence,
  //    pointing to original step 4, and succeeds only when independent evidence proves the new outcome in the same context.
  {
    const words = 'Remove the change action so items keep their created qty.';
    const before = base();
    // [create(2), read(2), change(+1), read(3)]
    const after = structuredClone(before);
    after.commands = after.commands.filter(c => c.id !== 'change');
    after.scenarios = [];
    const emptyVerification = { now: '2026-01-01T00:00:00.000Z', sources: [{ id: 's2', text: words }],
      scenarios: [], passedIds: [], aligned: true, disagreements: [] };
    assert.throws(() => preserveBusiness({ contract: before }, { contract: after, verification: emptyVerification },
      { originals: [words], authorizedRemovals: new Set(['commands.change']) }),
      error => error.code === 'BUSINESS_REGRESSION' && error.diagnostic.rule === 'oldFlow' && error.diagnostic.step === 4 &&
        error.diagnostic.reason === 'REMOVAL_DEPENDENT_EVIDENCE_MISSING');

    const witness = { id: 'independentAfterRemoval', sources: ['s2'], steps: [create, read(2)] };
    const provedVerification = { now: '2026-01-01T00:00:00.000Z', sources: [{ id: 's2', text: words }],
      scenarios: [witness], passedIds: ['independentAfterRemoval'], aligned: true, disagreements: [] };
    assert.equal(replay(testContract(after, provedVerification)).passed, true);
    const proved = preserveBusiness({ contract: before }, { contract: after, verification: provedVerification },
      { originals: [words], authorizedRemovals: new Set(['commands.change']) });
    assert.ok(proved.preservation.held >= 2);
    assert.ok(proved.preservation.replaced.some(r => r.scenario === 'oldFlow' && r.step === 4 && r.by === 'independentAfterRemoval'));
  }
});

test('verified additive projection of an existing or system column preserves prior query scenarios without hiding regressions or unauthorized leaks', () => {
  const words = 'Show creator identity on each item row.';
  const before = base();
  before.scenarios[0].steps = [create, read(2)];
  const after = structuredClone(before);
  after.sources.push({ id: 's2', text: words });
  after.queries[0].fields = ['_id', 'qty', '_createdBy'];
  after.queries[0].sources = ['request', 's2'];

  // 1) With independent evidence proving _createdBy exposure for member (even using a different actor/qty setup),
  //    prior scenario read(2) is preserved without false OUTCOME_EVIDENCE_MISSING.
  const other = { id: 'other-member', roles: ['member'] };
  const witness = {
    id: 'showsCreator', sources: ['s2'],
    steps: [
      { actor: other, command: 'create', input: { qty: 5 }, expect: { status: 'ok', id: 1 } },
      { actor: other, query: 'own', input: {}, expect: { status: 'ok', rows: [{ _id: 1, qty: 5, _createdBy: 'other-member' }] } },
    ],
  };
  const verification = {
    now: '2026-01-01T00:00:00.000Z',
    sources: [{ id: 's2', text: words }],
    scenarios: [witness],
    passedIds: ['showsCreator'],
    aligned: true, disagreements: [],
  };
  assert.equal(replay(testContract(after, verification)).passed, true);
  const res = preserveBusiness({ contract: before }, { contract: after, verification }, { originals: [words] });
  assert.ok(res.preservation.held >= 1);
  assert.ok(res.verification.scenarios.some(s => s.steps.some(step =>
    step.query === 'own' && step.expect.rows?.[0]?.qty === 2 && step.expect.rows?.[0]?._createdBy === alice.id)));

  // 2) Without independent evidence proving _createdBy exposure, preservation MUST fail closed with UNVERIFIED_PROJECTION.
  const emptyVerification = { now: '2026-01-01T00:00:00.000Z', sources: [{ id: 's2', text: words }],
    scenarios: [], passedIds: [], aligned: true, disagreements: [] };
  assert.throws(() => preserveBusiness({ contract: before }, { contract: after, verification: emptyVerification },
    { originals: [words] }),
    error => error.code === 'BUSINESS_REGRESSION' && error.diagnostic.reason === 'UNVERIFIED_PROJECTION');

  // 3) Verified _createdBy exposure must NEVER mask an actual regression in a previously projected column (qty).
  const regressed = structuredClone(after);
  regressed.commands[0].effects[0].set.qty = 9;
  const regressedWitness = structuredClone(witness);
  regressedWitness.steps[1].expect.rows[0].qty = 9;
  const regressedVerification = { ...verification, scenarios: [regressedWitness] };
  assert.equal(replay(testContract(regressed, regressedVerification)).passed, true);
  assert.throws(() => preserveBusiness({ contract: before }, { contract: regressed, verification: regressedVerification },
    { originals: [words] }),
    error => error.code === 'BUSINESS_REGRESSION' && error.diagnostic.rule === 'oldFlow' && error.diagnostic.step === 2);
});

test('narrowed historical read accepts provenance-verified peer hiding while rejecting legacy drops, self-hiding, and retained-row regressions', () => {
  const words = 'New member records require review before other members can see them; existing records stay visible.';
  const bob = { id: 'bob', roles: ['member'] };
  const reviewer = { id: 'rev-1', roles: ['reviewer'] };
  const before = {
    version: 'rdl-k/1',
    roles: ['member'],
    sources: [{ id: 's1', text: 'Members share items.' }],
    entities: [{ id: 'item', fields: [{ id: 'qty', type: 'integer', required: true }] }],
    commands: [{
      id: 'create', roles: ['member'], sources: ['s1'],
      input: [{ id: 'qty', type: 'integer', required: true }],
      guard: ['gt', ['input', 'qty'], 0],
      effects: [{ op: 'insert', entity: 'item', set: { qty: ['input', 'qty'] } }],
      modifies: ['item.qty'], ensures: [],
    }],
    queries: [{
      id: 'allItems', roles: ['member'], sources: ['s1'], entity: 'item', input: [],
      where: true, fields: ['_id', 'qty', '_createdBy'], order: [{ field: '_id', direction: 'asc' }],
    }],
    invariants: [], gaps: [],
    scenarios: [{
      id: 'sharedList', sources: ['s1'],
      initial: { item: [{ _id: 1, _rev: 1, _createdAt: '2026-01-01T00:00:00.000Z', _createdBy: 'alice', qty: 10 }] },
      steps: [
        { actor: bob, command: 'create', input: { qty: 20 }, expect: { status: 'ok', id: 2 } },
        { actor: bob, query: 'allItems', input: {}, expect: { status: 'ok', rows: [
          { _id: 1, qty: 10, _createdBy: 'alice' },
          { _id: 2, qty: 20, _createdBy: 'bob' },
        ] } },
        { actor: alice, query: 'allItems', input: {}, expect: { status: 'ok', rows: [
          { _id: 1, qty: 10, _createdBy: 'alice' },
          { _id: 2, qty: 20, _createdBy: 'bob' },
        ] } },
      ],
    }],
  };
  assert.equal(replay(before).passed, true);

  const after = structuredClone(before);
  after.roles = ['member', 'reviewer'];
  after.sources.push({ id: 's2', text: words });
  after.entities[0].fields.push({ id: 'approved', type: 'boolean', required: true, default: true });
  after.commands[0].effects[0].set.approved = false;
  after.commands[0].modifies.push('item.approved');
  after.commands[0].sources.push('s2');
  after.queries[0].where = ['or', ['eq', ['row', 'approved'], true], ['eq', ['row', '_createdBy'], ['actor.id']]];
  after.queries[0].sources.push('s2');
  after.scenarios = [];

  const m1 = { id: 'm1', roles: ['member'] };
  const m2 = { id: 'm2', roles: ['member'] };
  const witness = {
    id: 'peerHiddenBeforeReview', sources: ['s2'],
    steps: [
      { actor: m1, command: 'create', input: { qty: 5 }, expect: { status: 'ok', id: 1 } },
      { actor: m1, query: 'allItems', input: {}, expect: { status: 'ok', rows: [{ _id: 1, qty: 5, _createdBy: 'm1' }] } },
      { actor: m2, query: 'allItems', input: {}, expect: { status: 'ok', rows: [] } },
    ],
  };
  const verification = {
    now: '2026-01-01T00:00:00.000Z',
    sources: [{ id: 's2', text: words }],
    scenarios: [witness],
    passedIds: ['peerHiddenBeforeReview'],
    aligned: true, disagreements: [],
  };
  assert.equal(replay(testContract(after, verification)).passed, true);

  // 1) Positive: alice sees legacy initial row #1 intact while bob's new unapproved row #2 is hidden,
  //    proven by independent scenario peerHiddenBeforeReview (same command, writer role, reader role, peer relation).
  const ok = preserveBusiness({ contract: before }, { contract: after, verification }, { originals: [words] });
  assert.ok(ok.preservation.held >= 2);
  assert.ok(ok.preservation.replaced.some(r => r.scenario === 'sharedList' && r.step === 3 && r.by === 'peerHiddenBeforeReview'));

  // 2) Negative A: accidentally hiding legacy initial row #1 (default: false) MUST still be rejected!
  const dropsLegacy = structuredClone(after);
  dropsLegacy.entities[0].fields.find(f => f.id === 'approved').default = false;
  assert.equal(replay(testContract(dropsLegacy, verification)).passed, true);
  assert.throws(() => preserveBusiness({ contract: before }, { contract: dropsLegacy, verification }, { originals: [words] }),
    error => error.code === 'BUSINESS_REGRESSION' && error.diagnostic.rule === 'sharedList' && error.diagnostic.step === 2);

  // 3) Negative B: accidentally hiding author's OWN newly created row (sameActor=true) MUST be rejected!
  const hidesSelf = structuredClone(after);
  hidesSelf.queries[0].where = ['eq', ['row', 'approved'], true];
  const hidesSelfVerification = {
    ...verification,
    scenarios: [{
      id: 'peerHiddenOnly', sources: ['s2'],
      steps: [
        { actor: m1, command: 'create', input: { qty: 5 }, expect: { status: 'ok', id: 1 } },
        { actor: m2, query: 'allItems', input: {}, expect: { status: 'ok', rows: [] } },
      ],
    }],
    passedIds: ['peerHiddenOnly'],
  };
  assert.equal(replay(testContract(hidesSelf, hidesSelfVerification)).passed, true);
  assert.throws(() => preserveBusiness({ contract: before }, { contract: hidesSelf, verification: hidesSelfVerification }, { originals: [words] }),
    error => error.code === 'BUSINESS_REGRESSION' && error.diagnostic.rule === 'sharedList' && error.diagnostic.step === 2);

  // 4) Negative C: different writer role (reviewer) hiding must NOT borrow member-writer proof!
  const withReviewerBefore = structuredClone(before);
  withReviewerBefore.roles = ['member', 'reviewer'];
  withReviewerBefore.commands[0].roles = ['member', 'reviewer'];
  withReviewerBefore.scenarios[0].steps[0].actor = reviewer;
  withReviewerBefore.scenarios[0].steps[1].actor = alice;
  withReviewerBefore.scenarios[0].steps[1].expect.rows[1]._createdBy = reviewer.id;
  withReviewerBefore.scenarios[0].steps = withReviewerBefore.scenarios[0].steps.slice(0, 2);
  const withReviewerAfter = structuredClone(after);
  withReviewerAfter.commands[0].roles = ['member', 'reviewer'];
  assert.throws(() => preserveBusiness({ contract: withReviewerBefore }, { contract: withReviewerAfter, verification }, { originals: [words] }),
    error => error.code === 'BUSINESS_REGRESSION' && error.diagnostic.rule === 'sharedList' && error.diagnostic.step === 2);

  // 5) Provenance-verified peer hiding also preserves GUARD -> TARGET transitions on targeted commands (still denied, unchanged),
  //    while rejecting ok -> TARGET or GUARD -> TARGET on legacy initial rows!
  const withDeleteBefore = structuredClone(before);
  withDeleteBefore.commands.push({
    id: 'remove', roles: ['member'], sources: ['s1'],
    target: { entity: 'item', by: 'id' },
    input: [{ id: 'id', type: 'integer', required: true }],
    guard: ['eq', ['row', '_createdBy'], ['actor.id']],
    effects: [{ op: 'delete', entity: 'item' }],
    modifies: ['item.qty'], ensures: [],
  });
  withDeleteBefore.scenarios[0].steps.push(
    { actor: alice, command: 'remove', input: { id: 2 }, expect: { status: 'denied', code: 'GUARD', ruleId: 'remove' } },
    { actor: bob, command: 'remove', input: { id: 2 }, expect: { status: 'ok', id: 2 } },
  );
  assert.equal(replay(withDeleteBefore).passed, true);

  const withDeleteAfter = structuredClone(after);
  withDeleteAfter.commands.push({
    id: 'remove', roles: ['member'], sources: ['s1'],
    target: { entity: 'item', by: 'id' },
    input: [{ id: 'id', type: 'integer', required: true }],
    guard: ['eq', ['row', '_createdBy'], ['actor.id']],
    effects: [{ op: 'delete', entity: 'item' }],
    modifies: ['item.qty', 'item.approved'], ensures: [],
  });
  const delOk = preserveBusiness({ contract: withDeleteBefore }, { contract: withDeleteAfter, verification }, { originals: [words] });
  assert.ok(delOk.preservation.replaced.some(r => r.scenario === 'sharedList' && r.step === 4 && r.by === 'peerHiddenBeforeReview'));

  // Negative: legacy initial row #1 turning GUARD -> TARGET MUST be rejected!
  const legacyDeniedBefore = structuredClone(withDeleteBefore);
  legacyDeniedBefore.scenarios[0].steps = [
    { actor: bob, command: 'remove', input: { id: 1 }, expect: { status: 'denied', code: 'GUARD', ruleId: 'remove' } },
  ];
  const dropsLegacyDel = structuredClone(withDeleteAfter);
  dropsLegacyDel.entities[0].fields.find(f => f.id === 'approved').default = false;
  assert.throws(() => preserveBusiness({ contract: legacyDeniedBefore }, { contract: dropsLegacyDel, verification }, { originals: [words] }),
    error => error.code === 'BUSINESS_REGRESSION' && error.diagnostic.rule === 'sharedList' && error.diagnostic.step === 1);

  // 6) Negative D: input-dependent hiding (threshold on input.qty) MUST NOT fire narrowedHistoricalRead across different inputs!
  const inputDependentAfter = structuredClone(after);
  inputDependentAfter.commands[0].effects[0].set.approved = ['lte', ['input', 'qty'], 10];
  const thresholdWitness = {
    id: 'peerHiddenOverThreshold', sources: ['s2'],
    steps: [
      { actor: m1, command: 'create', input: { qty: 15 }, expect: { status: 'ok', id: 1 } },
      { actor: m2, query: 'allItems', input: {}, expect: { status: 'ok', rows: [] } },
    ],
  };
  const thresholdVerification = {
    ...verification,
    scenarios: [thresholdWitness],
    passedIds: ['peerHiddenOverThreshold'],
  };
  assert.equal(replay(testContract(inputDependentAfter, thresholdVerification)).passed, true);
  assert.throws(() => preserveBusiness({ contract: before }, { contract: inputDependentAfter, verification: thresholdVerification }, { originals: [words] }),
    error => error.code === 'BUSINESS_REGRESSION' && error.diagnostic.rule === 'sharedList' && error.diagnostic.step === 3);
});

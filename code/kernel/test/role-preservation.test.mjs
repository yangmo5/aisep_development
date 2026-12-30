import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { replay, testContract } from '../runtime/replay.mjs';
import { alice, bob, example } from './example.mjs';

const viewer={id:'v',roles:['viewer']};
const both={id:'m',roles:['member','viewer']};
const owner=['eq',['row','_createdBy'],['actor.id']];
const hasViewer=['actor.hasRole','viewer'];
const hasMember=['actor.hasRole','member'];
const active=['eq',['row','qty'],3];
const change='Extend access for the intended group and keep the other readers unchanged.';
const write={command:'create',actor:alice,input:{qty:2},expect:{status:'ok',id:1}};
const read=(actor,visible)=>({query:'own',id:1,actor,expect:{status:'ok',rows:visible ? [{_id:1,qty:2}] : []}});
const denied=actor=>({query:'own',id:1,actor,expect:{status:'denied',code:'ROLE',ruleId:'own'}});

function contracts(previous,next) {
  const contract=example();
  contract.queries[0].roles=['member','viewer'];
  contract.queries[0].fields=['_id','qty'];
  contract.queries[0].where=previous;
  const after=structuredClone(contract);
  after.queries[0].where=next;
  return [contract,after];
}

function prove(before,after,priorReads,currentReads) {
  if (priorReads.length) before.scenarios=[{id:'previous',sources:['request'],steps:[write,...priorReads]}];
  const verification={sources:[{id:'s1',text:change}],passedIds:['current'],
    scenarios:[{id:'current',sources:['s1'],steps:[write,...currentReads]}]};
  assert.equal(replay(before).passed,true);
  assert.equal(replay(testContract(after,verification)).passed,true);
  return preserveBusiness({contract:before},{contract:after,verification},{originals:[change]});
}

test('changing one disjunct preserves the unrelated role and its hidden row',()=>{
  const [before,after]=contracts(['or',owner,['and',hasViewer,active]],['or',owner,hasViewer]);
  const result=prove(before,after,[read(alice,true),read(bob,false),read(viewer,false)],
    [read(alice,true),read(bob,false),read(viewer,true)]);
  assert.equal(result.preservation.held,3);
  assert.deepEqual(result.preservation.replaced,[{scenario:'previous',step:4,by:'current'}]);
  assert.ok(result.demonstrated.every(e=>e.roles.length===1 && e.roles[0]==='viewer'));
});

test('a viewer expansion cannot justify the same expansion for an unrelated role',()=>{
  const [before,after]=contracts(['or',owner,['and',hasViewer,active]],true);
  assert.throws(()=>prove(before,after,[],[read(viewer,true)]),{code:'BUSINESS_REGRESSION'});
});

test('a gate requiring two roles is detected and can be proven by a person with both',()=>{
  const predicate=['or',owner,['and',hasMember,hasViewer]];
  const [before,after]=contracts(owner,predicate);
  assert.throws(()=>prove(before,after,[],[read(alice,true),read(bob,false),read(viewer,false)]),
    {code:'BUSINESS_REGRESSION'});
  const [prior,revised]=contracts(owner,predicate);
  const result=prove(prior,revised,[read(bob,false),read(viewer,false),read(both,false)],
    [read(bob,false),read(viewer,false),read(both,true)]);
  assert.deepEqual(result.preservation.replaced,[{scenario:'previous',step:4,by:'current'}]);
  assert.deepEqual(result.demonstrated[0].roles,['member','viewer']);
});

test('an already-authorized multi-role actor cannot prove a newly allowed role',()=>{
  const [before,after]=contracts(true,true);
  before.queries[0].roles=['member'];
  assert.throws(()=>prove(before,after,[],[read(both,true)]),{code:'BUSINESS_REGRESSION'});
  const [prior,revised]=contracts(true,true);
  prior.queries[0].roles=['member'];
  const result=prove(prior,revised,[read(both,true),denied(viewer)],[read(both,true),read(viewer,true)]);
  assert.deepEqual(result.preservation.replaced,[{scenario:'previous',step:3,by:'current'}]);
});

const newRule = {
  command:'addAnother',actor:alice,input:{qty:3},expect:{status:'ok',id:2},
};
for (const { label, step } of [
  { label:'an unknown role', step:denied(viewer) },
  { label:'a new command', step:newRule },
]) {
  test(`old replay keeps evidence before ${label}, with no evidence after it`,()=>{
    const setup = () => {
      const [before,after] = contracts(true,owner);
      before.roles = ['member'];
      before.queries[0].roles = ['member'];
      after.queries[0].roles = ['member'];
      if (step.command) after.commands.push({ ...after.commands[0], id:step.command });
      return [before,after];
    };
    const [before,after] = setup();
    const result = prove(before,after,[read(alice,true),read(bob,true)],[read(bob,false),step]);
    assert.equal(result.preservation.held,2);
    assert.deepEqual(result.preservation.replaced,[{scenario:'previous',step:3,by:'current'}]);

    const [prior,revised] = setup();
    assert.throws(()=>prove(prior,revised,[read(alice,true),read(bob,true)],[step,read(bob,false)]),
      {code:'BUSINESS_REGRESSION',diagnostic:{rule:'previous',step:3,reason:undefined}});
  });
}

test('retainsRestrictions allows conjunct tightening, reordering and disjunct narrowing without false regression',()=>{
  const extra=['gt',['row','qty'],0];
  const [before,after]=contracts(['and',owner,hasMember],['and',hasMember,owner,extra]);
  const result=prove(before,after,[read(alice,true),read(bob,false)],[read(alice,true),read(bob,false)]);
  assert.equal(result.preservation.held,3);

  const [prior,narrowed]=contracts(['or',owner,hasViewer],owner);
  const res2=prove(prior,narrowed,[read(alice,true),read(bob,false),read(viewer,true)],
    [read(alice,true),read(bob,false),read(viewer,false)]);
  assert.deepEqual(res2.preservation.replaced,[{scenario:'previous',step:4,by:'current'}]);
});

test('observePrior projects initial rows after additive schema fields and stops before incompatible new inputs',()=>{
  const before=example();
  before.queries[0].fields=['_id','qty'];
  before.queries[0].where=true;
  const after=structuredClone(before);
  after.entities[0].fields.push({id:'note',type:'text',default:'none'});
  after.commands[0].input.push({id:'note',type:'text'});
  after.commands[0].effects[0].set.note=['input','note'];
  after.commands[0].modifies.push('item.note');
  after.queries[0].where=owner;
  after.queries[0].fields.push('note');
  const now='2026-12-23T01:00:00.000Z';
  const initRow={_id:1,_rev:1,_createdAt:now,_createdBy:'a',qty:2,active:true};
  before.scenarios=[{id:'oldInit',sources:['request'],initial:{item:[initRow]},steps:[read(alice,true),read(bob,true)]}];
  const verification={
    sources:[{id:'s1',text:change}],
    passedIds:['initNarrow','newInput'],
    scenarios:[
      {id:'initNarrow',sources:['s1'],initial:{item:[{...initRow,note:'none'}]},steps:[
        {query:'own',id:1,actor:alice,expect:{status:'ok',rows:[{_id:1,qty:2,note:'none'}]}},
        {query:'own',id:1,actor:bob,expect:{status:'ok',rows:[]}},
      ]},
      {id:'newInput',sources:['s1'],steps:[
        {command:'create',actor:alice,input:{qty:2,note:'hi'},expect:{status:'ok',id:1}},
        {query:'own',id:1,actor:alice,expect:{status:'ok',rows:[{_id:1,qty:2,note:'hi'}]}},
      ]},
    ],
  };
  assert.equal(replay(before).passed,true);
  assert.equal(replay(testContract(after,verification)).passed,true);
  const result=preserveBusiness({contract:before},{contract:after,verification},{originals:[change]});
  assert.deepEqual(result.preservation.replaced,[{scenario:'oldInit',step:2,by:'initNarrow'}]);
  // The newInput step with unknown input key must not fabricate a false 'more' delta on prior replay.
  assert.equal(result.demonstrated.some(d=>d.scenario==='newInput'),false);
});

test('verified role split succeeds while unverified role or query removal reports explicit diagnostic reason',()=>{
  const before=example();
  before.roles=['member'];
  before.commands=[before.commands[0]];
  before.commands[0].roles=['member'];
  before.queries[0].roles=['member'];
  before.queries[0].fields=['_id','qty'];
  before.queries[0].where=true;
  before.scenarios=[{id:'oldFlow',sources:['request'],steps:[write,read(alice,true),read(bob,true)]}];

  // Verified split: member -> junior + lead
  const after=structuredClone(before);
  after.roles=['junior','lead'];
  after.commands[0].roles=['junior','lead'];
  after.queries[0].roles=['junior','lead'];
  after.queries[0].where=['or',owner,['actor.hasRole','lead']];
  const j1={id:'j1',roles:['junior']}, j2={id:'j2',roles:['junior']}, l1={id:'l1',roles:['lead']};
  const verification={
    sources:[{id:'s1',text:change}],
    passedIds:['splitFlow'],
    scenarios:[{id:'splitFlow',sources:['s1'],steps:[
      {command:'create',actor:j1,input:{qty:2},expect:{status:'ok',id:1}},
      {query:'own',id:1,actor:j1,expect:{status:'ok',rows:[{_id:1,qty:2}]}},
      {query:'own',id:1,actor:j2,expect:{status:'ok',rows:[]}},
      {query:'own',id:1,actor:l1,expect:{status:'ok',rows:[{_id:1,qty:2}]}},
      {command:'create',actor:l1,input:{qty:3},expect:{status:'ok',id:2}},
    ]}],
  };
  assert.equal(replay(before).passed,true);
  assert.equal(replay(testContract(after,verification)).passed,true);
  const res=preserveBusiness({contract:before},{contract:after,verification},{originals:[change]});
  assert.ok(res.preservation.held > 0);

  // Unverified query removal reports QUERY_REMOVED
  const dropped=structuredClone(before);
  dropped.queries=[];
  assert.throws(()=>preserveBusiness({contract:before},{contract:dropped,verification:{sources:[{id:'s1',text:change}],passedIds:[],scenarios:[]}},{originals:[change]}),
    {code:'BUSINESS_REGRESSION',diagnostic:{rule:'queries.own',step:undefined,reason:'QUERY_REMOVED'}});
});

test('synthetic independent actor satisfies trialReaders scope when rule has no actor literal',()=>{
  const [before,after]=contracts(owner,true);
  before.queries[0].roles=['member'];
  after.queries[0].roles=['member'];
  const trialAlice={id:'member-1',roles:['member']}, trialBob={id:'member-2',roles:['member']};
  const synthA={id:'u1',roles:['member']}, synthB={id:'u2',roles:['member']};
  before.scenarios=[{id:'prior',sources:['request'],steps:[
    {command:'create',actor:trialAlice,input:{qty:2},expect:{status:'ok',id:1}},
    read(trialBob,false),
  ]}];
  const verification={sources:[{id:'s1',text:change}],passedIds:['ind'],scenarios:[{id:'ind',sources:['s1'],steps:[
    {command:'create',actor:synthA,input:{qty:2},expect:{status:'ok',id:1}},
    read(synthB,true),
  ]}]};
  const result=preserveBusiness({contract:before},{contract:after,verification},
    {originals:[change],trialReaders:new Set(['member-1','member-2'])});
  assert.deepEqual(result.preservation.replaced,[{scenario:'prior',step:2,by:'ind'}]);
});

test('query-split preservation still verifies commands, denials and hidden-row isolation',()=>{
  const setupSplit = ({ leakToBob = false, breakCommand = false, allowViewer = false } = {}) => {
    const before = example();
    before.queries[0].roles = ['member'];
    before.queries[0].fields = ['_id', 'qty'];
    before.queries[0].where = owner;
    before.scenarios = [{ id: 'priorFlow', sources: ['request'], steps: [
      write,
      read(alice, true),
      read(bob, false),
      denied(viewer),
      { command: 'change', actor: bob, input: { id: 1, delta: 1 }, expect: { status: 'denied', code: 'TARGET', ruleId: 'change' } },
    ] }];

    const after = structuredClone(before);
    after.queries = [
      { ...before.queries[0], id: 'myItems', roles: allowViewer ? ['member', 'viewer'] : ['member'], where: leakToBob ? true : owner },
      { ...before.queries[0], id: 'publicItems', roles: ['member'], where: ['gt', ['row', 'qty'], 5] },
    ];
    if (breakCommand) after.commands[1].guard = ['gt', ['input', 'delta'], 100];
    // Independent verification only demonstrates alice reading via myItems (qty 2) and publicItems (qty 6)
    // (never authorizes bob reading alice's qty 2, viewer access, or command change).
    const verification = {
      sources: [{ id: 's1', text: change }],
      passedIds: ['splitCheck'],
      scenarios: [{ id: 'splitCheck', sources: ['s1'], steps: [
        write,
        { query: 'myItems', id: 1, actor: alice, expect: { status: 'ok', rows: [{ _id: 1, qty: 2 }] } },
        { command: 'create', actor: alice, input: { qty: 6 }, expect: { status: 'ok', id: 2 } },
        { query: 'publicItems', id: 2, actor: alice, expect: { status: 'ok', rows: [{ _id: 2, qty: 6 }] } },
      ] }],
    };
    assert.equal(replay(before).passed, true);
    assert.equal(replay(testContract(after, verification)).passed, true);
    return { before, after, verification };
  };

  // Legitimate query split preserving visibility, viewer denial and bob TARGET denial passes
  const okSplit = setupSplit();
  const res = preserveBusiness({ contract: okSplit.before }, { contract: okSplit.after, verification: okSplit.verification }, { originals: [change] });
  assert.equal(res.preservation.held, 5);

  // Hidden-row leak to bob via replacement query without bob evidence is caught
  const leaked = setupSplit({ leakToBob: true });
  assert.throws(
    () => preserveBusiness({ contract: leaked.before }, { contract: leaked.after, verification: leaked.verification }, { originals: [change] }),
    { code: 'BUSINESS_REGRESSION', diagnostic: { rule: 'priorFlow', step: 3, reason: 'UNVERIFIED_READ_SCOPE' } },
  );

  // Role-denial regression (viewer gains access on replacement query without viewer evidence) is caught
  const opened = setupSplit({ allowViewer: true });
  assert.throws(
    () => preserveBusiness({ contract: opened.before }, { contract: opened.after, verification: opened.verification }, { originals: [change] }),
    { code: 'BUSINESS_REGRESSION', diagnostic: { rule: 'queries.myItems', step: undefined, reason: 'UNVERIFIED_ROLE',
      role: 'viewer', roles: ['viewer'], sourceIds: ['s1'], entity: 'item', fields: ['_id', 'qty'] } },
  );

  // Non-replaced command regression inside the same scenario is NOT skipped
  const cmdBroken = setupSplit({ breakCommand: true });
  // Make bob visible so step 5 reaches the broken guard instead of TARGET, or break alice's own command:
  cmdBroken.before.scenarios[0].steps.push({ command: 'change', actor: alice, input: { id: 1, delta: 1 }, expect: { status: 'ok', id: 1 } });
  assert.throws(
    () => preserveBusiness({ contract: cmdBroken.before }, { contract: cmdBroken.after, verification: cmdBroken.verification }, { originals: [change] }),
    { code: 'BUSINESS_REGRESSION', diagnostic: { rule: 'priorFlow', step: 6, reason: undefined } },
  );
});

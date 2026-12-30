import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createCoordLedger } from '../gen/coord-ledger.mjs';
import { healPreservationRegression } from '../gen/plan-and-revise.mjs';
import { generateCoordinated } from '../gen/route-coordinated.mjs';
import { reusableRoleReads } from '../gen/expectation-role-evidence.mjs';
import { startTrial, version } from '../gen/change.mjs';
import { desktop } from '../ladder/browser.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { createMeter } from '../gen/usage.mjs';
import { createPreviewFiles } from '../../server/core/kernel-preview.mjs';
import { probeRoleMigration } from '../../server/core/kernel-role-migration.mjs';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { tempFile } from './database.mjs';
import { alice, example } from './example.mjs';

const text = 'Members create items. Members and viewers may read each item and its quantity.';
const viewer = { id:'v', roles:['viewer'] };
const create = { actor:alice, command:'create', input:{ qty:2 }, expect:{ status:'ok', id:1 } };
const memberRead = { actor:alice, query:'own', expect:{ status:'ok', rows:[{ _id:1, qty:2 }] } };
const viewerRead = query => ({ actor:viewer, query, expect:{ status:'ok', rows:[{ _id:1, qty:2 }] } });

function fixture({ reusable = false, words = text } = {}) {
  const contract = example();
  contract.queries[0].where = true;
  contract.queries[0].fields = ['_id', 'qty'];
  contract.scenarios = [];
  if (reusable) contract.queries.push({ ...structuredClone(contract.queries[0]), id:'previousView', roles:['viewer'] });
  const previous = { contract };
  if (reusable) previous.verification = {
    now:'2026-01-01T00:00:00.000Z', sources:[{ id:'s1', text:words }],
    scenarios:[{ id:'previousRead', sources:['s1'], steps:[create, viewerRead('previousView')] }],
    passedIds:['previousRead'], aligned:true, disagreements:[],
  };
  const candidate = structuredClone(contract);
  candidate.queries[0].roles = ['member', 'viewer'];
  const checked = { contract:candidate, extern:{}, report:{ passed:true }, verification:{
    now:'2026-01-01T00:00:00.000Z', sources:[{ id:'s1', text:words }],
    scenarios:[{ id:'current', sources:['s1'], steps:[create, memberRead] }],
    passedIds:['current'], aligned:true, disagreements:[],
  } };
  const options = { originals:[words] };
  let error;
  try { preserveBusiness(previous, checked, options); } catch (caught) { error = caught; }
  assert.equal(error?.diagnostic?.reason, 'UNVERIFIED_ROLE');
  return { previous, checked, options, error, words };
}

function supplementary(words = text) {
  return { actors:{ a:{ roles:['member'] }, v:{ roles:['viewer'] } },
    roleEvidence:[{ role:'viewer', effect:'allow', source:'s1', quote:words }],
    scenarios:[{ id:'independentRead', sources:['s1'], steps:[
      { actor:'a', command:'create', input:{ qty:2 }, expect:{ id:1 } },
      { actor:'a', query:'own', expect:{ rows:[{ _id:1, qty:2 }] } },
      { actor:'v', query:'own', expect:{ rows:[{ _id:1, qty:2 }] } },
      { actor:'v', command:'create', input:{ qty:3 }, expect:{ reject:'ROLE' } },
      { actor:'a', query:'own', expect:{ rows:[{ _id:1, qty:2 }] } },
    ] }] };
}

function review(words = text, policies) {
  return { policies:policies ?? [{ role:'viewer', entity:'item', fields:['_id','qty'], decision:'allow', scope:true,
    citations:[{ source:'s1', quote:words }] }] };
}

async function run(t, data, { extra = supplementary(data.words), audited = review(data.words), budget = 1 } = {}) {
  const calls = [];
  const preservation = { status:'rejected', reason:data.error };
  const result = await healPreservationRegression({
    preservation, ledger:createCoordLedger(), lane:'lane-3-local-rule', totalPeerFixes:0, maxFixRounds:budget,
    checked:data.checked, initial:data.checked, previous:data.previous, sources:data.sources ?? [{ text:data.words }],
    dir:dirname(tempFile(t)),
    orchestration:{ preserve:candidate => preserveBusiness(data.previous, candidate, data.options) },
    execution:{ ask:() => async (stage, instruction, input, retry) => {
      calls.push({ stage, instruction, input:structuredClone(input), retry });
      const configured = input.kind === 'role-source-review' ? audited : extra;
      const response = typeof configured === 'function' ? configured({ stage, instruction, input, retry }) : configured;
      return typeof response === 'string' ? response : JSON.stringify(response);
    } },
    async revise() { throw new Error('a missing role probe must not rewrite the contract'); },
  });
  return { result, preservation, calls };
}

test('an unchanged previously verified read of the same role and scope plus a real probe restores the preview contract', async t => {
  const data = fixture({ reusable:true });
  const { result, calls, preservation } = await run(t, data);
  assert.equal(result.healed, true, JSON.stringify({ diagnostic:preservation.reason.diagnostic, calls:calls.length }));
  assert.equal(calls.length, 2);
  assert.equal(result.preservation.status, 'fulfilled');
  assert.deepEqual(result.final.contract, data.checked.contract);
  assert.ok(result.final.verification.passedIds.includes('independentRead'));
  assert.ok(result.final.verification.passedIds.includes('previousRead'));
});

test('a truly new permission recovers only after a separate blind source review and real supplemental replay', async t => {
  const data = fixture();
  const { result, calls, preservation } = await run(t, data);
  assert.equal(result.healed, true, JSON.stringify({ diagnostic:preservation.reason.diagnostic, calls:calls.length }));
  assert.equal(calls.length, 2);
  const audit = calls[1].input;
  assert.equal(audit.kind, 'role-source-review');
  assert.equal(Object.hasOwn(audit, 'queries'), false);
  assert.equal(Object.hasOwn(audit, 'commands'), false);
  assert.equal(Object.hasOwn(audit, 'roleEvidence'), false);
  assert.equal(Object.hasOwn(audit, 'scenarios'), false);
  assert.ok(result.checked.verification.passedIds.includes('independentRead'));
});

test('a real data write during independent role review invalidates its preview evidence',async t=>{
  const data=fixture(), root=dirname(tempFile(t)), file=join(root,'working.sqlite');
  mkdirSync(root,{recursive:true});
  openKernel(data.previous.contract,{filename:file}).close();
  startTrial(file,{...data.previous,extern:{},html:'<main></main>'});
  const prior=version(file);
  const actorMap=spec=>Object.fromEntries(spec.contract.roles.map(role=>{
    const id=`${role}-1`;return [id,{id,roles:[role]}];
  }));
  const files=createPreviewFiles(root,file,actorMap,()=>undefined);
  let probe;
  try { await assert.rejects(healPreservationRegression({
    preservation:{status:'rejected',reason:data.error},ledger:createCoordLedger(),lane:'lane-3-local-rule',
    totalPeerFixes:0,maxFixRounds:1,checked:data.checked,initial:data.checked,previous:prior,
    sources:[{text:data.words}],dir:root,
    orchestration:{preserve:candidate=>preserveBusiness(prior,candidate,data.options),
      roleMigrationEvidence:candidate=>{
        probe=probeRoleMigration({current:prior,previous:prior,candidate,previewFiles:files,filename:file,
          actors:actorMap,externDir:()=>undefined,preserveRows:true});
        return probe.facts;
      },checkRoleMigrationEvidence:()=>probe.assertCurrent()},
    execution:{ask:()=>async(_stage,_prompt,input)=>{
      if (input.kind!=='role-source-review') return JSON.stringify(supplementary());
      using live=openKernel(prior.contract,{filename:file});
      assert.equal(live.command('create',{id:'member-1',roles:['member']},{qty:4}).status,'ok');
      return JSON.stringify(review());
    }},
    async revise(){throw Error('unexpected revision');},
  }),{code:'STALE_BASE'}); } finally { probe?.close(); }
});

test('the real coordinator uses isolated migration facts only after a source-backed role review',async t=>{
  const words='Members may create accepted items. Viewers may see previously visible items and newly accepted items.';
  const data=fixture({words}), root=dirname(tempFile(t)), file=join(root,'working.sqlite');
  openKernel(data.previous.contract,{filename:file}).close();
  startTrial(file,{...data.previous,extern:{},html:'<main></main>'});
  const prior=version(file);
  using seed=openKernel(prior.contract,{filename:file});
  assert.equal(seed.command('create',{id:'member-1',roles:['member']},{qty:2}).status,'ok');
  const changed=structuredClone(data.checked);
  changed.contract.entities[0].fields.push({id:'state',type:'enum',values:['waiting','accepted']});
  changed.contract.commands[0].effects[0].set.state='accepted';
  changed.contract.commands[0].modifies.push('item.state');
  changed.contract.queries[0].where=['ne',['row','state'],'waiting'];
  const actorMap=spec=>Object.fromEntries(spec.contract.roles.map(role=>{
    const id=`${role}-1`;return [id,{id,roles:[role]}];
  }));
  const files=createPreviewFiles(root,file,actorMap,()=>undefined);
  let probe, error;
  try { preserveBusiness(prior,changed,data.options); } catch (caught) { error=caught; }
  assert.equal(error?.diagnostic?.reason,'UNVERIFIED_ROLE');
  const extra=supplementary(words);
  const audit={reviews:[{rule:'queries.own',role:'viewer',
    sources:[{source:'s1',disposition:'changed',quote:words,reason:'The new role has the stated old and accepted visibility.'}],
    identity:[{source:'s1',quote:'Viewers may see'}],policies:[
      {decision:'allow',cohort:'existing',discriminator:'state',scope:true,fields:['_id','qty'],source:'s1',quote:words},
      {decision:'allow',cohort:'created',discriminator:'state',scope:['eq',['row','state'],'accepted'],
        fields:['_id','qty'],source:'s1',quote:words}]}]};
  let factsReceived;
  try {
    const result=await healPreservationRegression({preservation:{status:'rejected',reason:error},
      ledger:createCoordLedger(),lane:'lane-3-local-rule',totalPeerFixes:0,maxFixRounds:1,
      checked:changed,initial:changed,previous:prior,sources:[{text:words}],dir:root,
      orchestration:{preserve:candidate=>preserveBusiness(prior,candidate,data.options),
        roleMigrationEvidence:candidate=>{
          probe=probeRoleMigration({current:prior,previous:prior,candidate,previewFiles:files,filename:file,
            actors:actorMap,externDir:()=>undefined,preserveRows:true});
          return probe.facts;
        },checkRoleMigrationEvidence:()=>probe.assertCurrent()},
      execution:{ask:()=>async(_stage,_prompt,input)=>{
        if (input.kind==='role-source-review') {factsReceived=input.migrationFacts;return JSON.stringify(audit);}
        return JSON.stringify(extra);
      }},
      async revise(){throw Error('unexpected revision');},
    });
    assert.equal(result.healed,true,JSON.stringify(result));
    assert.equal(factsReceived.entities[0].fields[0].separated,true);
    assert.equal(factsReceived.entities[0].records,1);
    assert.equal(result.checked.verification.preservationRoleReview.status,'supported');
    probe.assertCurrent();
  } finally { probe?.close(); }
});

test('a later successful role review retains an earlier independently reviewed operation', async t => {
  const data=fixture();
  const earlier={method:'independent-source-review',status:'supported',rule:'commands.prior'};
  data.checked.verification.preservationRoleReview=earlier;
  const {result,preservation}=await run(t,data);
  assert.equal(result.healed,true,JSON.stringify(preservation.reason.diagnostic));
  assert.equal(result.checked.verification.preservationRoleReviews[0].rule,'commands.prior');
  assert.equal(result.checked.verification.preservationRoleReviews[1].status,'supported');
});

test('preservation uses one real scenario for two scoped reads without sharing an unreviewed grant', () => {
  const {previous,checked,words}=fixture();
  const second={...structuredClone(previous.contract.queries[0]),id:'catalog'};
  previous.contract.queries.push(second);
  checked.contract.queries.push({...structuredClone(second),roles:['member','viewer']});
  checked.verification.scenarios.push({id:'shared',sources:['s1'],steps:[create,viewerRead('own'),viewerRead('catalog')]});
  checked.verification.passedIds.push('shared');
  checked.verification.preservationSupplements=[
    {rule:'queries.own',roles:['viewer'],scenarios:['shared']},
    {rule:'queries.catalog',roles:['viewer'],scenarios:['shared']},
  ];
  assert.doesNotThrow(()=>preserveBusiness(previous,checked,{originals:[words]}));
  checked.verification.preservationSupplements[1].roles=[];
  assert.throws(()=>preserveBusiness(previous,checked,{originals:[words]}),error=>
    error.diagnostic?.reason==='UNVERIFIED_ROLE' && error.diagnostic.rule==='queries.catalog');
});

test('a shared replay retains only the independently reviewed read when another field is unresolved', async t => {
  const data=fixture();
  const second={...structuredClone(data.previous.contract.queries[0]),id:'catalog'};
  data.previous.contract.queries.push(second);
  data.checked.contract.queries.push({...structuredClone(second),roles:['member','viewer']});
  try { preserveBusiness(data.previous,data.checked,data.options); } catch (error) { data.error=error; }
  const operations=['queries.own','queries.catalog'];
  const supplement={actors:{a:{roles:['member']},v:{roles:['viewer']}},
    roleEvidence:operations.map(rule=>({rule,role:'viewer',effect:'allow',source:'s1',quote:data.words})),
    scenarios:[{id:'bothReads',sources:['s1'],steps:[
      {actor:'a',command:'create',input:{qty:2},expect:{id:1}},
      {actor:'v',query:'own',expect:{rows:[{_id:1,qty:2}]}},
      {actor:'v',query:'catalog',expect:{rows:[{_id:1,qty:2}]}},
      {actor:'v',command:'create',input:{qty:3},expect:{reject:'ROLE'}},
      {actor:'a',query:'own',expect:{rows:[{_id:1,qty:2}]}},
    ]}]};
  const audit={reviews:operations.map((rule,index)=>({rule,role:'viewer',
    sources:[{source:'s1',quote:data.words,disposition:'changed',reason:'The source specifies the read scope.'}],
    identity:[{source:'s1',quote:data.words}],
    policies:[{decision:'allow',scope:true,fields:index===0?['_id','qty']:['_id'],source:'s1',quote:data.words}],
  }))};
  const preservation={status:'rejected',reason:data.error};
  const result=await healPreservationRegression({preservation,ledger:createCoordLedger(),lane:'lane-3-local-rule',
    totalPeerFixes:0,maxFixRounds:1,checked:data.checked,initial:data.checked,previous:data.previous,
    sources:[{text:data.words}],dir:dirname(tempFile(t)),
    orchestration:{preserve:checked=>preserveBusiness(data.previous,checked,data.options)},
    execution:{ask:()=>async(_stage,_prompt,input)=>JSON.stringify(input.kind==='role-batch-source-review'?audit:supplement)},
    async revise(){throw Error('A missing role probe must not rewrite the contract.');}});
  assert.equal(result.healed,false);
  assert.equal(result.checked.verification.scenarios.filter(scene=>scene.id==='bothReads').length,1);
  assert.deepEqual(result.checked.verification.preservationSupplements.map(({rule,roles,scenarios})=>({rule,roles,scenarios})),[
    {rule:'queries.own',roles:['viewer'],scenarios:['bothReads']},
    {rule:'queries.catalog',roles:[],scenarios:['bothReads']},
  ]);
  assert.throws(()=>preserveBusiness(data.previous,result.checked,data.options),error=>
    error.diagnostic?.reason==='UNVERIFIED_ROLE' && error.diagnostic.rule==='queries.catalog');
});

test('the source review must cover both the explicit request and a separate actual answer', async t => {
  const words = 'Viewers may read item quantity.';
  const answer = 'Yes, the same access includes item identifiers.';
  const data = fixture({ words });
  data.sources = [{ text:words }, { text:answer }];
  data.options.originals = [words,answer];
  data.checked.verification.sources.push({ id:'s2', text:answer });
  try { preserveBusiness(data.previous,data.checked,data.options); } catch (error) { data.error = error; }
  const extra = supplementary(words);
  extra.scenarios[0].sources = ['s1','s2'];
  const audited = review(words, [
    { role:'viewer', entity:'item', fields:['qty'], decision:'allow', scope:true, citations:[{ source:'s1', quote:words }] },
    { role:'viewer', entity:'item', fields:['qty'], decision:'unchanged', citations:[{ source:'s2', quote:answer }] },
    { role:'viewer', entity:'item', fields:['_id'], decision:'unchanged', citations:[{ source:'s1', quote:words }] },
    { role:'viewer', entity:'item', fields:['_id'], decision:'allow', scope:true, citations:[{ source:'s2', quote:answer }] },
  ]);
  const { result } = await run(t,data,{ extra,audited });
  assert.equal(result.healed,true);
});

test('the source reviewer can contradict a verbatim denial mislabeled as an allow by the supplemental verifier', async t => {
  const words = 'Members may read items. Viewers must not read items.';
  const data = fixture({ words });
  const { result, preservation, calls } = await run(t, data, { audited:review(words, [{
    role:'viewer', entity:'item', fields:['_id','qty'], decision:'deny', scope:true,
    citations:[{ source:'s1', quote:'Viewers must not read items.' }],
  }]) });
  assert.equal(result.healed, false);
  assert.equal(calls.length, 2);
  assert.equal(preservation.reason.diagnostic.reason, 'ROLE_EVIDENCE_CONFLICT');
});

test('a reused old query does not hide an explicit source denial incorrectly labeled as a new allowance', async t => {
  const words = 'Members may read items. Viewers must not read items.';
  const data = fixture({ reusable:true, words });
  const { result, preservation } = await run(t, data, { audited:review(words, [{
    role:'viewer', entity:'item', fields:['_id','qty'], decision:'deny', scope:true,
    citations:[{ source:'s1', quote:'Viewers must not read items.' }],
  }]) });
  assert.equal(result.healed, false);
  assert.equal(preservation.reason.diagnostic.reason, 'ROLE_EVIDENCE_CONFLICT');
});

test('a prior independently verified read remains usable after an unrelated change without inventing a new grant', async t => {
  const words = 'Adjust the heading without changing who can read the items.';
  const oldWords = 'Members create items. Viewers may read each item and its quantity.';
  const data = fixture({ reusable:true, words });
  data.previous.verification.sources = [{ id:'old', text:oldWords }];
  data.previous.verification.scenarios[0].sources = ['old'];
  data.sources = [{ text:oldWords }, { text:words }];
  data.checked.verification.sources = [{ id:'s1', text:oldWords }, { id:'s2', text:words }];
  data.checked.verification.scenarios[0].sources = ['s2'];
  try { preserveBusiness(data.previous, data.checked, data.options); } catch (error) { data.error = error; }
  assert.deepEqual(data.error.diagnostic.sourceIds, ['s2']);
  const extra = supplementary(oldWords);
  extra.scenarios[0].sources = ['s1', 's2'];
  const audited = review(words, [{ role:'viewer', entity:'item', fields:['_id','qty'], decision:'unchanged', scope:true,
    citations:[{ source:'s2', quote:words }] }]);
  const { result } = await run(t, data, { extra, audited });
  assert.equal(result.healed, true);
  assert.equal(result.checked.verification.preservationRoleReview.reusedReads[0].query, 'previousView');
});

test('a source review cannot reuse an old allow while ignoring a newer source', async t => {
  const words = 'Viewers must not read the items.';
  const oldWords = 'Viewers may read each item and its quantity.';
  const data = fixture({ reusable:true, words });
  data.previous.verification.sources = [{ id:'old', text:oldWords }];
  data.previous.verification.scenarios[0].sources = ['old'];
  data.sources = [{ text:oldWords }, { text:words }];
  data.checked.verification.sources = [{ id:'s1', text:oldWords }, { id:'s2', text:words }];
  data.checked.verification.scenarios[0].sources = ['s2'];
  try { preserveBusiness(data.previous, data.checked, data.options); } catch (error) { data.error = error; }
  const extra = supplementary(oldWords);
  extra.scenarios[0].sources = ['s1','s2'];
  const audited = review(oldWords, [{ role:'viewer', entity:'item', fields:['_id','qty'], decision:'allow', scope:true,
    citations:[{ source:'s1', quote:oldWords }] }]);
  const { result } = await run(t, data, { extra, audited });
  assert.equal(result.healed, false);
});

test('a current narrower allowance cannot be widened by an older broader source', async t => {
  const words = 'Viewers may now read only their own items.';
  const oldWords = 'Viewers may read all items and their quantities.';
  const data = fixture({ reusable:true, words });
  data.previous.verification.sources = [{ id:'old', text:oldWords }];
  data.previous.verification.scenarios[0].sources = ['old'];
  data.sources = [{ text:oldWords }, { text:words }];
  data.checked.verification.sources = [{ id:'s1', text:oldWords }, { id:'s2', text:words }];
  data.checked.verification.scenarios[0].sources = ['s2'];
  try { preserveBusiness(data.previous, data.checked, data.options); } catch (error) { data.error = error; }
  const extra = supplementary(oldWords);
  extra.scenarios[0].sources = ['s1','s2'];
  const audited = review(words, [
    { role:'viewer', entity:'item', fields:['_id','qty'], decision:'allow', scope:true,
      citations:[{ source:'s1', quote:oldWords }] },
    { role:'viewer', entity:'item', fields:['_id','qty'], decision:'allow', scope:['eq',['row','_createdBy'],['actor.id']],
      citations:[{ source:'s2', quote:words }] },
  ]);
  const { result } = await run(t, data, { extra, audited });
  assert.equal(result.healed, false);
});

test('a narrower query can reuse a prior verified read after the source review and actual replay', async t => {
  const data = fixture({ reusable:true });
  data.checked.contract.queries.find(query => query.id === 'own').where =
    ['and', true, ['eq', ['row','qty'], 2]];
  const audited = review(text, [{ role:'viewer', entity:'item', fields:['_id','qty'], decision:'unchanged',
    citations:[{ source:'s1', quote:text }] }]);
  const { result, preservation } = await run(t, data, { audited });
  assert.equal(result.healed, true, JSON.stringify(preservation.reason.diagnostic));
  assert.equal(result.checked.verification.preservationRoleReview.reusedReads[0].query, 'previousView');
});

test('partial, unresolved, conflicting, or fabricated source reviews cannot grant the full query', async t => {
  const cases = [
    review(text, [{ role:'viewer', entity:'item', fields:['_id'], decision:'allow', scope:true,
      citations:[{ source:'s1', quote:text }] }]),
    review(text, [{ role:'viewer', entity:'item', fields:['_id','qty'], decision:'unknown', scope:true, citations:[] }]),
    review(text, [{ role:'viewer', entity:'item', fields:['_id','qty'], decision:'allow', scope:true,
      citations:[{ source:'s1', quote:'Invented permission' }] }]),
    review(text, [
      { role:'viewer', entity:'item', fields:['_id','qty'], decision:'allow', scope:true, citations:[{ source:'s1', quote:text }] },
      { role:'viewer', entity:'item', fields:['qty'], decision:'deny', scope:true, citations:[{ source:'s1', quote:text }] },
    ]),
    review(text, [{ role:'viewer', entity:'item', fields:['_id','qty'], decision:'allow',
      scope:['eq', ['row','_createdBy'], ['actor.id']], citations:[{ source:'s1', quote:text }] }]),
  ];
  for (const audited of cases) {
    const { result, preservation } = await run(t, fixture(), { audited });
    assert.equal(result.healed, false);
    assert.ok(['ROLE_EVIDENCE_REVIEW_REQUIRED', 'ROLE_EVIDENCE_CONFLICT'].includes(preservation.reason.diagnostic.reason));
  }
});

test('unpassed, empty, multi-role, narrower, changed or field-incomplete prior reads are never reused', async t => {
  const modifications = {
    unpassed(data) { data.previous.verification.passedIds = []; },
    empty(data) { data.previous.verification.scenarios[0].steps[1].expect.rows = []; },
    mixed(data) { data.previous.verification.scenarios[0].steps[1].actor.roles = ['member','viewer']; },
    fields(data) {
      for (const contract of [data.previous.contract, data.checked.contract]) contract.queries.find(q => q.id === 'previousView').fields = ['_id'];
      data.previous.verification.scenarios[0].steps[1].expect.rows = [{ _id:1 }];
    },
    narrower(data) {
      for (const contract of [data.previous.contract, data.checked.contract]) {
        contract.queries.find(q => q.id === 'previousView').where = ['eq', ['row','_createdBy'], ['actor.id']];
      }
      data.previous.verification.scenarios[0].steps[1].actor.id = 'a';
    },
    changed(data) { data.checked.contract.queries.find(q => q.id === 'previousView').where = false; },
    differentRole(data) {
      for (const contract of [data.previous.contract, data.checked.contract]) contract.queries.find(q => q.id === 'previousView').roles = ['member'];
    },
    differentEntity(data) {
      for (const contract of [data.previous.contract, data.checked.contract]) {
        contract.entities.push({ ...structuredClone(contract.entities[0]), id:'otherItem' });
        contract.queries.find(q => q.id === 'previousView').entity = 'otherItem';
      }
    },
  };
  for (const [name, modify] of Object.entries(modifications)) {
    const data = fixture({ reusable:true });
    modify(data);
    assert.deepEqual(reusableRoleReads(data.previous, data.checked, data.error.diagnostic), [], name);
    const audited = review(text, [{ role:'viewer', entity:'item', fields:['_id','qty'], decision:'unchanged',
      citations:[{ source:'s1', quote:text }] }]);
    const { result } = await run(t, data, { audited });
    assert.equal(result.healed, false, name);
  }
  const limited = fixture({ reusable:true });
  for (const contract of [limited.previous.contract, limited.checked.contract]) contract.queries.find(q => q.id === 'previousView').limit = 1;
  limited.checked.contract.queries.find(q => q.id === 'own').where = ['eq',['row','qty'],2];
  assert.deepEqual(reusableRoleReads(limited.previous,limited.checked,limited.error.diagnostic), [], 'limited selection can reveal other rows');
});

test('an old read used only as setup is not reusable authorization evidence', () => {
  const data=fixture({reusable:true});
  data.previous.verification.scenarios[0].steps[1].actor={id:'v',roles:['viewer']};
  assert.equal(reusableRoleReads(data.previous,data.checked,data.error.diagnostic).length,1);
  data.previous.verification.preservationSupplements=[
    {rule:'commands.create',roles:['member'],scenarios:['previousRead']}];
  assert.deepEqual(reusableRoleReads(data.previous,data.checked,data.error.diagnostic),[]);
});

test('an expectation format retry consumes the review budget and fails closed without a third request', async t => {
  const data = fixture();
  const { result, preservation, calls } = await run(t, data, {
    extra:({ retry }) => retry === 0 ? '{' : supplementary(),
  });
  assert.equal(result.healed, false);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(call => call.input.kind ?? 'supplemental-expectations'), [
    'supplemental-expectations', 'supplemental-expectations',
  ]);
  assert.equal(calls.some(call => call.input.kind === 'role-source-review'), false);
  assert.equal(preservation.reason.diagnostic.recovery, 'ROLE_REVIEW_BUDGET_EXHAUSTED');
});

test('a command without reusable historical evidence is located without spending a second request', async t => {
  const words = 'Members and viewers may create items and members read the result.';
  const data = fixture({ words });
  data.checked.contract.queries[0].roles = ['member'];
  data.checked.contract.commands.find(op => op.id === 'create').roles = ['member','viewer'];
  try { preserveBusiness(data.previous, data.checked, data.options); } catch (error) { data.error = error; }
  assert.equal(data.error.diagnostic.rule, 'commands.create');
  const extra = { actors:{ a:{ roles:['member'] }, v:{ roles:['viewer'] } },
    roleEvidence:[{ role:'viewer', effect:'allow', source:'s1', quote:words }],
    scenarios:[{ id:'commandProbe', sources:['s1'], steps:[
      { actor:'a', command:'create', input:{ qty:2 }, expect:{ id:1 } },
      { actor:'v', command:'create', input:{ qty:3 }, expect:{ id:2 } },
      { actor:'a', query:'own', expect:{ rows:[{ _id:1, qty:2 },{ _id:2, qty:3 }] } },
      { actor:'v', query:'own', expect:{ reject:'ROLE' } },
    ] }] };
  const { result, preservation, calls } = await run(t, data, { extra });
  assert.equal(result.healed, false);
  assert.equal(calls.length, 1, JSON.stringify(preservation.reason.diagnostic));
  assert.equal(preservation.reason.diagnostic.rule, 'commands.create');
  assert.equal(preservation.reason.diagnostic.recovery, 'HISTORICAL_COMMAND_UNAVAILABLE');
});

test('successful independent review and replay are both metered; the numbers are simulated only', async t => {
  const data = fixture();
  const dir = dirname(tempFile(t));
  const meter = createMeter(dir, { async chat(turns) {
    const input = JSON.parse(turns.at(-1).content);
    const response = input.kind === 'role-source-review' ? review() : supplementary();
    return { content:JSON.stringify(response), usage:{ prompt_tokens:43, completion_tokens:17, total_tokens:60 } };
  } });
  const result = await healPreservationRegression({
    preservation:{ status:'rejected', reason:data.error }, ledger:createCoordLedger(), lane:'lane-3-local-rule',
    totalPeerFixes:0, maxFixRounds:1, checked:data.checked, initial:data.checked, previous:data.previous,
    dir, sources:[{ text:data.words }], execution:{ ask:() => meter.forLevel('V') },
    orchestration:{ preserve:candidate => preserveBusiness(data.previous,candidate,data.options) },
    async revise() { throw new Error('unexpected revision'); },
  });
  assert.equal(result.healed, true);
  assert.equal(meter.summary().mode, 'simulated');
  assert.equal(meter.summary().calls, 2);
  assert.equal(meter.summary().tokens, 120);
});

test('a missing required input in an old successful call is located without inventing an identifier', () => {
  const data = fixture({ reusable:true });
  const scenario = data.previous.verification.scenarios[0];
  data.checked.contract.queries[0].roles = ['member'];
  data.checked.contract.commands.find(op => op.id === 'create').input.push({ id:'referenceId', type:'integer', required:true });
  data.checked.verification.scenarios = [];
  data.checked.verification.passedIds = [];
  assert.throws(() => preserveBusiness(data.previous, data.checked, data.options), error => {
    assert.equal(error.diagnostic.rule, scenario.id);
    assert.equal(error.diagnostic.step, 1);
    assert.equal(error.diagnostic.reason, 'INTERFACE_INPUT_MISSING');
    assert.equal(error.diagnostic.operation, 'commands.create');
    assert.deepEqual(error.diagnostic.missingFields, ['referenceId']);
    assert.equal(error.diagnostic.actual.code, 'TYPE');
    return true;
  });
});

test('coordinator consumes recovered verification and publishes a preview usable through the real browser and kernel', { timeout:30000 }, async t => {
  const data = fixture({ reusable:true });
  const dir = dirname(tempFile(t));
  const browserDir = dirname(tempFile(t));
  const html = `<!doctype html><html><head><title>Items</title></head><body>
    <section data-aisep-command="create"><input type="number" name="qty"><button type="button">Save</button></section><main></main>
    <script>const form=document.querySelector('section');
    async function show(){const {rows}=await aisep.query('own');document.querySelector('main').replaceChildren();
      for(const row of rows){const p=document.createElement('p');p.dataset.aisepEntity='item';p.dataset.aisepId=row._id;p.textContent=row.qty;document.querySelector('main').append(p)}}
    aisep.caps().then(show);
    form.querySelector('button').onclick=async()=>{
      await aisep.command('create',{qty:Number(form.querySelector('input').value)});await show();
    };</script></body></html>`;
  data.previous.html = html;
  data.previous.extern = {};
  const first = supplementary();
  delete first.roleEvidence;
  first.scenarios[0].steps.splice(2, 1);
  let expectationCalls = 0;
  const calls = [];
  const result = await generateCoordinated({ ...data.checked, sources:[{ text:data.words }], route:{},
    async revise() { throw new Error('no contract rewrite'); } }, {
    previous:data.previous, dir, maxFixRounds:1,
    orchestration:{
      preserve:candidate => preserveBusiness(data.previous, candidate, data.options),
      async inspect() { return { queries:['own'], commands:[], records:true, controls:[], display:{ viewports:[] } }; },
    },
    async ask(stage, _instruction, input) {
      calls.push(stage);
      if (stage === 'ui') return html;
      assert.equal(stage, 'expectation');
      if (input.kind === 'role-source-review') return JSON.stringify(review());
      return JSON.stringify(++expectationCalls === 1 ? first : supplementary());
    },
  });
  assert.ok(result.page?.uiFile, JSON.stringify({ calls, pageError:result.pageError, result }));
  assert.ok(result.verification.passedIds.includes('independentRead'));
  assert.ok(result.verification.passedIds.includes('previousRead'));
  assert.equal(calls.filter(stage => stage === 'expectation').length, 3);
  const browser = await desktop({
    dir:browserDir, contract:result.contract, uiFile:result.page.uiFile, externDir:result.externDir,
    level:{ browser:{ by:'a', do:'write', input:{ qty:7 } } },
    binding:{ actors:{ a:alice }, actions:{ write:{ id:'create', entity:'item', inputs:{ qty:'qty' } } },
      button:'Save', queries:[{ id:'own', entity:'item', fields:{ qty:'qty' } }], compare:['qty'] },
  });
  assert.equal(browser.passed, true);
  const viewerDir = dirname(tempFile(t));
  const viewerBrowser = await desktop({
    dir:viewerDir, contract:result.contract, uiFile:result.page.uiFile, externDir:result.externDir,
    trial:join(browserDir,'desktop.sqlite'),
    level:{ actors:{ v:{} }, checks:[{ by:'v' }] },
    binding:{ actors:{ v:viewer }, queries:[{ id:'own', entity:'item', fields:{ qty:'qty' } }] },
  });
  assert.equal(viewerBrowser.passed, true);
  assert.equal(viewerBrowser.query, 'own');
  if (process.env.AISEP_V2_EVIDENCE_DIR) {
    copyFileSync(join(browserDir,'desktop.png'), join(process.env.AISEP_V2_EVIDENCE_DIR,'v2-preview-member.png'));
    copyFileSync(join(viewerDir,'desktop.png'), join(process.env.AISEP_V2_EVIDENCE_DIR,'v2-preview-viewer.png'));
  }
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {compileAllocation} from '../server/core/allocation-draft.mjs';
import {compileCollection,normalizeCollection} from '../server/core/collection-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readReleaseReview,actReleaseReview} from '../server/requirements/space/hci/release-workbench.mjs';
import {suggestProcessReview,sealDirectReleaseReview,adoptDirectApplicationEnvironment} from '../server/requirements/space/hci/direct-release-compiler.mjs';
import {readPrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';

const text='给陶艺工作室做个价目表，登记作品名和价格，能导出 CSV。';
const price={title:'作品价目表',record:'作品',fields:[{label:'作品名',kind:'text',required:true},{label:'价格',kind:'money',required:true}],states:[],edit:true,remove:true,effects:[{kind:'download.csv',fields:['作品名','价格']}]};
const drafts={
  collection:()=>compileCollection(text,normalizeCollection(price,text)),
  grid:()=>compileAllocation('在工位图选座，可以取消。',{kind:'grid',title:'工位预留',resource:'工位',subject:'同事',rows:2,columns:4,groups:['上午','下午'],release:true}).draft,
};
for(const [name,build] of Object.entries(drafts))test(`local scope review for ${name} preserves the real operations, never self-approves or starts a build`,t=>{
  const dir=createTempDir('scope-review-');t.after(()=>removeTempDir(dir));
  const {space}=compileDraft(build());createSpaceRecord(dir,space);
  const before=readReleaseReview(dir),trial=readPrototypeTrial(dir);assert.equal(before.processPrototype,true);
  const result=suggestProcessReview(dir,{workingRevision:before.working.revision,workingHash:before.working.hash});assert.equal(result.ok,true);
  const after=readReleaseReview(dir);assert.equal(after.suggestion.model.calls,0);assert.equal(after.contract,null);assert.deepEqual(after.versions,[]);
  assert.equal(readPrototypeTrial(dir).worldHash,trial.worldHash);
  const coverage=JSON.stringify(after.suggestion);for(const op of [...trial.commands,...trial.queries])assert.ok(coverage.includes(op.id),op.id);
});

// Later feedback can add a calculation or condition without changing query access.
// The new scope still requires a fresh review. A changed row range must not inherit that decision.
test('a reviewed source addition can renew identical query access without letting a changed row range through',async t=>{
  const {collection}=await import('./effect-handoff-fixture.mjs');
  const {canonicalHash}=await import('../server/requirements/identity.mjs');
  const {spaceIdentity}=await import('../server/requirements/space/schema.mjs');
  const {queryScopeReview,validateRequirementsQueryAccessPolicies,REQUIREMENTS_QUERY_ACCESS_POLICY_SCHEMA}=await import('../server/requirements/space/requirements-release/access-policy.mjs');
  const {space}=collection();space.revision=3;
  const basis={schema:REQUIREMENTS_QUERY_ACCESS_POLICY_SCHEMA,access:'restricted',roleIds:['role.owner'],operationId:'query.collection.list',queryPolicyHash:canonicalHash('q'),rowRangeHash:canonicalHash('scope'),
    obligationId:'obligation.primary',sourcePins:[{sourceId:'source.user.1',sourceHash:canonicalHash('text')}],scope:{id:space.scope.id,hash:canonicalHash(space.scope)},authority:{source:'user',role:'business_owner',scopeId:space.scope.id}};
  const record=(n,change)=>({...basis,id:'policy.p'+n,baseWorking:{revision:n,hash:spaceIdentity(space).spaceHash},receipt:{id:'receipt.r'+n,acceptedAt:'2026-12-15T16:20:00Z',acceptedBy:'user'},...change});
  const first=record(3,{supersedes:null,decision:'confirm-source-policy'}),id='source.evolution.adjust';
  space.sources.push({id,kind:'feedback',text:'Show an extra measurement',clauseIds:[]});space.scope.sourceIds.push(id);
  space.events.push({kind:'space-evolution-adopted',atRevision:3,candidateId:'adjust'});space.revision=4;
  const second=record(4,{supersedes:first.id,decision:'confirm-source-policy',scope:{id:space.scope.id,hash:canonicalHash(space.scope)}});
  second.scopeReview=structuredClone(queryScopeReview(space,first,second));
  const valid=patch=>validateRequirementsQueryAccessPolicies({space,policies:[first,{...second,...patch}]}).valid;
  assert.equal(valid({}),true);
  for(const patch of [{roleIds:['role.manager']},{rowRangeHash:canonicalHash('expanded')},{scope:{...second.scope,hash:canonicalHash('new')}} ,{access:'public',roleIds:[]},{reason:'   '},{supersedes:null},{scopeReview:null},{decision:'replace-policy',reason:'Change'}])assert.equal(valid(patch),false);
  space.scope.description+=' altered';assert.equal(valid({baseWorking:{revision:4,hash:spaceIdentity(space).spaceHash},scope:{id:space.scope.id,hash:canonicalHash(space.scope)}}),false);
});

import {appendSource} from '../server/requirements/space/hci/structural-evolution.mjs';
import {compileDirectReleaseContract} from '../server/requirements/space/hci/direct-release-compiler.mjs';
test('a later view-only clause maps to its own source-backed query without becoming an access grant',t=>{
  const dir=createTempDir('scope-filter-');t.after(()=>removeTempDir(dir));
  const {space}=compileDraft(drafts.grid()),q=space.base.model.queries[0];
  const source='在工位清单里筛选下午的预约。';
  appendSource(space,{text:source,interpretations:[{kind:'behavior',objectRefs:[q.id],text:source}]},'filter');
  q.sourceRefs.push('source.evolution.filter');createSpaceRecord(dir,space);
  const {working}=readReleaseReview(dir);
  assert.ok(suggestProcessReview(dir,{workingRevision:working.revision,workingHash:working.hash}).ok);
  const {suggestion}=compileDirectReleaseContract(dir);
  const selected=suggestion.specification.semanticPlans.find(plan=>plan.obligationIds.includes('source-obligation.evolution.filter.0'));
  assert.equal(selected.operationId,q.id);assert.equal(selected.mappings[0].targetKind,'query');
  assert.ok(!suggestion.permissionAcceptance.some(a=>a.obligationId===selected.obligationIds[0]));
  assert.equal(readReleaseReview(dir).contract,null);
});

test('an unfamiliar domain with native commands, queries and evidence can draft locally without changing trial records',t=>{
  const dir=createTempDir('scope-custom-');t.after(()=>removeTempDir(dir));
  const input='登记作品名和价格。';
  const draft=compileCollection(input,normalizeCollection({...price,effects:[]},input));
  const {space}=compileDraft({...draft,domain:'handmade-price-list'});
  createSpaceRecord(dir,space);
  const before=readReleaseReview(dir),world=readPrototypeTrial(dir).worldHash;
  assert.ok(before.processPrototype,'the domain name must not hide local review');
  suggestProcessReview(dir,{workingRevision:before.working.revision,workingHash:before.working.hash});
  const after=readReleaseReview(dir);
  assert.equal(after.suggestion.model.calls,0);
  assert.equal(after.contract,null);
  assert.equal(after.versions.length,0);
  assert.equal(readPrototypeTrial(dir).worldHash,world);
});

test('a public query needs an anonymous read and no fabricated refusal in a draft',t=>{
  const dir=createTempDir('scope-public-');t.after(()=>removeTempDir(dir));
  const draft=drafts.grid();draft.queries[0].allowedRoles=[];
  const {space}=compileDraft(draft);createSpaceRecord(dir,space);
  const {working}=readReleaseReview(dir);
  suggestProcessReview(dir,{workingRevision:working.revision,workingHash:working.hash});
  const {suggestion,reviewRequired}=compileDirectReleaseContract(dir);
  const [policy]=suggestion.permissionAcceptance;
  assert.equal(policy.access,'public');assert.deepEqual(policy.deniedActorRoles,[]);
  const reads=suggestion.specification.scenarios.flatMap(s=>s.steps).filter(s=>s.queryId===policy.operationId);
  assert.ok(reads.some(s=>s.actorRoles.length===0&&s.expect.status==='allowed'));
  assert.ok(reads.every(s=>!s.id.includes('.refused')));
  assert.ok(reviewRequired.some(d=>d.code==='REVIEW_QUERY_POLICY_CONFIRMATION_REQUIRED'));
  assert.equal(readReleaseReview(dir).contract,null);
});

import {worksheetDraft} from '../server/core/worksheet-draft.mjs';
const estimates=()=>worksheetDraft('Save quantity estimates and edit a single saved estimate.',{
  kind:'worksheet',title:'Quantities',inputs:[{key:'units',label:'Units',min:1,initial:2}],
  outputs:[{key:'amount',label:'With allowance',formula:'units+1',digits:0}]
}).draft;
test('a new estimate exercises edits on a selected record and refuses a nonexistent target',()=>{
  const steps=estimates().scenarios[0].steps.filter(s=>s.actionId==='action.interaction.edit');
  assert.deepEqual(steps.map(s=>s.expect.status),['allowed','denied']);
  const [edit,refusal]=steps;
  assert.equal(edit.input['edit.id'],'first');assert.notEqual(edit.input['edit.name'],'A');
  const rows=edit.expect.state['field.interaction.rows'];
  assert.equal(rows.length,1);assert.equal(rows[0].name,edit.input['edit.name']);assert.equal(rows[0].units,2000);
  assert.notEqual(refusal.input['edit.id'],'first');assert.equal(refusal.expect.worldUnchanged,true);
});
test('a legacy worksheet with only create examples can prove one edit without rewriting the original examples',t=>{
  const dir=createTempDir('scope-worksheet-');t.after(()=>removeTempDir(dir));
  const draft=estimates();draft.scenarios[0].steps=draft.scenarios[0].steps.filter(s=>s.actionId==='action.interaction.run');
  const {space}=compileDraft(draft);createSpaceRecord(dir,space);
  const {working}=readReleaseReview(dir);
  suggestProcessReview(dir,{workingRevision:working.revision,workingHash:working.hash});
  const result=compileDirectReleaseContract(dir);
  assert.deepEqual(result.space.trajectories,space.trajectories);
  const edits=result.suggestion.specification.scenarios.flatMap(s=>s.steps).filter(s=>s.actionId==='action.interaction.edit');
  assert.deepEqual(edits.map(s=>s.expect.status),['allowed','denied']);
  const rows=edits[0].expect.state['field.interaction.rows'];
  assert.equal(rows.length,2);assert.equal(rows[0].units,2000);assert.equal(rows[1].units,2000);
  assert.notEqual(rows[0].name,rows[1].name);assert.deepEqual(edits[1].expect.state,edits[0].expect.state);
  assert.equal(readReleaseReview(dir).contract,null);
});

for(const [kind,build] of Object.entries(drafts))test(`${kind} after adopting only the runtime, propose the unchanged scope and permissions together and wait for the user`,async t=>{
 const dir=createTempDir('review-continuation-');t.after(()=>removeTempDir(dir));
 const {space}=compileDraft(build());createSpaceRecord(dir,space);
 const initial=readReleaseReview(dir);assert.equal(initial.continuation,undefined);
 suggestProcessReview(dir,{workingRevision:initial.working.revision,workingHash:initial.working.hash});
 const first=sealDirectReleaseReview(dir);assert.equal(first.ok,true,JSON.stringify(first.blockers));
 const prior=readReleaseReview(dir);assert.ok(prior.contract);
 await adoptDirectApplicationEnvironment(dir,prior.working);
 const before=readReleaseReview(dir),same=readReleaseReview(dir);assert.equal(before.contract,null);assert.equal(before.versions.length,0);
 assert.ok(before.continuation,'offer after an environment-only adoption');assert.deepEqual(before,same);
 assert.ok(before.continuation.acceptance.length);assert.ok(before.continuation.queries.length);assert.ok(before.continuation.sources.length);
 const request={action:'confirm-environment-review',workingHash:before.working.hash,workingRevision:before.working.revision,reviewHash:before.continuation.hash};
 const stale={code:'REQUIREMENTS_CONTINUATION_STALE'};
 assert.throws(()=>actReleaseReview(dir,request),stale);
 assert.throws(()=>actReleaseReview(dir,{...request,reviewHash:initial.working.hash,confirmed:true}),stale);
 assert.deepEqual(readReleaseReview(dir),same,'missing or stale decisions must write nothing');
 const captured=actReleaseReview(dir,{...request,confirmed:true});assert.ok(captured.ok,JSON.stringify(captured.blockers));
 const after=readReleaseReview(dir);assert.ok(after.contract);assert.equal(after.versions.length,0);assert.equal(after.continuation,undefined);
 assert.equal(after.working.hash,before.working.hash);assert.throws(()=>actReleaseReview(dir,{...request,confirmed:true}),stale);
});

import {readApplicationEnvironmentContract,readApplicationEnvironmentAuthoringContext,applicationScopeUpdate,adoptApplicationEnvironmentContract} from '../server/requirements/space/hci/application-environment-contract.mjs';
import {parseConversationEnvironment,proposeConversationEnvironment} from '../server/requirements/space/hci/application-environment-conversation.mjs';

test('the price list keeps the reviewed runtime while operation drift requires a pinned replacement',async t=>{
  const dir=createTempDir('price-list-upgrade-');t.after(()=>removeTempDir(dir));
  createSpaceRecord(dir,compileDraft(drafts.collection()).space);
  const {working:first}=readReleaseReview(dir);
  suggestProcessReview(dir,{workingRevision:first.revision,workingHash:first.hash});
  assert.ok(sealDirectReleaseReview(dir).ok);
  await adoptDirectApplicationEnvironment(dir,readReleaseReview(dir).working);
  const continueReview=()=>{
    const {working,continuation,contract}=readReleaseReview(dir);assert.ok(continuation);assert.equal(contract,null);
    assert.ok(actReleaseReview(dir,{action:'confirm-environment-review',workingHash:working.hash,workingRevision:working.revision,
      reviewHash:continuation.hash,confirmed:true}).ok);
  };
  continueReview();
  const {selected,working,update}=readApplicationEnvironmentContract(dir);assert.equal(update,undefined);
  const replaces={sourceId:selected.sourceId,sourceHash:selected.sourceHash};
  const context=readApplicationEnvironmentAuthoringContext(dir,working,replaces);
  const contract=structuredClone(selected.contract),firstOperation=contract.http.operations[0];
  firstOperation.requestSchema={type:'object',properties:{}};
  assert.equal(applicationScopeUpdate(contract,context,true).changed.length,1);
  assert.equal(applicationScopeUpdate(contract,context,false),undefined,'custom transport is not forced to use local schemas');
  contract.http.operations.pop();
  assert.equal(applicationScopeUpdate(contract,context,false).local,false);
  assert.equal(applicationScopeUpdate(contract,context,true).added.length,1);
  const request={intent:'application-environment',requestId:'proposal.price',environmentContract:{expectedWorking:working,fromPrototype:true,replaces}};
  assert.deepEqual(parseConversationEnvironment(request),request.environmentContract);
  await assert.rejects(proposeConversationEnvironment(dir,{...request,environmentContract:{...request.environmentContract,replaces:{...replaces,sourceHash:'f'.repeat(64)}}}),{code:'APPLICATION_ENVIRONMENT_REPLACEMENT_STALE'});
  const {result}=await proposeConversationEnvironment(dir,request);
  assert.equal(result.authoring.calls,0);assert.equal(result.authoring.replaced,true);assert.deepEqual(result.proposal.contract,selected.contract);
  assert.equal(readApplicationEnvironmentContract(dir).selected.sourceId,selected.sourceId);
  adoptApplicationEnvironmentContract(dir,{candidateId:result.proposal.candidateId,expectedWorking:working,proposalHash:result.proposalHash,
    reviewedChanges:result.changes.map(change=>change.id),requestId:'adopt.price'},{trustedUser:true});
  continueReview();
  const after=readApplicationEnvironmentContract(dir);assert.notEqual(after.selected.sourceId,selected.sourceId);assert.equal(after.update,undefined);
});

// A new operation can change the delivery scope while the people and records
// for a query stay the same. The current version still needs explicit review.
test('only projected actions from newly adopted business feedback qualify for same-audience review',async()=>{
 const {collection}=await import('./effect-handoff-fixture.mjs');
 const {canonicalHash}=await import('../server/requirements/identity.mjs');
 const {queryScopeReview}=await import('../server/requirements/space/requirements-release/access-policy.mjs');
 const {space}=collection(),source='source.evolution.change1',operation='action.interaction.edit',id='capability.'+operation;
 const basis=()=>({roleIds:['role.owner'],operationId:'query.collection.list',access:'restricted',rowRangeHash:'same',obligationId:'original',sourcePins:[],scope:{id:space.scope.id,hash:canonicalHash(space.scope)},baseWorking:{revision:space.revision}});
 space.revision=2;const prior=basis();space.revision=5;
 space.sources.push({id:source,kind:'feedback'});space.scope.sourceIds.push(source);
 space.events.push({kind:'space-evolution-adopted',atRevision:2,candidateId:'change1'},{kind:'space_capabilities_projected',acceptedBy:'server',atRevision:3,capabilityIds:[id]});
 space.base.capabilities.push({id,kind:'business-operation',basis:[source]});space.base.model.actions.push({id:operation,sourceRefs:[source]});space.scope.deliveryCapabilityIds.push(id);
 const allowed=patch=>queryScopeReview(space,prior,{...basis(),...patch});
 assert.deepEqual(allowed(),space.scope);
 for(const patch of [{roleIds:['role.all']},{rowRangeHash:'different'},{obligationId:'new'},{sourcePins:[{id:'x'}]}])assert.equal(allowed(patch),null);
 space.scope.deliveryCapabilityIds.push('capability.query.new');assert.equal(allowed(),null);space.scope.deliveryCapabilityIds.pop();
 space.base.capabilities.at(-1).basis=['source.user.1'];assert.equal(allowed(),null);space.base.capabilities.at(-1).basis=[source];
 space.events.pop();assert.equal(allowed(),null);
});

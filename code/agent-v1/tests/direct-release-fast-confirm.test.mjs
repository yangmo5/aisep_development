// S2: the 0-LLM deterministic direct release. One `fast-confirm` action must close
// the r1 review, compile and adopt the default Web+SQLite environment as r2,
// re-close r2, confirm the release and write a development input that passes the
// real native validation chain — with zero model clients involved.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord, readSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {workingIdentity} from '../server/requirements/space/hci/governance.mjs';
import {actDirectReleaseConfirm, buildDirectReleaseScenarios} from '../server/requirements/space/hci/direct-release-compiler.mjs';
import {readReleasedRequirements, readReviewedReleaseContract} from '../server/requirements/space/hci/release-workbench.mjs';
import {chooseWorkingCandidate} from '../server/requirements/space/hci/projection.mjs';
import {buildCandidates} from '../server/requirements/space/materialize.mjs';
import {verifyRequirementsRelease} from '../server/requirements/space/requirements-release.mjs';
import {readDevelopmentInput, validateDevelopmentInput} from '../server/engine2/requirements-package-adapter.mjs';
import {validateApplicationSourceContract} from '../server/engine2/application-profile.mjs';
import {buildDevelopmentTaskPlan} from '../server/engine2/development-task-plan.mjs';
import {startServer} from '../server/index.mjs';
import {createTempDir, removeTempDir, createFakeModel, httpJson} from './helpers.mjs';

const NOW = '2026-12-12T00:00:00.000Z';
const TOPIC_RULE = 'Each topic has a unique non-empty topicId and a non-empty title.';
const LIST_RULE = 'Both member and moderator can list all topics ordered by topicId.';
const TITLE = 'Tier 0 forum direct release';
const inputText = [TITLE, TOPIC_RULE, LIST_RULE].join('\n');

/** An offline Tier 0-shaped Space: one collection entity, one command, one query. */
function forumSpace() {
  const result = compileDraft({
    schema: 'aisep-rdl-space-draft/1', title: TITLE, domain: 'forum', summary: TITLE, inputText,
    clauses: [
      {text: TITLE, kind: 'goal', targetStage: 'behavior'},
      {text: TOPIC_RULE, kind: 'policy', targetStage: 'behavior'},
      {text: LIST_RULE, kind: 'observation', targetStage: 'behavior'},
    ],
    sources: [{id: 'source.user.1', kind: 'user_stated', text: inputText}],
    scope: {description: TITLE, deliveryCapabilities: ['Start a topic', 'List topics']},
    entities: [{id: 'entity.forum', name: 'Forum', fields: [
      {id: 'field.forum.topics', name: 'Topics', type: 'list', default: [],
        element: {fields: [{id: 'topicId', type: 'text'}, {id: 'title', type: 'text'}]}},
    ]}],
    roles: [{id: 'role.member', name: 'Member'}, {id: 'role.moderator', name: 'Moderator'}], policyFacts: [],
    capabilities: [{id: 'capability.forum.topic', kind: 'fact.persist', targetId: 'entity.forum'}],
    actions: [{id: 'action.topic.create', name: 'Start a topic', entityId: 'entity.forum',
      allowedRoles: ['role.member', 'role.moderator'],
      inputFields: [{id: 'create.topicId', name: 'Topic ID', type: 'text'}, {id: 'create.title', name: 'Title', type: 'text'}],
      effects: [{fieldId: 'field.forum.topics', expr: {appendRecord: {topicId: {input: 'create.topicId'}, title: {input: 'create.title'}}}}]}],
    queries: [{id: 'query.topics', name: 'List topics', sourceFieldId: 'field.forum.topics',
      allowedRoles: ['role.member', 'role.moderator'], orderByFieldId: 'topicId'}],
    scenarios: [{id: 'trajectory.forum.create', name: 'Start a topic', initial: {'field.forum.topics': []},
      steps: [{id: 'step.create', label: 'Create T-1', actionId: 'action.topic.create',
        input: {'create.topicId': 'T-1', 'create.title': 'Hello'}}]}],
    invariants: [], qualities: [], holes: [], knowledge: [], notes: [],
  }, {now: NOW});
  if (!result.space) throw new Error(JSON.stringify(result.diagnostics));
  return result.space;
}

async function seededProject(t) {
  const projectDir = createTempDir('direct-release-');
  t.after(() => removeTempDir(projectDir));
  const seeded = createSpaceRecord(projectDir, {...forumSpace(), events: [], decisions: [], evidence: [], artifacts: []});
  return {projectDir, space: seeded.space, working: workingIdentity(seeded.space)};
}

const cell = identity => ({revision: identity.revision, hash: identity.hash});

test('text preflight challenges the adapter only with allowed examples and never stores their raw values',async t=>{
  const {checkTextAdapter} = await import('../server/harness/text-adapter-check.mjs');
  const space=forumSpace();
  const field={op:'field',id:'create.title'};
  space.base.model.actions[0].guard={op:'all',args:[{op:'nonBlank',arg:field},{op:'compare',operator:'lte',
    left:{op:'textLength',arg:field},right:{op:'literal',valueType:{kind:'integer',unit:'1'},value:8}}]};
  const {model}=chooseWorkingCandidate(buildCandidates(space),space);
  const step={kind:'command',id:'step.create',actionId:'action.topic.create',actorRoles:['role.member'],
    input:{'create.title':'Private','create.topicId':'TEST'},expect:{status:'allowed'}};
  const scenario={id:'test.topic',initialWorld:{'field.forum.topics':[]},steps:[step]};
  const root=createTempDir('text-validation-');
  t.after(()=>removeTempDir(root));
  fs.mkdirSync(path.join(root,'lib'));
  const run=(implementation,scenarios=[scenario])=>{
    fs.writeFileSync(path.join(root,'lib/validation.mjs'),`export function validateOperationInput(id,input){${implementation}}`);
    return checkTextAdapter({model,scenarios,packageDirectory:root});
  };
  const legacy=run(`return input['create.title'].length>8 ? {ok:false} : input`);
  assert.deepEqual(legacy.rows.filter(row=>!row.ok).map(row=>row.sample),['padded','astral']);
  assert.equal(legacy.passed,2);
  const aligned=run('return {ok:true,value:input}');
  assert.equal(aligned.passed,4);
  assert.equal(aligned.rows.length,4);
  assert.equal(JSON.stringify(aligned).includes('Private'),false);
  assert.equal(JSON.stringify(aligned).includes('TEST'),false);
  const altered=run(`input['create.title']=input['create.title'].trim();return input`);
  assert.deepEqual(altered.rows.filter(row=>!row.ok).map(row=>row.sample),['padded']);
  const noExample=run('throw Error()',[]);
  assert.equal(noExample.rows.length,0);
  assert.equal(noExample.uncovered[0].field,'create.title');
  const unauthorized=run('throw Error()',[{...scenario,steps:[{...step,actorRoles:[]}]}]);
  assert.equal(unauthorized.rows.length,0);
  assert.equal(unauthorized.uncovered.length,4);
  assert.ok(unauthorized.uncovered.every(row=>row.reason==='not_admitted_by_specification'));
  assert.equal(run('throw Error()').passed,0);
});

test('independent application verification is dispatched only for complete current assembly, capability, checks, permission and resources', async t => {
  const {dispatchApplicationChecks} = await import('../server/engine2/application-check-dispatch.mjs');
  const {projectDir, working} = await seededProject(t);
  const result = await actDirectReleaseConfirm(projectDir, {action:'fast-confirm',requestId:'unit.dispatch',
    workingRevision:working.revision,workingHash:working.hash,confirmed:true,includeApplicationEnvironment:true});
  const {input,sha256:inputSha256} = readDevelopmentInput(projectDir);
  const bundle = readReleasedRequirements(projectDir,result.baselineId);
  const plan = buildDevelopmentTaskPlan({developmentInput:input,specification:bundle.packageV4.specification});
  const profile = input.applicationProfile;
  const files = profile.contract.package.files.map(name=>({path:`${profile.contract.package.root}/${name}`,sha256:'f'.repeat(64)}));
  const registered = profile.contract.verification.suites;
  const binding = {projectId:'p_one',runId:'r_one',attempt:1,planHash:plan.planHash,inputHash:input.inputHash,
    developmentInputSha256:inputSha256,profileHash:profile.profileHash};
  const receipts = [];
  let count = 0;
  const run = changes => dispatchApplicationChecks({plan,binding,files,currentFiles:files,registered,
    policy:true,gates:true,resources:true,verify:async()=>{count++;return 'issued';},save:row=>receipts.push(row),...changes});
  for (const [change,code] of [
    [{files:files.slice(1)},'INPUT'],[{files:[...files,files[0]]},'INPUT'],
    [{currentFiles:[{...files[0],sha256:'a'.repeat(64)},...files.slice(1)]},'INPUT'],
    [{registered:[]},'CAPABILITY'],[{registered:[{...registered[0],sha256:'b'.repeat(64)}]},'CAPABILITY'],
    [{gates:false},'GATES'],[{policy:false},'POLICY'],[{resources:false},'RESOURCES'],[{verify:null},'RESOURCES'],
    [{binding:{...binding,inputHash:'a'.repeat(64)}},'PLAN'],[{binding:{...binding,profileHash:'b'.repeat(64)}},'PLAN'],
    [{plan:{...plan,current:false}},'PLAN']]) {
    await assert.rejects(run(change),{code:`APPLICATION_DISPATCH_${code}`});
    assert.equal(receipts.at(-1).allowed,false);
  }
  assert.equal(count,0);
  await assert.rejects(run({checkAdapter:()=>({rows:[{field:'create.title',sample:'padded',ok:false}],passed:0,uncovered:[]})}),
    {code:'APPLICATION_DISPATCH_VALIDATION'});
  assert.equal(receipts.at(-1).adapter.passed,0);
  assert.equal(count,0);
  await assert.rejects(run({files:[],checkAdapter:()=>{count++;}}),{code:'APPLICATION_DISPATCH_INPUT'});
  assert.equal(count,0);
  assert.equal(await run({}),'issued');
  assert.equal(count,1);
  assert.equal(receipts.at(-1).allowed,true);
  assert.equal(receipts.at(-1).files.length,files.length);
  assert.deepEqual(receipts.at(-1).taskIds,registered.map(s=>`verify.application.${s.id}`));
  const {saveApplicationDispatch,readApplicationDispatches,verifiedDispatchForPublication} = await import('../server/core/publication-record.mjs');
  const owner={id:'r_one',executor:'deepseek',rdl:{developmentInputHash:inputSha256}};
  const store={runDir:()=>projectDir,readRun:()=>owner,updateRun:(_p,_r,patch)=>Object.assign(owner,patch)};
  const row=receipts.at(-1), pin=saveApplicationDispatch(store,row);
  const scope={store,projectId:'p_one',runs:[owner],plan,inputSha256};
  const read=()=>readApplicationDispatches(scope);
  const verify=(overrides={})=>verifiedDispatchForPublication({...scope,runId:owner.id,attempt:1,pin,...overrides});
  assert.deepEqual(read(),[row]);
  assert.equal(verify()?.allowed,true);
  for (const change of [{pin:null},{pin:{...pin,sha256:'a'.repeat(64)}},{attempt:2},{inputSha256:'f'.repeat(64)},
    {plan:{...plan,current:false}},{runId:'r_other'}]) assert.equal(verify(change),null);
  const file=path.join(projectDir,'harness/attempt-1/application-dispatch.json');
  fs.appendFileSync(file,' ');
  assert.equal(read()[0].unverified,true);
  assert.equal(verify(),null);
  fs.unlinkSync(file);
  assert.equal(read()[0].unverified,true);
  assert.equal(verify(),null);
  const wrongPin=saveApplicationDispatch(store,{...row,files:row.files.slice(1)});
  assert.equal(verify({pin:wrongPin}),null);
  const blocked=saveApplicationDispatch(store,{...row,allowed:false});
  assert.equal(verify({pin:blocked}),null);
});

test('fast-confirm closes r1, adopts the deterministic environment as r2 and writes a valid development input (0 LLM)', async t => {
  const {projectDir, working} = await seededProject(t);
  const result = await actDirectReleaseConfirm(projectDir, {action: 'fast-confirm', requestId: 'unit.slim.fast-confirm',
    workingRevision: working.revision, workingHash: working.hash, confirmed: true, includeApplicationEnvironment: true});
  assert.equal(result.ok, true, JSON.stringify(result.blockers ?? result));
  assert.match(result.baselineId, /^baseline\.requirements\.[a-f0-9]{24}$/u);
  assert.match(result.releaseHash, /^[a-f0-9]{64}$/u);

  // r1 review closure, the deterministic capability projection and the
  // environment adoption all advanced the native working version.
  assert.ok(result.stages.capabilityProjection.added.length >= 2, JSON.stringify(result.stages.capabilityProjection));
  assert.ok(result.working.revision >= working.revision + 3, `revision ${result.working.revision} did not advance enough`);
  const space = readSpaceRecord(projectDir).space;
  assert.ok(space.base.capabilities.length >= 2, 'operations are projected into capabilities');
  assert.ok(space.scope.deliveryCapabilityIds.length >= 2);
  assert.ok(space.sources.some(source => source.kind === 'environment'), 'the environment source is adopted');
  assert.ok(space.scope.environmentSourceIds.length >= 1);

  // The reviewed release contract for the final working version is stored.
  const candidate = chooseWorkingCandidate(buildCandidates(space), space);
  const reviewed = readReviewedReleaseContract(projectDir, workingIdentity(space), candidate);
  assert.ok(reviewed?.handoff?.sourceReview, 'the final review seals the itemized source review');
  assert.ok(reviewed.handoff.capabilityIds.length >= 2);
  assert.ok(reviewed.expectations.rows.every(row => row.prototype.status === 'missing' && !row.reviewable));

  // The confirmed release passes the real native verification.
  const bundle = readReleasedRequirements(projectDir, result.baselineId);
  const verified = verifyRequirementsRelease(bundle, {expectedHash: result.releaseHash, expectedBaselineId: result.baselineId});
  assert.equal(verified.valid, true, JSON.stringify(verified.blockers));

  // development-input.json carries a complete, native-validated application profile and tasks.
  const stored = readDevelopmentInput(projectDir);
  const input = stored.input ?? stored.record?.input ?? stored;
  assert.equal(validateDevelopmentInput(input).valid, true, JSON.stringify(validateDevelopmentInput(input).issues));
  assert.ok(Array.isArray(input.tasks) && input.tasks.length > 0, 'tasks must be non-empty');
  const profile = input.applicationProfile;
  assert.ok(profile, 'the development input carries the generated application profile');
  assert.equal(profile.schema, 'aisep-generated-web-sqlite/3');
  const contract = profile.contract;
  assert.equal(contract.schema, 'aisep-application-profile-source/3');
  assert.equal(contract.profile, 'aisep-generated-web-sqlite/3');
  const validated = validateApplicationSourceContract(contract, profile.semantics);
  assert.equal(validated.valid, true, JSON.stringify(validated.issues));
  assert.ok(contract.http.operations.length >= 2);
  assert.ok(contract.screens.length >= 1);
  assert.ok(contract.database.migrations.length >= 1);
  assert.ok(contract.package.files.includes(contract.launch.entryPoint));
  assert.ok(contract.package.files.includes(contract.launch.managementEntryPoint));
  assert.ok(result.applicationProfile?.files >= 1);
  assert.equal(typeof result.inputHash, 'string');
  assert.equal(result.stages.applicationEnvironment.source, 'deterministic-direct-compiler');
  assert.equal(result.stages.applicationEnvironment.calls, 0);
});

test('fast-confirm rejects a stale working version with 409 and changes nothing', async t => {
  const {projectDir, working} = await seededProject(t);
  const before = readSpaceRecord(projectDir).space;
  await assert.rejects(actDirectReleaseConfirm(projectDir, {action: 'fast-confirm', requestId: 'unit.slim.stale',
    workingRevision: working.revision, workingHash: 'f'.repeat(64), confirmed: true, includeApplicationEnvironment: true}),
  error => error.code === 'REQUIREMENTS_WORK_STALE' && error.status === 409);
  assert.equal(readSpaceRecord(projectDir).revision, before.revision);
  assert.deepEqual(readSpaceRecord(projectDir).space.base.capabilities, before.base.capabilities);
});

test('fast-confirm requires an explicit confirmation flag', async t => {
  const {projectDir, working} = await seededProject(t);
  await assert.rejects(actDirectReleaseConfirm(projectDir, {action: 'fast-confirm', requestId: 'unit.slim.unconfirmed',
    workingRevision: working.revision, workingHash: working.hash, includeApplicationEnvironment: true}),
  error => error.code === 'REQUIREMENTS_CONFIRMATION_INVALID' && error.status === 400);
});

test('a repeated direct release on an already-released working version is refused by the native source guard', async t => {
  const {projectDir, working} = await seededProject(t);
  const first = await actDirectReleaseConfirm(projectDir, {action: 'fast-confirm', requestId: 'unit.slim.stable.1',
    workingRevision: working.revision, workingHash: working.hash, confirmed: true, includeApplicationEnvironment: true});
  assert.equal(first.ok, true, JSON.stringify(first.blockers ?? first));
  const verifiedFirst = verifyRequirementsRelease(readReleasedRequirements(projectDir, first.baselineId),
    {expectedHash: first.releaseHash, expectedBaselineId: first.baselineId});
  assert.equal(verifiedFirst.valid, true, JSON.stringify(verifiedFirst.blockers));
  // The adopted engineering environment is the single selected application source;
  // a second adoption without an explicit replacement pin must be refused, never
  // silently re-derived as a different profile identity.
  const current = workingIdentity(readSpaceRecord(projectDir).space);
  await assert.rejects(actDirectReleaseConfirm(projectDir, {action: 'fast-confirm', requestId: 'unit.slim.stable.2',
    workingRevision: current.revision, workingHash: current.hash, confirmed: true, includeApplicationEnvironment: true}),
  error => error.code === 'APPLICATION_ENVIRONMENT_SOURCE_EXISTS' && error.status === 409);
  assert.equal(readReleasedRequirements(projectDir, first.baselineId).hash, first.releaseHash,
    'the first confirmed release stays the current one');

  // With replaceApplicationEnvironment=true, re-confirming replaces the existing environment cleanly (0 LLM).
  const replaced = await actDirectReleaseConfirm(projectDir, {action: 'fast-confirm', requestId: 'unit.slim.stable.replace',
    workingRevision: current.revision, workingHash: current.hash, confirmed: true, includeApplicationEnvironment: true,
    replaceApplicationEnvironment: true});
  assert.equal(replaced.ok, true, JSON.stringify(replaced.blockers ?? replaced));
  assert.equal(replaced.stages.applicationEnvironment.replaced, true);
  assert.equal(replaced.stages.applicationEnvironment.calls, 0);
  const replacedSpace = readSpaceRecord(projectDir).space;
  assert.equal(replacedSpace.scope.environmentSourceIds.length, 1);
  assert.notEqual(replaced.releaseHash, first.releaseHash);
});

test('the application profile compiled by the direct release is a complete v3 engineering contract', async t => {
  const {projectDir, working} = await seededProject(t);
  const result = await actDirectReleaseConfirm(projectDir, {action: 'fast-confirm', requestId: 'unit.slim.profile',
    workingRevision: working.revision, workingHash: working.hash, confirmed: true, includeApplicationEnvironment: true});
  assert.equal(result.ok, true, JSON.stringify(result.blockers ?? result));
  const stored = readDevelopmentInput(projectDir);
  const input = stored.input ?? stored.record?.input ?? stored;
  const contract = input.applicationProfile.contract;
  // Every adopted operation is exposed exactly once and every presentation
  // binding has a screen; the auth transport is the server-injected one.
  const operationIds = new Set(contract.http.operations.map(operation => operation.operationId));
  for (const operation of input.applicationProfile.semantics.operations) assert.equal(operationIds.has(operation.id), true, operation.id);
  const bindingIds = new Set(contract.screens.flatMap(screen => screen.presentationBindingIds));
  for (const binding of input.applicationProfile.semantics.presentationBindings) assert.equal(bindingIds.has(binding.id), true, binding.id);
  assert.ok(contract.http.transportRoutes.some(route => route.path === '/auth/login'));
  assert.ok(contract.ioBindings.some(binding => binding.kind === 'identity-session'));
  assert.deepEqual(contract.dependencies, []);
  assert.deepEqual(contract.native.internalOperations, []);
  assert.ok(contract.package.files.every(file => typeof file === 'string' && !file.startsWith('/')));
  assert.ok(fs.existsSync(path.join(projectDir, 'development', 'development-input.json')));
});

// Regression guard for the step-1/step-2 interaction: once a released query declares
// input fields (`queries[].filters`), the deterministic direct-release scenario must bind
// every declared input explicitly. It used to emit `input: {}` and the native review
// preflight refused the packet with REVIEW_FIELD_REQUIRED / DIRECT_RELEASE_REVIEW_BLOCKED.
const FILTERED_TITLE = 'Tier 0 forum direct release with a filtered reply query';
const FILTERED_RULE = 'Both member and moderator can list the visible replies of one topic ordered by replyId.';
const filteredInputText = [FILTERED_TITLE, FILTERED_RULE].join('\n');

function filteredForumSpace() {
  const result = compileDraft({
    schema: 'aisep-rdl-space-draft/1', title: FILTERED_TITLE, domain: 'forum', summary: FILTERED_TITLE, inputText: filteredInputText,
    clauses: [{text: FILTERED_TITLE, kind: 'goal', targetStage: 'behavior'},
      {text: FILTERED_RULE, kind: 'observation', targetStage: 'behavior'}],
    sources: [{id: 'source.user.1', kind: 'user_stated', text: filteredInputText}],
    scope: {description: FILTERED_TITLE, deliveryCapabilities: ['Start a topic', 'List visible replies']},
    entities: [
      {id: 'entity.forum', name: 'Forum', fields: [
        {id: 'field.forum.topics', name: 'Topics', type: 'list', default: [],
          element: {fields: [{id: 'topicId', type: 'text'}, {id: 'title', type: 'text'}]}},
        {id: 'field.forum.replies', name: 'Replies', type: 'list', default: [],
          element: {fields: [{id: 'replyId', type: 'text'}, {id: 'topicId', type: 'text'}, {id: 'hidden', type: 'bool'}]}},
      ]},
    ],
    roles: [{id: 'role.member', name: 'Member'}, {id: 'role.moderator', name: 'Moderator'}], policyFacts: [],
    capabilities: [{id: 'capability.forum.topic', kind: 'fact.persist', targetId: 'entity.forum'}],
    actions: [
      {id: 'action.topic.create', name: 'Start a topic', entityId: 'entity.forum',
        allowedRoles: ['role.member', 'role.moderator'],
        inputFields: [{id: 'create.topicId', name: 'Topic ID', type: 'text'}, {id: 'create.title', name: 'Title', type: 'text'}],
        effects: [{fieldId: 'field.forum.topics', expr: {appendRecord: {topicId: {input: 'create.topicId'}, title: {input: 'create.title'}}}}]},
      {id: 'action.reply.create', name: 'Post a reply', entityId: 'entity.forum',
        allowedRoles: ['role.member', 'role.moderator'],
        inputFields: [{id: 'create.replyId', name: 'Reply ID', type: 'text'}, {id: 'create.replyTopicId', name: 'Topic ID', type: 'text'}],
        guard: {hasKey: {from: {field: 'field.forum.topics'}, key: {topicId: {input: 'create.replyTopicId'}}}},
        effects: [{fieldId: 'field.forum.replies', expr: {appendRecord: {replyId: {input: 'create.replyId'},
          topicId: {input: 'create.replyTopicId'}, hidden: {literal: {type: 'bool', value: false}}}}}]},
    ],
    queries: [{id: 'query.replies.visible', name: 'Visible replies for one topic', sourceFieldId: 'field.forum.replies',
      allowedRoles: ['role.member', 'role.moderator'], orderByFieldId: 'replyId',
      filters: [{fieldId: 'topicId', inputFieldId: 'query.replies.topicId'}, {fieldId: 'hidden', equals: false}]}],
    scenarios: [{id: 'trajectory.forum.filtered', name: 'Start a topic and reply', initial: {'field.forum.topics': [], 'field.forum.replies': []},
      steps: [
        {id: 'step.topic', actionId: 'action.topic.create', input: {'create.topicId': 'T-1', 'create.title': 'Hello'}},
        {id: 'step.reply', actionId: 'action.reply.create', input: {'create.replyId': 'R-1', 'create.replyTopicId': 'T-1'}},
      ]}],
    invariants: [], qualities: [], holes: [], knowledge: [], notes: [],
  }, {now: NOW});
  if (!result.space) throw new Error(JSON.stringify(result.diagnostics));
  return result.space;
}

test('a released query with declared inputs gets explicit scenario inputs from the replayed state', async t => {
  const projectDir = createTempDir('direct-release-filtered-');
  t.after(() => removeTempDir(projectDir));
  const seeded = createSpaceRecord(projectDir, {...filteredForumSpace(), events: [], decisions: [], evidence: [], artifacts: []});
  const working = workingIdentity(seeded.space);
  const candidate = chooseWorkingCandidate(buildCandidates(seeded.space), seeded.space);
  const query = candidate.queryModule.queries.find(entry => entry.id === 'query.replies.visible');
  assert.deepEqual(query.inputFields.map(field => field.id), ['query.replies.topicId']);

  const result = await actDirectReleaseConfirm(projectDir, {action: 'fast-confirm', requestId: 'unit.slim.filtered',
    workingRevision: working.revision, workingHash: working.hash, confirmed: true, includeApplicationEnvironment: true});
  assert.equal(result.ok, true, JSON.stringify(result.blockers ?? result));

  // The sealed review packet declares the query input explicitly, with the topic id the
  // released trajectory itself created - not an invented record.
  const current = readSpaceRecord(projectDir).space;
  const reviewed = readReviewedReleaseContract(projectDir, workingIdentity(current), chooseWorkingCandidate(buildCandidates(current), current));
  const scenario = reviewed.handoff.specification.scenarios[0];
  const querySteps = scenario.steps.filter(step => step.kind === 'query');
  assert.ok(querySteps.length >= 1, 'the packet observes the scoped query');
  for (const step of querySteps) {
    assert.equal(Object.hasOwn(step.input, 'query.replies.topicId'), true, JSON.stringify(step.input));
    assert.equal(step.input['query.replies.topicId'], 'T-1', 'the input is bound from the replayed world');
  }
  // The allowed observation keeps the R-1 row the trajectory created (T-1, hidden=false).
  const allowed = querySteps.find(step => step.expect?.status === 'allowed');
  assert.deepEqual(allowed.expect.rows.map(row => row.replyId), ['R-1']);
});

test('direct compilation rejects contradictions even when replay itself succeeded', () => {
  const space = forumSpace();
  const candidate = chooseWorkingCandidate(buildCandidates(space), space);
  const trajectory = structuredClone(space.trajectories[0]);
  const acceptanceOf = new Map(candidate.model.actions.map(a => [a.id, `acceptance.direct.${a.id}`]));
  const compile = () => buildDirectReleaseScenarios({space, candidate, trajectory, acceptanceOf});
  const step = trajectory.steps[0];
  for (const expect of [{status: 'denied', worldUnchanged: true}, {status: 'allowed', worldUnchanged: true},
    {status: 'allowed', state: {'field.forum.topics': []}}]) {
    step.expect = expect;
    assert.throws(compile, error => error.code === 'DIRECT_RELEASE_EXPECTATION_CONFLICT' && error.status === 409
      && error.stepId === step.id && error.observedStatus === 'allowed');
  }
  step.expect = {status: 'allowed', state: {'field.forum.topics': [{topicId: 'T-1', title: 'Hello'}]}};
  assert.deepEqual(compile()[0].steps[0].expect.state, step.expect.state);
});

test('HTTP fast-confirm reports the conflicting step before changing the working version or handing off', async t => {
  const dataRoot = createTempDir('direct-conflict-');
  const app = await startServer({dataRoot, env: {}, loadEnv: false, modelClient: createFakeModel(), engine: 'v2', enableTitleGeneration: false});
  t.after(async () => { await app.close(); removeTempDir(dataRoot); });
  const post = (route, body) => httpJson(app.baseUrl, route, {method: 'POST', body});
  const {json: {project}} = await post('/api/projects', {title: 'Conflict fixture'});
  const route = `/api/projects/${project.id}`;
  const releases = `${route}/requirement-space/releases`;
  const space = forumSpace();
  const step = space.trajectories[0].steps[0];
  step.expect = {status: 'denied', worldUnchanged: true};
  const projectDir = app.store.projectDir(project.id);
  createSpaceRecord(projectDir, {...space, events: [], decisions: [], evidence: [], artifacts: []});
  const before = (await httpJson(app.baseUrl, releases)).json;
  const result = await post(releases, {action: 'fast-confirm', requestId: 'test.conflict', confirmed: true,
    workingRevision: before.working.revision, workingHash: before.working.hash});
  assert.equal(result.status, 409, result.text);
  assert.equal(result.json.error, 'DIRECT_RELEASE_EXPECTATION_CONFLICT');
  const [conflict] = result.json.diagnostics;
  assert.equal(conflict.stepId, step.id);
  assert.equal(conflict.trajectoryId, space.trajectories[0].id);
  assert.equal(conflict.expectedStatus, 'denied');
  assert.equal(conflict.observedStatus, 'allowed');
  assert.equal(conflict.unchanged, false);
  assert.deepEqual(conflict.actorRoles, ['role.member']);
  assert.ok(!result.text.includes('Hello'));
  assert.deepEqual(conflict.changedFields, ['field.forum.topics']);
  const interactive = await post(releases, {action:'review-summary', workingRevision:before.working.revision,
    workingHash:before.working.hash, capabilityIds:['capability.forum.create'], specification:{scenarios:[{id:'test', steps:[step]}]}});
  assert.equal(interactive.status, 409, interactive.text);
  assert.equal(interactive.json.diagnostics[0].stepId, step.id);
  const after = (await httpJson(app.baseUrl, releases)).json;
  assert.deepEqual(after.working, before.working);
  assert.deepEqual(after.versions, before.versions);
  const view = (await httpJson(app.baseUrl, `${route}/lifecycle`)).json;
  assert.equal(view.requirements.confirmedRelease, null);
  assert.equal(view.development.current, false);
  assert.equal(view.permittedActions.start, false);
});

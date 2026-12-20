import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {startServer} from '../server/index.mjs';
import {canonicalHash} from '../server/requirements/identity.mjs';
import {workingIdentity} from '../server/requirements/space/hci/governance.mjs';
import {mutateSpaceRecord, readSpaceRecord, spaceDir} from '../server/requirements/space/space-store.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {buildSalesSpaceTemplate} from '../server/requirements/space/templates/sales-space.mjs';
import {savePrototypeComparison} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir, httpJson, removeTempDir} from './helpers.mjs';
import {trustedActorDraft} from './helpers/trusted-actor-draft.mjs';

test('role preview uses a stable simulated actor in permitted commands and queries', async t => {
  const dataRoot = createTempDir('requirements-trials-actor-');
  const app = await startServer({dataRoot, canonicalNarrative: false, env: {}, loadEnv: false, modelClient: null});
  t.after(async () => { await app.close(); removeTempDir(dataRoot); });
  const post = (url, body) => httpJson(app.baseUrl, url, {method: 'POST', body});
  const created = await post('/api/projects', {title: 'Independent review preview'});
  assert.equal(created.status, 200, created.text);
  const base = `/api/projects/${created.json.project.id}/requirement-space`;
  const draft = trustedActorDraft();
  draft.roles.push({id: 'role.observer', name: 'Observer'});
  const installed = await post(base, {action: 'install-draft', draft});
  assert.equal(installed.status, 200, installed.text);
  assert.equal(installed.json.result.installed, true);

  const projectDir = app.store.projectDir(created.json.project.id);
  const {space} = readSpaceRecord(projectDir);
  const preview = structuredClone(space);
  const review = preview.base.model.actions.find(action => action.id === 'action.review.vote');
  const bound = {op:'compare',operator:'lte',left:{op:'textLength',arg:{op:'field',id:'input.result'}},
    right:{op:'literal',valueType:{kind:'integer',unit:'1'},value:5}};
  review.guard = review.guard ? {op:'all',args:[review.guard,bound]} : bound;
  const query = preview.base.model.queries.find(entry => entry.id === 'query.review.votes');
  // Native query expressions can match the selected actor against the stored audit field.
  query.predicate = {op: 'compare', operator: 'eq', left: query.projection.fields.author, right: {op: 'actorId'}};
  savePrototypeComparison(projectDir, 'candidate.review', space, preview);
  const trials = base + '/trials?comparison=candidate.review&side=new';
  const initial = await httpJson(app.baseUrl, trials);
  assert.equal(initial.status, 200, initial.text);
  let trial = initial.json;
  const working = trial.working;
  const submit = async (requestId, operation) => {
    const response = await post(trials, {requestId, version: trial.version, expectedRevision: trial.revision, ...operation});
    assert.equal(response.status, 200, response.text);
    trial = response.json;
    assert.deepEqual(trial.working, working);
    return trial.last;
  };
  const vote = {kind: 'command', actionId: 'action.review.vote',
    actor: {id: 'real.account'}, actorId: 'another.account',
    input: {'input.reviewerId': 'untrusted.input', 'input.result': 'agree'}};

  assert.equal(trial.mode, 'role');
  assert.equal(trial.roleId, 'role.reviewer');
  assert.deepEqual(trial.commands.find(action => action.id === review.id).inputs.find(field => field.id === 'input.result').textLimits,{max:5});
  const first = await submit('vote.initial', vote);
  assert.equal(first.status, 'allowed', JSON.stringify(first));
  assert.notEqual(first.after, first.before);
  const replay = await submit('vote.repeat', {...vote, actorId: 'changed.account'});
  assert.equal(replay.status, 'denied');
  assert.deepEqual(replay.reasonCodes, ['GUARD_DENIED']);
  assert.equal(replay.after, replay.before);

  const audit = await submit('query.audit', {kind: 'query', queryId: 'query.review.votes'});
  assert.equal(audit.status, 'allowed');
  assert.deepEqual(audit.rows, [{author: 'trial.actor.role.reviewer', result: 'agree'}]);

  for (const [label, roleId] of [['observer', 'role.observer'], ['empty', null]]) {
    await submit('role.' + label, {kind: 'role', roleId});
    assert.equal(trial.roleId, roleId);
    const denied = await submit('vote.' + label, vote);
    assert.equal(denied.status, 'denied');
    assert.deepEqual(denied.reasonCodes, ['ROLE_DENIED']);
    assert.equal(denied.before, first.after);
    assert.equal(denied.after, denied.before);
    const deniedQuery = await submit('query.' + label, {kind: 'query', queryId: 'query.review.votes'});
    assert.equal(deniedQuery.status, 'denied');
    assert.deepEqual(deniedQuery.reasonCodes, ['ROLE_DENIED']);
    assert.equal(deniedQuery.rows, undefined);
    assert.equal(deniedQuery.after, denied.before);
  }
});


test('trial controls retain canonical nested types and their exact declared enum domains', async t => {
  const dataRoot = createTempDir('requirements-trials-types-');
  const app = await startServer({dataRoot, env: {}, loadEnv: false, modelClient: null});
  t.after(async () => { await app.close(); removeTempDir(dataRoot); });
  const created = await httpJson(app.baseUrl, '/api/projects', {method: 'POST', body: {title: 'Typed controls'}});
  const space = buildSalesSpaceTemplate();
  const nested = {kind: 'record', fields: [
    {id: 'grade', valueType: {kind: 'enum', enumId: 'term.grade'}, nullable: false, nonEmpty: false},
    {id: 'checks', valueType: {kind: 'list', elementType: {kind: 'record', fields: [
      {id: 'passed', valueType: {kind: 'bool'}, nullable: false, nonEmpty: false},
    ]}}, nullable: false, nonEmpty: false},
  ]};
  space.base.model.terms = [{id: 'term.grade', text: 'Declared grade', members: ['Original A', 'Original B'], sourceRefs: []}];
  const field = {id: 'accept.detail', name: 'Detail', valueType: nested, nullable: true, nonEmpty: false, sourceRefs: []};
  space.base.model.actions[0].inputFields.push(field);
  space.base.model.queries[0].inputFields.push({...field, id: 'search.detail'});
  savePrototypeComparison(app.store.projectDir(created.json.project.id), 'nested.controls', space, space);
  const response = await httpJson(app.baseUrl, `/api/projects/${created.json.project.id}/requirement-space/trials?comparison=nested.controls&side=new`);
  assert.equal(response.status, 200, response.text);
  assert.deepEqual(response.json.commands[0].inputs.find(input => input.id === field.id).valueType, nested);
  assert.deepEqual(response.json.queries[0].inputs[0].valueType, nested);
  assert.deepEqual(response.json.enums, [{id: 'term.grade', members: ['Original A', 'Original B']}]);
  const column = response.json.queries[0].columns[0];
  assert.equal(column.valueType.kind, column.type);
  assert.equal(response.json.commands[0].inputs.find(input => input.id === field.id).nullable, true);
});

test('comparison trials keep old and new role, input, world and reset independent', async t => {
  const dataRoot = createTempDir('requirements-trials-');
  const app = await startServer({dataRoot, env: {}, loadEnv: false, modelClient: null});
  t.after(async () => { await app.close(); removeTempDir(dataRoot); });
  const post = (path, body) => httpJson(app.baseUrl, path, {method: 'POST', body});
  const created = await post('/api/projects', {title: '比较试用'});
  const id = created.json.project.id;
  const base = `/api/projects/${id}/requirement-space`;
  assert.equal((await post(base, {action: 'initialize'})).status, 200);
  const oldSpace = buildSalesSpaceTemplate();
  const newSpace = structuredClone(oldSpace);
  newSpace.base.defaults['field.stock.onhand'] = 100;
  for (const trajectory of newSpace.trajectories) trajectory.initial.values['field.stock.onhand'] = 100;
  savePrototypeComparison(app.store.projectDir(id), 'candidate.1', oldSpace, newSpace);
  const extra = 'comparison=candidate.1';
  const leftUrl = `${base}/trials?${extra}&side=old`;
  const rightUrl = `${base}/trials?${extra}&side=new`;
  const get = async url => { const {status, text, json} = await httpJson(app.baseUrl, url); assert.equal(status, 200, text); return json; };
  const old = await get(leftUrl), newer = await get(rightUrl);
  assert.notEqual(old.version, newer.version);
  const command = id => ({kind: 'command', requestId: id, actionId: 'action.order.accept', roleId: 'role.sales', input: {'accept.quantity': 1}});
  const operation = await post(rightUrl, {...command('send.1'), version: newer.version, expectedRevision: newer.revision});
  assert.equal(operation.status, 200, operation.text);
  assert.equal(operation.json.last.status, 'allowed');
  assert.equal(operation.json.history.length, 1);
  assert.deepEqual(await get(leftUrl), old);
  const reset = await post(rightUrl, {kind: 'reset', requestId: 'reset.1', version: newer.version, expectedRevision: operation.json.revision});
  assert.equal(reset.status, 200, reset.text);
  assert.deepEqual(reset.json.history, []);
  assert.deepEqual(await get(leftUrl), old);
  assert.deepEqual(await get(rightUrl), reset.json);
});


test('incompatible working revisions can start a pinned new trial and preserve the prior session', async t => {
  const dataRoot = createTempDir('requirements-trials-recovery-');
  const app = await startServer({dataRoot, canonicalNarrative: false, env: {}, loadEnv: false, modelClient: null});
  t.after(async () => { await app.close(); removeTempDir(dataRoot); });
  const post = (url, body) => httpJson(app.baseUrl, url, {method: 'POST', body});
  const created = await post('/api/projects', {title: 'Review history evolution'});
  const id = created.json.project.id;
  const base = `/api/projects/${id}/requirement-space`;
  const url = `${base}/trials`;
  const directory = app.store.projectDir(id);
  const draft = trustedActorDraft();
  const installed = await post(base, {action: 'install-draft', draft});
  assert.equal(installed.status, 200, installed.text);
  const initial = await httpJson(app.baseUrl, url);
  assert.equal(initial.status, 200, initial.text);
  const command = {kind: 'command', actionId: 'action.review.vote', roleId: 'role.reviewer',
    input: {'input.reviewerId': 'untrusted.input', 'input.result': 'agree'}};
  const populated = await post(url, {...command, requestId: 'first.vote',
    version: initial.json.version, expectedRevision: initial.json.revision});
  assert.equal(populated.status, 200, populated.text);
  assert.equal(populated.json.last.status, 'allowed');
  const previous = initial.json.working;
  const trialFile = ({revision, hash}) => path.join(spaceDir(directory), 'prototype-trials',
    `${canonicalHash([null, null, revision, hash])}.json`);
  const previousBytes = fs.readFileSync(trialFile(previous));
  assert.equal(JSON.parse(previousBytes).world['field.review.votes'][0].result, 'agree');

  const field = draft.entities[0].fields[0];
  field.element.fields.find(entry => entry.id === 'result').id = 'decision';
  const row = draft.actions[0].effects[0].expr.appendRecord;
  row.decision = row.result;
  delete row.result;
  const compiled = compileDraft(draft);
  assert.deepEqual(compiled.diagnostics, []);
  const {space} = mutateSpaceRecord(directory, {expectedRevision: previous.revision}, () => compiled.space);
  const current = workingIdentity(space);
  assert.notEqual(current.hash, previous.hash);

  const blocked = await httpJson(app.baseUrl, url);
  assert.equal(blocked.status, 422, blocked.text);
  assert.equal(blocked.json.error, 'TRIAL_CONTINUATION_INCOMPATIBLE');
  const resetBasis = blocked.json.trialReset;
  assert.deepEqual(resetBasis.working, current);
  assert.match(resetBasis.version, /^[a-f0-9]{64}$/u);
  assert.equal(resetBasis.revision, 0);
  assert.equal(fs.existsSync(trialFile(current)), false);

  const reset = {kind: 'reset', requestId: 'restart.trial', version: resetBasis.version, expectedRevision: resetBasis.revision,
    expectedWorkingRevision: current.revision, expectedWorkingHash: current.hash};
  const regular = await post(url, {...command, requestId: 'blocked.vote', version: reset.version, expectedRevision: 0});
  assert.equal(regular.status, 422, regular.text);
  const unpinned = await post(url, {kind: 'reset', requestId: 'unpinned.reset', version: reset.version, expectedRevision: 0});
  assert.equal(unpinned.status, 422, unpinned.text);
  const stale = await post(url, {...reset, expectedWorkingHash: previous.hash});
  assert.equal(stale.status, 409, stale.text);
  assert.equal(stale.json.error, 'TRIAL_STALE');
  const staleSpec = await post(url, {...reset, version: initial.json.version});
  assert.equal(staleSpec.status, 409, staleSpec.text);
  assert.equal(staleSpec.json.error, 'TRIAL_STALE');
  assert.equal(fs.existsSync(trialFile(current)), false);
  assert.deepEqual(fs.readFileSync(trialFile(previous)), previousBytes);

  const fresh = await post(url, reset);
  assert.equal(fresh.status, 200, fresh.text);
  assert.deepEqual(fresh.json.working, current);
  assert.equal(fresh.json.version, reset.version);
  assert.equal(fresh.json.revision, 1);
  assert.deepEqual(fresh.json.history, []);
  assert.equal(Object.hasOwn(fresh.json, 'continuedFrom'), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(trialFile(current))).world['field.review.votes'], []);
  assert.deepEqual((await post(url, reset)).json, fresh.json);
  assert.deepEqual((await httpJson(app.baseUrl, url)).json, fresh.json);
  const resumed = await post(url, {...command, requestId: 'new.vote', version: fresh.json.version, expectedRevision: fresh.json.revision});
  assert.equal(resumed.status, 200, resumed.text);
  assert.equal(resumed.json.last.status, 'allowed');
  assert.deepEqual(JSON.parse(fs.readFileSync(trialFile(current))).world['field.review.votes'],
    [{author: 'trial.actor.role.reviewer', decision: 'agree'}]);
  const late = await post(url, {...reset, requestId: 'late.reset', expectedRevision: resumed.json.revision});
  assert.equal(late.status, 409, late.text);
  assert.deepEqual((await httpJson(app.baseUrl, url)).json, resumed.json);
  assert.deepEqual(fs.readFileSync(trialFile(previous)), previousBytes);

  const {space: nextSpace} = mutateSpaceRecord(directory, {expectedRevision: current.revision}, next => {
    next.scope.description += ' Review history remains available.';
  });
  const carried = await httpJson(app.baseUrl, url);
  assert.equal(carried.status, 200, carried.text);
  assert.deepEqual(carried.json.working, workingIdentity(nextSpace));
  assert.equal(carried.json.worldHash, resumed.json.worldHash);
  const oldReset = await post(url, reset);
  assert.equal(oldReset.status, 409, oldReset.text);
  assert.equal(oldReset.json.error, 'TRIAL_STALE');
  assert.deepEqual((await httpJson(app.baseUrl, url)).json, carried.json);
});

test('trial routes enforce record scope without a trusted actor', async t => {
  const dataRoot = createTempDir('requirements-trials-scoped-');
  const app = await startServer({dataRoot, canonicalNarrative: false, env: {}, loadEnv: false, modelClient: null});
  t.after(async () => { await app.close(); removeTempDir(dataRoot); });
  const post = (path, body) => httpJson(app.baseUrl, path, {method: 'POST', body});
  const draft = JSON.parse(fs.readFileSync(new URL('./fixtures/space/odoo-sales-stock-draft-v4_1.json', import.meta.url), 'utf8'));
  const roleId = 'role.sales';
  const orderId = 'TRIAL-SCOPE-1';
  const actor = {id: 'trial-sales-1', companyIds: ['trial-company-1']};
  const order = draft.entities.find(entity => entity.id === 'entity.order');
  const ownerFieldId = 'field.order.salesperson';
  const companyFieldId = 'field.order.companyId';
  order.fields.find(field => field.id === ownerFieldId).default = actor.id;
  order.fields.push({id: companyFieldId, type: 'text', default: actor.companyIds[0]});
  const rowFields = order.fields.find(field => field.id === 'field.order.rows').element.fields;
  const newRow = draft.actions.find(action => action.id === 'action.order.create').effects[0].expr.appendRecord;
  for (const [id, value] of Object.entries({salesperson: actor.id, companyId: actor.companyIds[0]})) {
    rowFields.push({id, type: 'text'});
    newRow[id] = {literal: {type: 'text', value}};
  }
  const sales = draft.roles.find(role => role.id === roleId);
  sales.recordRules.find(rule => rule.scope.kind === 'own').operations = ['update'];
  sales.recordRules.push(
    {entityId: order.id, operations: ['create'], scope: {kind: 'all'}},
    {entityId: 'entity.product', operations: ['read'], scope: {kind: 'all'}},
    {entityId: order.id, operations: ['read'], scope: {kind: 'allOf', clauses: [
      {kind: 'company', fieldId: companyFieldId}, {kind: 'own', fieldId: ownerFieldId},
    ]}},
  );

  const created = await post('/api/projects', {title: '按记录范围试用'});
  assert.equal(created.status, 200, created.text);
  const base = `/api/projects/${created.json.project.id}/requirement-space`;
  const installed = await post(base, {action: 'install-draft', draft});
  assert.equal(installed.status, 200, installed.text);
  assert.equal(installed.json.result.installed, true);
  const trials = `${base}/trials`;
  const initial = await httpJson(app.baseUrl, trials);
  assert.equal(initial.status, 200, initial.text);
  let current = initial.json;
  async function submit(requestId, operation) {
    const response = await post(trials, {requestId, version: current.version, expectedRevision: current.revision, ...operation});
    assert.equal(response.status, 200, response.text);
    current = response.json;
    return current;
  }
  if (current.roleId !== roleId) await submit('role.sales', {kind: 'role', roleId});
  const emptyHash = current.worldHash;
  await submit('seed.order', {kind: 'command', roleId, actionId: 'action.order.create', input: {
    'create.orderId': orderId, 'create.invoicePolicy': 'order', 'create.warehouseId': 'WH1',
  }});
  assert.equal(current.last.status, 'allowed');
  assert.notEqual(current.worldHash, emptyHash);
  await submit('query.stock', {kind: 'query', roleId, queryId: 'query.product.availability'});
  assert.equal(current.last.status, 'allowed');
  assert.ok(current.last.rows.length > 0);

  for (const [suffix, identity] of [['without identity', {}], ['with a caller-supplied identity', {actor}]]) {
    const requestId = Object.hasOwn(identity, 'actor') ? 'caller' : 'missing';
    await t.test(`scoped query ${suffix}`, async () => {
      const before = current.worldHash;
      const result = await submit(`query.${requestId}`, {kind: 'query', roleId, queryId: 'query.order.history', ...identity});
      assert.equal(result.last.status, 'blocked');
      assert.deepEqual(result.last.reasonCodes, ['RECORD_SCOPE_UNDECIDABLE']);
      assert.equal(Object.hasOwn(result.last, 'rows'), false);
      assert.equal(result.worldHash, before);
    });
    await t.test(`scoped command ${suffix}`, async () => {
      const before = current.worldHash;
      const result = await submit(`cancel.${requestId}`, {kind: 'command', roleId, actionId: 'action.order.cancel',
        input: {'c.orderId': orderId}, ...identity});
      assert.equal(result.last.status, 'denied');
      assert.deepEqual(result.last.reasonCodes, ['RECORD_SCOPE_UNDECIDABLE']);
      assert.equal(result.worldHash, before);
      assert.equal(result.last.after, result.last.before);
    });
  }

  const directory = spaceDir(app.store.projectDir(created.json.project.id));
  const spaceFile = path.join(directory, 'space.json');
  const persistedSpace = fs.readFileSync(spaceFile, 'utf8');
  const trialFile = ({revision, hash}) => path.join(directory, 'prototype-trials', `${canonicalHash([null, null, revision, hash])}.json`);
  const savedTrial = fs.readFileSync(trialFile(current.working));
  const populatedHash = current.worldHash;
  assert.ok(JSON.parse(savedTrial).world['field.order.rows'].some(row => row.orderId === orderId));

  const storedRuleCases = [
    ['non-array rules', {}],
    ['rules with a non-object element', [null]],
    ['rules with an unknown entity', [{entityId: 'entity.missing', operations: ['read', 'update'], scope: {kind: 'all'}}]],
    ['rules with an invalid scope field', [{entityId: order.id, operations: ['read', 'update'], scope: {
      kind: 'allOf', clauses: [{kind: 'company', fieldId: companyFieldId}, {kind: 'own', fieldId: 'field.order.rows'}],
    }}]],
  ];
  for (const [label, recordRules] of storedRuleCases) {
    await t.test(`stored ${label} are rejected`, async t => {
      const corrupt = JSON.parse(persistedSpace);
      corrupt.base.model.roles.find(role => role.id === roleId).recordRules = recordRules;
      fs.writeFileSync(spaceFile, JSON.stringify(corrupt));
      t.after(() => fs.writeFileSync(spaceFile, persistedSpace));
      // A rule change produces a different trial key. Carry the existing world into that key.
      fs.writeFileSync(trialFile(workingIdentity(corrupt)), savedTrial);
      const loaded = await httpJson(app.baseUrl, trials);
      assert.equal(loaded.status, 200, loaded.text);
      current = loaded.json;
      assert.equal(current.worldHash, populatedHash);

      await t.test('query returns no rows', async () => {
        const result = await submit('query.corrupt', {kind: 'query', roleId, queryId: 'query.order.history'});
        assert.equal(result.last.status, 'blocked');
        assert.deepEqual(result.last.reasonCodes, ['RECORD_SCOPE_UNDECIDABLE']);
        assert.equal(Object.hasOwn(result.last, 'rows'), false);
        assert.equal(result.worldHash, populatedHash);
      });
      await t.test('command is rejected and world stays intact', async () => {
        const result = await post(trials, {requestId: 'cancel.corrupt', version: current.version, expectedRevision: current.revision,
          kind: 'command', roleId, actionId: 'action.order.cancel', input: {'c.orderId': orderId}});
        assert.equal(result.status, 409, JSON.stringify(result.json.last ?? result.json));
        assert.equal(result.json.error, 'TRIAL_SPEC_INVALID');
        const after = await httpJson(app.baseUrl, trials);
        assert.equal(after.status, 200, after.text);
        assert.equal(after.json.worldHash, populatedHash);
      });
    });
  }
});

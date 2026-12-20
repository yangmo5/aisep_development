// Cut 3B hotfix: the seeded self-check is seed-once and the execution authorization keeps a
// fast metadata recheck that still fails closed on any candidate mutation.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import {buildApplicationScaffold, seedApplicationScaffold, SEED_ONCE_FILES, MODEL_AUTHORED_FILES}
  from '../server/harness/application-scaffold-seeder.mjs';
import {isAdmittedHarnessPath} from '../server/harness/task-package.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {splitInputClauses} from '../server/requirements/space/drafting/draft-schema.mjs';

const TITLE = 'Seeded self-check contract';
const INPUT = 'Members create topics with a unique topicId and a title; members list topics ordered by topicId.';

function scaffoldFixture() {
  const draft = {
    schema: 'aisep-rdl-space-draft/1', title: TITLE, summary: 'Members create topics.',
    inputText: INPUT,
    clauses: splitInputClauses(INPUT).map(entry => ({text: entry.text, kind: 'behavior', targetStage: 'behavior'})),
    sources: [{id: 'source.user.1', kind: 'user_stated', text: INPUT}],
    entities: [{id: 'entity.topic', name: 'Topic', fields: [{id: 'field.topic.rows', name: 'Topics', type: 'list', default: [],
      element: {fields: [{id: 'topicId', type: 'text'}, {id: 'title', type: 'text'}]}}]}],
    roles: [{id: 'role.member', name: 'Member'}],
    actions: [{id: 'action.topic.create', name: 'Create topic', entityId: 'entity.topic', allowedRoles: ['role.member'],
      inputFields: [{id: 'create.topicId', type: 'text'}, {id: 'create.title', type: 'text'}],
      guard: {compare: ['ne', {input: 'create.title'}, {literal: {type: 'text', value: ''}}]},
      effects: [{fieldId: 'field.topic.rows', expr: {appendRecord: {topicId: {input: 'create.topicId'}, title: {input: 'create.title'}}}}]}],
    holes: [],
    queries: [{id: 'query.topic.list', name: 'List topics', sourceFieldId: 'field.topic.rows',
      allowedRoles: ['role.member'], orderByFieldId: 'topicId'}],
    trajectory: {id: 'trajectory.t', name: 'Create', steps: [{id: 'step.1', actionId: 'action.topic.create',
      input: {'create.topicId': 't-1', 'create.title': 'Hello'}}]},
  };
  const compiled = compileDraft(draft, {now: '2026-12-13T00:00:00.000Z'});
  assert.ok(compiled.space, JSON.stringify(compiled.diagnostics.slice(0, 4)));
  const space = compiled.space;
  const files = ['package.json', 'README.md', 'server.mjs', 'manage.mjs', 'lib/auth.mjs', 'lib/db.mjs', 'lib/http.mjs',
    'lib/repository.mjs', 'lib/validation.mjs', 'public/index.html', 'public/app.js', 'public/auth.js', 'public/styles.css',
    'migrations/001-schema.sql', 'migrations/000-auth.sql'];
  const migrations = [
    {id: 'auth', path: 'migrations/000-auth.sql', sql: 'CREATE TABLE aisep_auth_users (user_id TEXT PRIMARY KEY) STRICT;\nCREATE TABLE aisep_auth_sessions (token_hash TEXT PRIMARY KEY) STRICT;'},
    {id: 'schema', path: 'migrations/001-schema.sql', sql: 'CREATE TABLE entity_topic (row_id INTEGER PRIMARY KEY, field_topic_rows TEXT NOT NULL) STRICT;'},
  ];
  const profile = {
    schema: 'aisep-generated-web-sqlite/3', profileHash: 'a'.repeat(64),
    source: {title: TITLE, releaseHash: 'b'.repeat(64), baselineId: 'baseline.test', specHash: 'c'.repeat(64), workingHash: 'd'.repeat(64)},
    contract: {schema: 'aisep-application-profile-source/3', profile: 'aisep-generated-web-sqlite/3',
      package: {root: 'application', files},
      http: {healthPath: '/health', operations: [
        {operationId: 'action.topic.create', method: 'POST', path: '/api/commands/action-topic-create',
          requestSchema: {type: 'object', properties: {'create.topicId': {type: 'string'}, 'create.title': {type: 'string'}}, required: [], additionalProperties: false},
          responseSchema: {type: 'object', properties: {ok: {const: true}}, required: ['ok'], additionalProperties: false}},
        {operationId: 'query.topic.list', method: 'GET', path: '/api/queries/query-topic-list',
          requestSchema: {type: 'object', properties: {}, required: [], additionalProperties: false},
          responseSchema: {type: 'object', properties: {rows: {type: 'array'}}, required: ['rows'], additionalProperties: false}},
      ], publicWeb: {path: '/', statusCode: 200, contentType: 'text/html; charset=utf-8', bodyIncludes: TITLE}, transportRoutes: []},
      screens: [], database: {engine: 'sqlite', file: 'application.sqlite', schemaSql: migrations.map(migration => migration.sql).join('\n'), migrations},
      launch: {runtime: 'node', entryPoint: 'server.mjs', managementEntryPoint: 'manage.mjs', protocol: 'aisep-generated-application-process/1'},
      libraries: [], verification: {suites: [{id: 'application.web-sqlite-engineering-v3', sha256: 'e'.repeat(64)}]},
      native: {internalOperations: [], internalPresentationBindingIds: []}, ioBindings: [], dependencies: []},
  };
  const developmentInput = {schema: 'aisep-requirements-development-input/1',
    packageIdentity: {packageSchema: 'aisep-space-requirements-release/2', specHash: 'f'.repeat(64), baselineId: 'baseline.test'}, contractBindings: []};
  const specification = {schema: 'aisep-rdl-specification/1', model: space.base.model,
    queryModule: {schema: 'aisep-query-module/1', id: `${space.id}.q`, imports: {modelId: space.base.model.id, schema: 'aisep-requirements-model/2'},
      queries: space.base.model.queries ?? []}};
  return buildApplicationScaffold({profile, specification, developmentInput});
}

function stage(scaffold, baseManifest = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-seed-once-'));
  const workspace = path.join(root, 'workspace');
  fs.mkdirSync(workspace, {recursive: true});
  const write = (dir, relative, bytes) => {
    const target = path.join(dir, ...relative.split('/'));
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.writeFileSync(target, bytes);
  };
  const result = seedApplicationScaffold({workspaceDir: workspace, scaffold, baseManifest,
    applicationPaths: scaffold.packagePaths, seedFile: write, isAllowed: isAdmittedHarnessPath});
  return {root, workspace, result, write, cleanup: () => { try { fs.rmSync(root, {recursive: true, force: true}); } catch { /* handles */ } }};
}

test('the baseline self-check is seed-once, never hash-pinned and never refreshed', () => {
  const scaffold = scaffoldFixture();
  assert.deepEqual([...SEED_ONCE_FILES], ['tests/run-checks.mjs']);
  assert.equal(MODEL_AUTHORED_FILES.includes('tests/run-checks.mjs'), false, 'the self-check is not a model-authored file');
  assert.deepEqual([...MODEL_AUTHORED_FILES].sort(), [
    'application/lib/validation.mjs', 'application/public/app.js', 'application/public/index.html',
  ]);
  const seeded = scaffold.files.find(file => file.path === 'tests/run-checks.mjs');
  assert.ok(seeded, 'the self-check is part of the scaffold');
  // It must not appear in the sealed contract digest list.
  const contract = JSON.parse(scaffold.generatedContract.bytes.toString('utf8'));
  assert.equal(contract.files.some(file => file.path === 'tests/run-checks.mjs'), false);
  assert.equal(contract.files.length, scaffold.files.length - 1);
  // The generated script imports only seeded modules and the model validation.
  const source = seeded.bytes.toString('utf8');
  assert.match(source, /application\/lib\/http\.mjs/u);
  assert.match(source, /application\/lib\/db\.mjs/u);
  assert.match(source, /validateOperationInput/u);
  assert.match(source, /handleApiRequest/u);
});

test('the self-check is written once and never overwritten afterwards', () => {
  const scaffold = scaffoldFixture();
  const first = stage(scaffold);
  try {
    assert.ok(first.result.seeded.includes('tests/run-checks.mjs'), 'a fresh workspace receives the self-check');
    const file = path.join(first.workspace, 'tests', 'run-checks.mjs');
    const extended = first.result.seeded.length ? Buffer.concat([fs.readFileSync(file), Buffer.from('\n// model extension\n')]) : null;
    fs.writeFileSync(file, extended);
    const secondRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-seed-once-2-'));
    const secondWorkspace = path.join(secondRoot, 'workspace');
    fs.mkdirSync(path.join(secondWorkspace, 'tests'), {recursive: true});
    fs.writeFileSync(path.join(secondWorkspace, 'tests', 'run-checks.mjs'), extended);
    const second = {root: secondRoot, workspace: secondWorkspace, result: seedApplicationScaffold({
      workspaceDir: secondWorkspace, scaffold,
      baseManifest: [{path: 'tests/run-checks.mjs', sha256: 'a'.repeat(64), bytes: extended.length}],
      applicationPaths: scaffold.packagePaths, seedFile: (dir, relative, bytes) => {
        const target = path.join(dir, ...relative.split('/'));
        fs.mkdirSync(path.dirname(target), {recursive: true});
        fs.writeFileSync(target, bytes);
      }, isAllowed: isAdmittedHarnessPath }), cleanup: () => { try { fs.rmSync(secondRoot, {recursive: true, force: true}); } catch { /* handles */ } }};
    try {
      const replayed = path.join(second.workspace, 'tests', 'run-checks.mjs');
      assert.ok(fs.existsSync(replayed), 'the file exists in the replayed workspace');
      assert.equal(second.result.seeded.includes('tests/run-checks.mjs'), false, 'an existing self-check is never re-seeded');
      assert.equal(second.result.refreshed.includes('tests/run-checks.mjs'), false, 'a seed-once file is never refreshed');
      assert.ok(second.result.skipped.includes('tests/run-checks.mjs'));
    } finally { second.cleanup(); }
  } finally { first.cleanup(); }
});

test('the derived modules and the seed-once self-check agree on the declared routes', () => {
  const scaffold = scaffoldFixture();
  const box = stage(scaffold);
  try {
    const http = scaffold.files.find(file => file.path === 'application/lib/http.mjs').bytes.toString('utf8');
    assert.match(http, /api\/commands\/action-topic-create/u);
    assert.match(http, /api\/queries\/query-topic-list/u);
    const repository = scaffold.files.find(file => file.path === 'application/lib/repository.mjs').bytes.toString('utf8');
    assert.match(repository, /runCommand/u);
    assert.match(repository, /runQuery/u);
    assert.equal(/spawnSync|child_process/u.test(repository), false, 'the repository must never spawn a subprocess');
    assert.ok(fs.existsSync(path.join(box.workspace, 'tests', 'run-checks.mjs')));
  } finally { box.cleanup(); }
});

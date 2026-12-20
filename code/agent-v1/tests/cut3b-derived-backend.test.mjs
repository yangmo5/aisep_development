// Cut 3B: the derived backend must run in process and enforce the declared HTTP contract.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';

import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {splitInputClauses} from '../server/requirements/space/drafting/draft-schema.mjs';
import {buildApplicationScaffold, seedApplicationScaffold, isAdmittedScaffoldPath} from '../server/harness/application-scaffold-seeder.mjs';
import {isAdmittedHarnessPath} from '../server/harness/task-package.mjs';

const TITLE = 'Support forum with a guarded reply list';
const INPUT = 'Members and moderators create topics with a unique topicId and a title; only moderators hide a visible reply. '
  + 'The visible reply list for one topic returns only visible replies ordered by replyId.';

function draftFixture() {
  const INPUT_TEXT = INPUT;
  const replyKey = {from: {field: 'field.reply.rows'}, key: {replyId: {input: 'hide.replyId'}}};
  return {
    schema: 'aisep-rdl-space-draft/1', title: TITLE,
    summary: 'Members and moderators create topics; moderators hide replies.',
    inputText: INPUT_TEXT,
    clauses: splitInputClauses(INPUT_TEXT).map(entry => ({text: entry.text, kind: 'behavior', targetStage: 'behavior'})),
    sources: [{id: 'source.user.1', kind: 'user_stated', text: INPUT_TEXT}],
    entities: [
      {id: 'entity.topic', name: 'Topic', fields: [{id: 'field.topic.rows', name: 'Topics', type: 'list', default: [],
        element: {fields: [{id: 'topicId', type: 'text'}, {id: 'title', type: 'text'}, {id: 'authorName', type: 'text'}]}}]},
      {id: 'entity.reply', name: 'Reply', fields: [{id: 'field.reply.rows', name: 'Replies', type: 'list', default: [],
        element: {fields: [{id: 'replyId', type: 'text'}, {id: 'topicId', type: 'text'}, {id: 'body', type: 'text'}, {id: 'hidden', type: 'bool'}]}}]},
    ],
    roles: [{id: 'role.member', name: 'Member'}, {id: 'role.moderator', name: 'Moderator'}],
    actions: [
      {id: 'action.topic.create', name: 'Create topic', entityId: 'entity.topic', allowedRoles: ['role.member', 'role.moderator'],
        inputFields: [{id: 'create.topicId', type: 'text'}, {id: 'create.title', type: 'text'}, {id: 'create.authorName', type: 'text'}],
        guard: {and: [
          {not: {hasKey: {from: {field: 'field.topic.rows'}, key: {topicId: {input: 'create.topicId'}}}}},
          {compare: ['ne', {input: 'create.title'}, {literal: {type: 'text', value: ''}}]},
        ]},
        effects: [{fieldId: 'field.topic.rows', expr: {appendRecord: {topicId: {input: 'create.topicId'}, title: {input: 'create.title'},
          authorName: {input: 'create.authorName'}}}}]},
      {id: 'action.reply.hide', name: 'Hide reply', entityId: 'entity.reply', allowedRoles: ['role.moderator'],
        inputFields: [{id: 'hide.replyId', type: 'text'}],
        guard: {if: [
          {hasKey: {from: {field: 'field.reply.rows'}, key: {replyId: {input: 'hide.replyId'}}}},
          {compare: ['eq', {readByKey: {...replyKey, fieldId: 'hidden'}}, {literal: {type: 'bool', value: false}}]},
          {literal: {type: 'bool', value: false}},
        ]},
        effects: [{fieldId: 'field.reply.rows', expr: {updateByKey: {...replyKey, fields: {hidden: {literal: {type: 'bool', value: true}}}}}}]},
    ],
    holes: [],
    queries: [
      {id: 'query.topic.list', name: 'List topics', sourceFieldId: 'field.topic.rows',
        allowedRoles: ['role.member', 'role.moderator'], orderByFieldId: 'topicId'},
      {id: 'query.reply.visible', name: 'Visible replies', sourceFieldId: 'field.reply.rows',
        allowedRoles: ['role.member', 'role.moderator'], orderByFieldId: 'replyId',
        filters: [{fieldId: 'topicId', inputFieldId: 'query.reply.topicId'}, {fieldId: 'hidden', equals: false}]},
    ],
    trajectory: {id: 'trajectory.forum', name: 'Create and hide', steps: [
      {id: 'step.topic', actionId: 'action.topic.create', input: {'create.topicId': 't-1', 'create.title': 'Welcome', 'create.authorName': 'Alice'}},
      {id: 'step.hide', actionId: 'action.reply.hide', input: {'hide.replyId': 'r-1'}},
    ]},
  };
}

function profileFixture() {
  const files = ['package.json', 'README.md', 'server.mjs', 'manage.mjs', 'lib/auth.mjs', 'lib/db.mjs', 'lib/http.mjs',
    'lib/repository.mjs', 'lib/validation.mjs', 'public/index.html', 'public/app.js', 'public/auth.js', 'public/styles.css',
    'migrations/001-schema.sql', 'migrations/000-auth.sql'];
  const migrations = [
    {id: 'aisep-auth', path: 'migrations/000-auth.sql', sql: 'CREATE TABLE aisep_auth_users (user_id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, password_salt TEXT NOT NULL, role_ids_json TEXT NOT NULL CHECK (json_valid(role_ids_json)), disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0,1))) STRICT;\nCREATE TABLE aisep_auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES aisep_auth_users(user_id), csrf_hash TEXT NOT NULL, expires_at INTEGER NOT NULL) STRICT;'},
    {id: 'app-schema', path: 'migrations/001-schema.sql', sql: 'CREATE TABLE entity_topic (row_id INTEGER PRIMARY KEY, field_topic_rows TEXT NOT NULL CHECK (json_valid(field_topic_rows) AND json_type(field_topic_rows) = \'array\')) STRICT;\nCREATE TABLE entity_reply (row_id INTEGER PRIMARY KEY, field_reply_rows TEXT NOT NULL CHECK (json_valid(field_reply_rows) AND json_type(field_reply_rows) = \'array\')) STRICT;'},
  ];
  return {
    schema: 'aisep-generated-web-sqlite/3', profileHash: 'a'.repeat(64),
    source: {title: TITLE, releaseHash: 'b'.repeat(64), baselineId: 'baseline.requirements.test', specHash: 'c'.repeat(64), workingHash: 'd'.repeat(64)},
    contract: {
      schema: 'aisep-application-profile-source/3', profile: 'aisep-generated-web-sqlite/3',
      package: {root: 'application', files},
      http: {healthPath: '/health', operations: [
        {operationId: 'action.topic.create', method: 'POST', path: '/api/commands/action-topic-create',
          requestSchema: {type: 'object', properties: {'create.topicId': {type: 'string'}, 'create.title': {type: 'string'}, 'create.authorName': {type: 'string'}}, required: [], additionalProperties: false},
          responseSchema: {type: 'object', properties: {ok: {const: true}}, required: ['ok'], additionalProperties: false}},
        {operationId: 'action.reply.hide', method: 'POST', path: '/api/commands/action-reply-hide',
          requestSchema: {type: 'object', properties: {'hide.replyId': {type: 'string'}}, required: [], additionalProperties: false},
          responseSchema: {type: 'object', properties: {ok: {const: true}}, required: ['ok'], additionalProperties: false}},
        {operationId: 'query.topic.list', method: 'GET', path: '/api/queries/query-topic-list',
          requestSchema: {type: 'object', properties: {}, required: [], additionalProperties: false},
          responseSchema: {type: 'object', properties: {rows: {type: 'array'}}, required: ['rows'], additionalProperties: false}},
        {operationId: 'query.reply.visible', method: 'GET', path: '/api/queries/query-reply-visible',
          requestSchema: {type: 'object', properties: {'query.reply.topicId': {type: 'string'}}, required: [], additionalProperties: false},
          responseSchema: {type: 'object', properties: {rows: {type: 'array'}}, required: ['rows'], additionalProperties: false}},
      ], publicWeb: {path: '/', statusCode: 200, contentType: 'text/html; charset=utf-8', bodyIncludes: TITLE}, transportRoutes: []},
      screens: [], database: {engine: 'sqlite', file: 'application.sqlite', schemaSql: migrations.map(migration => migration.sql).join('\n'), migrations},
      launch: {runtime: 'node', entryPoint: 'server.mjs', managementEntryPoint: 'manage.mjs', protocol: 'aisep-generated-application-process/1'},
      libraries: [], verification: {suites: [{id: 'application.web-sqlite-engineering-v3', sha256: 'e'.repeat(64)}]},
      native: {internalOperations: [], internalPresentationBindingIds: []}, ioBindings: [], dependencies: [],
    },
  };
}

function developmentInputFixture() {
  const bindings = ['action.topic.create', 'action.reply.hide', 'query.topic.list', 'query.reply.visible']
    .map((id, index) => ({id: `contract.${id}`, kind: id.startsWith('action.') ? 'action' : 'query', requirementObjectId: id,
      objectHash: String(index + 1).repeat(64), artifactPath: 'rdl/generated/business-service.mjs',
      entryPoint: `${id.startsWith('action.') ? 'command' : 'query'}:${id}`, checkIds: [`${id.startsWith('action.') ? 'command' : 'query'}:${id}`],
      contract: {name: id}, specHash: 'f'.repeat(64), bindingHash: String(index + 6).repeat(64)}));
  return {schema: 'aisep-requirements-development-input/1',
    packageIdentity: {packageSchema: 'aisep-space-requirements-release/2', specHash: 'f'.repeat(64), baselineId: 'baseline.requirements.test'},
    contractBindings: bindings};
}

function stagedWorkspace(scaffold) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-cut3b-'));
  const workspace = path.join(root, 'workspace');
  fs.mkdirSync(workspace, {recursive: true});
  seedApplicationScaffold({workspaceDir: workspace, scaffold, applicationPaths: scaffold.packagePaths,
    seedFile: (dir, relative, bytes) => {
      const target = path.join(dir, ...relative.split('/'));
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, bytes);
    }, isAllowed: isAdmittedHarnessPath});
  return {root, workspace, cleanup: () => { try { fs.rmSync(root, {recursive: true, force: true}); } catch { /* open database handles are closed by the runner */ } }};
}

function fixture() {
  const compiled = compileDraft(draftFixture(), {now: '2026-12-13T00:00:00.000Z'});
  assert.ok(compiled.space, JSON.stringify(compiled.diagnostics.slice(0, 4)));
  const space = compiled.space;
  const specification = {schema: 'aisep-rdl-specification/1', model: space.base.model,
    queryModule: {schema: 'aisep-query-module/1', id: `${space.id}.queries`, imports: {modelId: space.base.model.id, schema: 'aisep-requirements-model/2'},
      queries: space.base.model.queries ?? []},
    semanticPlans: [{schema: 'aisep-rdl-semantic-plan/1', id: 'plan.create', operationId: 'action.topic.create',
      sourceSpans: [{sourceId: 'source.user.1', text: 'A topic needs a unique topicId and a title of 1-100 chars.'}]}]};
  const scaffold = buildApplicationScaffold({profile: profileFixture(), specification, developmentInput: developmentInputFixture()});
  return {scaffold};
}

function fakeResponse() {
  return {statusCode: 0, headers: {}, body: '', setHeader(name, value) { this.headers[name] = value; }, end(body) { this.body = body; }};
}

async function loadModules(workspace) {
  const http = await import(pathToFileURL(path.join(workspace, 'application/lib/http.mjs')).href);
  const repository = await import(pathToFileURL(path.join(workspace, 'application/lib/repository.mjs')).href);
  const db = await import(pathToFileURL(path.join(workspace, 'application/lib/db.mjs')).href);
  return {http, repository, db};
}

/** Write the model-owned validation module the derived router expects. */
function writeValidation(workspace, source) {
  const file = path.join(workspace, 'application/lib/validation.mjs');
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, source);
}

test('the seed produces 20 files (19 sealed) and only three model files', () => {
  const {scaffold} = fixture();
  assert.equal(scaffold.files.length, 20);
  assert.equal(JSON.parse(scaffold.generatedContract.bytes.toString('utf8')).files.length, 19);
  // The seed-once self-check is not hash-pinned.
  assert.equal(JSON.parse(scaffold.generatedContract.bytes.toString('utf8')).files.some(file => file.path === 'tests/run-checks.mjs'), false);
  assert.deepEqual([...scaffold.modelFiles].sort(), [
    'application/lib/validation.mjs', 'application/public/app.js', 'application/public/index.html',
  ]);
  const paths = scaffold.files.map(file => file.path);
  for (const derived of ['application/lib/repository.mjs', 'application/lib/http.mjs', 'rdl/generated/business-service.mjs']) {
    assert.ok(paths.includes(derived), derived + ' must be seeded');
  }
  assert.ok(Buffer.byteLength(scaffold.brief, 'utf8') <= 7500, 'brief is ' + Buffer.byteLength(scaffold.brief, 'utf8'));
  assert.match(scaffold.brief, /validateOperationInput\(operationId, rawInput\)/u);
  assert.match(scaffold.brief, /Write these 3 files/u);
});

test('the derived repository persists one JSON row per entity and rejects without writing', async t => {
  const {scaffold} = fixture();
  const box = stagedWorkspace(scaffold);
  t.after(() => box.cleanup());
  writeValidation(box.workspace, 'export function validateOperationInput(operationId, rawInput) { return rawInput; }\n');
  const {repository, db} = await loadModules(box.workspace);
  const dataDir = path.join(box.root, 'data');
  fs.mkdirSync(dataDir, {recursive: true});
  const database = db.openDatabase(dataDir);
  t.after(() => database.close());
  db.runMigrations(database, path.join(box.workspace, 'application', 'migrations'));
  db.seedCollectionRows(database);

  assert.deepEqual(repository.emptyWorld(), {'field.topic.rows': [], 'field.reply.rows': []});
  const created = repository.executeCommand(database, 'action.topic.create',
    {'create.topicId': 't-1', 'create.title': 'Welcome', 'create.authorName': 'Alice'}, {actorId: 'u-1', roles: ['role.member']});
  assert.equal(created.status, 'allowed');
  assert.equal(repository.loadWorld(database)['field.topic.rows'].length, 1);

  const duplicate = repository.executeCommand(database, 'action.topic.create',
    {'create.topicId': 't-1', 'create.title': 'Again', 'create.authorName': 'Bob'}, {actorId: 'u-1', roles: ['role.member']});
  assert.equal(duplicate.status, 'denied');
  assert.deepEqual(duplicate.reasonCodes, ['GUARD_DENIED']);
  assert.equal(repository.loadWorld(database)['field.topic.rows'].length, 1, 'a denied command must not write');

  // One physical row per entity, holding the whole JSON array.
  const rows = database.prepare('SELECT row_id, field_topic_rows FROM entity_topic').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].row_id, 1);
  assert.equal(JSON.parse(rows[0].field_topic_rows).length, 1);

  const topics = repository.executeQuery(database, 'query.topic.list', {}, {actorId: 'u-1', roles: ['role.member']});
  assert.equal(topics.status, 'allowed');
  assert.deepEqual(topics.rows.map(row => row.topicId), ['t-1']);
});

test('the derived HTTP router enforces 401/403/CSRF/400/409/422/200 and dotted keys', async t => {
  const {scaffold} = fixture();
  const box = stagedWorkspace(scaffold);
  t.after(() => box.cleanup());
  // Model-owned validation: reject a blank title, accept everything else as a plain object.
  writeValidation(box.workspace, [
    'export function validateOperationInput(operationId, rawInput) {',
    "  if (operationId === 'action.topic.create' && (rawInput['create.title'] ?? '').trim() === '') {",
    "    return {ok: false, code: 'TITLE_REQUIRED', message: 'A title is required.'};",
    '  }',
    "  if (operationId === 'action.reply.hide' && rawInput['hide.replyId'] === 'throw-me') {",
    "    throw Object.assign(new Error('Unknown reply.'), {code: 'REPLY_UNKNOWN'});",
    '  }',
    '  return rawInput;',
    '}',
  ].join('\n'));

  const {http, db} = await loadModules(box.workspace);
  const dataDir = path.join(box.root, 'data');
  fs.mkdirSync(dataDir, {recursive: true});
  const database = db.openDatabase(dataDir);
  t.after(() => database.close());
  db.runMigrations(database, path.join(box.workspace, 'application', 'migrations'));
  db.seedCollectionRows(database);

  const session = {verifyCsrf: token => token === 'csrf-ok'};
  const call = async ({method = 'GET', url, body, principal = {actorId: 'u-1', roles: ['role.member']}, csrf = 'csrf-ok'} = {}) => {
    const res = fakeResponse();
    const headers = {};
    if (csrf !== null) headers['x-csrf-token'] = csrf;
    const handled = await http.handleApiRequest({method, url, headers}, res,
      {db: database, url: new URL('http://127.0.0.1' + url), principal, session,
        readJson: async () => body, sendJson: () => {}});
    return {handled, status: res.statusCode, payload: res.body ? JSON.parse(res.body) : null};
  };

  // Unknown path falls through to 404 in server.mjs.
  assert.equal((await call({url: '/api/unknown'})).handled, false);
  // Method mismatch.
  const wrongMethod = await call({method: 'DELETE', url: '/api/commands/action-topic-create', csrf: 'csrf-ok'});
  assert.equal(wrongMethod.status, 405);
  // No principal.
  const anonymous = await call({url: '/api/queries/query-topic-list', principal: null});
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.payload.error.code, 'UNAUTHENTICATED');
  // Role denial (member hiding a reply).
  const memberHide = await call({method: 'POST', url: '/api/commands/action-reply-hide', body: {'hide.replyId': 'r-1'}});
  assert.equal(memberHide.status, 403);
  assert.equal(memberHide.payload.error.code, 'ROLE_DENIED');
  // CSRF missing.
  const noCsrf = await call({method: 'POST', url: '/api/commands/action-topic-create',
    body: {'create.topicId': 't-1', 'create.title': 'Welcome', 'create.authorName': 'Alice'}, csrf: null});
  assert.equal(noCsrf.status, 403);
  assert.equal(noCsrf.payload.error.code, 'CSRF_INVALID');
  // Validation via return value, then via thrown error.
  const blank = await call({method: 'POST', url: '/api/commands/action-topic-create',
    body: {'create.topicId': 't-1', 'create.title': '  ', 'create.authorName': 'Alice'}});
  assert.equal(blank.status, 400);
  assert.equal(blank.payload.error.code, 'TITLE_REQUIRED');
  const thrown = await call({method: 'POST', url: '/api/commands/action-reply-hide',
    body: {'hide.replyId': 'throw-me'}, principal: {actorId: 'm-1', roles: ['role.moderator']}});
  assert.equal(thrown.status, 400);
  assert.equal(thrown.payload.error.code, 'REPLY_UNKNOWN');
  // Created, then duplicate guard denial.
  const created = await call({method: 'POST', url: '/api/commands/action-topic-create',
    body: {'create.topicId': 't-1', 'create.title': 'Welcome', 'authorName': 'Alice', 'create.authorName': 'Alice'}});
  assert.equal(created.status, 200);
  assert.equal(created.payload.ok, true);
  assert.deepEqual(Object.keys(created.payload.row), ['field.topic.rows'], 'the row key is the dotted list field id');
  const duplicate = await call({method: 'POST', url: '/api/commands/action-topic-create',
    body: {'create.topicId': 't-1', 'create.title': 'Again', 'create.authorName': 'Bob'}});
  assert.equal(duplicate.status, 409);
  assert.deepEqual(duplicate.payload.reasonCodes, ['GUARD_DENIED']);
  // Unknown reply id is a guard denial too.
  const unknownHide = await call({method: 'POST', url: '/api/commands/action-reply-hide',
    body: {'hide.replyId': 'r-9'}, principal: {actorId: 'm-1', roles: ['role.moderator']}});
  assert.equal(unknownHide.status, 409);
  // Query with the dotted parameter and an empty result.
  const query = await call({url: '/api/queries/query-reply-visible?query.reply.topicId=t-1'});
  assert.equal(query.status, 200);
  assert.deepEqual(query.payload.rows, []);
  // Topic list is a GET without parameters.
  const topics = await call({url: '/api/queries/query-topic-list'});
  assert.equal(topics.status, 200);
  assert.deepEqual(topics.payload.rows.map(row => row.topicId), ['t-1']);
});

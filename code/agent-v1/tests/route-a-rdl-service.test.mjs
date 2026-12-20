// Route A: the seeded deterministic RDL service and the seeded/inline harness prompt.
//
// A-1  the semantic service is derived from the compiled AST, so the model never re-types
//      the DSL engine or re-hashes the generated contract;
// A-2  the seeded task prompt inlines the complete brief (DDL, AST contracts, seeded module
//      signatures, the six remaining files) and drops the reads it replaces.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';

import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {splitInputClauses} from '../server/requirements/space/drafting/draft-schema.mjs';
import {createHash} from 'node:crypto';
import {
  buildApplicationScaffold,
  seedApplicationScaffold,
  isAdmittedScaffoldPath,
} from '../server/harness/application-scaffold-seeder.mjs';
import {buildHarnessInstructions, isAdmittedHarnessPath} from '../server/harness/task-package.mjs';
import {verifyGeneratedFiles} from '../server/engine2/requirements-package-adapter.mjs';

const INPUT_TEXT = 'Members and moderators start topics with a unique topicId; the topic list is ordered by topicId. '
  + 'Members and moderators post replies to an existing topic and every new reply is visible; '
  + 'only a moderator hides an existing visible reply. The visible reply list for one topic returns only visible replies ordered by replyId.';
const TITLE = 'Support forum with filtered reply lists';

function forumCompiled({bounded = false} = {}) {
  const bounds = (input, limit) => bounded ? [{nonBlank: {input}},
    {compare: ['lte', {textLength: {input}}, {literal: {type:'integer',value:limit}}]}] : [];
  const replyKey = {from: {field: 'field.reply.rows'}, key: {replyId: {input: 'hide.replyId'}}};
  const draft = {
    schema: 'aisep-rdl-space-draft/1', title: TITLE,
    summary: 'Members and moderators start topics and post replies; only moderators hide replies.',
    inputText: INPUT_TEXT,
    clauses: splittedClauses(),
    sources: [{id: 'source.user.1', kind: 'user_stated', text: INPUT_TEXT}],
    entities: [
      {id: 'entity.topic', name: 'Topic', fields: [{id: 'field.topic.rows', name: 'Topics', type: 'list', default: [],
        element: {fields: [{id: 'topicId', type: 'text'}, {id: 'title', type: 'text'}, {id: 'body', type: 'text'}, {id: 'authorName', type: 'text'}]}}]},
      {id: 'entity.reply', name: 'Reply', fields: [{id: 'field.reply.rows', name: 'Replies', type: 'list', default: [],
        element: {fields: [{id: 'replyId', type: 'text'}, {id: 'topicId', type: 'text'}, {id: 'body', type: 'text'}, {id: 'authorName', type: 'text'}, {id: 'hidden', type: 'bool'}]}}]},
    ],
    roles: [{id: 'role.member', name: 'Member'}, {id: 'role.moderator', name: 'Moderator'}],
    actions: [
      {id: 'action.topic.create', name: 'Create topic', entityId: 'entity.topic', allowedRoles: ['role.member', 'role.moderator'],
        inputFields: [{id: 'create.topicId', type: 'text'}, {id: 'create.title', type: 'text'}, {id: 'create.body', type: 'text'}, {id: 'create.authorName', type: 'text'}],
        guard: {and: [
          {not: {hasKey: {from: {field: 'field.topic.rows'}, key: {topicId: {input: 'create.topicId'}}}}},
          {compare: ['ne', {input: 'create.title'}, {literal: {type: 'text', value: ''}}]},
          ...bounds('create.title', 100), ...bounds('create.body', 1000),
        ]},
        effects: [{fieldId: 'field.topic.rows', expr: {appendRecord: {topicId: {input: 'create.topicId'}, title: {input: 'create.title'},
          body: {input: 'create.body'}, authorName: {input: 'create.authorName'}}}}]},
      {id: 'action.reply.create', name: 'Post reply', entityId: 'entity.reply', allowedRoles: ['role.member', 'role.moderator'],
        inputFields: [{id: 'reply.replyId', type: 'text'}, {id: 'reply.topicId', type: 'text'}, {id: 'reply.body', type: 'text'}, {id: 'reply.authorName', type: 'text'}],
        guard: {and: [
          {hasKey: {from: {field: 'field.topic.rows'}, key: {topicId: {input: 'reply.topicId'}}}},
          {not: {hasKey: {from: {field: 'field.reply.rows'}, key: {replyId: {input: 'reply.replyId'}}}}},
          ...bounds('reply.body', 500),
        ]},
        effects: [{fieldId: 'field.reply.rows', expr: {appendRecord: {replyId: {input: 'reply.replyId'}, topicId: {input: 'reply.topicId'},
          body: {input: 'reply.body'}, authorName: {input: 'reply.authorName'}, hidden: {literal: {type: 'bool', value: false}}}}}]},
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
      {id: 'query.reply.visible', name: 'Visible replies for one topic', sourceFieldId: 'field.reply.rows',
        allowedRoles: ['role.member', 'role.moderator'], orderByFieldId: 'replyId',
        filters: [{fieldId: 'topicId', inputFieldId: 'query.reply.topicId'}, {fieldId: 'hidden', equals: false}]},
    ],
    trajectory: {id: 'trajectory.forum', name: 'Create, reply, hide', steps: [
      {id: 'step.topic', actionId: 'action.topic.create', input: {'create.topicId': 'T-1', 'create.title': 'Welcome',
        'create.body': 'Hello forum', 'create.authorName': 'Alice'}},
      {id: 'step.reply', actionId: 'action.reply.create', input: {'reply.replyId': 'R-1', 'reply.topicId': 'T-1',
        'reply.body': 'First reply', 'reply.authorName': 'Bob'}},
      {id: 'step.hide', actionId: 'action.reply.hide', input: {'hide.replyId': 'R-1'}},
    ]},
  };
  const compiled = compileDraft(draft, {now: '2026-12-12T00:00:00.000Z'});
  assert.ok(compiled.space, JSON.stringify(compiled.diagnostics.slice(0, 4)));
  const space = compiled.space;
  return {
    specification: {schema: 'aisep-rdl-specification/1', model: space.base.model,
      queryModule: {schema: 'aisep-query-module/1', id: `${space.id}.queries`, imports: {modelId: space.base.model.id, schema: 'aisep-requirements-model/2'},
        queries: space.base.model.queries ?? []},
      // The adopted source text carries the input limits; the brief must project them.
      semanticPlans: [{schema: 'aisep-rdl-semantic-plan/1', id: 'plan.topic', operationId: 'action.topic.create',
        sourceSpans: [{sourceId: 'source.user.1', text: 'A topic needs a unique topicId and a title of 1-100 chars.'}]}]},
    model: space.base.model,
  };
}

function splittedClauses() {
  return splitInputClauses(INPUT_TEXT).map(entry => ({text: entry.text, kind: 'behavior', targetStage: 'behavior'}));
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
          requestSchema: {type: 'object', properties: {'create.topicId': {type: 'string'}, 'create.title': {type: 'string'}}, required: [], additionalProperties: false},
          responseSchema: {type: 'object', properties: {ok: {const: true}}, required: ['ok'], additionalProperties: false}},
        {operationId: 'action.reply.create', method: 'POST', path: '/api/commands/action-reply-create',
          requestSchema: {type: 'object', properties: {'reply.replyId': {type: 'string'}}, required: [], additionalProperties: false},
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
      screens: [{id: 'screen.entity.entity-topic', title: 'Topics', responsibility: 'List topics.', presentationBindingIds: ['bind.direct.action.topic.create']}],
      database: {engine: 'sqlite', file: 'application.sqlite', schemaSql: migrations.map(migration => migration.sql).join('\n'), migrations},
      launch: {runtime: 'node', entryPoint: 'server.mjs', managementEntryPoint: 'manage.mjs', protocol: 'aisep-generated-application-process/1'},
      libraries: [], verification: {suites: [{id: 'application.web-sqlite-engineering-v3', sha256: 'e'.repeat(64)}]},
      native: {internalOperations: [], internalPresentationBindingIds: []}, ioBindings: [], dependencies: [],
    },
  };
}

function developmentInputFixture() {
  const bindings = ['action.topic.create', 'action.reply.create', 'action.reply.hide', 'query.topic.list', 'query.reply.visible']
    .map((id, index) => ({id: `contract.${id}`, kind: id.startsWith('action.') ? 'action' : 'query', requirementObjectId: id,
      objectHash: String(index + 1).repeat(64), artifactPath: 'rdl/generated/business-service.mjs',
      entryPoint: `${id.startsWith('action.') ? 'command' : 'query'}:${id}`, checkIds: [`${id.startsWith('action.') ? 'command' : 'query'}:${id}`],
      contract: {name: id}, specHash: 'f'.repeat(64), bindingHash: String(index + 6).repeat(64)}));
  return {schema: 'aisep-requirements-development-input/1',
    packageIdentity: {packageSchema: 'aisep-space-requirements-release/2', specHash: 'f'.repeat(64), baselineId: 'baseline.requirements.test'},
    contractBindings: bindings};
}

function scaffoldFixture(options) {
  const compiled = forumCompiled(options);
  const profile = profileFixture();
  const developmentInput = developmentInputFixture();
  const scaffold = buildApplicationScaffold({profile, specification: compiled.specification, developmentInput});
  return {scaffold, profile, developmentInput, specification: compiled.specification};
}

function stagedWorkspace(scaffold) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-route-a-'));
  const workspace = path.join(root, 'workspace');
  fs.mkdirSync(workspace, {recursive: true});
  const result = seedApplicationScaffold({workspaceDir: workspace, scaffold, applicationPaths: scaffold.packagePaths,
    seedFile: (dir, relative, bytes) => {
      const target = path.join(dir, ...relative.split('/'));
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, bytes);
    }, isAllowed: isAdmittedHarnessPath});
  return {root, workspace, result, cleanup: () => fs.rmSync(root, {recursive: true, force: true})};
}

function runService({workspace, kind, id, world, input, actorRoles}) {
  const service = path.join(workspace, 'rdl/generated/business-service.mjs');
  const directory = path.join(workspace, '.invocations');
  fs.mkdirSync(directory, {recursive: true});
  const inputPath = path.join(directory, `${kind}-${id}.input.json`);
  const outputPath = path.join(directory, `${kind}-${id}.output.json`);
  fs.writeFileSync(inputPath, JSON.stringify({schema: 'aisep-rdl-generated-invocation/1', kind, id, world, input, actorRoles, actorId: null}));
  try { fs.rmSync(outputPath, {force: true}); } catch { /* absent */ }
  const result = spawnSync(process.execPath, [service, kind, '--id', id, '--input', inputPath, '--output', outputPath],
    {cwd: path.dirname(service), stdio: 'ignore', timeout: 20000, windowsHide: true});
  assert.equal(result.status, 0, `service exit ${result.status}`);
  return JSON.parse(fs.readFileSync(outputPath, 'utf8'));
}

test('generated commands apply declared lengths before writing, including astral and blank text', async t => {
  const {scaffold} = scaffoldFixture({bounded:true});
  assert.match(scaffold.brief,/create\.title.{1,20}1.{1,5}100 Unicode code points/);
  assert.match(scaffold.brief,/reply\.body.{1,20}1.{1,5}500 Unicode code points/);
  const box = stagedWorkspace(scaffold);
  t.after(box.cleanup);
  const {pathToFileURL} = await import('node:url');
  const {runCommand} = await import(pathToFileURL(path.join(box.workspace,'rdl/generated/business-service.mjs')));
  const actorRoles = ['role.member'];
  const empty = {'field.topic.rows': [], 'field.reply.rows': []};
  const topic = {'create.topicId':'T', 'create.title':'Hello', 'create.body':'Body', 'create.authorName':'A'};
  const reply = {'reply.replyId':'R', 'reply.topicId':'T', 'reply.body':'Hello', 'reply.authorName':'B'};
  const created = runCommand('action.topic.create', {world:empty, input:topic, actorRoles});
  assert.equal(created.status,'allowed');
  for (const [key,max] of [['create.title',100],['create.body',1000],['reply.body',500]]) {
    const isReply = key === 'reply.body';
    const world = structuredClone(isReply ? created.state : empty);
    const initial = structuredClone(world);
    const run = text => runCommand(isReply ? 'action.reply.create' : 'action.topic.create',
      {world, input:{...(isReply ? reply : topic),[key]:text}, actorRoles});
    for (const text of ['文',` 🚲${'x'.repeat(max-1)} `]) {
      const outcome = run(text);
      assert.equal(outcome.status,'allowed',key);
      assert.equal(outcome.state[isReply ? 'field.reply.rows' : 'field.topic.rows'][0][key.split('.')[1]],text);
    }
    for (const text of ['', ' \t', 'x'.repeat(max+1)]) {
      const outcome = run(text);
      assert.equal(outcome.status,'denied',key);
      assert.deepEqual(outcome.reasonCodes,['GUARD_DENIED']);
      assert.deepEqual(outcome.state,initial);
    }
    assert.equal(run(null).status,'blocked');
    assert.deepEqual(world,initial);
  }
});

test('the seeded RDL service executes the compiled AST exactly (allow, deny, filter, order)', () => {
  const {scaffold} = scaffoldFixture();
  const box = stagedWorkspace(scaffold);
  try {
    const workspace = box.workspace;
    const empty = {'field.topic.rows': [], 'field.reply.rows': []};
    const create = runService({workspace, kind: 'command', id: 'action.topic.create',
      world: empty, input: {'create.topicId': 'T-1', 'create.title': 'Welcome', 'create.body': 'Hello forum', 'create.authorName': 'Alice'},
      actorRoles: ['role.member']});
    assert.equal(create.status, 'allowed', JSON.stringify(create));
    assert.deepEqual(create.reasonCodes, []);
    assert.deepEqual(create.state['field.topic.rows'],
      [{topicId: 'T-1', title: 'Welcome', body: 'Hello forum', authorName: 'Alice'}]);

    // Duplicate id is refused by the native guard, and the world is returned unchanged.
    const duplicate = runService({workspace, kind: 'command', id: 'action.topic.create',
      world: create.state, input: {'create.topicId': 'T-1', 'create.title': 'Second', 'create.body': 'Other', 'create.authorName': 'Carol'},
      actorRoles: ['role.member']});
    assert.equal(duplicate.status, 'denied');
    assert.deepEqual(duplicate.reasonCodes, ['GUARD_DENIED']);
    assert.deepEqual(duplicate.state, create.state);

    // A reply to an unknown topic is refused.
    const orphan = runService({workspace, kind: 'command', id: 'action.reply.create',
      world: create.state, input: {'reply.replyId': 'R-9', 'reply.topicId': 'T-9', 'reply.body': 'x', 'reply.authorName': 'Bob'},
      actorRoles: ['role.member']});
    assert.equal(orphan.status, 'denied');
    assert.deepEqual(orphan.reasonCodes, ['GUARD_DENIED']);

    const reply = runService({workspace, kind: 'command', id: 'action.reply.create',
      world: create.state, input: {'reply.replyId': 'R-1', 'reply.topicId': 'T-1', 'reply.body': 'First reply', 'reply.authorName': 'Bob'},
      actorRoles: ['role.member']});
    assert.equal(reply.status, 'allowed');
    assert.deepEqual(reply.state['field.reply.rows'],
      [{replyId: 'R-1', topicId: 'T-1', body: 'First reply', authorName: 'Bob', hidden: false}]);

    // Only the moderator may hide; a member is role-denied with the world preserved.
    const memberHide = runService({workspace, kind: 'command', id: 'action.reply.hide',
      world: reply.state, input: {'hide.replyId': 'R-1'}, actorRoles: ['role.member']});
    assert.equal(memberHide.status, 'denied');
    assert.deepEqual(memberHide.reasonCodes, ['ROLE_DENIED']);
    assert.deepEqual(memberHide.state, reply.state);

    const moderatorHide = runService({workspace, kind: 'command', id: 'action.reply.hide',
      world: reply.state, input: {'hide.replyId': 'R-1'}, actorRoles: ['role.moderator']});
    assert.equal(moderatorHide.status, 'allowed');
    assert.equal(moderatorHide.state['field.reply.rows'][0].hidden, true);
    assert.equal(moderatorHide.state['field.reply.rows'][0].body, 'First reply', 'hiding preserves the body');

    const hideAgain = runService({workspace, kind: 'command', id: 'action.reply.hide',
      world: moderatorHide.state, input: {'hide.replyId': 'R-1'}, actorRoles: ['role.moderator']});
    assert.equal(hideAgain.status, 'denied');
    assert.deepEqual(hideAgain.reasonCodes, ['GUARD_DENIED'], 'an already hidden reply is refused');

    // The filtered query applies the topic input, the hidden filter and replyId ordering.
    const second = runService({workspace, kind: 'command', id: 'action.reply.create',
      world: moderatorHide.state, input: {'reply.replyId': 'R-2', 'reply.topicId': 'T-1', 'reply.body': 'Visible', 'reply.authorName': 'Alice'},
      actorRoles: ['role.member']});
    assert.equal(second.status, 'allowed');
    const visible = runService({workspace, kind: 'query', id: 'query.reply.visible',
      world: second.state, input: {'query.reply.topicId': 'T-1'}, actorRoles: ['role.member']});
    assert.equal(visible.status, 'allowed');
    assert.deepEqual(visible.rows.map(row => row.replyId), ['R-2'], 'hidden and other-topic rows are excluded');
    assert.deepEqual(Object.keys(visible.rows[0]).sort(), ['authorName', 'body', 'hidden', 'replyId', 'topicId']);
    assert.equal(Object.hasOwn(visible, 'state'), false, 'query observations never write state');

    const otherTopic = runService({workspace, kind: 'query', id: 'query.reply.visible',
      world: second.state, input: {'query.reply.topicId': 'T-2'}, actorRoles: ['role.member']});
    assert.deepEqual(otherTopic.rows, [], 'a topic with no replies returns nothing');

    const deniedQuery = runService({workspace, kind: 'query', id: 'query.reply.visible',
      world: second.state, input: {'query.reply.topicId': 'T-1'}, actorRoles: []});
    assert.equal(deniedQuery.status, 'denied');
    assert.deepEqual(deniedQuery.reasonCodes, ['ROLE_DENIED']);
    assert.equal(deniedQuery.rows, null);
  } finally {
    box.cleanup();
  }
});

test('the seeded generated contract pins the exact service bytes and passes the real file check', () => {
  const {scaffold} = scaffoldFixture();
  const box = stagedWorkspace(scaffold);
  try {
    const serviceBytes = fs.readFileSync(path.join(box.workspace, 'rdl/generated/business-service.mjs'));
    // A-lite: the service stays small enough that the model never needs to read it.
    // Route B adds the per-column element defaults the V1->V2 migration needs; keep it bounded.
    assert.ok(serviceBytes.length <= 18 * 1024, `business-service.mjs is ${serviceBytes.length} bytes`);
    assert.ok(Buffer.byteLength(scaffold.brief, 'utf8') <= 10 * 1024,
      `brief is ${Buffer.byteLength(scaffold.brief, 'utf8')} bytes`);
    assert.match(scaffold.brief, /Write these 3 files/u);
    const contract = JSON.parse(fs.readFileSync(path.join(box.workspace, 'rdl/generated/generated-contract.json'), 'utf8'));
    assert.equal(contract.schema, 'aisep-rdl-generated-contract/1');
    assert.equal(contract.bindings.length, 5);
    for (const binding of contract.bindings) assert.equal(binding.bindingId, binding.id);
    const listed = contract.files.find(file => file.path === 'rdl/generated/business-service.mjs');
    assert.ok(listed, 'the service is declared with its exact digest');
    assert.equal(listed.bytes, serviceBytes.length);
    assert.equal(listed.sha256, sha256(serviceBytes));
    const checked = verifyGeneratedFiles(box.workspace, contract.files);
    assert.equal(checked.valid, true, JSON.stringify(checked.issues.slice(0, 4)));
    assert.equal(checked.files.length, contract.files.length);
  } finally {
    box.cleanup();
  }
});

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

test('V1→V2 refreshes the derived service and contract but keeps model-authored files', () => {
  const {scaffold} = scaffoldFixture();
  const box = stagedWorkspace(scaffold);
  try {
    const derived = {
      'rdl/generated/business-service.mjs': '// v1 hand-written semantic service\nexport const v1 = true;\n',
      'rdl/generated/generated-contract.json': '{"schema":"aisep-rdl-generated-contract/1","v1":true}\n',
    };
    const modelFile = 'application/lib/validation.mjs';
    const modelBytes = '// v1 validation the model must keep and update incrementally\nexport const v1 = true;\n';
    for (const [relative, body] of Object.entries(derived)) fs.writeFileSync(path.join(box.workspace, ...relative.split('/')), body);
    fs.writeFileSync(path.join(box.workspace, ...modelFile.split('/')), modelBytes);
    const baseManifest = [...Object.keys(derived), modelFile].map(relative => ({path: relative, sha256: 'x', bytes: 1}));
    const result = seedApplicationScaffold({workspaceDir: box.workspace, scaffold, baseManifest,
      applicationPaths: scaffold.packagePaths, seedFile: (dir, relative, bytes) => {
        const target = path.join(dir, ...relative.split('/'));
        fs.mkdirSync(path.dirname(target), {recursive: true});
        fs.writeFileSync(target, bytes);
      }, isAllowed: isAdmittedHarnessPath});
    // Platform-derived files follow the new release.
    const serviceBytes = fs.readFileSync(path.join(box.workspace, 'rdl/generated/business-service.mjs'));
    assert.equal(serviceBytes.equals(scaffold.files.find(file => file.path === 'rdl/generated/business-service.mjs').bytes), true,
      'the semantic service must be refreshed to the new derived bytes');
    const contract = JSON.parse(fs.readFileSync(path.join(box.workspace, 'rdl/generated/generated-contract.json'), 'utf8'));
    assert.equal(contract.schema, 'aisep-rdl-generated-contract/1');
    assert.equal(Array.isArray(contract.files) && contract.files.length > 0, true, 'the contract must be the new derived contract');
    assert.ok(result.refreshed.includes('rdl/generated/business-service.mjs'));
    assert.ok(result.refreshed.includes('rdl/generated/generated-contract.json'));
    assert.equal(result.contractPath, 'rdl/generated/generated-contract.json');
    // Model-authored files are preserved verbatim and reported as prior work.
    assert.equal(fs.readFileSync(path.join(box.workspace, ...modelFile.split('/')), 'utf8'), modelBytes,
      'a model-authored file must never be overwritten');
    assert.ok(result.skipped.includes(modelFile));
    assert.deepEqual(result.priorModelFiles, [modelFile]);
  } finally {
    box.cleanup();
  }
});

test('the seeded prompt inlines the self-contained brief and drops the replaced reads', () => {
  const {scaffold} = scaffoldFixture();
  const seeded = buildHarnessInstructions({workspaceDir: '/tmp/workspace', contextDir: '/tmp/inputs',
    instructionsRootPath: '/tmp/instructions', scaffold, imageEvidence: '',
    sourcePins: {inputHash: 'i'.repeat(64), developmentInputSha256: 'd'.repeat(64)},
    taskPlan: {planHash: 'p'.repeat(64)}, application: {paths: scaffold.packagePaths}, developmentInput: {}});
  // Self-contained: DDL, AST contracts, seeded signatures, the exact six files, corrected paths.
  assert.match(seeded, /## Entities/u);
  assert.match(seeded, /handleApiRequest\(req, res, ctx\)/u);
  assert.match(seeded, /exactly 3\): application\/lib\/validation\.mjs/u);
  assert.match(seeded, /Read-only context: \.\.\/inputs/u);
  assert.match(seeded, /Shared instructions: \.\.\/instructions/u);
  assert.match(seeded, /ALREADY pre-seeded/u);
  assert.match(seeded, /desktop browser with mouse and keyboard/u);
  assert.doesNotMatch(seeded, /Use the shared instructions|If a short-lived local server is necessary/u);
  // The conflicting requirements are gone.
  assert.equal(seeded.includes('Read inputs/development-input.json'), false);
  assert.equal(seeded.includes('Read inputs/semantic-plans.json'), false);
  assert.equal(seeded.includes('Read inputs/application-profile.json'), false);
  assert.equal(seeded.includes('From the workspace current directory, implement rdl/generated/business-service.mjs'), false);
  assert.equal(seeded.includes('Inspect existing files before editing'), false);
  // A-lite: exact interface card, strict no-read discipline, bounded prompt size.
  assert.match(seeded, /pathToFileURL/u);
  assert.match(seeded, /CSRF_HEADER/u);
  assert.match(seeded, /handleApiRequest\(req, res, ctx\)/u);
  assert.match(seeded, /user add --data-dir/u);
  assert.match(seeded, /NEVER read a pre-seeded file/u);
  assert.match(seeded, /input rules: /u);
  assert.match(seeded, /1-100 chars/u);
  assert.match(seeded, /across as many turns as the task requires/u);
  assert.ok(Buffer.byteLength(seeded, 'utf8') < 20 * 1024, `prompt is ${Buffer.byteLength(seeded, 'utf8')} bytes`);

  // The legacy (non-seeded) prompt keeps its exact previous contract.
  const legacy = buildHarnessInstructions({workspaceDir: '/tmp/workspace', contextDir: '/tmp/inputs',
    instructionsRootPath: '/tmp/instructions', imageEvidence: '',
    sourcePins: {inputHash: 'i'.repeat(64), developmentInputSha256: 'd'.repeat(64)},
    taskPlan: {planHash: 'p'.repeat(64)}, application: {paths: scaffold.packagePaths}, developmentInput: {}});
  assert.match(legacy, /Read-only context: \/tmp\/inputs/u);
  assert.match(legacy, /Read inputs\/development-input\.json, inputs\/specification\.json and inputs\/task-plan\.json/u);
  assert.match(legacy, /Read inputs\/semantic-plans\.json/u);
  assert.match(legacy, /implement rdl\/generated\/business-service\.mjs and rdl\/generated\/generated-contract\.json/u);
  assert.match(legacy, /desktop browser with mouse and keyboard/u);
  assert.match(legacy, /Use the shared instructions/u);
  assert.equal(legacy.includes('## Database DDL'), false);
  assert.equal(legacy.includes('ALREADY pre-seeded'), false);
});

test('every seeded route-A path stays inside the harness write boundary', () => {
  const {scaffold} = scaffoldFixture();
  const paths = [...scaffold.files.map(file => file.path), scaffold.generatedContract.path];
  for (const relative of paths) {
    assert.equal(isAdmittedHarnessPath(relative, scaffold.packagePaths), true, `${relative} must be admitted`);
    assert.equal(isAdmittedScaffoldPath(relative, scaffold.packagePaths), true);
  }
  assert.ok(paths.includes('rdl/generated/business-service.mjs'));
  assert.equal(scaffold.modelFiles.length, 3);
});

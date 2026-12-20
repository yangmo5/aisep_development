// Route B Gate 1: a V2 entity that adds a field must interpret legacy V1 rows through the
// declared default, so an old topic behaves as locked = false and locks normally afterwards.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';

import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {splitInputClauses} from '../server/requirements/space/drafting/draft-schema.mjs';
import {buildApplicationScaffold, seedApplicationScaffold} from '../server/harness/application-scaffold-seeder.mjs';
import {isAdmittedHarnessPath} from '../server/harness/task-package.mjs';

const TITLE = 'Forum with moderator topic locking';
const INPUT = 'Members create topics with a unique topicId and a title; only moderators lock a topic; '
  + 'replies to a locked topic are refused for every role; the topic list is ordered by topicId and shows the lock state.';

const topicRow = (topicId, title, locked) => ({op: 'get', record: {op: 'variable', name: 'keyedRow'}, fieldId: 'locked'});

function draftFixture() {
  const topicByKey = (inputId, fieldId) => ({
    from: {field: 'field.topic.rows'}, key: {topicId: {input: inputId}}, fieldId,
  });
  const replyByKey = (inputId, fieldId) => ({
    from: {field: 'field.reply.rows'}, key: {replyId: {input: inputId}}, fieldId,
  });
  return {
    schema: 'aisep-rdl-space-draft/1', title: TITLE,
    summary: 'Members create topics; moderators lock them; locked topics refuse replies.',
    inputText: INPUT,
    clauses: splitInputClauses(INPUT).map(entry => ({text: entry.text, kind: 'behavior', targetStage: 'behavior'})),
    sources: [{id: 'source.user.1', kind: 'user_stated', text: INPUT}],
    entities: [
      {id: 'entity.topic', name: 'Topic', fields: [{id: 'field.topic.rows', name: 'Topics', type: 'list', default: [],
        element: {fields: [{id: 'topicId', type: 'text'}, {id: 'title', type: 'text'}, {id: 'body', type: 'text'},
          {id: 'authorName', type: 'text'}, {id: 'locked', type: 'bool'}]}}]},
      {id: 'entity.reply', name: 'Reply', fields: [{id: 'field.reply.rows', name: 'Replies', type: 'list', default: [],
        element: {fields: [{id: 'replyId', type: 'text'}, {id: 'topicId', type: 'text'}, {id: 'body', type: 'text'},
          {id: 'authorName', type: 'text'}, {id: 'hidden', type: 'bool'}]}}]},
    ],
    roles: [{id: 'role.member', name: 'Member'}, {id: 'role.moderator', name: 'Moderator'}],
    actions: [
      {id: 'action.topic.create', name: 'Create topic', entityId: 'entity.topic', allowedRoles: ['role.member', 'role.moderator'],
        inputFields: [{id: 'create.topicId', type: 'text'}, {id: 'create.title', type: 'text'}, {id: 'create.body', type: 'text'}, {id: 'create.authorName', type: 'text'}],
        guard: {not: {hasKey: {from: {field: 'field.topic.rows'}, key: {topicId: {input: 'create.topicId'}}}}},
        effects: [{fieldId: 'field.topic.rows', expr: {appendRecord: {topicId: {input: 'create.topicId'}, title: {input: 'create.title'},
          body: {input: 'create.body'}, authorName: {input: 'create.authorName'}, locked: {literal: {type: 'bool', value: false}}}}}]},
      {id: 'action.reply.post', name: 'Post reply', entityId: 'entity.reply', allowedRoles: ['role.member', 'role.moderator'],
        inputFields: [{id: 'reply.post.replyId', type: 'text'}, {id: 'reply.post.topicId', type: 'text'}, {id: 'reply.post.body', type: 'text'}, {id: 'reply.post.authorName', type: 'text'}],
        guard: {and: [
          {hasKey: {from: {field: 'field.topic.rows'}, key: {topicId: {input: 'reply.post.topicId'}}}},
          {compare: ['eq', {readByKey: topicByKey('reply.post.topicId', 'locked')}, {literal: {type: 'bool', value: false}}]},
        ]},
        effects: [{fieldId: 'field.reply.rows', expr: {appendRecord: {replyId: {input: 'reply.post.replyId'}, topicId: {input: 'reply.post.topicId'},
          body: {input: 'reply.post.body'}, authorName: {input: 'reply.post.authorName'}, hidden: {literal: {type: 'bool', value: false}}}}}]},
      {id: 'action.topic.lock', name: 'Lock topic', entityId: 'entity.topic', allowedRoles: ['role.moderator'],
        inputFields: [{id: 'lock.topicId', type: 'text'}],
        guard: {if: [
          {hasKey: {from: {field: 'field.topic.rows'}, key: {topicId: {input: 'lock.topicId'}}}},
          {compare: ['eq', {readByKey: topicByKey('lock.topicId', 'locked')}, {literal: {type: 'bool', value: false}}]},
          {literal: {type: 'bool', value: false}},
        ]},
        effects: [{fieldId: 'field.topic.rows', expr: {updateByKey: {
          from: {field: 'field.topic.rows'}, key: {topicId: {input: 'lock.topicId'}}, fields: {locked: {literal: {type: 'bool', value: true}}}}}}]},
    ],
    holes: [],
    queries: [
      {id: 'query.topic.list', name: 'List topics', sourceFieldId: 'field.topic.rows',
        allowedRoles: ['role.member', 'role.moderator'], orderByFieldId: 'topicId'},
      {id: 'query.reply.visible', name: 'Visible replies', sourceFieldId: 'field.reply.rows',
        allowedRoles: ['role.member', 'role.moderator'], orderByFieldId: 'replyId',
        filters: [{fieldId: 'topicId', inputFieldId: 'query.reply.topicId'}, {fieldId: 'hidden', equals: false}]},
    ],
    trajectory: {id: 'trajectory.v2', name: 'Lock and reply', steps: [
      {id: 'step.lock', actionId: 'action.topic.lock', input: {'lock.topicId': 't-1'}},
    ]},
  };
}

function profileFixture() {
  const files = ['package.json', 'README.md', 'server.mjs', 'manage.mjs', 'lib/auth.mjs', 'lib/db.mjs', 'lib/http.mjs',
    'lib/repository.mjs', 'lib/validation.mjs', 'public/index.html', 'public/app.js', 'public/auth.js', 'public/styles.css',
    'migrations/001-schema.sql', 'migrations/000-auth.sql'];
  const migrations = [
    {id: 'auth', path: 'migrations/000-auth.sql', sql: 'CREATE TABLE aisep_auth_users (user_id TEXT PRIMARY KEY) STRICT;\nCREATE TABLE aisep_auth_sessions (token_hash TEXT PRIMARY KEY) STRICT;'},
    {id: 'schema', path: 'migrations/001-schema.sql', sql: 'CREATE TABLE entity_topic (row_id INTEGER PRIMARY KEY, field_topic_rows TEXT NOT NULL) STRICT;\nCREATE TABLE entity_reply (row_id INTEGER PRIMARY KEY, field_reply_rows TEXT NOT NULL) STRICT;'},
  ];
  return {
    schema: 'aisep-generated-web-sqlite/3', profileHash: 'a'.repeat(64),
    source: {title: TITLE, releaseHash: 'b'.repeat(64), baselineId: 'baseline.test', specHash: 'c'.repeat(64), workingHash: 'd'.repeat(64)},
    contract: {schema: 'aisep-application-profile-source/3', profile: 'aisep-generated-web-sqlite/3',
      package: {root: 'application', files},
      http: {healthPath: '/health', operations: [
        {operationId: 'action.topic.create', method: 'POST', path: '/api/commands/action-topic-create', requestSchema: {type: 'object', properties: {}}, responseSchema: {type: 'object', properties: {ok: {const: true}}}},
        {operationId: 'action.reply.post', method: 'POST', path: '/api/commands/action-reply-post', requestSchema: {type: 'object', properties: {}}, responseSchema: {type: 'object', properties: {ok: {const: true}}}},
        {operationId: 'action.topic.lock', method: 'POST', path: '/api/commands/action-topic-lock', requestSchema: {type: 'object', properties: {'lock.topicId': {type: 'string'}}}, responseSchema: {type: 'object', properties: {ok: {const: true}}}},
        {operationId: 'query.topic.list', method: 'GET', path: '/api/queries/query-topic-list', requestSchema: {type: 'object', properties: {}}, responseSchema: {type: 'object', properties: {rows: {type: 'array'}}}},
        {operationId: 'query.reply.visible', method: 'GET', path: '/api/queries/query-reply-visible', requestSchema: {type: 'object', properties: {'query.reply.topicId': {type: 'string'}}}, responseSchema: {type: 'object', properties: {rows: {type: 'array'}}}},
      ], publicWeb: {path: '/', statusCode: 200, contentType: 'text/html; charset=utf-8', bodyIncludes: TITLE}},
      screens: [], database: {engine: 'sqlite', file: 'application.sqlite', schemaSql: migrations.map(migration => migration.sql).join('\n'), migrations},
      launch: {runtime: 'node', entryPoint: 'server.mjs', managementEntryPoint: 'manage.mjs', protocol: 'aisep-generated-application-process/1'},
      libraries: [], verification: {suites: [{id: 'application.web-sqlite-engineering-v3', sha256: 'e'.repeat(64)}]},
      native: {internalOperations: [], internalPresentationBindingIds: []}, ioBindings: [], dependencies: []},
  };
}

function stagedV2Service(t) {
  const compiled = compileDraft(draftFixture(), {now: '2026-12-13T00:00:00.000Z'});
  assert.ok(compiled.space, JSON.stringify(compiled.diagnostics.slice(0, 4)));
  const space = compiled.space;
  const scaffold = buildApplicationScaffold({
    profile: profileFixture(),
    specification: {schema: 'aisep-rdl-specification/1', model: space.base.model,
      queryModule: {schema: 'aisep-query-module/1', id: `${space.id}.q`, imports: {modelId: space.base.model.id, schema: 'aisep-requirements-model/2'},
        queries: space.base.model.queries ?? []}},
    developmentInput: {schema: 'aisep-requirements-development-input/1',
      packageIdentity: {packageSchema: 'aisep-space-requirements-release/2', specHash: 'f'.repeat(64), baselineId: 'baseline.test'}, contractBindings: []},
  });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-v2-legacy-'));
  const workspace = path.join(root, 'workspace');
  fs.mkdirSync(workspace, {recursive: true});
  seedApplicationScaffold({workspaceDir: workspace, scaffold, applicationPaths: scaffold.packagePaths,
    seedFile: (dir, relative, bytes) => {
      const target = path.join(dir, ...relative.split('/'));
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, bytes);
    }, isAllowed: isAdmittedHarnessPath});
  t.after(() => { try { fs.rmSync(root, {recursive: true, force: true}); } catch { /* locks */ } });
  return path.join(workspace, 'rdl', 'generated', 'business-service.mjs');
}

test('a V1 row without the new column reads its declared default and locks normally', async t => {
  const serviceFile = stagedV2Service(t);
  const service = await import(pathToFileURL(serviceFile).href);
  // Exactly the V1 stored shape: no `locked` key at all.
  const world = {
    'field.topic.rows': [
      {topicId: 't-1', title: 'Alpha', body: 'First', authorName: 'Mod'},
      {topicId: 't-2', title: 'Beta', body: 'Second', authorName: 'Alice'},
    ],
    'field.reply.rows': [
      {replyId: 'r-1', topicId: 't-1', body: 'Hidden', authorName: 'Mod', hidden: true},
      {replyId: 'r-2', topicId: 't-1', body: 'Visible', authorName: 'Bob', hidden: false},
    ],
  };
  const member = {actorRoles: ['role.member'], actorId: null};
  const moderator = {actorRoles: ['role.moderator'], actorId: null};

  const listed = service.runQuery('query.topic.list', {world, input: {}, ...member});
  assert.equal(listed.status, 'allowed');
  assert.deepEqual(listed.rows.map(row => [row.topicId, row.locked]), [['t-1', false], ['t-2', false]],
    'legacy topics must read as locked = false');

  // An old, unlocked topic still accepts a reply for both roles.
  const replied = service.runCommand('action.reply.post',
    {world, input: {'reply.post.replyId': 'r-3', 'reply.post.topicId': 't-1', 'reply.post.body': 'Third', 'reply.post.authorName': 'Bob'}, ...member});
  assert.equal(replied.status, 'allowed');
  assert.equal(replied.state['field.reply.rows'].length, 3);

  // A member may not lock.
  const memberLock = service.runCommand('action.topic.lock', {world, input: {'lock.topicId': 't-1'}, ...member});
  assert.equal(memberLock.status, 'denied');
  assert.deepEqual(memberLock.reasonCodes, ['ROLE_DENIED']);

  // The moderator locks the legacy topic; only the lock flag changes.
  const locked = service.runCommand('action.topic.lock', {world, input: {'lock.topicId': 't-1'}, ...moderator});
  assert.equal(locked.status, 'allowed');
  const topics = locked.state['field.topic.rows'];
  assert.deepEqual(topics.map(row => [row.topicId, row.locked]), [['t-1', true], ['t-2', false]]);
  assert.deepEqual({...topics[0], locked: false}, {...world['field.topic.rows'][0], locked: false},
    'locking preserves every other stored field');
  assert.deepEqual(locked.state['field.reply.rows'], world['field.reply.rows'], 'replies are untouched');

  // Locked topics refuse replies for every role.
  for (const principal of [member, moderator]) {
    const refused = service.runCommand('action.reply.post',
      {world: locked.state, input: {'reply.post.replyId': 'r-4', 'reply.post.topicId': 't-1', 'reply.post.body': 'Late', 'reply.post.authorName': 'Bob'}, ...principal});
    assert.equal(refused.status, 'denied', 'a locked topic must refuse ' + principal.actorRoles.join(','));
    assert.deepEqual(refused.reasonCodes, ['GUARD_DENIED']);
    assert.deepEqual(refused.state, locked.state, 'a refused reply writes nothing');
  }

  // An unlocked topic keeps accepting replies, and re-locking is refused.
  const stillOpen = service.runCommand('action.reply.post',
    {world: locked.state, input: {'reply.post.replyId': 'r-t2', 'reply.post.topicId': 't-2', 'reply.post.body': 'Open', 'reply.post.authorName': 'Bob'}, ...member});
  assert.equal(stillOpen.status, 'allowed');
  const relock = service.runCommand('action.topic.lock', {world: locked.state, input: {'lock.topicId': 't-1'}, ...moderator});
  assert.equal(relock.status, 'denied');
  const unknown = service.runCommand('action.topic.lock', {world: locked.state, input: {'lock.topicId': 't-missing'}, ...moderator});
  assert.equal(unknown.status, 'denied');
  assert.deepEqual(unknown.reasonCodes, ['GUARD_DENIED']);
});

test('a V2-created topic starts unlocked', async t => {
  const serviceFile = stagedV2Service(t);
  const service = await import(pathToFileURL(serviceFile).href);
  const created = service.runCommand('action.topic.create', {
    world: {'field.topic.rows': [], 'field.reply.rows': []},
    input: {'create.topicId': 't-3', 'create.title': 'New', 'create.body': 'Body', 'create.authorName': 'Alice'},
    actorRoles: ['role.member'], actorId: null,
  });
  assert.equal(created.status, 'allowed');
  assert.equal(created.state['field.topic.rows'][0].locked, false);
});

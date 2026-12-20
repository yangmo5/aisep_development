// Cut 3B final: the monitored set is exact (never a whole-tree walk), and the seeded
// self-check must exit 0 on Windows without leaking a database handle.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';

import {monitoredFiles, fileStatEntry} from '../server/engine2/application-delivery-evidence.mjs';
import {buildApplicationScaffold, seedApplicationScaffold} from '../server/harness/application-scaffold-seeder.mjs';
import {isAdmittedHarnessPath} from '../server/harness/task-package.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {splitInputClauses} from '../server/requirements/space/drafting/draft-schema.mjs';

const TITLE = 'Graduation self-check';
const INPUT = 'Members create topics with a unique topicId; members list topics ordered by topicId.';

function scaffoldFixture() {
  const draft = {
    schema: 'aisep-rdl-space-draft/1', title: TITLE, summary: 'Members create topics.', inputText: INPUT,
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

test('monitoredFiles lists exact declared files and never walks a library root', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-monitor-'));
  try {
    const packageDir = path.join(root, 'application');
    const libraryRoot = path.join(root, 'library');
    const checkerRoot = path.join(root, 'checker');
    fs.mkdirSync(packageDir, {recursive: true});
    fs.mkdirSync(path.join(libraryRoot, 'node_modules', 'busy'), {recursive: true});
    fs.mkdirSync(checkerRoot, {recursive: true});
    fs.writeFileSync(path.join(packageDir, 'server.mjs'), 'export {};\n');
    fs.writeFileSync(path.join(libraryRoot, 'lib-a.mjs'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(libraryRoot, 'node_modules', 'busy', 'index.js'), 'x\n');
    fs.writeFileSync(path.join(checkerRoot, 'checker.mjs'), 'export {};\n');
    const binding = {
      libraries: {files: [{path: 'lib-a.mjs'}]},
      checker: {validationClosure: {files: [{path: 'checker.mjs'}]}},
      suites: [{id: 'suite-1', files: [{path: 'checker.mjs'}]}],
    };
    const files = monitoredFiles({packageDirectory: packageDir, libraryRoot, projectDir: null,
      verifierRegistry: {suites: [{id: 'suite-1', root: checkerRoot}]}}, binding);
    const relative = files.map(file => path.relative(root, file).split(path.sep).join('/'));
    assert.ok(relative.includes('library/lib-a.mjs'), 'a declared library file is monitored');
    assert.ok(relative.some(entry => entry.startsWith('checker/')), 'checker files are monitored');
    assert.equal(relative.some(entry => entry.includes('node_modules')), false, 'an unrelated tree is never walked');
    // A stable file has a fingerprint, an absent one does not.
    assert.match(fileStatEntry(files[0]) ?? '', /\|/u);
    assert.equal(fileStatEntry(path.join(root, 'missing.mjs')), null);
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test('the seeded self-check exits 0 on Windows without leaking a database handle', t => {
  const scaffold = scaffoldFixture();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-self-check-run-'));
  t.after(() => { try { fs.rmSync(root, {recursive: true, force: true}); } catch { /* transient lock */ } });
  const workspace = path.join(root, 'workspace');
  fs.mkdirSync(workspace, {recursive: true});
  seedApplicationScaffold({workspaceDir: workspace, scaffold, applicationPaths: scaffold.packagePaths,
    seedFile: (dir, relative, bytes) => {
      const target = path.join(dir, ...relative.split('/'));
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, bytes);
    }, isAllowed: isAdmittedHarnessPath});
  // The model-owned validation module and public shell the self-check imports.
  fs.writeFileSync(path.join(workspace, 'application/lib/validation.mjs'), [
    'export function validateOperationInput(operationId, rawInput) {',
    "  if (operationId === 'action.topic.create' && !rawInput['create.title']) {",
    "    return {ok: false, code: 'TITLE_REQUIRED', message: 'A title is required.'};",
    '  }',
    '  return rawInput;',
    '}',
  ].join('\n'));
  fs.writeFileSync(path.join(workspace, 'application/public/index.html'), '<!doctype html><title>' + TITLE + '</title>\n');
  fs.writeFileSync(path.join(workspace, 'application/public/app.js'), "import './auth.js';\n");
  const output = execFileSync(process.execPath, [path.join(workspace, 'tests', 'run-checks.mjs')],
    {cwd: workspace, encoding: 'utf8', timeout: 120000});
  assert.match(output, /PASS \d+ baseline checks/u, output);
  assert.equal(/not ok|EPERM/u.test(output), false, output);
});

// Deterministic application scaffold: derivation, V1→V2 safety, write-boundary admission
// and a real subprocess run of the seeded infrastructure.
//
// The scaffold is the P1 half of the A2 cost reduction: SQLite access, scrypt sessions
// with CSRF, the process/management protocol, the offline preview shell and the
// generated-contract skeleton are derived from the adopted contract instead of being
// authored by the model. These tests prove it is byte-deterministic, never overwrites an
// existing workspace file, stays inside the harness write boundary, and actually runs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {spawn, execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';

import {
  APPLICATION_SCAFFOLD_SCHEMA,
  MODEL_AUTHORED_FILES,
  buildApplicationScaffold,
  isAdmittedScaffoldPath,
  scaffoldDigest,
  seedApplicationScaffold,
} from '../server/harness/application-scaffold-seeder.mjs';
import {isAdmittedHarnessPath} from '../server/harness/task-package.mjs';

const exec = promisify(execFile);

const MIGRATIONS = [
  {id: 'aisep-auth', path: 'migrations/000-auth.sql', sql: 'CREATE TABLE aisep_auth_users (user_id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, password_salt TEXT NOT NULL, role_ids_json TEXT NOT NULL CHECK (json_valid(role_ids_json)), disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0,1))) STRICT;\nCREATE TABLE aisep_auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES aisep_auth_users(user_id), csrf_hash TEXT NOT NULL, expires_at INTEGER NOT NULL) STRICT;'},
  {id: 'app-schema', path: 'migrations/001-schema.sql', sql: 'CREATE TABLE entity_ticket (row_id INTEGER PRIMARY KEY, field_ticket_rows TEXT NOT NULL CHECK (json_valid(field_ticket_rows) AND json_type(field_ticket_rows) = \'array\')) STRICT;\nCREATE TABLE entity_note (row_id INTEGER PRIMARY KEY, field_note_rows TEXT NOT NULL CHECK (json_valid(field_note_rows) AND json_type(field_note_rows) = \'array\')) STRICT;'},
];
const TITLE = 'Support ticket desk with notes';

function profileFixture() {
  return {
    schema: 'aisep-generated-web-sqlite/3',
    profileHash: 'a'.repeat(64),
    source: {title: TITLE, releaseHash: 'b'.repeat(64), baselineId: 'baseline.requirements.test', specHash: 'c'.repeat(64), workingHash: 'd'.repeat(64)},
    contract: {
      schema: 'aisep-application-profile-source/3',
      profile: 'aisep-generated-web-sqlite/3',
      package: {root: 'application', files: [
        'package.json', 'README.md', 'server.mjs', 'manage.mjs',
        'lib/auth.mjs', 'lib/db.mjs', 'lib/http.mjs', 'lib/repository.mjs', 'lib/validation.mjs',
        'public/index.html', 'public/app.js', 'public/auth.js', 'public/styles.css',
        'migrations/001-schema.sql', 'migrations/000-auth.sql',
      ]},
      http: {
        healthPath: '/health',
        operations: [
          {operationId: 'action.ticket.create', method: 'POST', path: '/api/commands/action-ticket-create',
            requestSchema: {type: 'object', properties: {'create.ticketId': {type: 'string'}, 'create.title': {type: 'string'}}, required: ['create.ticketId', 'create.title'], additionalProperties: false},
            responseSchema: {type: 'object', properties: {ok: {const: true}, row: {type: ['object', 'null']}}, required: ['ok', 'row'], additionalProperties: false}},
          {operationId: 'action.note.create', method: 'POST', path: '/api/commands/action-note-create',
            requestSchema: {type: 'object', properties: {'create.noteId': {type: 'string'}, 'create.ticketId': {type: 'string'}}, required: ['create.noteId', 'create.ticketId'], additionalProperties: false},
            responseSchema: {type: 'object', properties: {ok: {const: true}, row: {type: ['object', 'null']}}, required: ['ok', 'row'], additionalProperties: false}},
          {operationId: 'query.ticket.list', method: 'GET', path: '/api/queries/query-ticket-list',
            requestSchema: {type: 'object', properties: {}, required: [], additionalProperties: false},
            responseSchema: {type: 'object', properties: {rows: {type: 'array'}}, required: ['rows'], additionalProperties: false}},
          {operationId: 'query.note.visible', method: 'GET', path: '/api/queries/query-note-visible',
            requestSchema: {type: 'object', properties: {'query.note.ticketId': {type: 'string'}}, required: ['query.note.ticketId'], additionalProperties: false},
            responseSchema: {type: 'object', properties: {rows: {type: 'array'}}, required: ['rows'], additionalProperties: false}},
        ],
        publicWeb: {path: '/', statusCode: 200, contentType: 'text/html; charset=utf-8', bodyIncludes: TITLE},
        transportRoutes: [],
      },
      screens: [{id: 'screen.entity.entity-ticket', title: 'Tickets', responsibility: 'List tickets.', presentationBindingIds: ['bind.direct.action.ticket.create']}],
      database: {engine: 'sqlite', file: 'application.sqlite', schemaSql: MIGRATIONS.map(migration => migration.sql).join('\n'), migrations: MIGRATIONS},
      launch: {runtime: 'node', entryPoint: 'server.mjs', managementEntryPoint: 'manage.mjs', protocol: 'aisep-generated-application-process/1'},
      libraries: [],
      verification: {suites: [{id: 'application.web-sqlite-engineering-v3', sha256: 'e'.repeat(64)}]},
      native: {internalOperations: [], internalPresentationBindingIds: []},
      ioBindings: [],
      dependencies: [],
    },
  };
}

function specificationFixture() {
  return {
    model: {
      id: 'model.test', schema: 'aisep-requirements-model/2', title: TITLE,
      goals: [{id: 'goal.main', text: `Support agents record tickets and notes for ${TITLE}.`}],
      roles: [{id: 'role.member', name: 'Member'}, {id: 'role.moderator', name: 'Moderator'}],
      entities: [
        {id: 'entity.ticket', name: 'Ticket', fields: [{id: 'field.ticket.rows', name: 'Ticket records', valueType: {kind: 'list', elementType: {kind: 'record', fields: [{id: 'ticketId', valueType: {kind: 'text'}}]}}}]},
        {id: 'entity.note', name: 'Note', fields: [{id: 'field.note.rows', name: 'Note records', valueType: {kind: 'list', elementType: {kind: 'record', fields: [{id: 'noteId', valueType: {kind: 'text'}}, {id: 'ticketId', valueType: {kind: 'text'}}, {id: 'hidden', valueType: {kind: 'bool'}}]}}}]},
      ],
      actions: [
        {id: 'action.ticket.create', name: 'Create ticket', entityId: 'entity.ticket', allowedRoles: ['role.member'], inputFields: [{id: 'create.ticketId', valueType: {kind: 'text'}}, {id: 'create.title', valueType: {kind: 'text'}}]},
        {id: 'action.note.create', name: 'Create note', entityId: 'entity.note', allowedRoles: ['role.member', 'role.moderator'], inputFields: [{id: 'create.noteId', valueType: {kind: 'text'}}, {id: 'create.ticketId', valueType: {kind: 'text'}}]},
      ],
    },
    queryModule: {schema: 'aisep-query-module/1', queries: [
      {id: 'query.ticket.list', name: 'All tickets', inputFields: [], allowedRoles: ['role.member'], predicate: {op: 'literal', valueType: {kind: 'bool'}, value: true}, orderBy: [{fieldId: 'ticketId', direction: 'asc'}]},
      {id: 'query.note.visible', name: 'Visible notes for one ticket', inputFields: [{id: 'query.note.ticketId', valueType: {kind: 'text'}}], allowedRoles: ['role.member'],
        predicate: {op: 'all', args: [{op: 'compare', operator: 'eq', left: {op: 'get', record: {op: 'variable', name: 'row'}, fieldId: 'hidden'}, right: {op: 'literal', valueType: {kind: 'bool'}, value: false}},
          {op: 'compare', operator: 'eq', left: {op: 'get', record: {op: 'variable', name: 'row'}, fieldId: 'ticketId'}, right: {op: 'field', id: 'query.note.ticketId'}}]},
        orderBy: [{fieldId: 'noteId', direction: 'asc'}]},
    ]},
    scenarios: [], presentationBindings: [],
  };
}

function developmentInputFixture() {
  return {
    schema: 'aisep-requirements-development-input/1',
    packageIdentity: {packageSchema: 'aisep-space-requirements-release/2', specHash: 'f'.repeat(64), baselineId: 'baseline.requirements.test'},
    contractBindings: [
      {id: 'contract.action.action.ticket.create', kind: 'action', requirementObjectId: 'action.ticket.create', objectHash: '1'.repeat(64),
        artifactPath: 'rdl/generated/business-service.mjs', entryPoint: 'command:action.ticket.create', checkIds: ['command:action.ticket.create'],
        contract: {name: 'Create ticket'}, specHash: 'f'.repeat(64), bindingHash: '2'.repeat(64)},
      {id: 'contract.query.query.note.visible', kind: 'query', requirementObjectId: 'query.note.visible', objectHash: '3'.repeat(64),
        artifactPath: 'rdl/generated/business-service.mjs', entryPoint: 'query:query.note.visible', checkIds: ['query:query.note.visible'],
        contract: {name: 'Visible notes'}, specHash: 'f'.repeat(64), bindingHash: '4'.repeat(64)},
    ],
    applicationProfile: null,
  };
}

function scaffoldFixture() {
  const profile = profileFixture();
  const specification = specificationFixture();
  const developmentInput = developmentInputFixture();
  return {profile, specification, developmentInput,
    scaffold: buildApplicationScaffold({profile, specification, developmentInput})};
}

function stagingWriter(root) {
  return (workspaceDir, relative, bytes) => {
    assert.equal(path.resolve(workspaceDir), path.resolve(root), 'the seeder must use the injected workspace root');
    const target = path.join(root, ...relative.split('/'));
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.writeFileSync(target, bytes);
  };
}

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-scaffold-'));
  return {root, workspace: path.join(root, 'workspace'), data: path.join(root, 'data'), cleanup: () => fs.rmSync(root, {recursive: true, force: true})};
}

test('the scaffold derives the deterministic infrastructure and keeps the model surface at three files', () => {
  const {scaffold, profile, developmentInput} = scaffoldFixture();
  assert.equal(scaffold.schema, APPLICATION_SCAFFOLD_SCHEMA);
  assert.equal(scaffold.title, TITLE);

  const byPath = new Map(scaffold.files.map(file => [file.path, file]));
  for (const required of [
    'application/package.json', 'application/README.md', 'application/server.mjs', 'application/manage.mjs',
    'application/lib/db.mjs', 'application/lib/auth.mjs', 'application/public/auth.js', 'application/public/styles.css',
    'application/migrations/000-auth.sql', 'application/migrations/001-schema.sql',
    'index.html', 'app.js', 'styles.css', 'design.md', 'package.json', 'assets/favicon.svg',
  ]) assert.ok(byPath.has(required), `the scaffold must seed ${required}`);

  // Migrations are the contract's exact SQL bytes: no BOM, no added newline, no rewrite.
  for (const migration of profile.contract.database.migrations) {
    const file = byPath.get(`application/${migration.path}`);
    assert.ok(file, `migration ${migration.path} is seeded`);
    assert.equal(file.bytes.toString('utf8'), migration.sql, 'migration bytes must equal the contract SQL');
    assert.equal(file.bytes.toString('utf8').includes('\r'), false, 'migration bytes stay LF-only');
  }

  // The model writes only the business surface.
  assert.deepEqual([...MODEL_AUTHORED_FILES].sort(), [
    'application/lib/validation.mjs', 'application/public/app.js', 'application/public/index.html',
  ].sort());
  assert.equal(scaffold.modelFiles.length, 3);
  // The derived backend is now part of the sealed surface.
  assert.ok(byPath.has('application/lib/repository.mjs'), 'the repository is seeded');
  assert.ok(byPath.has('application/lib/http.mjs'), 'the HTTP router is seeded');
  // Route A: the semantic RDL service and the final contract are seeded, not authored.
  assert.ok(byPath.has('rdl/generated/business-service.mjs'), 'the semantic RDL service is seeded');
  assert.ok(scaffold.generatedContract.bytes.length > 0);
  for (const path of scaffold.modelFiles) assert.equal(byPath.has(path), false, `${path} must remain model-authored`);

  // Package files stay inside the profile's declared immutable set.
  for (const file of scaffold.files.filter(entry => entry.path.startsWith('application/'))) {
    assert.ok(scaffold.packagePaths.includes(file.path), `${file.path} must be a declared package file`);
  }

  // The contract skeleton carries every binding (with bindingId) and the sealed digests.
  const contract = JSON.parse(scaffold.generatedContract.bytes.toString('utf8'));
  assert.equal(contract.schema, 'aisep-rdl-generated-contract/1');
  assert.deepEqual(contract.packageIdentity, developmentInput.packageIdentity);
  assert.equal(contract.bindings.length, developmentInput.contractBindings.length);
  for (const [index, binding] of developmentInput.contractBindings.entries()) {
    assert.equal(contract.bindings[index].bindingId, binding.id);
    assert.equal(contract.bindings[index].bindingHash, binding.bindingHash, 'binding fields are copied verbatim');
  }
  assert.deepEqual(contract.unimplemented, []);
  assert.ok(contract.files.length >= 16);
  for (const entry of contract.files) {
    const file = byPath.get(entry.path);
    assert.ok(file, `contract file ${entry.path} is a seeded file`);
    assert.equal(entry.bytes, file.bytes.length);
  }

  // The focused brief is compact and points at the seeded surface.
  const briefBytes = Buffer.byteLength(scaffold.brief, 'utf8');
  assert.ok(briefBytes >= 2 * 1024, 'brief is at least ~2 KB (got ' + briefBytes + ')');
  assert.ok(briefBytes <= 8 * 1024, 'brief stays under the 8 KB target (got ' + briefBytes + ')');
  assert.match(scaffold.brief, /The platform already wrote, verified and hash-pinned/u);
  assert.match(scaffold.brief, /validateOperationInput\(operationId, rawInput\)/u);
  assert.match(scaffold.brief, /Write these 3 files/u);
  for (const seed of ['application/lib/db.mjs', 'application/lib/auth.mjs', 'application/server.mjs']) {
    assert.ok(scaffold.brief.includes(seed), `brief lists ${seed}`);
  }

  // No generator branding and no shipped credentials anywhere in the seeded bytes.
  // `aisep_auth_*` is a contract-owned table name, so branding is matched case-sensitively.
  for (const file of scaffold.files) {
    const body = file.bytes.toString('utf8');
    assert.equal(/AISEP|Powered by/u.test(body), false, `${file.path} must not carry generator branding`);
    assert.equal(/password\s*[:=]\s*['"][^'"]{6,}['"]/iu.test(body), false, `${file.path} must not ship a literal password`);
  }
  // The seeded auth module declares the CSRF header the acceptance adapter discovers.
  const auth = byPath.get('application/lib/auth.mjs').bytes.toString('utf8');
  assert.match(auth, /CSRF_HEADER = 'x-csrf-token'/u);
  assert.match(auth, /scrypt/u);
  assert.match(byPath.get('application/lib/db.mjs').bytes.toString('utf8'), /entity_ticket/u, 'collection tables come from the migrations');
});

test('the scaffold is byte-deterministic and its digest is stable', () => {
  const first = scaffoldFixture().scaffold;
  const second = scaffoldFixture().scaffold;
  assert.equal(scaffoldDigest(first), scaffoldDigest(second));
  assert.deepEqual(first.files.map(file => file.path), second.files.map(file => file.path));
});

test('seeding refreshes platform-derived files and preserves model-authored files', () => {
  const {scaffold, profile} = scaffoldFixture();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-scaffold-refresh-'));
  try {
    const workspace = path.join(root, 'workspace');
    fs.mkdirSync(workspace, {recursive: true});
    // A previous version left both a stale derived file and a model file behind.
    const derived = 'rdl/generated/business-service.mjs';
    const modelFile = 'application/lib/validation.mjs';
    const stale = Buffer.from('// stale v1 derived service\n');
    const modelBytes = Buffer.from('// model-authored repository from v1\n');
    fs.mkdirSync(path.dirname(path.join(workspace, ...derived.split('/'))), {recursive: true});
    fs.writeFileSync(path.join(workspace, ...derived.split('/')), stale);
    fs.mkdirSync(path.dirname(path.join(workspace, ...modelFile.split('/'))), {recursive: true});
    fs.writeFileSync(path.join(workspace, ...modelFile.split('/')), modelBytes);
    const baseManifest = [{path: derived, sha256: 'a'.repeat(64), bytes: stale.length},
      {path: modelFile, sha256: 'b'.repeat(64), bytes: modelBytes.length}];
    const result = seedApplicationScaffold({workspaceDir: workspace, scaffold, baseManifest,
      applicationPaths: scaffold.packagePaths, seedFile: (dir, relative, bytes) => {
        const target = path.join(dir, ...relative.split('/'));
        fs.mkdirSync(path.dirname(target), {recursive: true});
        fs.writeFileSync(target, bytes);
      }, isAllowed: isAdmittedHarnessPath});
    const expected = scaffold.files.find(entry => entry.path === derived).bytes;
    assert.equal(fs.readFileSync(path.join(workspace, ...derived.split('/'))).equals(expected), true,
      'a stale platform-derived file must be refreshed to the new bytes');
    assert.ok(result.refreshed.includes(derived));
    assert.equal(fs.readFileSync(path.join(workspace, ...modelFile.split('/'))).equals(modelBytes), true,
      'a model-authored file must never be overwritten');
    assert.ok(result.skipped.includes(modelFile));
    assert.deepEqual(result.priorModelFiles, [modelFile]);
    // A second identical pass is a no-op: the refreshed bytes now match.
    const again = seedApplicationScaffold({workspaceDir: workspace, scaffold, baseManifest: [],
      applicationPaths: scaffold.packagePaths, seedFile: (dir, relative, bytes) => {
        const target = path.join(dir, ...relative.split('/'));
        fs.mkdirSync(path.dirname(target), {recursive: true});
        fs.writeFileSync(target, bytes);
      }, isAllowed: isAdmittedHarnessPath});
    assert.deepEqual(again.refreshed, []);
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test('every seeded path passes the exact predicate collectHarnessChanges uses for created files', () => {
  const {scaffold} = scaffoldFixture();
  const applicationPaths = scaffold.packagePaths;
  const seeded = [...scaffold.files.map(file => file.path), scaffold.generatedContract.path];
  for (const relative of seeded) {
    assert.equal(isAdmittedHarnessPath(relative, applicationPaths), true,
      `collectHarnessChanges must admit the seeded path ${relative}`);
    assert.equal(isAdmittedScaffoldPath(relative, applicationPaths), true);
  }
  for (const refused of ['inputs/brief.md', 'instructions/se-ui/SKILL.md', 'PLAN.md', 'home/config.json',
    'application/lib/not-declared.mjs', 'application/server.mjs.bak']) {
    assert.equal(isAdmittedHarnessPath(refused, applicationPaths), false, `${refused} must stay outside the boundary`);
  }
});

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const {port} = server.address();
      server.close(() => resolve(port));
    });
  });
}

test('the seeded scaffold really runs: migrate, provision, backup, health, login+CSRF and logout', async () => {
  const {scaffold} = scaffoldFixture();
  const box = sandbox();
  const packageDir = path.join(box.workspace, 'application');
  try {
    fs.mkdirSync(box.workspace, {recursive: true});
    const result = seedApplicationScaffold({workspaceDir: box.workspace, scaffold,
      applicationPaths: scaffold.packagePaths, seedFile: stagingWriter(box.workspace), isAllowed: isAdmittedHarnessPath});
    assert.ok(result.seeded.length >= 16);

    // The two model-authored files the runtime needs for this test: a stub business HTTP
    // module and the public entry document.
    fs.writeFileSync(path.join(packageDir, 'lib/http.mjs'), [
      'export async function handleApiRequest(req, res, ctx) {',
      "  if (req.method === 'POST' && ctx.url.pathname === '/api/commands/action-ticket-create') {",
      '    if (!ctx.session || ctx.session.verifyCsrf(req.headers["x-csrf-token"]) !== true) {',
      "      ctx.sendJson(res, 403, {error: {code: 'CSRF_DENIED'}});",
      '      return true;',
      '    }',
      '    const body = await ctx.readJson(req);',
      '    ctx.sendJson(res, 200, {ok: true, row: body, actorId: ctx.principal.actorId, roles: ctx.principal.roles});',
      '    return true;',
      '  }',
      '  return false;',
      '}',
      '',
    ].join('\n'));
    fs.writeFileSync(path.join(packageDir, 'public/index.html'),
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Stub</title></head><body><h1>Stub</h1></body></html>\n');

    // Every seeded module must at least parse.
    for (const relative of ['server.mjs', 'manage.mjs', 'lib/db.mjs', 'lib/auth.mjs']) {
      await exec(process.execPath, ['--check', path.join(packageDir, relative)]);
    }

    const manage = (...args) => exec(process.execPath, [path.join(packageDir, 'manage.mjs'), ...args], {cwd: packageDir});
    fs.mkdirSync(box.data, {recursive: true});
    const migrate = JSON.parse((await manage('migrate', '--data-dir', box.data)).stdout);
    assert.equal(migrate.ok, true);

    // A fresh store carries no accounts: credentials are operator-provisioned only.
    const empty = JSON.parse((await manage('user', 'list', '--data-dir', box.data)).stdout);
    assert.deepEqual(empty.accounts, []);

    const member = JSON.parse((await manage('user', 'add', '--data-dir', box.data, '--username', 'alice',
      '--password', 'Member-secret-1', '--roles', 'role.member')).stdout);
    assert.deepEqual(member.account.roles, ['role.member']);
    const moderator = JSON.parse((await manage('user', 'add', '--data-dir', box.data, '--username', 'morgan',
      '--password', 'Moderator-secret-1', '--roles', 'role.moderator')).stdout);
    assert.deepEqual(moderator.account.roles, ['role.moderator']);
    const listed = JSON.parse((await manage('user', 'list', '--data-dir', box.data)).stdout);
    assert.deepEqual(listed.accounts.map(account => account.username), ['alice', 'morgan']);
    assert.notEqual(member.account.actorId, moderator.account.actorId, 'accounts are independent');

    // Duplicate and unknown-role provisioning fail with a nonzero exit.
    await assert.rejects(manage('user', 'add', '--data-dir', box.data, '--username', 'alice', '--password', 'x', '--roles', 'role.member'),
      error => error.code === 1);
    await assert.rejects(manage('user', 'add', '--data-dir', box.data, '--username', 'eve', '--password', 'x', '--roles', 'role.root'),
      error => error.code === 1);

    // Idempotent migrations and an external backup copy.
    assert.equal(JSON.parse((await manage('migrate', '--data-dir', box.data)).stdout).ok, true);
    const backupPath = path.join(box.root, 'backups', 'application-backup.sqlite');
    const backup = JSON.parse((await manage('backup', '--data-dir', box.data, '--output', backupPath)).stdout);
    assert.ok(fs.existsSync(backupPath));
    assert.equal(backup.bytes, fs.statSync(backupPath).size);
    await assert.rejects(manage('backup', '--data-dir', box.data, '--output', 'relative.sqlite'), error => error.code === 1);

    // The process protocol, static shell and auth boundary.
    const port = await freePort();
    const child = spawn(process.execPath, [path.join(packageDir, 'server.mjs'), '--host', '127.0.0.1',
      '--port', String(port), '--data-dir', box.data], {cwd: packageDir, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true});
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', bytes => { stdout += bytes.toString('utf8'); });
    child.stderr.on('data', bytes => { stderr += bytes.toString('utf8'); });
    const baseUrl = `http://127.0.0.1:${port}`;
    try {
      let readiness = null;
      for (let attempt = 0; attempt < 120 && !readiness; attempt += 1) {
        const line = stdout.split(/\r?\n/u).find(entry => entry.trim().startsWith('{'));
        if (line) { try { readiness = JSON.parse(line); } catch { /* partial */ } }
        if (!readiness) await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.ok(readiness, `the server must print its readiness line (stderr: ${stderr.slice(0, 400)})`);
      assert.equal(readiness.schema, 'aisep-generated-application-ready/1');
      assert.equal(readiness.port, port);

      const health = await fetch(`${baseUrl}/health`);
      assert.equal(health.status, 200);
      assert.deepEqual(await health.json(), {ok: true});

      const authConfig = await fetch(`${baseUrl}/auth/config`);
      assert.equal(authConfig.status, 200);
      assert.deepEqual(await authConfig.json(), {canRegister: false});
      const regDenied = await fetch(`${baseUrl}/auth/register`, {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({username: 'stranger', password: 'Secret-password-1'})});
      assert.equal(regDenied.status, 403);
      assert.equal((await regDenied.json()).error.code, 'REGISTRATION_DISABLED');

      const login = await fetch(`${baseUrl}/auth/login`, {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({username: 'alice', password: 'Member-secret-1'})});
      const setCookies = login.headers.getSetCookie();
      const loginBody = await login.json();
      assert.equal(login.status, 200);
      assert.ok(setCookies.some(cookie => cookie.startsWith(`aisep_session_${port}=`)), 'applications on different local ports keep independent sign-ins');
      assert.ok(setCookies.some(cookie => /HttpOnly/u.test(cookie) && /SameSite=Strict/u.test(cookie)), 'the cookie is HttpOnly and SameSite=Strict');
      assert.equal(typeof loginBody.csrfToken, 'string');
      assert.deepEqual(loginBody.principal.roles, ['role.member']);
      const cookie = setCookies.map(value => value.split(';')[0]).join('; ');

      const session = await fetch(`${baseUrl}/auth/session`, {headers: {Cookie: cookie}});
      const sessionBody = await session.json();
      assert.equal(sessionBody.principal.actorId, loginBody.principal.actorId);
      assert.deepEqual(sessionBody.principal.roles, ['role.member']);
      assert.equal(typeof sessionBody.csrfToken, 'string');

      // A mutation without a CSRF token is refused; with the session-rotated token it runs.
      const denied = await fetch(`${baseUrl}/api/commands/action-ticket-create`, {method: 'POST',
        headers: {'Content-Type': 'application/json', Cookie: cookie}, body: JSON.stringify({'create.ticketId': 't-1'})});
      assert.equal(denied.status, 403);
      assert.equal((await denied.json()).error.code, 'CSRF_DENIED');
      const allowed = await fetch(`${baseUrl}/api/commands/action-ticket-create`, {method: 'POST',
        headers: {'Content-Type': 'application/json', Cookie: cookie, 'x-csrf-token': sessionBody.csrfToken},
        body: JSON.stringify({'create.ticketId': 't-1'})});
      const allowedBody = await allowed.json();
      assert.equal(allowed.status, 200);
      assert.equal(allowedBody.ok, true);
      assert.equal(allowedBody.actorId, loginBody.principal.actorId, 'authority comes from the server session');
      assert.deepEqual(allowedBody.roles, ['role.member']);

      // The public shell is a real HTML document served at '/'.
      const shell = await fetch(`${baseUrl}/`);
      assert.ok(String(shell.headers.get('content-type')).startsWith('text/html'));
      const unknown = await fetch(`${baseUrl}/api/unknown`, {headers: {Cookie: cookie}});
      assert.equal(unknown.status, 404);

      const logout = await fetch(`${baseUrl}/auth/logout`, {method: 'POST',
        headers: {'Content-Type': 'application/json', Cookie: cookie, 'x-csrf-token': sessionBody.csrfToken}, body: '{}'});
      assert.equal(logout.status, 200);
      assert.deepEqual(await (await fetch(`${baseUrl}/auth/session`, {headers: {Cookie: cookie}})).json(),
        {principal: null, csrfToken: null}, 'logout invalidates the stored session');
    } finally {
      // Windows has no POSIX signals; either the handler runs (code 0) or the process is
      // terminated (signal). Both must end the process and release the port.
      child.kill('SIGTERM');
      await new Promise(resolve => child.once('close', resolve));
    }
    await new Promise(resolve => setTimeout(resolve, 100));
    await assert.rejects(fetch(`${baseUrl}/health`, {signal: AbortSignal.timeout(500)}), 'the port must be released');
  } finally {
    box.cleanup();
  }
});

test('desktop setup lets a local operator choose a role and enter a private password, with no shipped accounts',async t=>{
  const {scaffold}=scaffoldFixture(),box=sandbox();t.after(()=>box.cleanup());
  fs.mkdirSync(box.workspace,{recursive:true});
  seedApplicationScaffold({workspaceDir:box.workspace,scaffold,applicationPaths:scaffold.packagePaths,seedFile:stagingWriter(box.workspace),isAllowed:isAdmittedHarnessPath});
  const cwd=path.join(box.workspace,'application'),run=async values=>{
    const child=spawn(process.execPath,['manage.mjs','setup','--data-dir',box.data,'--lang','en'],{cwd,windowsHide:true,stdio:'pipe'});
    const timeout=setTimeout(()=>child.kill(),15000);let text='',error='',index=0;
    const prompts=['Username','Role number','New password','Repeat password','Create this account'];
    child.stderr.on('data',chunk=>error+=chunk);
    child.stdout.on('data',chunk=>{
      text+=chunk;
      if(index<prompts.length&&text.includes(prompts[index]))child.stdin.write(values[index++]+'\n');
    });
    const status=await new Promise((resolve,reject)=>{child.once('close',resolve);child.once('error',reject)});clearTimeout(timeout);
    if(values[2])assert.ok(!(text+error).includes(values[2]),'never echo entered passwords');
    return {text,status,index};
  };
  const list=async()=>JSON.parse((await exec(process.execPath,['manage.mjs','user','list','--data-dir',box.data],{cwd})).stdout).accounts;
  const pw=crypto.randomUUID();
  const cancelled=await run(['kai','2',pw,pw,'n']);assert.equal(cancelled.index,5);assert.deepEqual(await list(),[]);
  assert.notEqual((await run(['kai','1',pw,pw+'x'])).status,0);assert.deepEqual(await list(),[]);
  assert.notEqual((await run(['kai','0'])).status,0);assert.deepEqual(await list(),[]);
  const completed=await run(['kai','2',pw,pw,'yes']);assert.equal(completed.status,0);assert.match(completed.text,/Moderator/);
  const accounts=await list();assert.deepEqual(accounts.map(x=>[x.username,x.roles]),[['kai',['role.moderator']]]);
  assert.notEqual((await run(['kai','1',pw,pw,'yes'])).status,0);assert.deepEqual(await list(),accounts);
  assert.equal(JSON.parse(fs.readFileSync(path.join(cwd,'package.json'))).scripts.setup,'node manage.mjs setup');
});

test('an English internal title must not switch a Chinese application setup and its roles to English',async t=>{
  const {profile,specification,developmentInput}=scaffoldFixture();
  specification.model.sources=[{text:'我们需要一个内部提交和跟进工单的系统。'}];
  const scaffold=buildApplicationScaffold({profile,specification,developmentInput}),box=sandbox();t.after(()=>box.cleanup());
  fs.mkdirSync(box.workspace,{recursive:true});
  seedApplicationScaffold({workspaceDir:box.workspace,scaffold,applicationPaths:scaffold.packagePaths,seedFile:stagingWriter(box.workspace),isAllowed:isAdmittedHarnessPath});
  const cwd=path.join(box.workspace,'application'),child=spawn(process.execPath,['manage.mjs','setup','--data-dir',box.data],{cwd,windowsHide:true,stdio:'pipe'});
  let text='',sent=0;const timeout=setTimeout(()=>child.kill(),10000);
  child.stdout.on('data',b=>{text+=b;
    if(!sent&&/Username|用户名/.test(text)){child.stdin.write('tester\n');sent++;}
    else if(sent===1&&/Role number|角色编号/.test(text)){child.stdin.write('0\n');sent++;}
  });
  const status=await new Promise((resolve,reject)=>{child.once('close',resolve);child.once('error',reject)});
  clearTimeout(timeout);assert.equal(sent,2);assert.notEqual(status,0);assert.match(text,/开通本机应用账号/);assert.match(text,/1\. 成员/);assert.match(text,/2\. 版主/);
  assert.match(fs.readFileSync(path.join(cwd,'server.mjs'),'utf8'),/浏览器打开以下地址/);
});

test('single-role applications allow safe self-registration without privilege escalation', async t => {
  const {profile, specification, developmentInput} = scaffoldFixture();
  specification.model.roles = [{id: 'role.member', name: '成员'}, {id: 'role.guest', name: '游客'}];
  const scaffold = buildApplicationScaffold({profile, specification, developmentInput});
  const box = sandbox();
  t.after(() => box.cleanup());
  fs.mkdirSync(box.workspace, {recursive: true});
  seedApplicationScaffold({workspaceDir: box.workspace, scaffold, applicationPaths: scaffold.packagePaths,
    seedFile: stagingWriter(box.workspace), isAllowed: isAdmittedHarnessPath});
  fs.writeFileSync(path.join(box.workspace, 'application/lib/validation.mjs'),
    'export function validateOperationInput(id, raw) { return {ok: true, value: raw}; }\n');

  const port = await freePort();
  const child = spawn(process.execPath, [
    path.join(box.workspace, 'application/server.mjs'),
    '--host', '127.0.0.1', '--port', String(port), '--data-dir', box.data,
  ], {stdio: ['ignore', 'pipe', 'pipe']});
  let stdout = '';
  child.stdout.on('data', b => { stdout += b.toString('utf8'); });
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    let readiness = null;
    for (let i = 0; i < 120 && !readiness; i += 1) {
      const line = stdout.split(/\r?\n/u).find(l => l.trim().startsWith('{'));
      if (line) try { readiness = JSON.parse(line); } catch {}
      if (!readiness) await new Promise(r => setTimeout(r, 80));
    }
    assert.ok(readiness, 'server must become ready');

    const cfg = await fetch(`${baseUrl}/auth/config`);
    assert.equal(cfg.status, 200);
    assert.deepEqual(await cfg.json(), {canRegister: true});

    const escalate = await fetch(`${baseUrl}/auth/register`, {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username: 'attacker', password: 'Password-123', roles: ['role.moderator']})});
    assert.equal(escalate.status, 403);
    assert.equal((await escalate.json()).error.code, 'ROLE_ESCALATION_DENIED');

    const shortPw = await fetch(`${baseUrl}/auth/register`, {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username: 'alice', password: '123'})});
    assert.equal(shortPw.status, 400);

    const signup = await fetch(`${baseUrl}/auth/register`, {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username: 'xiaoming', password: 'DemoPass123!'})});
    assert.equal(signup.status, 201);
    const cookie = signup.headers.getSetCookie().map(v => v.split(';')[0]).join('; ');
    const signupBody = await signup.json();
    assert.equal(signupBody.principal.username, 'xiaoming');
    assert.deepEqual(signupBody.principal.roles, ['role.member']);
    assert.equal(typeof signupBody.csrfToken, 'string');

    const dup = await fetch(`${baseUrl}/auth/register`, {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username: 'xiaoming', password: 'DemoPass123!'})});
    assert.equal(dup.status, 409);
    assert.equal((await dup.json()).error.code, 'USERNAME_TAKEN');

    const users = await fetch(`${baseUrl}/auth/users`, {headers: {Cookie: cookie}});
    assert.equal(users.status, 200);
    assert.equal((await users.json()).users[signupBody.principal.actorId], 'xiaoming');
  } finally {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('close', resolve));
  }
});

test('kernel extension layer persists auxiliary metadata in sibling extensions.sqlite and enforces auth+CSRF', async t => {
  const {profile, specification, developmentInput} = scaffoldFixture();
  profile.contract.package.files.push('lib/extensions.mjs');
  specification.model.roles = [{id: 'role.member', name: '成员'}];
  specification.model.entities[0].fields[0].valueType.elementType.fields.push({id: 'id', valueType: {kind: 'text'}});
  specification.model.actions[0].effects = [{
    fieldId: 'field.ticket.rows',
    value: {op: 'append', list: {op: 'field', id: 'field.ticket.rows'}, item: {op: 'record', fields: {ticketId: {op: 'field', id: 'create.ticketId'}, id: {op: 'field', id: 'create.ticketId'}}}},
  }];
  const scaffold = buildApplicationScaffold({profile, specification, developmentInput});
  const box = sandbox();
  t.after(() => box.cleanup());
  fs.mkdirSync(box.workspace, {recursive: true});
  seedApplicationScaffold({workspaceDir: box.workspace, scaffold, applicationPaths: scaffold.packagePaths,
    seedFile: stagingWriter(box.workspace), isAllowed: isAdmittedHarnessPath});
  fs.writeFileSync(path.join(box.workspace, 'application/lib/validation.mjs'),
    'export function validateOperationInput(id, raw) { return {ok: true, value: raw}; }\n');
  fs.writeFileSync(path.join(box.workspace, 'application/lib/extensions.mjs'), `
export async function handleExtensionRequest(ctx) {
  if (ctx.method === 'GET' && ctx.path === '/api/ext/tags') {
    ctx.sendJson(200, {tags: ctx.extStore.list('tags')});
    return true;
  }
  if (ctx.method === 'POST' && ctx.path === '/api/ext/tags') {
    const body = await ctx.readJson();
    if (!body?.id || !body?.tag) { ctx.sendJson(400, {error: {code: 'BAD_INPUT', message: 'Missing tag'}}); return true; }
    const saved = ctx.extStore.put('tags', String(body.id), {tag: String(body.tag)}, ctx.principal.actorId);
    ctx.sendJson(200, {ok: true, item: saved});
    return true;
  }
  return false;
}
`);

  const port = await freePort();
  const child = spawn(process.execPath, [
    path.join(box.workspace, 'application/server.mjs'),
    '--host', '127.0.0.1', '--port', String(port), '--data-dir', box.data,
  ], {stdio: ['ignore', 'pipe', 'pipe']});
  let stdout = '';
  child.stdout.on('data', b => { stdout += b.toString('utf8'); });
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    let readiness = null;
    for (let i = 0; i < 120 && !readiness; i += 1) {
      const line = stdout.split(/\r?\n/u).find(l => l.trim().startsWith('{'));
      if (line) try { readiness = JSON.parse(line); } catch {}
      if (!readiness) await new Promise(r => setTimeout(r, 80));
    }
    assert.ok(readiness, 'server must become ready');

    // Sibling SQLite isolation: application.sqlite keeps only declared tables.
    const appDb = new DatabaseSync(path.join(box.data, 'application.sqlite'));
    const appTables = appDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map(r => r.name);
    appDb.close();
    assert.equal(appTables.includes('aisep_ext_store'), false, 'application.sqlite must never carry extension tables');
    assert.ok(fs.existsSync(path.join(box.data, 'extensions.sqlite')), 'extensions.sqlite must exist alongside application.sqlite');

    // Unauthenticated & CSRF enforcement on /api/ext/*
    assert.equal((await fetch(`${baseUrl}/api/ext/meta`)).status, 401);
    const anonWrite = await fetch(`${baseUrl}/api/ext/tags`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id: 't-1', tag: 'urgent'})});
    assert.equal(anonWrite.status, 401);

    const signup = await fetch(`${baseUrl}/auth/register`, {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username: 'alice_ext', password: 'DemoPass123!'})});
    assert.equal(signup.status, 201);
    const cookie = signup.headers.getSetCookie().map(v => v.split(';')[0]).join('; ');
    const {csrfToken} = await signup.json();

    const noCsrf = await fetch(`${baseUrl}/api/ext/tags`, {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: cookie},
      body: JSON.stringify({id: 't-1', tag: 'urgent'})});
    assert.equal(noCsrf.status, 403);

    const withCsrf = await fetch(`${baseUrl}/api/ext/tags`, {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: cookie, 'x-csrf-token': csrfToken},
      body: JSON.stringify({id: 't-1', tag: 'urgent'})});
    assert.equal(withCsrf.status, 200);
    const listTags = await fetch(`${baseUrl}/api/ext/tags`);
    assert.equal(listTags.status, 200);
    assert.equal((await listTags.json()).tags[0].value.tag, 'urgent');

    // Core RDL command triggers server _row_meta timestamp recording automatically.
    const sess2 = await (await fetch(`${baseUrl}/auth/session`, {headers: {Cookie: cookie}})).json();
    const cmdRes = await fetch(`${baseUrl}/api/commands/action-ticket-create`, {method: 'POST',
      headers: {'Content-Type': 'application/json', Cookie: cookie, 'x-csrf-token': sess2.csrfToken},
      body: JSON.stringify({'create.ticketId': 'ticket-99', 'create.title': 'Server timestamp check'})});
    assert.equal(cmdRes.status, 200);
    const metaRes = await fetch(`${baseUrl}/api/ext/meta`, {headers: {Cookie: cookie}});
    assert.equal(metaRes.status, 200);
    const metaBody = await metaRes.json();
    assert.equal(typeof metaBody.timestamps['ticket-99'], 'number');
  } finally {
    child.kill('SIGTERM');
    await new Promise(resolve => child.once('close', resolve));
  }
});

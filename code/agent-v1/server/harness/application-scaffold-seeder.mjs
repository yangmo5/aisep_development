import {clockInput,calendarDay,localBusinessDate} from '../requirements/calendar.mjs';
import {integerOp} from '../requirements/value-language-v2.mjs';
import {deliverySource} from './flow-application.mjs';
import {editorStyles,worksheetSource} from './process-editors.mjs';
import {custodyRegistration} from '../requirements/space/custody.mjs';
// Deterministic enterprise scaffold for the V3 generated application.
//
// The harness task already knows the complete adopted contract (application profile,
// native model, migrations, bindings). The infrastructure those contracts imply —
// SQLite access, scrypt sessions with CSRF, the process/management protocol, the
// offline preview shell and the generated-contract skeleton — is therefore *derived*
// here instead of being re-authored by the model on every attempt. That work is pure,
// bounded and repeatable: same inputs, byte-identical output.
//
// Safety invariants (enforced by `seedApplicationScaffold`, not by convention):
//   1. preserve existing edits. A complete, unchanged starter can be recompiled
//      only in staging, against the verified last publication;
//   2. only paths admitted by the harness write boundary are seeded (`application/`
//      package files, the root preview shell, `rdl/generated/**`, `tests/**`);
//   3. migrations are written with the contract's exact SQL bytes (no BOM, LF, no
//      added newline), so migration file verification cannot drift.
//
// What the model still owns is the *business* implementation: validation, repository,
// the HTTP operation handlers, the browser screens, the semantic RDL service and the
// finite checks. `inputs/brief.md` summarises exactly that split.
import fs,{readFileSync} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {storedChargeTransitions} from '../core/transaction-change.mjs';
import {activityDefaults,activityStyles} from './activity-application.mjs';
import {workspaceStyles} from './workspace-application.mjs';
import {linkedStyles} from './linked-browser.mjs';
import {trialCaption} from '../../ui/studio/trial-caption.js';
import {recordExtensions} from '../core/record-extensions.mjs';
import {describeProcessApplication,processApplicationFiles,processStyles} from './process-application.mjs';
import {directTextLimits} from '../requirements/text-limits.mjs';
import {projectPresentationEffects,requireEffectProjection,effectInstructions} from '../engine2/presentation-effects.mjs';

import {APPLICATION_PROFILE_SCHEMA_V3, APPLICATION_PROCESS_PROTOCOL, applicationPackagePaths} from '../engine2/application-profile.mjs';

export const APPLICATION_SCAFFOLD_SCHEMA = 'aisep-application-scaffold/1';
// The business files the model must author (relative to the workspace root). The semantic
// RDL service and the generated-artifact contract are seeded deterministically from the
// adopted compiled specification, so the model never re-types the DSL engine.
export const MODEL_AUTHORED_FILES = Object.freeze([
  'application/lib/validation.mjs',
  'application/public/index.html',
  'application/public/app.js',
]);
export const THEME_STYLE_FILE = 'application/public/theme.css';
export const EXTENSION_MODULE_FILE = 'application/lib/extensions.mjs';
/** Seeded once, then owned by the workspace: never refreshed and never hash-pinned. */
export const SEED_ONCE_FILES = Object.freeze(['tests/run-checks.mjs']);
const ROOT_SHELL_FILES = Object.freeze([
  'index.html', 'app.js', 'styles.css', 'design.md', 'package.json', 'assets/favicon.svg',
]);
const MAX_BRIEF_BYTES = 10000;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const list = value => (Array.isArray(value) ? value : []);
const text = (value, fallback = '') => (typeof value === 'string' && value.trim().length ? value.trim() : fallback);
const fail = (code, message) => {throw Object.assign(new Error(message), {code});};

function slug(value, fallback) {
  const base = String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 48);
  return base || fallback;
}
function oneLine(value, limit = 300) {
  return String(value ?? '').replace(/[\r\n\t]+/gu, ' ').replace(/\s{2,}/gu, ' ').trim().slice(0, limit);
}
function escapeHtml(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}
function jsonText(value) { return JSON.stringify(value, null, 2) + '\n'; }

// ---------------------------------------------------------------------------
// Migrations: the contract's exact SQL bytes, one file per declared migration.
// ---------------------------------------------------------------------------
function migrationFiles(profile) {
  const migrations = list(profile?.contract?.database?.migrations);
  if (!migrations.length) fail('APPLICATION_SCAFFOLD_INVALID', 'The application profile declares no SQL migrations.');
  return migrations.map(migration => {
    const relative = text(migration?.path);
    const sql = typeof migration?.sql === 'string' ? migration.sql : '';
    if (!relative || !sql.trim().length) fail('APPLICATION_SCAFFOLD_INVALID', 'A declared migration has no path or SQL.');
    return {id: text(migration.id, relative), relative, sql};
  });
}

/** SQL objects a migration creates, so re-running it is idempotent without a bookkeeping table. */
function sqlObjectNames(sql) {
  const names = [];
  const pattern = /CREATE\s+(?:UNIQUE\s+)?(TABLE|INDEX|VIEW|TRIGGER)\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`[]?([A-Za-z0-9_.]+)/giu;
  for (const match of String(sql).matchAll(pattern)) names.push({type: match[1].toLowerCase(), name: match[2]});
  return names;
}

// ---------------------------------------------------------------------------
// Context projected from the adopted profile + native model.
// ---------------------------------------------------------------------------
// Report layout coverage before the build is authorized. The real build also
// checks publication state, custom work, the executor and the complete contract.
export function previewApplicationMapping({contract,specification}){
  const model=specification.model,plan=model.presentation?.surface;
  const accounts=model.actions.some(a=>!a.allowedRoles?.length&&a.inputFields?.some(f=>/(?:^|[._])(?:password|credential)$/i.test(f.id)));
  const details={...(accounts?{accounts:true}:{}),...(plan?.pending?.length?{pending:plan.pending}:{})};
  try{
    const ctx=scaffoldContext({profile:{schema:APPLICATION_PROFILE_SCHEMA_V3,contract},specification});
    const effects=projectPresentationEffects(specification,{operationIds:new Set(ctx.operations.map(op=>op.operationId))});
    const view=describeProcessApplication({...ctx,effects});
    if(view&&!accounts)return {kind:'supported',...details,...(plan?.kind==='flow'&&plan.address==='person'?{contacts:true}:{})};
  }catch{ /* Without complete bindings there is no proven local mapping. */ }
  return {kind:'additional',...details};
}
function scaffoldContext({profile, specification = null, developmentInput = null}) {
  if (!profile || profile.schema !== APPLICATION_PROFILE_SCHEMA_V3) {
    fail('APPLICATION_SCAFFOLD_PROFILE_REQUIRED', 'The deterministic scaffold requires an adopted aisep-generated-web-sqlite/3 profile.');
  }
  const contract = profile.contract ?? {};
  const model = specification?.model ?? null;
  const title = text(contract.http?.publicWeb?.bodyIncludes) || text(model?.title) || text(profile.source?.title);
  if (!title) fail('APPLICATION_SCAFFOLD_INVALID', 'The adopted profile declares no public business title.');
  const operations = list(contract.http?.operations).map(operation => ({
    operationId: text(operation?.operationId),
    method: text(operation?.method),
    path: text(operation?.path),
    requestProperties: Object.keys(operation?.requestSchema?.properties ?? {}),
  })).filter(operation => operation.operationId && operation.path);
  const roleDefs = list(model?.roles).filter(r => text(r?.id));
  const roles = roleDefs.map(role => text(role.id));
  const nonGuestRoles = roleDefs.filter(r => text(r.id) !== 'role.guest' && !/guest|游客/iu.test(text(r?.name) || text(r.id)));
  const selfRegisterRole = nonGuestRoles.length === 1 ? text(nonGuestRoles[0].id) : (roleDefs.length === 0 ? 'role.member' : null);
  const entities = list(model?.entities).filter(entity => entity && typeof entity.id === 'string').map(entity => ({
    id: entity.id,
    name: text(entity.name, entity.id),
    fields: list(entity.fields).map(field => ({
      id: text(field?.id),
      type: text(field?.valueType?.kind, 'unknown'),
      elementFields: list(field?.valueType?.elementType?.fields).map(column => text(column?.id)).filter(Boolean),
    })).filter(field => field.id),
  }));
  const queries = list(specification?.queryModule?.queries).map(query => ({
    id: text(query?.id),
    name: text(query?.name, text(query?.id)),
    inputs: list(query?.inputFields).map(input => ({id: text(input?.id), kind: text(input?.valueType?.kind, 'text')})),
    predicateOp: text(query?.predicate?.op, 'literal'),
    filterCount: Array.isArray(query?.predicate?.args) ? query.predicate.args.length : 0,
    orderBy: list(query?.orderBy).map(key => `${text(key?.fieldId)} ${text(key?.direction, 'asc')}`),
    allowedRoles: list(query?.allowedRoles).map(role => text(role)).filter(Boolean),
  })).filter(query => query.id);
  const actions = list(model?.actions).map(action => ({
    id: text(action?.id),
    name: text(action?.name, text(action?.id)),
    entityId: text(action?.entityId),
    allowedRoles: list(action?.allowedRoles).map(role => text(role)).filter(Boolean),
    inputIds: list(action?.inputFields).filter(f => f.id !== clockInput(action)).map(field => text(field?.id)).filter(Boolean),
  })).filter(action => action.id);
  // The adopted source text carries the input rules (for example "1-100 chars"); the
  // compiled value types do not, so the brief must project them verbatim.
  const operationTexts = operationId => {
    const texts = [];
    for (const plan of list(specification?.semanticPlans)) {
      if (plan?.operationId !== operationId) continue;
      for (const span of list(plan.sourceSpans)) {
        const value = text(span?.text).replace(/\s+/gu, " ").trim();
        if (value && !texts.includes(value)) texts.push(value);
      }
    }
    // Compact projection: "title: 1-100 chars; body: 1-1000 chars" for the bounded
    // fields, falling back to the sentence itself when no limit pair exists.
    const focused = [];
    for (const value of texts) {
      for (const sentence of value.split(/(?<=[.;])\s+/u)) {
        if (!/\d+\s*[-\u2013]\s*\d+|character|char|non-empty|unique/iu.test(sentence)) continue;
        const pairs = [...sentence.matchAll(/([A-Za-z_][A-Za-z0-9_.]*)\s*\(([^)]*?\d+\s*[-\u2013]\s*\d+[^)]*?)\)/gu)]
          .map(match => match[1] + ': ' + match[2].replace(/\s+/gu, ' ').replace(/\s*chars?\b/iu, ' chars'));
        const entries = pairs.length ? pairs : [sentence.trim().slice(0, 200)];
        for (const entry of entries) {
          const trimmed = entry.trim();
          if (trimmed && !focused.includes(trimmed)) focused.push(trimmed);
        }
      }
    }
    return focused.slice(0, 6);
  };
  const noticeMessages = declaration => {
    const messages = [];
    for (const notice of list(declaration?.notices)) {
      const value = text(notice?.message?.value ?? notice?.message).replace(/\s+/gu, " ").trim();
      if (value && !messages.includes(value)) messages.push(value);
    }
    return messages.slice(0, 3).map(value => value.slice(0, 160));
  };
  const migrations = migrationFiles(profile);
  return {
    title, operations, roles, selfRegisterRole, entities, queries, actions, migrations,
    desktopLocale: /\p{Script=Han}/u.test([model?.sources?.[0]?.text,title,...list(model?.actions).map(a=>a.name)].join(' ')) ? 'zh-CN' : 'en',
    packageRoot: text(contract.package?.root, 'application'),
    packageFiles: list(contract.package?.files).map(file => text(file)).filter(Boolean),
    databaseFile: text(contract.database?.file, 'application.sqlite'),
    healthPath: text(contract.http?.healthPath, '/health'),
    entryPoint: text(contract.launch?.entryPoint, 'server.mjs'),
    managementEntryPoint: text(contract.launch?.managementEntryPoint, 'manage.mjs'),
    protocol: text(contract.launch?.protocol, APPLICATION_PROCESS_PROTOCOL),
    packageIdentity: developmentInput?.packageIdentity ?? null,
    contractBindings: list(developmentInput?.contractBindings),
    queriesById: new Map(list(specification?.queryModule?.queries).map(query => [query?.id, query])),
    actionsById: new Map(list(model?.actions).map(action => [action?.id, action])),
    operationTexts, noticeMessages,
    model,
    queryModule: specification?.queryModule ?? null,
    specification: specification
      ? {schema: specification.schema ?? 'aisep-rdl-specification/1', model: specification.model,
        queryModule: specification.queryModule ?? null}
      : null,
  };
}

// ---------------------------------------------------------------------------
// Deterministic file bodies.
// ---------------------------------------------------------------------------
function applicationPackageJson(ctx) {
  return jsonText({
    name: `${slug(ctx.title, 'application')}-application`,
    version: '1.0.0',
    private: true,
    description: oneLine(ctx.title, 200),
    type: 'module',
    engines: {node: '>=22.5.0'},
    scripts: {
      start: `node ${ctx.entryPoint} --desktop`,
      setup: `node ${ctx.managementEntryPoint} setup`,
      migrate: `node ${ctx.managementEntryPoint} migrate --desktop`,
    },
  });
}

function rootPackageJson(ctx) {
  return jsonText({
    name: `${slug(ctx.title, 'workspace')}-workspace`,
    version: '1.0.0',
    private: true,
    description: `${oneLine(ctx.title, 180)} generated workspace`,
    type: 'module',
    scripts: {test: 'node tests/run-checks.mjs'},
  });
}

function dbModule(ctx) {
  const columns = collectionMap(ctx);
  const tables = ctx.migrations.flatMap(migration => sqlObjectNames(migration.sql)
    .filter(object => object.type === 'table').map(object => object.name));
  const entityTables = [...new Set(tables.filter(name => /^entity_[a-z0-9_]+$/iu.test(name)))];
  return `// Deterministic SQLite access for ${oneLine(ctx.title, 120)}.
// Seeded by the platform: this module owns connection, ordered migration and backup
// mechanics only. Business reads and writes belong to lib/repository.mjs.
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';

export const DATABASE_FILE = ${JSON.stringify(ctx.databaseFile)};
export const MIGRATIONS_DIRECTORY = 'migrations';
export const COLLECTION_TABLES = Object.freeze(${JSON.stringify(entityTables, null, 2)});

export function ensureDirectory(directory) {
  fs.mkdirSync(directory, {recursive: true});
}

export function databasePath(dataDirectory) {
  if (typeof dataDirectory !== 'string' || !path.isAbsolute(dataDirectory)) {
    throw new Error('An absolute external data directory is required.');
  }
  return path.join(dataDirectory, DATABASE_FILE);
}

export function openDatabase(dataDirectory) {
  ensureDirectory(dataDirectory);
  const db = new DatabaseSync(databasePath(dataDirectory));
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  return db;
}

export const EXT_DATABASE_FILE = 'extensions.sqlite';
const MAX_EXT_NS = 64;
const MAX_EXT_KEY = 128;
const MAX_EXT_JSON_BYTES = 64 * 1024;

export function openExtStore(dataDirectory) {
  ensureDirectory(dataDirectory);
  const extDb = new DatabaseSync(path.join(dataDirectory, EXT_DATABASE_FILE));
  extDb.exec('PRAGMA journal_mode = WAL;');
  extDb.exec('PRAGMA busy_timeout = 5000;');
  extDb.exec(\`CREATE TABLE IF NOT EXISTS aisep_ext_store (
    namespace TEXT NOT NULL,
    item_key TEXT NOT NULL,
    owner_id TEXT,
    payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (namespace, item_key)
  ) STRICT;\`);

  const checkNsKey = (ns, key) => {
    if (typeof ns !== 'string' || !ns.trim() || ns.length > MAX_EXT_NS) throw new Error('Invalid extension namespace.');
    if (typeof key !== 'string' || !key.trim() || key.length > MAX_EXT_KEY) throw new Error('Invalid extension item key.');
  };
  const encodeValue = value => {
    const json = JSON.stringify(value === undefined ? null : value);
    if (Buffer.byteLength(json, 'utf8') > MAX_EXT_JSON_BYTES) throw new Error('Extension payload exceeds 64KB limit.');
    return json;
  };
  const mapRow = row => (row ? {
    key: row.item_key,
    ownerId: row.owner_id ?? null,
    value: JSON.parse(row.payload_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  } : null);

  const resolveNsKey = (a, b) => (b === undefined ? {ns: 'default', k: a} : {ns: a, k: b});
  return {
    get(namespace, key) {
      const {ns, k} = resolveNsKey(namespace, key);
      checkNsKey(ns, k);
      const row = extDb.prepare('SELECT item_key, owner_id, payload_json, created_at, updated_at FROM aisep_ext_store WHERE namespace = ? AND item_key = ?').get(ns, k);
      return mapRow(row);
    },
    list(namespace) {
      const ns = namespace === undefined ? 'default' : namespace;
      if (typeof ns !== 'string' || !ns.trim() || ns.length > MAX_EXT_NS) throw new Error('Invalid extension namespace.');
      const rows = extDb.prepare('SELECT item_key, owner_id, payload_json, created_at, updated_at FROM aisep_ext_store WHERE namespace = ? ORDER BY created_at DESC').all(ns);
      return rows.map(mapRow);
    },
    put(namespace, key, value, ownerId = null) {
      let ns = namespace, k = key, val = value, own = ownerId;
      if (arguments.length === 2) { ns = 'default'; k = namespace; val = key; own = null; }
      checkNsKey(ns, k);
      const json = encodeValue(val);
      const now = Date.now();
      const owner = typeof own === 'string' && own ? own : null;
      extDb.prepare(\`INSERT INTO aisep_ext_store (namespace, item_key, owner_id, payload_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(namespace, item_key) DO UPDATE SET owner_id = COALESCE(excluded.owner_id, aisep_ext_store.owner_id), payload_json = excluded.payload_json, updated_at = excluded.updated_at\`)
        .run(ns, k, owner, json, now, now);
      return this.get(ns, k);
    },
    putIfAbsent(namespace, key, value, ownerId = null) {
      let ns = namespace, k = key, val = value, own = ownerId;
      if (arguments.length === 2) { ns = 'default'; k = namespace; val = key; own = null; }
      checkNsKey(ns, k);
      const json = encodeValue(val);
      const now = Date.now();
      const owner = typeof own === 'string' && own ? own : null;
      const info = extDb.prepare(\`INSERT OR IGNORE INTO aisep_ext_store (namespace, item_key, owner_id, payload_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)\`)
        .run(ns, k, owner, json, now, now);
      return {inserted: Number(info.changes) > 0};
    },
    remove(namespace, key) {
      const {ns, k} = resolveNsKey(namespace, key);
      checkNsKey(ns, k);
      const info = extDb.prepare('DELETE FROM aisep_ext_store WHERE namespace = ? AND item_key = ?').run(ns, k);
      return {removed: Number(info.changes) > 0};
    },
    close() {
      try { extDb.close(); } catch { /* ignore */ }
    },
  };
}

export function migrationFiles(directory) {
  return fs.readdirSync(directory, {withFileTypes: true})
    .filter(entry => entry.isFile() && entry.name.endsWith('.sql'))
    .map(entry => entry.name)
    .sort()
    .map(name => ({name, sql: fs.readFileSync(path.join(directory, name), 'utf8')}));
}

function existingObjects(db) {
  return new Map(db.prepare("SELECT type, name FROM main.sqlite_schema").all().map(row => [row.type + ':' + row.name, true]));
}

// Ordered, idempotent migration execution. A migration is skipped only when every
// schema object it creates already exists; a partial application fails closed instead
// of guessing a repair. No bookkeeping table is added: the observed schema must stay
// exactly equal to the adopted contract schema.
export function runMigrations(db, directory) {
  const files = migrationFiles(directory);
  if (!files.length) throw new Error('No SQL migrations were found in ' + directory + '.');
  for (const file of files) {
    const objects = sqlObjectNames(file.sql);
    const present = existingObjects(db);
    const done = objects.length > 0 && objects.every(object => present.has(object.type + ':' + object.name));
    if (done) continue;
    const partial = objects.some(object => present.has(object.type + ':' + object.name));
    if (partial) throw new Error('Migration ' + file.name + ' is partially applied; refusing to guess a repair.');
    db.exec(file.sql);
  }
}

function sqlObjectNames(sql) {
  const names = [];
  const pattern = /CREATE\\s+(?:UNIQUE\\s+)?(TABLE|INDEX|VIEW|TRIGGER)\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?["'\`[]?([A-Za-z0-9_.]+)/gi;
  for (const match of String(sql).matchAll(pattern)) names.push({type: match[1].toLowerCase(), name: match[2]});
  return names;
}

/** Create the single carried row of every declared collection table when absent. */
export function seedCollectionRows(db) {
  for (const table of COLLECTION_TABLES) {
    const columns = db.prepare('PRAGMA table_info(' + table + ')').all().map(row => row.name);
    const mapped = ${JSON.stringify(columns)}.filter(entry => entry.table === table);
    const names = mapped.length ? mapped.map(entry => entry.column) : columns.filter(name => /^field_.*_rows$/u.test(name));
    if (!names.length || !columns.includes('row_id')) continue;
    db.prepare('INSERT OR IGNORE INTO ' + table + ' (row_id, ' + names.join(', ') + ') VALUES (1, ' + names.map(() => '?').join(', ') + ')').run(...names.map((_,i) => mapped[i]?.setting ? Number(mapped[i].initial) : mapped[i]?.counter ? 0 : '[]'));
  }
}

export function migrate(dataDirectory, migrationsDirectory) {
  const db = openDatabase(dataDirectory);
  try {
    runMigrations(db, migrationsDirectory ?? MIGRATIONS_DIRECTORY);
    seedCollectionRows(db);
  } finally {
    db.close();
  }
}
`;
}
function authModule(ctx) {
  const roles = ctx.roles.length ? ctx.roles : ['role.member'];
  return `// Deterministic authentication and session boundary for ${oneLine(ctx.title, 120)}.
// Seeded by the platform: salted scrypt password hashes, hashed session/CSRF tokens,
// HttpOnly SameSite=Strict cookies and per-request authority resolved from storage.
// Only the declared role IDs are accepted; no account or password ships by default.
import crypto from 'node:crypto';
import {promisify} from 'node:util';

const scrypt = promisify(crypto.scrypt);

export const DECLARED_ROLES = Object.freeze(${JSON.stringify(roles)});
export const SELF_REGISTER_ROLE = ${JSON.stringify(ctx.selfRegisterRole ?? null)};
const ZH_LOCALE = ${JSON.stringify(ctx.desktopLocale === 'zh-CN')};
// Loopback applications share a browser hostname. Each local listener owns its sign-in.
function cookieName(req) {
  return 'aisep_session_' + req.socket.localPort;
}
export const CSRF_HEADER = 'x-csrf-token';
export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

export function hashSecret(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

export function normalizeRoleList(roles) {
  const out = new Set();
  for (const role of Array.isArray(roles) ? roles : []) {
    if (typeof role !== 'string') continue;
    const value = role.trim();
    if (value) out.add(value.startsWith('role.') ? value : 'role.' + value);
  }
  return [...out];
}

export function validateRoles(roles) {
  const normalized = normalizeRoleList(roles);
  if (!normalized.length) throw new Error('At least one declared role id is required.');
  const unknown = normalized.filter(role => !DECLARED_ROLES.includes(role));
  if (unknown.length) throw new Error('Unknown role id(s): ' + unknown.join(', '));
  return normalized;
}

export async function passwordDigest(password, salt) {
  return Buffer.from(await scrypt(password, salt, 64)).toString('hex');
}

export async function createUserAccount(db, {username, password, roles}) {
  const clean = typeof username === 'string' ? username.trim() : '';
  if (!clean) throw new Error('username must be non-empty.');
  if (typeof password !== 'string' || password.length === 0) throw new Error('password must be non-empty.');
  const normalized = validateRoles(roles);
  if (db.prepare('SELECT user_id FROM aisep_auth_users WHERE username = ?').get(clean)) {
    throw new Error('username already exists: ' + clean);
  }
  const userId = crypto.randomUUID();
  const salt = crypto.randomBytes(16).toString('hex');
  const digest = await passwordDigest(password, salt);
  db.prepare('INSERT INTO aisep_auth_users (user_id, username, password_hash, password_salt, role_ids_json, disabled) VALUES (?, ?, ?, ?, ?, 0)')
    .run(userId, clean, digest, salt, JSON.stringify(normalized));
  return {actorId: userId, username: clean, roles: normalized};
}

export function disableUser(db, username) {
  const info = db.prepare('UPDATE aisep_auth_users SET disabled = 1 WHERE username = ?').run(String(username).trim());
  if (Number(info.changes) !== 1) throw new Error('no such account: ' + username);
  db.prepare('DELETE FROM aisep_auth_sessions WHERE user_id = (SELECT user_id FROM aisep_auth_users WHERE username = ?)')
    .run(String(username).trim());
  return {username: String(username).trim(), disabled: true};
}

export async function verifyCredentials(db, username, password) {
  if (typeof username !== 'string' || typeof password !== 'string') return null;
  const user = db.prepare('SELECT * FROM aisep_auth_users WHERE username = ? AND disabled = 0').get(username.trim());
  if (!user) {
    // Comparable work so timing does not disclose whether an account exists.
    await passwordDigest(password, '0'.repeat(32));
    return null;
  }
  const actual = Buffer.from(await passwordDigest(password, user.password_salt), 'hex');
  const expected = Buffer.from(user.password_hash, 'hex');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
  return {actorId: user.user_id, username: user.username, roles: normalizeRoleList(JSON.parse(user.role_ids_json))};
}

export function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrfToken = crypto.randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + SESSION_TTL_MS;
  db.prepare('INSERT INTO aisep_auth_sessions (token_hash, user_id, csrf_hash, expires_at) VALUES (?, ?, ?, ?)')
    .run(hashSecret(token), userId, hashSecret(csrfToken), expiresAt);
  return {token, csrfToken, expiresAt};
}

export function resolveSession(db, token) {
  if (typeof token !== 'string' || !token.length) return null;
  const tokenHash = hashSecret(token);
  const row = db.prepare('SELECT s.user_id, s.csrf_hash, s.expires_at, u.username, u.role_ids_json, u.disabled FROM aisep_auth_sessions s '
    + 'JOIN aisep_auth_users u ON u.user_id = s.user_id WHERE s.token_hash = ?').get(tokenHash);
  if (!row) return null;
  if (row.disabled !== 0 || row.expires_at <= Date.now()) {
    db.prepare('DELETE FROM aisep_auth_sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  // Authority is re-read from storage on every request; nothing is cached in a token.
  return {tokenHash, csrfHash: row.csrf_hash, expiresAt: row.expires_at,
    principal: {actorId: row.user_id, username: row.username, roles: normalizeRoleList(JSON.parse(row.role_ids_json))}};
}

export function rotateCsrfToken(db, session) {
  const csrfToken = crypto.randomBytes(32).toString('base64url');
  db.prepare('UPDATE aisep_auth_sessions SET csrf_hash = ? WHERE token_hash = ?').run(hashSecret(csrfToken), session.tokenHash);
  return csrfToken;
}

export function verifyCsrf(session, provided) {
  if (!session || typeof provided !== 'string' || !provided.length) return false;
  const expected = Buffer.from(session.csrfHash, 'hex');
  const actual = Buffer.from(hashSecret(provided), 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export function invalidateSession(db, session) {
  if (session) db.prepare('DELETE FROM aisep_auth_sessions WHERE token_hash = ?').run(session.tokenHash);
}

export function parseCookies(header) {
  const cookies = {};
  for (const part of String(header ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    try { cookies[name] = decodeURIComponent(value); } catch { cookies[name] = value; }
  }
  return cookies;
}

export function sessionTokenFromRequest(req) {
  return parseCookies(req?.headers?.cookie)[cookieName(req)] || null;
}

export function sessionCookie(req, token, secure) {
  const parts = [cookieName(req) + '=' + encodeURIComponent(token), 'Path=/', 'HttpOnly', 'SameSite=Strict',
    'Max-Age=' + Math.floor(SESSION_TTL_MS / 1000)];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function clearSessionCookie(req, secure) {
  const parts = [cookieName(req) + '=', 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0'];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function isSecureRequest(req) {
  return req?.socket?.encrypted === true;
}

export function currentSession(req, db) {
  return resolveSession(db, sessionTokenFromRequest(req));
}

export function requireSession(req, db) {
  const session = currentSession(req, db);
  return session ? {session} : {error: {statusCode: 401, code: 'UNAUTHENTICATED', message: 'A valid server session is required.'}};
}

/** Session plus a verified CSRF token; both are mandatory for every mutation. */
export function requireMutationSession(req, db, headerName = CSRF_HEADER) {
  const resolved = requireSession(req, db);
  if (resolved.error) return resolved;
  const provided = req.headers?.[headerName] ?? req.headers?.[headerName.toLowerCase()];
  if (!verifyCsrf(resolved.session, provided)) {
    return {error: {statusCode: 403, code: 'CSRF_DENIED', message: 'A valid CSRF token is required for this mutation.'}};
  }
  return resolved;
}

/** /auth/login, /auth/logout and /auth/session. Returns false for any other path. */
export async function handleAuthRequest(req, res, ctx) {
  const url = ctx.url;
  if (req.method === 'POST' && url.pathname === '/auth/login') {
    let body;
    try {
      body = await ctx.readJson(req);
    } catch (error) {
      ctx.sendJson(res, error.statusCode || 400, {error: {code: 'INVALID_REQUEST', message: error.message}});
      return true;
    }
    const username = typeof body?.username === 'string' ? body.username.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!username || !password) {
      ctx.sendJson(res, 400, {error: {code: 'INVALID_REQUEST', message: 'username and password are required.'}});
      return true;
    }
    const user = await verifyCredentials(ctx.db, username, password);
    if (!user) {
      ctx.sendJson(res, 401, {error: {code: 'INVALID_CREDENTIALS', message: 'Invalid username or password.'}});
      return true;
    }
    const created = createSession(ctx.db, user.actorId);
    ctx.sendJson(res, 200, {principal: {actorId: user.actorId, username: user.username, roles: user.roles}, csrfToken: created.csrfToken},
      {'Set-Cookie': sessionCookie(req, created.token, isSecureRequest(req))});
    return true;
  }
  if (req.method === 'POST' && url.pathname === '/auth/logout') {
    const resolved = requireMutationSession(req, ctx.db);
    if (resolved.error) {
      ctx.sendJson(res, resolved.error.statusCode, {error: resolved.error});
      return true;
    }
    invalidateSession(ctx.db, resolved.session);
    ctx.sendJson(res, 200, {ok: true}, {'Set-Cookie': clearSessionCookie(req, isSecureRequest(req))});
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/auth/session') {
    const session = currentSession(req, ctx.db);
    if (!session) {
      ctx.sendJson(res, 200, {principal: null, csrfToken: null});
      return true;
    }
    // The CSRF token is rotated on every session read and returned to the same session.
    ctx.sendJson(res, 200, {principal: session.principal, csrfToken: rotateCsrfToken(ctx.db, session)});
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/auth/config') {
    ctx.sendJson(res, 200, {canRegister: Boolean(SELF_REGISTER_ROLE)});
    return true;
  }
  if (req.method === 'POST' && url.pathname === '/auth/register') {
    if (!SELF_REGISTER_ROLE) {
      ctx.sendJson(res, 403, {error: {code: 'REGISTRATION_DISABLED', message: ZH_LOCALE ? '当前多角色应用不支持自助注册，请联系管理员创建账号。' : 'Self-registration is disabled for multi-role applications.'}});
      return true;
    }
    let body;
    try {
      body = await ctx.readJson(req);
    } catch (error) {
      ctx.sendJson(res, error.statusCode || 400, {error: {code: 'INVALID_REQUEST', message: error.message}});
      return true;
    }
    if (body?.roles !== undefined) {
      ctx.sendJson(res, 403, {error: {code: 'ROLE_ESCALATION_DENIED', message: ZH_LOCALE ? '注册时不允许自定义角色。' : 'Roles cannot be supplied during registration.'}});
      return true;
    }
    const username = typeof body?.username === 'string' ? body.username.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    const nameLen = Array.from(username).length;
    if (nameLen < 2 || nameLen > 32 || /[\\x00-\\x1f\\x7f]/u.test(username)) {
      ctx.sendJson(res, 400, {error: {code: 'INVALID_REQUEST', message: ZH_LOCALE ? '用户名长度需在 2 至 32 个字符之间。' : 'Username must be 2 to 32 characters.'}});
      return true;
    }
    if (password.length < 8) {
      ctx.sendJson(res, 400, {error: {code: 'INVALID_REQUEST', message: ZH_LOCALE ? '密码至少需要 8 位字符。' : 'Password must be at least 8 characters.'}});
      return true;
    }
    let account;
    try {
      account = await createUserAccount(ctx.db, {username, password, roles: [SELF_REGISTER_ROLE]});
    } catch (error) {
      if (/already exists|UNIQUE/iu.test(String(error?.message ?? ''))) {
        ctx.sendJson(res, 409, {error: {code: 'USERNAME_TAKEN', message: ZH_LOCALE ? '该用户名已被注册，请换一个。' : 'Username is already taken.'}});
        return true;
      }
      ctx.sendJson(res, 400, {error: {code: 'INVALID_REQUEST', message: error?.message ?? 'Registration failed.'}});
      return true;
    }
    const created = createSession(ctx.db, account.actorId);
    ctx.sendJson(res, 201, {principal: {actorId: account.actorId, username: account.username, roles: account.roles}, csrfToken: created.csrfToken},
      {'Set-Cookie': sessionCookie(req, created.token, isSecureRequest(req))});
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/auth/users') {
    const session = currentSession(req, ctx.db);
    if (!session) {
      ctx.sendJson(res, 401, {error: {code: 'UNAUTHENTICATED', message: 'Authentication required.'}});
      return true;
    }
    const rows = ctx.db.prepare('SELECT user_id, username FROM aisep_auth_users ORDER BY username').all();
    ctx.sendJson(res, 200, {users: Object.fromEntries(rows.map(r => [r.user_id, r.username]))});
    return true;
  }
  return false;
}
`;
}

function manageCli(ctx) {
  return `#!/usr/bin/env node
// Deterministic management CLI for ${oneLine(ctx.title, 120)}.
// Seeded by the platform: explicit operator actions only, no shipped credentials.
//
//   node ${ctx.managementEntryPoint} migrate --data-dir <absolute directory>
//   node ${ctx.managementEntryPoint} backup --data-dir <absolute directory> --output <absolute file>
//   node ${ctx.managementEntryPoint} user add --data-dir <absolute directory> --username <name> --password <password> --roles <roleId>[,<roleId>]
//   node ${ctx.managementEntryPoint} user disable --data-dir <absolute directory> --username <name>
//   node ${ctx.managementEntryPoint} user list --data-dir <absolute directory>
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createUserAccount, disableUser, DECLARED_ROLES} from './lib/auth.mjs';
import {DATABASE_FILE, databasePath, openDatabase, runMigrations, seedCollectionRows} from './lib/db.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const USAGE = 'usage: ${ctx.managementEntryPoint} migrate|backup|user (add|disable|list) --data-dir <absolute directory> [options]';

function parse(argv) {
  const options = {};
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--desktop') {options['data-dir']=path.resolve(here,'../data');continue;}
    const equals = arg.startsWith('--') ? arg.indexOf('=') : -1;
    if (equals > 2) {
      options[arg.slice(2, equals)] = arg.slice(equals + 1);
      continue;
    }
    if (arg.startsWith('--')) {
      options[arg.slice(2)] = argv[index + 1];
      index += 1;
      continue;
    }
    positional.push(arg);
  }
  return {options, positional};
}

function requiredDataDirectory(options) {
  const value = options['data-dir'];
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw new Error('--data-dir must be an absolute external directory.');
  return value;
}

function prepare(dataDirectory) {
  const db = openDatabase(dataDirectory);
  runMigrations(db, path.join(here, 'migrations'));
  seedCollectionRows(db);
  return db;
}

// Local operator only. Never send passwords to Studio or put them on a command line.
async function setupAccount(options) {
  const {createInterface} = await import('node:readline/promises');
  const {Writable} = await import('node:stream');
  const roleNames = ${JSON.stringify(Object.fromEntries(list(ctx.model?.roles).map(r=>[r.id,oneLine(r.name||r.id,96)])))};
  const chineseRoles = ${JSON.stringify(Object.fromEntries(list(ctx.model?.roles).map(r=>[r.id,oneLine(trialCaption(r.name||r.id,{locale:'zh-CN'}),96)])))};
  const zh = (options.lang || ${JSON.stringify(ctx.desktopLocale)}).startsWith('zh');
  const names = zh ? chineseRoles : roleNames;
  const t=(cn,en)=>zh?cn:en;
  const directory=options['data-dir']===undefined?path.resolve(here,'../data'):requiredDataDirectory(options);
  let hidden=false;
  const output=new Writable({write(bytes, encoding, done) { if(!hidden)process.stdout.write(bytes); done(); }});
  const rl=createInterface({input:process.stdin,output,terminal:!!process.stdin.isTTY});
  const ask=async (label,secret=false)=>{
    process.stdout.write(label+'  ');hidden=secret;
    try{return await rl.question('');}finally{hidden=false;if(secret)process.stdout.write('\\n');}
  };
  rl.on('SIGINT',()=>rl.close());
  try{
    console.log(t('开通本机应用账号','Create a local application account'));
    console.log(t('数据目录','Data folder'),directory);
    const username=(await ask(t('用户名','Username'))).trim();
    if(!username)throw Error(t('请填写用户名。','Enter a username.'));
    DECLARED_ROLES.forEach((role,index)=>console.log(String(index+1)+'. '+(names[role]||role)));
    const choice=(await ask(t('角色编号','Role number'))).trim();
    const role=/^[1-9][0-9]*$/.test(choice)?DECLARED_ROLES[Number(choice)-1]:null;
    if(!role)throw Error(t('请选择列表中的角色。','Choose a listed role.'));
    const password=await ask(t('新密码（输入时不显示）','New password (hidden)'),true);
    if(!password||password!==await ask(t('请再次输入密码','Repeat password'),true))throw Error(t('密码不能为空，两次输入须一致。','Enter the same nonempty password twice.'));
    console.log(username+' · '+(names[role]||role));
    if(!['y','yes','是'].includes((await ask(t('创建此账号？输入 y 确认，直接回车取消','Create this account? Type y to confirm or press Enter to cancel'))).trim().toLowerCase())){
      console.log(t('已取消，未创建账号。','Cancelled. No account was created.'));return;
    }
    const db=prepare(directory);
    try{await createUserAccount(db,{username,password,roles:[role]});}
    catch(error){if(error.message.startsWith('username already exists'))throw Error(t('用户名已存在，请换一个。','Username already in use.'));throw error;}
    finally{db.close();}
    console.log(t('账号已开通。请在应用登录页使用这个账号。','Account created. Sign in from the application.'));
  }finally{rl.close();}
}

async function main() {
  const {options, positional} = parse(process.argv.slice(2));
  if (positional[0]==='setup') return setupAccount(options);
  const command = positional[0];
  if (command === 'migrate') {
    const dataDirectory = requiredDataDirectory(options);
    const db = prepare(dataDirectory);
    db.close();
    process.stdout.write(JSON.stringify({ok: true, command: 'migrate', database: DATABASE_FILE}) + '\\n');
    return;
  }
  if (command === 'backup') {
    const dataDirectory = requiredDataDirectory(options);
    const output = options.output;
    if (typeof output !== 'string' || !path.isAbsolute(output)) throw new Error('backup requires --output with an absolute external file path.');
    const db = prepare(dataDirectory);
    try {
      db.exec('PRAGMA wal_checkpoint(FULL)');
    } finally {
      db.close();
    }
    fs.mkdirSync(path.dirname(output), {recursive: true});
    fs.copyFileSync(databasePath(dataDirectory), output);
    process.stdout.write(JSON.stringify({ok: true, command: 'backup', bytes: fs.statSync(output).size}) + '\\n');
    return;
  }
  if (command === 'user' && positional[1] === 'add') {
    const dataDirectory = requiredDataDirectory(options);
    const username = options.username;
    const password = options.password;
    if (!username || !password) throw new Error('user add requires --username and --password.');
    const roles = String(options.roles ?? '').split(',').map(role => role.trim()).filter(Boolean);
    if (!roles.length) throw new Error('user add requires --roles with at least one declared role id.');
    const db = prepare(dataDirectory);
    try {
      const account = await createUserAccount(db, {username, password, roles});
      process.stdout.write(JSON.stringify({ok: true, command: 'user add', account}) + '\\n');
    } finally {
      db.close();
    }
    return;
  }
  if (command === 'user' && positional[1] === 'disable') {
    const dataDirectory = requiredDataDirectory(options);
    const db = prepare(dataDirectory);
    try {
      process.stdout.write(JSON.stringify({ok: true, command: 'user disable', account: disableUser(db, options.username)}) + '\\n');
    } finally {
      db.close();
    }
    return;
  }
  if (command === 'user' && positional[1] === 'list') {
    const dataDirectory = requiredDataDirectory(options);
    const db = prepare(dataDirectory);
    try {
      const accounts = db.prepare('SELECT user_id, username, role_ids_json, disabled FROM aisep_auth_users ORDER BY username').all()
        .map(row => ({actorId: row.user_id, username: row.username, roles: JSON.parse(row.role_ids_json), disabled: row.disabled === 1}));
      process.stdout.write(JSON.stringify({ok: true, command: 'user list', accounts}) + '\\n');
    } finally {
      db.close();
    }
    return;
  }
  throw new Error(USAGE);
}

main().catch(error => {
  process.stderr.write('${ctx.managementEntryPoint}: ' + error.message + '\\n');
  process.exit(1);
});
`;
}

function serverModule(ctx) {
  return `#!/usr/bin/env node
// Deterministic application process for ${oneLine(ctx.title, 120)}.
// Protocol: ${ctx.protocol}
// Seeded by the platform: lifecycle, health, static hosting and the auth boundary are
// fixed. The business surface is delegated to ./lib/http.mjs.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {openDatabase, openExtStore, runMigrations, seedCollectionRows} from './lib/db.mjs';
import {CSRF_HEADER, handleAuthRequest, requireSession, requireMutationSession, verifyCsrf} from './lib/auth.mjs';
import {executeQuery} from './lib/repository.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY_BYTES = 1024 * 1024;
const STATIC_TYPES = new Map([
  ['/index.html', 'text/html; charset=utf-8'],
  ['/app.js', 'text/javascript; charset=utf-8'],
  ['/auth.js', 'text/javascript; charset=utf-8'],
  ['/styles.css', 'text/css; charset=utf-8'],
  ['/theme.css', 'text/css; charset=utf-8'],
]);

function parseArgs(argv) {
  const value = {host: '127.0.0.1', port: 0, dataDirectory: null};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--desktop') {value.desktop=true;value.dataDirectory=path.resolve(here,'../data');}
    else if (arg === '--host') value.host = argv[++index];
    else if (arg === '--port') value.port = Number.parseInt(argv[++index], 10);
    else if (arg === '--data-dir') value.dataDirectory = argv[++index];
    else if (arg.startsWith('--host=')) value.host = arg.slice(7);
    else if (arg.startsWith('--port=')) value.port = Number.parseInt(arg.slice(7), 10);
    else if (arg.startsWith('--data-dir=')) value.dataDirectory = arg.slice(11);
  }
  return value;
}

export function sendJson(res, statusCode, payload, headers = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...headers,
  });
  res.end(body);
}

export function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.destroy();
        reject(Object.assign(new Error('Request body is too large.'), {statusCode: 413}));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch {
        reject(Object.assign(new Error('Request body must be valid JSON.'), {statusCode: 400}));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(res, url) {
  const relative = url.pathname === '/' ? '/index.html' : url.pathname;
  const type = STATIC_TYPES.get(relative);
  if (!type) return false;
  let body;
  try { body = fs.readFileSync(path.join(here, 'public', relative.slice(1))); } catch {
    sendJson(res, 500, {error: {code: 'STATIC_FAILED', message: 'The public application file is unavailable.'}});
    return true;
  }
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  });
  res.end(body);
  return true;
}

const args = parseArgs(process.argv.slice(2));
if (!args.dataDirectory || !path.isAbsolute(args.dataDirectory)) {
  process.stderr.write('${ctx.entryPoint} requires --data-dir with an absolute external directory.\\n');
  process.exit(2);
}
if (!Number.isInteger(args.port) || args.port < 0 || args.port > 65535) {
  process.stderr.write('${ctx.entryPoint} requires --port between 0 and 65535.\\n');
  process.exit(2);
}

let business = null;
try {
  business = await import('./lib/http.mjs');
} catch (error) {
  process.stderr.write('The business HTTP module could not be loaded: ' + error.message + '\\n');
  process.exit(1);
}
if (typeof business.handleApiRequest !== 'function') {
  process.stderr.write('./lib/http.mjs must export handleApiRequest(req, res, ctx).\\n');
  process.exit(1);
}
let extensions = null;
try {
  extensions = await import('./lib/extensions.mjs');
} catch { /* optional domain extension layer */ }

const db = openDatabase(args.dataDirectory);
const extStore = openExtStore(args.dataDirectory);
try {
  runMigrations(db, path.join(here, 'migrations'));
  seedCollectionRows(db);${ctx.recordTransitions?.length?`
  const {migrateStoredRecords}=await import('./lib/repository.mjs');
  migrateStoredRecords(db);`:''}
} catch (error) {
  process.stderr.write('Unable to initialise the application database: ' + error.message + '\\n');
  extStore.close();
  db.close();
  process.exit(1);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  try {
    if (req.method === 'GET' && url.pathname === ${JSON.stringify(ctx.healthPath)}) {
      sendJson(res, 200, {ok: true});
      return;
    }
    const resolved = requireSession(req, db);
    const principal = resolved.session?.principal ?? null;
    const ctx = {db, extStore, url, principal, readJson, sendJson,
      session: resolved.session ? {principal: resolved.session.principal,
        verifyCsrf: token => verifyCsrf(resolved.session, token)} : null};
    if (await handleAuthRequest(req, res, ctx)) return;
    if (req.method === 'GET' && serveStatic(res, url)) return;
    if (url.pathname === '/api/ext/meta' && String(req.method ?? 'GET').toUpperCase() === 'GET') {
      if (!principal) {
        sendJson(res, 401, {error: {code: 'UNAUTHENTICATED', message: 'Authentication required.'}});
        return;
      }
      const timestamps = {};
      for (const entry of extStore.list('_row_meta')) {
        timestamps[entry.key] = entry.value?.createdAt ?? entry.createdAt;
      }
      sendJson(res, 200, {timestamps});
      return;
    }
    if (url.pathname.startsWith('/api/ext/')) {
      const method = String(req.method ?? 'GET').toUpperCase();
      if (!['GET', 'HEAD'].includes(method)) {
        const auth = requireMutationSession(req, db);
        if (auth.error) {
          sendJson(res, auth.error.statusCode, {error: auth.error});
          return;
        }
        const rawHdr = req.headers[CSRF_HEADER] ?? req.headers['x-csrf-token'];
        const csrf = Array.isArray(rawHdr) ? rawHdr[0] : rawHdr;
        if (!csrf || verifyCsrf(auth.session, csrf) !== true) {
          sendJson(res, 403, {error: {code: 'CSRF_INVALID', message: 'A current CSRF token is required.'}});
          return;
        }
      }
      if (typeof extensions?.handleExtensionRequest === 'function') {
        const handled = await extensions.handleExtensionRequest({
          req, res, url, method, path: url.pathname, principal,
          readJson: () => readJson(req),
          sendJson: (statusCode, payload, headers) => sendJson(res, statusCode, payload, headers),
          extStore,
          executeQuery: (queryId, input = {}) => executeQuery(db, queryId, input, principal),
          listUsers: () => {
            if (!principal) return {};
            const rows = db.prepare('SELECT user_id, username FROM aisep_auth_users ORDER BY username').all();
            return Object.fromEntries(rows.map(r => [r.user_id, r.username]));
          },
        });
        if (handled !== false && res.writableEnded) return;
        if (handled === true) return;
      }
      if (!res.headersSent) sendJson(res, 404, {error: {code: 'NOT_FOUND', message: 'No such extension resource.'}});
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      const handled = await business.handleApiRequest(req, res, ctx);
      if (handled !== false) return;
    }
    sendJson(res, 404, {error: {code: 'NOT_FOUND', message: 'No such resource.'}});
  } catch (error) {
    if (!res.headersSent) sendJson(res, error?.statusCode ?? 500, {error: {code: 'INTERNAL_ERROR', message: error?.message ?? 'The request could not be completed.'}});
    else try { res.end(); } catch { /* already closed */ }
  }
});

server.on('error', error => {
  process.stderr.write('Unable to start the application server: ' + error.message + '\\n');
  try { extStore.close(); } catch { /* best effort */ }
  try { db.close(); } catch { /* best effort */ }
  process.exit(1);
});

server.listen(args.port, args.host, () => {
  if(args.desktop){
    console.log(${JSON.stringify(ctx.desktopLocale==='zh-CN'?'浏览器打开以下地址。请保持本窗口开启，按 Ctrl+C 关闭应用。':'Open this address in a browser. Keep this window open and press Ctrl+C to stop.')});
    console.log('http://127.0.0.1:'+server.address().port+'/');return;
  }
  process.stdout.write(JSON.stringify({schema: 'aisep-generated-application-ready/1', port: server.address().port}) + '\\n');
});

let stopping = false;
function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  server.close(() => {
    try { extStore.close(); } catch { /* best effort */ }
    try { db.close(); } catch { /* best effort */ }
    process.exit(0);
  });
  setTimeout(() => {
    try { extStore.close(); } catch { /* best effort */ }
    try { db.close(); } catch { /* best effort */ }
    process.exit(0);
  }, 3000).unref();
  process.stderr.write('Received ' + signal + '; shutting down.\\n');
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
`;
}

function publicAuthJs() {
  return `/** Browser transport for the server session. Identity and roles always come from the
 * server session; this module never sends identity or role claims. */
let csrfToken = null;
let activeUser = null;
// Serialize ordinary sign-in refresh and submission across tabs for this origin.
// Never re-submit a command or send an old draft on behalf of another user.
const exclusive = task => navigator.locks?.request ? navigator.locks.request('desktop-account',task) : task();
const changed = () => ({ok:false,status:401,data:{error:{message:'Sign in again'}}});

async function parse(response) {
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = {error: {message: text}}; }
  return {ok: response.ok, status: response.status, data};
}

async function transport(path, options = {}) {
  const method = options.method || 'GET';
  const headers = {Accept: 'application/json'};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && method !== 'HEAD' && csrfToken) headers['X-CSRF-Token'] = csrfToken;
  const response = await fetch(path, {method, headers, credentials: 'same-origin',
    body: options.body === undefined ? undefined : JSON.stringify(options.body)});
  return parse(response);
}

function remember(result) {
  if (result.ok) {
    csrfToken = result.data?.csrfToken || null;
    activeUser = result.data?.principal?.actorId ?? null;
  }
  return result;
}

export function request(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return transport(path, options);
  const user = activeUser;
  return exclusive(async () => {
    if (user == null || activeUser !== user) return changed();
    const current = await transport('/auth/session');
    if (!current.ok) return current;
    if (current.data?.principal?.actorId !== user) {
      activeUser = null;
      csrfToken = null;
      return changed();
    }
    remember(current);
    return transport(path, options);
  });
}

export function loadSession() {
  return exclusive(async () => remember(await transport('/auth/session')));
}

export function login(username, password) {
  return exclusive(async () => remember(await transport('/auth/login', {method:'POST',body:{username,password}})));
}

export function register(username, password) {
  return exclusive(async () => remember(await transport('/auth/register', {method:'POST',body:{username,password}})));
}

export async function logout() {
  const result = await request('/auth/logout', {method:'POST',body:{}});
  if (result.ok || result.status === 401) { activeUser = null; csrfToken = null; }
  return result;
}

export function hasCsrfToken() {
  return typeof csrfToken === 'string' && csrfToken.length > 0;
}
`;
}

function publicResetCss() {
  return `/* Deterministic neutral reset and accessibility base. Domain styling lives in theme.css. */
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
[hidden] { display: none !important; }
:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
img, svg { display: block; max-width: 100%; }
button, input, textarea, select { font: inherit; }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
`;
}

function publicStylesCss(ctx) {
  return `/* Deterministic application styles for ${oneLine(ctx.title, 100)}. Presentation only. */
:root {
  --ink: #0f172a;
  --muted: #64748b;
  --paper: #f4f6f9;
  --surface: #ffffff;
  --line: #e2e8f0;
  --accent: #0f766e;
  --accent-strong: #115e59;
  --accent-soft: #ecfdf5;
  --danger: #dc2626;
  --warn: #b45309;
  --shadow: 0 1px 3px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04);
  color: var(--ink);
  background: var(--paper);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  line-height: 1.55;
}
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; }
header.app-header {
  position: sticky; top: 0; z-index: 20;
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
  padding: 14px clamp(16px, 4vw, 48px);
  border-bottom: 1px solid var(--line);
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(8px);
}
header.app-header h1 { margin: 0; font-size: 1.15rem; font-weight: 700; letter-spacing: -0.01em; color: var(--ink); }
header.app-header .who { color: var(--muted); font-size: 0.85rem; }
main { width: min(860px, calc(100% - 32px)); margin: 0 auto; padding: 24px 0 64px; }
section.panel {
  background: var(--surface); border: 1px solid var(--line); border-radius: 14px;
  padding: 18px 20px; margin-bottom: 16px; box-shadow: var(--shadow);
}
section.panel h2 { margin: 0 0 12px; font-size: 1rem; font-weight: 600; color: var(--ink); }
.auth-shell { max-width: 440px; margin: 24px auto; }
form.inline { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; align-items: end; }
label { display: grid; gap: 6px; font-size: 0.82rem; font-weight: 500; color: var(--muted); }
input, select, textarea, button { font: inherit; }
input, select, textarea {
  width: 100%; padding: 9px 12px; border: 1px solid var(--line); border-radius: 10px;
  background: #fff; color: var(--ink); transition: border-color 0.15s, box-shadow 0.15s;
}
input:focus, select:focus, textarea:focus {
  outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px rgba(15, 118, 110, 0.12);
}
button {
  border: 0; border-radius: 10px; padding: 9px 16px; background: var(--accent);
  color: #fff; font-weight: 600; font-size: 0.88rem; cursor: pointer; transition: background 0.15s, transform 0.1s;
}
button:hover { background: var(--accent-strong); }
button:active { transform: translateY(0.5px); }
button[disabled] { opacity: 0.5; cursor: not-allowed; }
button.secondary { background: #fff; color: var(--ink); border: 1px solid var(--line); font-weight: 500; }
button.secondary:hover { background: #f8fafc; border-color: #cbd5e1; }
table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
th { color: var(--muted); font-weight: 600; font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.04em; }
.badge { display: inline-flex; align-items: center; padding: 2px 9px; border-radius: 999px; border: 1px solid var(--line); font-size: 0.75rem; background: #f8fafc; }
.badge.hidden { color: var(--danger); border-color: currentColor; }
.badge.visible { color: var(--accent-strong); border-color: currentColor; background: var(--accent-soft); }
.state, .banner { padding: 11px 14px; border-radius: 10px; background: #f1f5f9; color: var(--muted); font-size: 0.88rem; border: 1px solid var(--line); }
.banner.ok { color: var(--accent-strong); background: var(--accent-soft); border-color: #a7f3d0; }
.state.error, .banner.error { color: var(--danger); background: #fef2f2; border-color: #fecaca; }
.state.denied, .banner.denied { color: var(--warn); background: #fffbeb; border-color: #fde68a; font-weight: 500; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.stack { display: grid; gap: 14px; }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.split { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; flex-wrap: wrap; }
.user-chip { display: inline-flex; align-items: center; gap: 8px; padding: 4px 10px 4px 4px; border-radius: 999px; background: #f8fafc; border: 1px solid var(--line); font-size: 0.85rem; font-weight: 500; color: var(--ink); }
.avatar {
  width: 28px; height: 28px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center;
  background: var(--accent-soft); color: var(--accent-strong); font-weight: 700; font-size: 0.78rem; flex-shrink: 0; border: 1px solid #99f6e4;
}
.composer { display: grid; gap: 10px; }
.composer textarea { min-height: 82px; resize: vertical; }
.composer-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.feed { display: grid; gap: 12px; }
.card, .post-card {
  border: 1px solid var(--line); border-radius: 14px; padding: 16px 18px;
  background: #fff; display: grid; gap: 10px; box-shadow: var(--shadow);
}
.card-head, .post-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.card-meta, .post-meta { color: var(--muted); font-size: 0.82rem; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.card-body, .post-text { white-space: pre-wrap; word-break: break-word; font-size: 0.96rem; color: var(--ink); margin: 0; }
.card-actions, .post-footer { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding-top: 4px; }
.chip-btn {
  display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border-radius: 999px;
  border: 1px solid var(--line); background: #f8fafc; color: var(--ink); font-size: 0.82rem; font-weight: 500;
}
.chip-btn:hover { background: #f1f5f9; border-color: #cbd5e1; }
.chip-btn.active { background: var(--accent-soft); border-color: #5eead4; color: var(--accent-strong); font-weight: 600; }
.nested, .thread { border-left: 2px solid var(--line); padding-left: 14px; display: grid; gap: 8px; margin-top: 6px; }
.reply-item { padding: 8px 12px; border-radius: 10px; background: #f8fafc; display: grid; gap: 4px; }
.reply-form { display: flex; gap: 8px; align-items: center; margin-top: 4px; }
.reply-form input { flex: 1; padding: 7px 10px; font-size: 0.86rem; }
.reply-form button { padding: 7px 13px; font-size: 0.82rem; }
.muted { color: var(--muted); font-size: 0.84rem; }
.pill { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; border: 1px solid var(--line); background: var(--paper); font-size: 0.8rem; color: var(--ink); }
.empty { padding: 24px 16px; text-align: center; color: var(--muted); border: 1px dashed #cbd5e1; border-radius: 12px; background: #f8fafc; }
[hidden] { display: none !important; }
@media (max-width: 640px) { header.app-header { flex-direction: column; align-items: flex-start; } }
`;
}

function readme(ctx) {
  const operationLines = ctx.operations.map(operation => `- \`${operation.method} ${operation.path}\` — \`${operation.operationId}\``);
  const roleLine = ctx.roles.length ? ctx.roles.map(role => `\`${role}\``).join(', ') : 'the adopted role IDs';
  const migrationLines = ctx.migrations.map(migration => `- \`${migration.relative}\` (\`${migration.id}\`)`);
  return `# ${ctx.title}

${oneLine(ctx.model?.goals?.[0]?.text ?? ctx.title, 400)}

This package is an independent Node process with local SQLite persistence. It ships no
external dependencies, no default accounts and no credentials.

## Requirements

- Node.js 22.5 or newer (built-in \`node:sqlite\`).
- No package installation is required.

## Local desktop use

In the extracted application folder, run \`npm run setup\` to create an account. Choose the numbered role, enter a password twice and confirm. Run \`npm start\` and open the printed local URL. The database lives in the sibling \`data\` folder. Closing the server preserves records. A new copy starts empty. Keep the two code folders together.

## Operator setup

Provision independent local accounts before signing in:

\`\`\`text
node ${ctx.managementEntryPoint} migrate --data-dir <absolute directory>
node ${ctx.managementEntryPoint} setup --data-dir <absolute directory>
node ${ctx.managementEntryPoint} user disable --username <name> --data-dir <absolute directory>
\`\`\`

Only the declared role IDs ${roleLine} are accepted. Passwords are stored as salted scrypt
hashes; session and CSRF tokens are stored only as SHA-256 hashes and travel in an
HttpOnly SameSite=Strict cookie. Actor identity and roles are resolved from the server
session on every request and are never accepted from a request body or a caller header.

## Run

\`\`\`text
node ${ctx.entryPoint} --host 127.0.0.1 --port 0 --data-dir <absolute directory>
\`\`\`

The process prints one readiness line and then serves the application:

\`\`\`json
{"schema":"aisep-generated-application-ready/1","port":12345}
\`\`\`

\`GET ${ctx.healthPath}\` returns \`{"ok":true}\`. The public web entry is \`/\`.

## Management

\`\`\`text
node ${ctx.managementEntryPoint} migrate --data-dir <absolute directory>
node ${ctx.managementEntryPoint} backup --data-dir <absolute directory> --output <absolute file>
node ${ctx.managementEntryPoint} user list --data-dir <absolute directory>
\`\`\`

Management commands terminate and report failure with a nonzero exit status. The SQLite
file and all mutable data live outside the immutable package.

## Database

SQLite schema from the adopted contract, applied as ordered migrations:

${migrationLines.join('\n')}

Identity tables (\`aisep_auth_users\`, \`aisep_auth_sessions\`) are owned by the platform
migration and are never business collections.

## HTTP operations

${operationLines.join('\n')}

- \`POST /auth/login\`, \`POST /auth/logout\`, \`GET /auth/session\`
- \`GET ${ctx.healthPath}\`

Every mutation requires a valid server session and a \`X-CSRF-Token\` header whose value
was returned by \`/auth/login\` or \`/auth/session\`. The recorded trace is the authority;
the application never trusts caller-supplied identity.
`;
}

function rootIndexHtml(ctx) {
  const title = escapeHtml(ctx.title);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${escapeHtml(oneLine(ctx.title, 160))} preview shell; the business application runs in its own local Node process.">
  <link rel="icon" href="./assets/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="./styles.css">
</head>
<body>
  <header class="preview-header">
    <a class="brand" href="./index.html" aria-label="${title} home">
      <img src="./assets/favicon.svg" alt="${title} application mark" width="36" height="36">
      <span>
        <strong>${title}</strong>
        <small>Application preview</small>
      </span>
    </a>
    <a class="open-link" href="./application/public/index.html">Open application</a>
  </header>

  <main>
    <section class="hero">
      <p class="eyebrow">Local application</p>
      <h1>${title}</h1>
      <p class="lede">This shell introduces the generated application. The application itself runs from its own
      package with an external data directory and local SQLite persistence.</p>
      <p class="actions">
        <a class="button" href="./application/public/index.html">Open the application</a>
        <a class="text-link" href="./application/README.md">Operator setup</a>
      </p>
    </section>
    <section class="notes" aria-label="How to run">
      <article>
        <h2>Provision accounts</h2>
        <p>Accounts are created by an operator command; no credentials ship with the package.</p>
      </article>
      <article>
        <h2>Start the process</h2>
        <p>The application prints one readiness line and serves the declared HTTP operations.</p>
      </article>
      <article>
        <h2>Keep data external</h2>
        <p>The SQLite file and mutable state live outside the immutable application package.</p>
      </article>
    </section>
  </main>

  <footer><span>${title}</span><span>Preview shell · no business logic</span></footer>
  <script type="module" src="./app.js"></script>
</body>
</html>
`;
}

function rootAppJs() {
  return `/** Preview shell only. Business behavior lives in the application package. */
for (const link of document.querySelectorAll('a[href]')) {
  link.addEventListener('click', () => document.body.classList.add('is-leaving'));
}
`;
}

function rootStylesCss(ctx) {
  return `/* Deterministic preview shell styles for ${oneLine(ctx.title, 100)}. */
:root {
  --ink: #17211d;
  --muted: #5b6a63;
  --paper: #f6f4ee;
  --surface: #fffdf9;
  --line: #d8d2c4;
  --accent: #2c5b4e;
  font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif;
  color: var(--ink);
  background: var(--paper);
}
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; }
a { color: inherit; }
.preview-header { display: flex; align-items: center; justify-content: space-between; gap: 18px;
  padding: 20px clamp(18px, 5vw, 56px); border-bottom: 1px solid var(--line); background: var(--surface); }
.brand { display: flex; align-items: center; gap: 12px; text-decoration: none; }
.brand strong { display: block; font-family: Georgia, "Times New Roman", serif; font-size: 1.1rem; }
.brand small { display: block; color: var(--muted); font-size: 0.78rem; }
.open-link { text-decoration: none; font-weight: 600; font-size: 0.85rem; border: 1px solid var(--line); border-radius: 9px; padding: 9px 13px; }
main { width: min(1040px, calc(100% - 36px)); margin: 0 auto; padding: 56px 0 48px; }
.hero { max-width: 820px; }
.eyebrow { margin: 0 0 10px; color: var(--accent); text-transform: uppercase; letter-spacing: 0.12em; font-size: 0.76rem; font-weight: 700; }
h1 { margin: 0; font-family: Georgia, "Times New Roman", serif; font-size: clamp(2rem, 5vw, 3.6rem); line-height: 1.05; letter-spacing: -0.02em; }
.lede { margin: 20px 0 0; color: var(--muted); max-width: 680px; font-size: 1rem; }
.actions { display: flex; align-items: center; gap: 18px; flex-wrap: wrap; margin: 26px 0 0; }
.button { text-decoration: none; background: var(--accent); color: #fff; border-radius: 10px; padding: 11px 17px; font-weight: 600; font-size: 0.9rem; }
.text-link { font-weight: 600; font-size: 0.88rem; }
.notes { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px; margin-top: 48px; }
.notes article { background: var(--surface); border: 1px solid var(--line); border-radius: 14px; padding: 20px; }
.notes h2 { margin: 0 0 8px; font-size: 1rem; }
.notes p { margin: 0; color: var(--muted); font-size: 0.9rem; }
footer { width: min(1040px, calc(100% - 36px)); margin: 0 auto; padding: 16px 0 28px; border-top: 1px solid var(--line);
  display: flex; justify-content: space-between; gap: 14px; color: var(--muted); font-size: 0.8rem; }
body.is-leaving { opacity: 0.75; transition: opacity 140ms ease; }
@media (max-width: 720px) { .preview-header { flex-direction: column; align-items: flex-start; } footer { flex-direction: column; } }
`;
}

function designMd(ctx) {
  const roleLine = ctx.roles.length ? ctx.roles.map(role => `\`${role}\``).join(', ') : 'the adopted roles';
  const queryLines = ctx.queries.map(query => `- \`${query.id}\`: inputs ${query.inputs.length ? query.inputs.map(input => `\`${input.id}\``).join(', ') : '(none)'}; `
    + `predicate \`${query.predicateOp}\`${query.filterCount ? ` with ${query.filterCount} filter(s)` : ''}; `
    + `order ${query.orderBy.length ? query.orderBy.map(key => `\`${key}\``).join(', ') : '(source order)'}.`);
  return `# ${ctx.title} — design

## Identity

The application identity is **${ctx.title}**. Visible headers, browser titles, favicons and
accessible names use that identity; no generator branding appears inside the application.

## Roles

Two declared caller roles: ${roleLine}. Authorization is always the server session's role
set; no request field or header grants a role.

## Persistence

SQLite stores each declared collection as a validated JSON list column. Ordered migrations
are byte-exact to the adopted contract:

${ctx.migrations.map(migration => `- \`${migration.relative}\``).join('\n')}

Mutable data lives in an external \`--data-dir\`; the package stays immutable.

## Queries

${queryLines.length ? queryLines.join('\n') : '- (no declared queries)'}

## Process and HTTP

The server binds loopback, prints one readiness line with schema
\`aisep-generated-application-ready/1\`, and exposes \`${ctx.healthPath}\`. Commands and
queries use the declared paths and request/response shapes.

## Boundaries

Independent runtime verification, publication, deployment and human business acceptance
remain platform-owned and pending. The preview shell at the workspace root contains no
business logic.
`;
}

function faviconSvg(ctx) {
  const initials = oneLine(ctx.title, 40).split(/\s+/u).filter(Boolean).slice(0, 2).map(word => word[0].toUpperCase()).join('') || 'A';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" role="img" aria-label="${escapeHtml(ctx.title)} mark">
  <rect width="32" height="32" rx="8" fill="#2c5b4e"/>
  <text x="16" y="21" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="700" fill="#f6f4ee">${escapeHtml(initials)}</text>
</svg>
`;
}

function generatedContract(ctx, sealedFiles) {
  const bindings = ctx.contractBindings.map(binding => ({...binding, bindingId: binding?.id ?? null}));
  const files = sealedFiles.map(file => ({path: file.path, sha256: sha256(file.bytes), bytes: Buffer.byteLength(file.bytes)}))
    .sort((left, right) => left.path.localeCompare(right.path, 'en'));
  return jsonText({
    schema: 'aisep-rdl-generated-contract/1',
    packageIdentity: ctx.packageIdentity,
    bindings,
    files,
    unimplemented: [],
  });
}

/**
 * The complete semantic RDL service, derived from the compiled specification.
 *
 * It is a plain-Node AST interpreter with no dependencies: the compiled native model and
 * query module are embedded verbatim, and `application/native/specification.json` is used
 * instead whenever the adopted profile publishes it. Writing this engine by hand was the
 * single most expensive A2 activity (the model re-typed the same semantics and re-hashed
 * the contract), so the platform owns it and the model only writes the Web application.
 */
/**
 * The minimal specification the seeded service actually evaluates at runtime.
 *
 * The full compiled specification carries review metadata (sourceRefs, presentation,
 * acceptance, scenarios, semantic plans, result/projection type trees). None of it is
 * needed to execute a guard, an effect or a query, so the embedded fallback keeps only
 * the evaluated structure — which is what makes the service small enough to never need
 * reading.
 */
function runtimeSpecification(ctx) {
  const strip = value => {
    if (Array.isArray(value)) return value.map(strip);
    if (!value || typeof value !== 'object') return value;
    const result = {};
    for (const [key, entry] of Object.entries(value)) {
      if (['valueType', 'nullable', 'nonEmpty', 'sourceRefs', 'elementType', 'resultType', 'schema', 'imports'].includes(key)) continue;
      result[key] = strip(entry);
    }
    return result;
  };
  const fields = field => (typeof field?.id === 'string' ? {id: field.id} : null);
  return {
    model: {
      entities: list(ctx.model?.entities).map(entity => ({
        id: entity.id,
        fields: list(entity.fields).map(field => ({
          id: field.id,
          ...(field?.valueType?.kind ? {
            valueType: {
              kind: field.valueType.kind,
              ...(field.valueType.kind === 'list' && field.valueType.elementType?.kind === 'record' ? {
                elementFields: list(field.valueType.elementType.fields)
                  .map(column => column?.id + ':' + (column?.valueType?.kind ?? 'text')).join(','),
              } : {}),
            },
          } : {}),
          ...(Object.hasOwn(field, 'default') ? {default: field.default} : {}),
        })),
      })),
      roles: list(ctx.model?.roles).map(role => ({id: role.id})),
      actions: list(ctx.model?.actions).map(action => ({
        id: action.id,
        ...(typeof action.entityId === 'string' ? {entityId: action.entityId} : {}),
        allowedRoles: list(action.allowedRoles),
        inputFields: list(action.inputFields).map(fields).filter(Boolean),
        ...(action.guard ? {guard: strip(action.guard)} : {}),
        effects: list(action.effects).map(effect => ({fieldId: effect.fieldId, value: strip(effect.value)})),
        ...(list(action.notices).length ? {notices: list(action.notices).map(notice => ({
          ...(notice.status ? {status: notice.status} : {}),
          ...(notice.message ? {message: notice.message} : {}),
          ...(notice.condition ? {condition: strip(notice.condition)} : {}),
        }))} : {}),
      })),
      constraints: list(ctx.model?.constraints).map(constraint => ({
        id: constraint.id,
        ...(constraint.text ? {text: constraint.text} : {}),
        ...(constraint.condition ? {condition: strip(constraint.condition)} : {}),
      })),
    },
    queryModule: {
      queries: list(ctx.queryModule?.queries).map(query => ({
        id: query.id,
        ...(query.source ? {source: strip(query.source)} : {}),
        ...(query.rowVariable ? {rowVariable: query.rowVariable} : {}),
        ...(query.visibility ? {visibility: strip(query.visibility)} : {}),
        ...(query.predicate ? {predicate: strip(query.predicate)} : {}),
        ...(query.projection ? {projection: strip(query.projection)} : {}),
        orderBy: list(query.orderBy),
        allowedRoles: list(query.allowedRoles),
        inputFields: list(query.inputFields).map(fields).filter(Boolean),
      })),
    },
  };
}

const interpreterPrelude = `const clone = v => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
const arr = v => (Array.isArray(v) ? v : []);
const obj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
class EvalError extends Error {}
${integerOp}

`;
// Keep existing non-calendar services byte-for-byte independent of this extension.
const dateOperations = `  if (op === 'isDate' || op === 'calendarDay') {
    const day = calendarDay(v(node.arg));
    if (op === 'isDate') return day !== null;
    if (day === null) throw new EvalError('invalid calendar date');
    return day;
  }
`;
const interpreterBody = (calendar = true) => `const MODEL = SPEC.model;
const ACTIONS = arr(MODEL.actions);
const QUERIES = arr(SPEC.queryModule && SPEC.queryModule.queries);
const DEFAULTS = {};
const ELEMENT_DEFAULTS = {};
const declaredDefault = field => {
  const kind = field && field.valueType ? field.valueType.kind : '';
  if (field && Object.hasOwn(field, 'default')) return clone(field.default);
  return kind === 'list' ? [] : kind === 'bool' ? false : kind === 'integer' ? 0 : kind === 'record' ? {} : '';
};
for (const entity of arr(MODEL.entities)) for (const field of arr(entity.fields)) {
  DEFAULTS[field.id] = declaredDefault(field);
  const elements = field && field.valueType ? field.valueType.elementFields : undefined;
  if (field && field.valueType && field.valueType.kind === 'list' && typeof elements === 'string' && elements) {
    const columns = {};
    for (const entry of elements.split(',')) {
      const parts = entry.split(':');
      const id = parts[0];
      if (!id) continue;
      columns[id] = declaredDefault({valueType: {kind: parts[1] || 'text'}});
    }
    ELEMENT_DEFAULTS[field.id] = columns;
  }
}
function withElementDefaults(fieldId, rows) {
  const columns = ELEMENT_DEFAULTS[fieldId];
  if (!columns || !Array.isArray(rows)) return rows;
  return rows.map(row => {
    if (!obj(row)) return row;
    const filled = {...row};
    for (const [column, value] of Object.entries(columns)) {
      if (!Object.hasOwn(filled, column) || filled[column] === undefined) filled[column] = clone(value);
    }
    return filled;
  });
}
function resolveWorld(world) {
  const resolved = {...DEFAULTS};
  if (obj(world)) for (const [key, value] of Object.entries(world)) resolved[key] = clone(value);
  // Existing V1 rows may predate a V2 column: fill declared defaults without overwriting.
  for (const fieldId of Object.keys(ELEMENT_DEFAULTS)) resolved[fieldId] = withElementDefaults(fieldId, resolved[fieldId]);
  return resolved;
}
function compare(op, left, right) {
  if (op === 'eq') return same(left, right);
  if (op === 'ne') return !same(left, right);
  const type = typeof left;
  if (type !== typeof right || !['number', 'string', 'boolean'].includes(type)) throw new EvalError('incomparable operands');
  return op === 'lt' ? left < right : op === 'lte' ? left <= right : op === 'gt' ? left > right : left >= right;
}
function keyed(row, key) {
  return obj(row) && obj(key) && Object.entries(key).every(([column, value]) => same(row[column], value));
}
function bind(node, ctx, row, expression) {
  const bindings = {...ctx.bindings};
  bindings[node.as || 'row'] = row;
  return evaluate(expression, {...ctx, bindings});
}
function evaluate(node, ctx) {
  if (!obj(node) || typeof node.op !== 'string') throw new EvalError('unsupported node');
  const v = operand => evaluate(operand, ctx);
  const op = node.op;
  if (op === 'literal') return clone(node.value);
  if (op === 'field') {
    if (Object.hasOwn(ctx.world, node.id)) return clone(ctx.world[node.id]);
    if (Object.hasOwn(ctx.input, node.id)) return clone(ctx.input[node.id]);
    return Object.hasOwn(DEFAULTS, node.id) ? clone(DEFAULTS[node.id]) : null;
  }
  if (op === 'input') return Object.hasOwn(ctx.input, node.id) ? clone(ctx.input[node.id]) : null;
  if (op === 'hasRole') return ctx.actorRoles.includes(node.roleId);
  if (op === 'required') return v(node.arg) != null;
  if (op === 'in') {
    const value = v(node.arg), options = node.options.map(v);
    if (value == null || options.some(item => item == null)) throw new EvalError('membership requires known values');
    return options.some(item => same(item, value));
  }
  if (op === 'text') {
    let text = '';
    for (const part of node.parts) {
      const value = v(part);
      if (value == null) throw new EvalError('missing text component');
      text += String(value);
      if (text.length > 20000) throw new EvalError('text exceeds 20000 characters');
    }
    return text;
  }
  if (op === 'actorId') return ctx.actorId === undefined ? null : ctx.actorId;
  if (op === 'variable') {
    if (!Object.hasOwn(ctx.bindings, node.name)) throw new EvalError('unbound variable');
    return clone(ctx.bindings[node.name]);
  }
  if (op === 'get') {
    const record = v(node.record);
    if (!obj(record)) throw new EvalError('get requires a record');
    return Object.hasOwn(record, node.fieldId) ? clone(record[node.fieldId]) : null;
  }
  if (op === 'record') {
    const record = {};
    for (const [key, expression] of Object.entries(node.fields || {})) record[key] = v(expression);
    return record;
  }
  if (op === 'list') return arr(node.items).map(item => v(item));
  if (op === 'concat') {
    const result = [...arr(v(node.left)), ...arr(v(node.right))];
    if (result.length > 256) throw new EvalError('list exceeds 256 items');
    return result;
  }
  if (op === 'arithmetic') {
    const left = v(node.left), right = v(node.right);
    if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right)) throw new EvalError('integer operands required');
    const n=integerOp(node.operator,BigInt(left),BigInt(right));
    if(n===null)throw new EvalError('division by zero');
    if(!Number.isSafeInteger(Number(n)))throw new EvalError('integer overflow');
    return Number(n);
  }
  if (op === 'appendRecord') return [...arr(v(node.from || node.collection || node.list)), clone(node.record || node.value)];
  if (op === 'append') return [...arr(v(node.left || node.list)), v(node.items || node.item)];
  if (op === 'compare') return compare(node.operator, v(node.left), v(node.right));
  if (op === 'all') return arr(node.args).every(item => v(item) === true);
  if (op === 'any' || op === 'or') return arr(node.args).some(item => v(item) === true);
  if (op === 'not') return v(node.arg === undefined ? node.argument : node.arg) !== true;
  if (op === 'if') {
    const parts = Array.isArray(node.args) ? node.args : [node.condition, node.then, node.else];
    return v(parts[0]) === true ? v(parts[1]) : v(parts[2]);
  }
  if (op === 'some' || op === 'every' || op === 'filter') {
    return arr(v(node.collection))[op](row => bind(node, ctx, row, node.predicate) === true);
  }
  if (op === 'map') return arr(v(node.collection)).map(row => bind(node, ctx, row, node.value));
  if (op === 'only') {
    const rows = arr(v(node.collection));
    if (rows.length !== 1) throw new EvalError('only requires exactly one record');
    return clone(rows[0]);
  }
  if (op === 'count') return arr(v(node.collection)).length;
  if (op === 'sum') {
    const operands = v(node.collection);
    if (!Array.isArray(operands)) throw new EvalError('sum requires a list');
    let total = 0;
    for (const value of operands) {
      if (!Number.isSafeInteger(value) || !Number.isSafeInteger(total + value)) throw new EvalError('invalid integer sum');
      total += value;
    }
    return total;
  }
${calendar ? dateOperations : ''}  if (op === 'nonBlank' || op === 'textLength') {
    const text = v(node.arg);
    if (typeof text !== 'string') throw new EvalError('text operand required');
    const trimmed = text.trim();
    return op === 'textLength' ? Array.from(trimmed).length : trimmed.length > 0;
  }
  if (op === 'update') {
    const record = v(node.record);
    if (!obj(record)) throw new EvalError('update requires a record');
    const next = clone(record);
    for (const [key, expression] of Object.entries(node.fields || {})) next[key] = v(expression);
    return next;
  }
  if (op === 'hasKey' || op === 'readByKey' || op === 'updateByKey') {
    const key = {};
    for (const [column, expression] of Object.entries(node.key || {})) key[column] = v(expression);
    const rows = arr(v(node.from)), matches = row => keyed(row, key);
    if (op === 'hasKey') return rows.some(matches);
    if (op === 'readByKey') {
      const found = rows.filter(matches);
      if (found.length !== 1) throw new EvalError('readByKey requires exactly one record');
      return Object.hasOwn(found[0], node.fieldId) ? clone(found[0][node.fieldId]) : null;
    }
    return rows.map(row => {
      const next = clone(row);
      if (!matches(row)) return next;
      const bound = {...ctx, bindings: {...ctx.bindings, keyedRow: row}};
      for (const [column, expr] of Object.entries(node.fields || {})) next[column] = evaluate(expr, bound);
      return next;
    });
  }
  if (op === 'add' || op === 'sub' || op === 'mul') {
    const operands = Array.isArray(node.args) ? node.args.map(v) : [v(node.left), v(node.right)];
    return operands.reduce((left, right) => (op === 'add' ? left + right : op === 'sub' ? left - right : left * right));
  }
  throw new EvalError('unsupported operator ' + op);
}
function noticesFor(action, status, ctx) {
  const out = [];
  for (const notice of arr(action && action.notices)) {
    if (notice.status && notice.status !== status) continue;
    let ok = true;
    if (notice.condition) { try { ok = evaluate(notice.condition, ctx) === true; } catch (error) { ok = false; } }
    if (ok && notice.message) {
      const message = typeof notice.message === 'string' ? notice.message : evaluate(notice.message, ctx);
      if (typeof message === 'string' && message) out.push(message);
    }
  }
  return out;
}
function runCommand(id, invocation) {
  const action = ACTIONS.find(entry => entry.id === id);
  const world = resolveWorld(invocation.world);
  const roles = arr(invocation.actorRoles).filter(role => typeof role === 'string');
  if (!action) return {status: 'blocked', state: world, reasonCodes: ['REFERENCE_UNKNOWN'], notices: []};
  const ctx = {world, input: obj(invocation.input) ? invocation.input : {}, actorRoles: roles,
    actorId: typeof invocation.actorId === 'string' ? invocation.actorId : null, bindings: {}};
  if (arr(action.allowedRoles).length && !action.allowedRoles.some(role => roles.includes(role))) {
    return {status: 'denied', state: world, reasonCodes: ['ROLE_DENIED'], notices: noticesFor(action, 'denied', ctx)};
  }
  let allowed = true;
  try { allowed = action.guard ? evaluate(action.guard, ctx) === true : true; } catch (error) {
    return {status: 'blocked', state: world, reasonCodes: ['DATA_UNAVAILABLE'], notices: []};
  }
  if (!allowed) return {status: 'denied', state: world, reasonCodes: ['GUARD_DENIED'], notices: noticesFor(action, 'denied', ctx)};
  const next = clone(world);
  try { for (const effect of arr(action.effects)) next[effect.fieldId] = evaluate(effect.value, ctx); } catch (error) {
    return {status: 'blocked', state: world, reasonCodes: ['EFFECT_INVALID'], notices: []};
  }
  for (const constraint of arr(MODEL.constraints)) {
    if (!constraint || !constraint.condition) continue;
    let holds = true;
    try { holds = evaluate(constraint.condition, {...ctx, world: next}) === true; } catch (error) { holds = false; }
    if (!holds) {
      const deniedNotices = noticesFor(action, 'denied', ctx);
      return {status: 'denied', state: world, reasonCodes: ['CONSTRAINT_VIOLATION'],
        notices: deniedNotices.length ? deniedNotices : (constraint.text ? [constraint.text] : [])};
    }
  }
  return {status: 'allowed', state: next, reasonCodes: [], notices: noticesFor(action, 'allowed', ctx)};
}
function compareKeys(left, right, key) {
  if (left === null || left === undefined || right === null || right === undefined) {
    const l = left === null || left === undefined, r = right === null || right === undefined;
    if (l && r) return 0;
    return l ? (key.nulls === 'first' ? -1 : 1) : (key.nulls === 'first' ? 1 : -1);
  }
  let c;
  if (typeof left === 'number' && typeof right === 'number') c = left < right ? -1 : left > right ? 1 : 0;
  else if (typeof left === 'boolean' && typeof right === 'boolean') c = left === right ? 0 : left ? 1 : -1;
  else c = String(left) < String(right) ? -1 : String(left) > String(right) ? 1 : 0;
  return key.direction === 'desc' ? -c : c;
}
function runQuery(id, invocation) {
  const query = QUERIES.find(entry => entry.id === id);
  const world = resolveWorld(invocation.world);
  const roles = arr(invocation.actorRoles).filter(role => typeof role === 'string');
  if (!query) return {status: 'blocked', rows: null, reasonCodes: ['REFERENCE_UNKNOWN']};
  if (arr(query.allowedRoles).length && !query.allowedRoles.some(role => roles.includes(role))) {
    return {status: 'denied', rows: null, reasonCodes: ['ROLE_DENIED']};
  }
  const ctx = {world, input: obj(invocation.input) ? invocation.input : {}, actorRoles: roles,
    actorId: typeof invocation.actorId === 'string' ? invocation.actorId : null, bindings: {}};
  const rowVariable = query.rowVariable || 'row';
  const rows = [];
  try {
    for (const row of arr(evaluate(query.source, ctx))) {
      const scopedCtx = {...ctx, bindings: {...ctx.bindings, [rowVariable]: row}};
      if (query.visibility && evaluate(query.visibility, scopedCtx) !== true) continue;
      if (query.predicate && evaluate(query.predicate, scopedCtx) !== true) continue;
      rows.push(evaluate(query.projection, scopedCtx));
    }
  } catch (error) {
    return {status: 'blocked', rows: null, reasonCodes: ['DATA_UNAVAILABLE']};
  }
  const orderBy = arr(query.orderBy);
  const sorted = rows.map((row, index) => ({row, index})).sort((left, right) => {
    for (const key of orderBy) {
      const result = compareKeys(left.row[key.fieldId], right.row[key.fieldId], key);
      if (result !== 0) return result;
    }
    return left.index - right.index;
  }).map(entry => entry.row);
  return {status: 'allowed', rows: sorted, reasonCodes: []};
}
`;

// Both environments execute the same generated semantics. The browser receives
// data separately, so a field label or literal is never interpreted as code.
export function browserBusinessService(candidate) {
  return {specification:runtimeSpecification(candidate),
    source:interpreterPrelude+calendarDay+'\nconst SPEC = bundle.specification;\n'+interpreterBody()};
}

function businessServiceModule(ctx) {
  if (!ctx.specification || !Array.isArray(ctx.model?.actions)) {
    fail('APPLICATION_SCAFFOLD_INVALID', 'A compiled specification with a native model is required to seed the RDL service.');
  }
  const payload = Buffer.from(JSON.stringify(runtimeSpecification(ctx)), 'utf8');
  const calendar = payload.includes('"op":"calendarDay"') || payload.includes('"op":"isDate"');
  const {gzipSync} = process.getBuiltinModule('node:zlib');
  const embedded = gzipSync(payload, {level: 9}).toString('base64');
  const dollars = '$';
  return `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {fileURLToPath} from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const EMBEDDED = JSON.parse(zlib.gunzipSync(Buffer.from('${embedded}', 'base64')).toString('utf8'));
${interpreterPrelude}${calendar ? calendarDay+'\n' : ''}function loadSpecification() {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.resolve(HERE, '..', '..', 'application', 'native', 'specification.json'), 'utf8'));
    const candidate = parsed?.specification || parsed;
    if (Array.isArray(candidate?.model?.actions)) return candidate;
  } catch {}
  return EMBEDDED;
}
const SPEC = loadSpecification();
${interpreterBody(calendar)}function main() {
  const argv = process.argv.slice(2);
  const options = {kind: null, id: null, input: null, output: null};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === 'command' || arg === 'query') options.kind = arg;
    else if (arg === '--id') options.id = argv[++index];
    else if (arg === '--input') options.input = argv[++index];
    else if (arg === '--output') options.output = argv[++index];
    else if (arg.startsWith('--id=')) options.id = arg.slice(5);
    else if (arg.startsWith('--input=')) options.input = arg.slice(8);
    else if (arg.startsWith('--output=')) options.output = arg.slice(9);
  }
  if (!options.kind || !options.id || !options.input || !options.output) {
    process.stderr.write('usage: business-service.mjs command|query --id <id> --input <in.json> --output <out.json>\\n');
    process.exit(2);
  }
  let observation;
  try {
    const parsed = JSON.parse(fs.readFileSync(options.input, 'utf8'));
    const invocation = parsed && parsed.schema === 'aisep-rdl-generated-invocation/1'
      ? {world: parsed.world, input: parsed.input, actorRoles: arr(parsed.actorRoles), actorId: parsed.actorId}
      : {world: parsed ? parsed.world : {}, input: parsed ? parsed.input : {}, actorRoles: arr(parsed ? parsed.actorRoles : []), actorId: parsed ? parsed.actorId : null};
    observation = options.kind === 'command' ? runCommand(options.id, invocation) : runQuery(options.id, invocation);
  } catch (error) {
    fs.writeFileSync(options.output, JSON.stringify({__entryError: String(error && error.message ? error.message : error).slice(0, 800)}), 'utf8');
    process.exit(1);
  }
  fs.writeFileSync(options.output, JSON.stringify(observation), 'utf8');
}

// Direct execution only. Importing this module (repository.mjs, tests) must never parse
// CLI arguments or call process.exit; on Windows the comparison ignores case.
function invokedDirectly() {
  const entry = process.argv[1];
  if (typeof entry !== 'string' || !entry) return false;
  const left = path.resolve(entry);
  const right = path.resolve(fileURLToPath(import.meta.url));
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}
if (invokedDirectly()) main();

export {runCommand, runQuery, resolveWorld};${ctx.recordTransitions?.length?`
export function validateHistoricalRecords(world, ids) {
  for(const id of ids) {
    const rule=MODEL.constraints.find(c=>c.id===id);
    if(!rule?.condition || evaluate(rule.condition,{world,input:{},actorRoles:[],actorId:null,bindings:{}})!==true)
      throw Error('Stored records do not satisfy the historical amount constraint.');
  }
}`:''}
`;
}



/** Compact human-readable rendering of a compiled AST node (documentation only). */
function renderAst(node) {
  if (node === null || node === undefined) return 'null';
  if (Array.isArray(node)) return '[' + node.map(renderAst).join(', ') + ']';
  if (typeof node !== 'object') return JSON.stringify(node);
  const op = node.op;
  if (op === 'literal') return JSON.stringify(node.value);
  if (op === 'field') return '$' + node.id;
  if (op === 'input') return 'in(' + node.id + ')';
  if (op === 'actorId') return 'actorId';
  if (op === 'variable') return node.name;
  if (op === 'get') return renderAst(node.record) + '.' + node.fieldId;
  if (op === 'record') return '{' + Object.entries(node.fields ?? {}).map(([key, value]) => key + ':' + renderAst(value)).join(', ') + '}';
  if (op === 'list') return '[' + list(node.items).map(renderAst).join(', ') + ']';
  if (op === 'concat') return renderAst(node.left) + ' + ' + renderAst(node.right);
  if (op === 'compare') return '(' + renderAst(node.left) + ' ' + node.operator + ' ' + renderAst(node.right) + ')';
  if (op === 'all' || op === 'any' || op === 'or') return op + '[' + list(node.args).map(renderAst).join(', ') + ']';
  if (op === 'not') return 'not(' + renderAst(node.arg ?? node.argument) + ')';
  if (op === 'if') {
    const parts = Array.isArray(node.args) ? node.args : [node.condition, node.then, node.else];
    return 'if(' + parts.map(renderAst).join(', ') + ')';
  }
  if (op === 'some' || op === 'every' || op === 'filter') return op + '(' + renderAst(node.collection) + ' as ' + (node.as ?? 'row') + ': ' + renderAst(node.predicate) + ')';
  if (op === 'map') return 'map(' + renderAst(node.collection) + ' as ' + (node.as ?? 'row') + ': ' + renderAst(node.value) + ')';
  if (op === 'only') return 'only(' + renderAst(node.collection) + ')';
  if (op === 'count' || op === 'sum') return op + '(' + renderAst(node.collection) + ')';
  if (op === 'arithmetic') return '(' + renderAst(node.left) + ' ' + node.operator + ' ' + renderAst(node.right) + ')';
  if (op === 'hasRole') return 'hasRole(' + node.roleId + ')';
  if (op === 'required') return 'required(' + renderAst(node.arg) + ')';
  if (op === 'in') return renderAst(node.arg) + ' in [' + node.options.map(renderAst).join(', ') + ']';
  if (op === 'text') return 'text(' + node.parts.map(renderAst).join(', ') + ')';
  if (['nonBlank','textLength','calendarDay','isDate'].includes(op)) return op + '(' + renderAst(node.arg) + ')';
  if (op === 'update') return 'update(' + renderAst(node.record) + ', {' + Object.entries(node.fields ?? {}).map(([key, value]) => key + ':' + renderAst(value)).join(', ') + '})';
  if (op === 'hasKey' || op === 'readByKey' || op === 'updateByKey') {
    const key = Object.entries(node.key ?? {}).map(([column, value]) => column + ':' + renderAst(value)).join(', ');
    const extra = op === 'readByKey' ? ', ' + node.fieldId
      : op === 'updateByKey' ? ', {' + Object.entries(node.fields ?? {}).map(([column, value]) => column + ':' + renderAst(value)).join(', ') + '}' : '';
    return op + '(' + renderAst(node.from) + ', {' + key + '}' + extra + ')';
  }
  if (['add', 'sub', 'mul'].includes(op)) {
    const operands = Array.isArray(node.args) ? node.args : [node.left, node.right];
    return '(' + operands.map(renderAst).join(' ' + op + ' ') + ')';
  }
  return op + '(' + Object.entries(node).filter(([key]) => key !== 'op').map(([key, value]) => key + ':' + renderAst(value)).join(', ') + ')';
}

const codeSpan = value => String.fromCharCode(96) + value + String.fromCharCode(96);
function briefMarkdown(ctx, sealed, modelFiles, updating) {
  const lines = [];
  const bt = value => String.fromCharCode(96) + value + String.fromCharCode(96);
  const roles = list => (list.length ? list.join(', ') : '(all)');
  const hasTheme = modelFiles.includes(THEME_STYLE_FILE);
  const hasExtensions = modelFiles.includes(EXTENSION_MODULE_FILE);
  const rowField = action => {
    const entity = ctx.entities.find(entry => entry.id === action.entityId);
    const field = entity?.fields.find(entry => entry.type === 'list');
    return field?.id ?? null;
  };
  lines.push('# Implementation brief (pre-seeded workspace) — ' + oneLine(ctx.title, 100));
  lines.push('');
  lines.push(`The platform already wrote, verified and hash-pinned the deterministic backend. Work on the ${modelFiles.length} editable`);
  lines.push('business files. Leave sealed infrastructure and large JSON inputs unopened.');
  lines.push('');
  lines.push('## Seeded runtime you call (never edit, never read)');
  lines.push('');
  lines.push(bt('application/lib/repository.mjs') + ' (derived): ' + bt('emptyWorld()') + ', ' + bt('loadWorld(db)') + ', '
    + bt('saveWorld(db, world)') + ', ' + bt('withTransaction(db, fn)') + ', ' + bt('executeCommand(db, actionId, input, principal)') + ', '
    + bt('executeQuery(db, queryId, input, principal)') + ', ' + bt('COLLECTIONS') + '.');
  lines.push(bt('application/lib/http.mjs') + ' (derived): routes every declared operation, enforces session, roles and CSRF, calls');
  lines.push('  ' + bt('validateOperationInput(operationId, rawInput)') + ' from your module, executes in process and maps the reply.');
  lines.push(bt('application/lib/db.mjs') + ': ' + bt('DATABASE_FILE') + ', ' + bt('ensureDirectory(dir)') + ', ' + bt('databasePath(dataDir)') + ', '
    + bt('openDatabase(dataDir)') + ', ' + bt('runMigrations(db, dir)') + ', ' + bt('seedCollectionRows(db)') + '.');
  lines.push(bt('application/lib/auth.mjs') + ': ' + bt('DECLARED_ROLES') + ', ' + bt('CSRF_HEADER') + ', ' + bt('requireSession(req, db)') + ', '
    + bt('requireMutationSession(req, db)') + ', ' + bt('currentSession(req, db)') + ', ' + bt('handleAuthRequest(req, res, ctx)') + '.');
  lines.push(bt('application/server.mjs') + ' owns ' + bt('/health') + ', ' + bt('/auth/*') + ', static ' + bt('public/') + ' and the process protocol;');
  lines.push('it imports ' + bt('handleApiRequest(req, res, ctx)') + ' from the derived module and calls it with');
  lines.push('  ctx = ' + bt('{db, url, principal, readJson(req), sendJson(res, status, payload, headers?), session}') + '.');
  lines.push('Command success is ' + bt('200 {"ok":true,"row":{"field.<entity>.rows":[...]}}') + '; query success is ' + bt('200 {"rows":[...]}') + ';');
  lines.push('401 unauthenticated, 403 role/CSRF, 400 invalid input, 409 guard denial, 422 blocked or constraint. GET parameters are read');
  lines.push('by the exact dotted inputField.id (for example ' + bt("query.reply.topicId") + ').');
  lines.push('The published root ' + bt('/') + ' must answer 200 with ' + bt('text/html; charset=utf-8') + ' and a body containing exactly ');
  lines.push('  ' + bt(ctx.title) + ' — use that string verbatim as the page title and header.');
  lines.push(bt('application/manage.mjs') + ': ' + bt('migrate --data-dir <abs>') + ', ' + bt('backup --data-dir <abs> --output <abs file>') + ',');
  lines.push('  ' + bt('user add --data-dir <abs> --username <u> --password <p> --roles <r1,r2>') + '; failures exit nonzero.');
  lines.push(bt('application/public/auth.js') + ' (ES module): ' + bt('request(path, {method, body})') + ', ' + bt('loadSession()') + ', ' + bt('login(username, password)')
    + (ctx.selfRegisterRole ? ', ' + bt('register(username, password)') : '') + ', ' + bt('logout()') + ', ' + bt('hasCsrfToken()') + ' (CSRF auto-sent).');
  lines.push('  auth.js resolves cleanly (never throws) to ' + bt('{ok, status, data}') + ': 200 session/login gives ' + bt('data.principal={actorId,username,roles}') + '; '
    + (ctx.selfRegisterRole ? bt('register(u,p)') + ' returns 201 + session (password>=8 chars, 409 if taken); ' + bt('GET /auth/config') + ' gives ' + bt('{canRegister:true}') + '; ' : '')
    + bt('GET /auth/users') + ' (when signed in) returns ' + bt('{users:{[actorId]:username}}') + '; errors give ' + bt('data.error={code,message}') + '.');
  if (hasExtensions) {
    lines.push('- **Product extensions (' + bt('/api/ext/*') + ' & ' + bt('GET /api/ext/meta') + ')**: ' + bt('GET /api/ext/meta') + ' returns ' + bt('{timestamps:{[id]:epochMs}}') + ' for RDL rows. Custom auxiliary routes live in ' + bt('application/lib/extensions.mjs') + ': kernel auto-enforces session+CSRF on writes and injects ' + bt('{method,path,url,principal,readJson,sendJson,extStore,executeQuery,listUsers}') + ' (' + bt('extStore') + ' persists sibling ' + bt('extensions.sqlite') + ' via ' + bt('get(ns,key)/list(ns)/put(ns,key,val,ownerId?)/putIfAbsent(ns,key,val,ownerId?)/remove(ns,key)') + '). NEVER duplicate or bypass core RDL writes; NEVER import db/auth/fs/sqlite.');
  }
  if (hasTheme) {
    lines.push('- **Strict CSP (' + bt("script-src 'self'; style-src 'self'") + ')**: NO inline ' + bt('<style>') + ', ' + bt('style="..."') + ', ' + bt('<script>') + ', or ' + bt('onclick') + '. Link both ' + bt('styles.css') + ' (reset base) and ' + bt('theme.css') + ' (your domain design).');
  } else {
    lines.push('- **Strict CSP (' + bt("script-src 'self'; style-src 'self'") + ')**: NO inline ' + bt('<style>') + ', ' + bt('style="..."') + ', ' + bt('<script>') + ', or ' + bt('onclick') + '. Use ' + bt('styles.css') + ' classes: '
      + bt('panel,auth-shell,inline,secondary,banner,ok,denied,error,stack,row,split,toolbar,user-chip,avatar,composer,composer-foot,feed,post-card,post-head,post-meta,post-text,post-footer,chip-btn,active,thread,reply-item,reply-form,muted,pill,empty,[hidden]') + '.');
  }
  lines.push('- **Windows ESM rule**: import with relative specifiers or ' + bt('pathToFileURL()') + '; never pass a raw drive-letter path.');
  lines.push('- The seeded ' + bt('rdl/generated/business-service.mjs') + ' also exports ' + bt('runCommand') + ' / ' + bt('runQuery') + ' / ' + bt('resolveWorld') + ' in process;');
  lines.push('  its CLI (' + bt('command|query --id --input --output') + ') is unchanged and must not be edited.');
  lines.push('');
  lines.push('## Entities (one JSON list column each)');
  lines.push('');
  lines.push(ctx.entities.slice(0, 12).map(entity => bt(entity.id) + ': ' + entity.fields.map(field => field.id).join(', ')).join('; '));
  lines.push('');
  lines.push('## Commands (the derived backend executes guard, effects and constraints)');
  lines.push('');
  for (const action of ctx.actions) {
    const declaration = ctx.actionsById.get(action.id) ?? {};
    const operation = ctx.operations.find(entry => entry.operationId === action.id) ?? null;
    const signature = list(declaration.inputFields).map(field => field.id + ':' + (field?.valueType?.kind ?? 'text')).join(', ');
    const target = rowField(action);
    lines.push('- ' + bt(action.id) + (operation ? ' → ' + operation.method + ' ' + operation.path : '') + '; roles ' + roles(action.allowedRoles)
      + '; inputs ' + (signature || '(none)') + (target ? '; success row key ' + bt(target) : ''));
    const rules = ctx.operationTexts(action.id);
    for (const [id, {min, max}] of Object.entries(directTextLimits(declaration))) {
      lines.push('  - ' + bt(id) + ': ' + (min ?? 0) + '–' + (max ?? '∞') + ' Unicode code points after trimming. HTTP enforces this. Preserve the original string. Do not add a UTF-16 length check.');
    }
    if (rules.length) lines.push('  - input rules: ' + rules.join(' '));
    const notices = ctx.noticeMessages(declaration);
    if (notices.length) lines.push('  - denial notices: ' + notices.join(' '));
  }
  lines.push('');
  lines.push('## Queries (the derived backend filters, projects and orders)');
  lines.push('');
  for (const query of ctx.queries) {
    const declaration = ctx.queriesById.get(query.id) ?? {};
    const operation = ctx.operations.find(entry => entry.operationId === query.id) ?? null;
    const columns = list(declaration?.resultType?.elementType?.fields).map(field => field.id);
    lines.push('- ' + bt(query.id) + (operation ? ' → ' + operation.method + ' ' + operation.path : '') + '; roles ' + roles(query.allowedRoles)
      + '; inputs ' + (query.inputs.map(input => input.id + ':' + input.kind).join(', ') || '(none)')
      + '; orderBy ' + JSON.stringify(declaration.orderBy ?? [])
      + '; result columns ' + (columns.join(', ') || '(none)'));
  }
  lines.push('');
  lines.push(updating ? '## Update existing business files and create any missing ones, then run the seeded self-check' : '## Write these ' + modelFiles.length + ' files, then run the seeded self-check');
  lines.push('');
  lines.push('1. ' + bt('application/lib/validation.mjs') + ' — SYNC ' + bt('validateOperationInput(operationId, rawInput)') + ' using exact dotted ' + bt('inputField.id') + ' keys.');
  lines.push('   Return ' + bt('{ok:true, value:rawInput}') + ' WITHOUT mutating/trimming strings; reject invalid types/code-point lengths (' + bt('Array.from(v.trim()).length') + ') with ' + bt('{ok:false, code:"INVALID_INPUT", message}') + ':');
  lines.push('   `const R={/* op:[{id,min,max,int}] */}; export function validateOperationInput(op,inpt){if(!inpt||typeof inpt!=="object"||Array.isArray(inpt))return{ok:false,code:"INVALID_INPUT",message:"Object expected"};for(const r of R[op]??[]){const v=inpt[r.id];if(r.int){if(!Number.isSafeInteger(Number(v)))return{ok:false,code:"INVALID_INPUT",message:r.id};continue;}if(typeof v!=="string")return{ok:false,code:"INVALID_INPUT",message:r.id};const n=Array.from(v.trim()).length;if(n<(r.min??1)||n>(r.max??Infinity))return{ok:false,code:"INVALID_INPUT",message:r.id};}return{ok:true,value:inpt};}`');
  if (hasTheme) {
    lines.push('2. ' + bt('application/public/theme.css') + ' — Bespoke domain stylesheet (offline CSS: NO ' + bt('@import') + ', NO ' + bt('http(s)') + ' URLs, >=1500B). Design palette, typography, 1120-1260px aligned header+main, ' + bt('.avatar--0..5') + ', domain-fitted cards/tables, crisp feedback & motion.');
    lines.push('3. ' + bt('application/public/index.html') + ' — lang ' + bt(ctx.desktopLocale) + ' (' + (ctx.desktopLocale === 'zh-CN' ? 'Chinese' : 'English') + ' UI), verbatim ' + bt(ctx.title) + ' in ' + bt('<title>') + ' + header, link ' + bt('styles.css') + ' + ' + bt('theme.css') + ', ' + bt('app.js') + ', SVG brand mark, natural auth UX (' + (ctx.selfRegisterRole ? '登录 + 注册 switcher' : 'login form') + '), toast/banner.');
    lines.push('4. ' + bt('application/public/app.js') + ' — lang ' + bt(ctx.desktopLocale) + ', import ' + bt('./auth.js') + '; never forge identity. '
      + (ctx.selfRegisterRole ? 'Support login() & register() (8+ chars, auto-enter on 201). ' : '')
      + 'Fetch ' + bt('/auth/users') + ' + ' + bt('/api/ext/meta') + ' for real usernames, 6-color avatars & relative timestamps (NEVER show raw UUIDs/internal ids); use SVG icons, search/sort, char counter, domain UX, and exact Chinese 409 error banners.');
    if (hasExtensions) {
      lines.push('5. ' + bt('application/lib/extensions.mjs') + ' — export ' + bt('async function handleExtensionRequest(ctx)') + ' for auxiliary product metadata/features via ' + bt('ctx.extStore') + ' (return ' + bt('false') + ' if unused; zero fs/sqlite/db/auth imports).');
    }
  } else {
    lines.push('2. ' + bt('application/public/index.html') + ' — lang ' + bt(ctx.desktopLocale) + ' (' + (ctx.desktopLocale === 'zh-CN' ? 'Chinese' : 'English') + ' UI only), verbatim ' + bt(ctx.title) + ' in ' + bt('<title>') + ' + header ' + bt('<h1>') + ', ' + bt('.user-chip') + ' + sign-out in header, centered ' + bt('.auth-shell') + ' when signed out, ' + bt('#status-banner.banner') + ', ' + bt('styles.css') + ' + ' + bt('app.js') + '.');
    lines.push('3. ' + bt('application/public/app.js') + ' — lang ' + bt(ctx.desktopLocale) + ', import ' + bt('./auth.js') + '; never send identity/roles. After login fetch ' + bt('/auth/users') + ' and show real usernames + ' + bt('.avatar') + ' (NEVER show raw UUIDs or internal ' + bt('id') + 's in text; keep ids in data-id). Render parents as ' + bt('.post-card') + ', text children as inline ' + bt('.thread') + '+' + bt('.reply-form') + ', and 0-text-field child actions (likes/votes) as a single ' + bt('.chip-btn') + ' counter pill inside ' + bt('.post-footer') + ' (not a separate table). Show ' + bt('res.data?.error?.message') + ' in ' + bt('.banner.denied') + ' on 409.');
  }
  lines.push('');
  lines.push('Run ' + bt('node tests/run-checks.mjs') + ' (boots SQLite, verifies validation, 401/403/CSRF, title, bundle, and queries) and fix all failures. Create ' + bt('application/public/') + ' first; never call ' + bt('listen()') + '.');
  lines.push('');
  lines.push('');
  const body = lines.join('\n');
  return Buffer.byteLength(body, 'utf8') <= MAX_BRIEF_BYTES ? body
    : body.slice(0, MAX_BRIEF_BYTES - 80) + '\n\n(brief truncated to its bounded size)\n';
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
/**
 * Derive the complete deterministic scaffold for one adopted V3 profile.
 * @returns {{schema:string,title:string,files:Array<{path:string,bytes:Buffer,role:string}>,
 *   sealedPaths:string[],brief:string,generatedContract:{path:string,bytes:Buffer},
 *   packagePaths:string[],modelFiles:string[],notes:string[]}}
 */
/** Persist the collection counter alongside its rows, including after deleting the last row. */
function collectionMap(ctx) {
  const sql = ctx.migrations.map(migration => migration.sql).join('\n');
  const collections = [];
  const defaults = ctx.activity ? activityDefaults(ctx.activity) : {};
  for (const entity of ctx.entities) {
    const listFields = entity.fields.filter(field => field.type === 'list' || Object.hasOwn(defaults,field.id) ||
      (field.type === 'integer' && field.id === 'field.collection.lastId' && entity.id === 'entity.collection'));
    if (!listFields.length) continue;
    const slug = entity.id.replace(/^entity\./u, '').replace(/[^A-Za-z0-9_]/gu, '_');
    const table = 'entity_' + slug;
    if (!new RegExp('CREATE TABLE\\s+' + table + '\\b', 'iu').test(sql)) {
      fail('APPLICATION_SCAFFOLD_INVALID', `The adopted migrations declare no table for ${entity.id}.`);
    }
    for (const listField of listFields) {
      const column = listField.id.replace(/[^A-Za-z0-9_]/gu, '_');
      if (!new RegExp('\\b' + column + '\\b', 'iu').test(sql)) {
        fail('APPLICATION_SCAFFOLD_INVALID', `The adopted migrations declare no column for ${listField.id}.`);
      }
      collections.push({entityId: entity.id, fieldId: listField.id, table, column,
        ...(Object.hasOwn(defaults,listField.id) ? {setting:listField.type,initial:defaults[listField.id]} : listField.type === 'integer' ? {counter:true} : {})});
    }
  }
  return collections;
}

/**
 * Deterministic repository module.
 *
 * Every read and write goes through the seeded semantic service in process: no subprocess,
 * no temporary invocation files, and business rules stay in the compiled specification.
 */
function repositoryModule(ctx) {
  const collections = collectionMap(ctx);
  const rows = collections.map(entry => '  ' + JSON.stringify(entry)).join(',\n');
  return `// Deterministic repository for ${oneLine(ctx.title, 120)}.
// Seeded by the platform: business semantics belong to the generated RDL service, so this
// module only loads, saves and transacts the declared JSON list columns.
import {runCommand, runQuery, resolveWorld${ctx.recordTransitions?.length?', validateHistoricalRecords':''}} from '../../rdl/generated/business-service.mjs';
${ctx.model?.presentation?.surface?.kind==='custody'?custodyRegistration.toString():''}
${ctx.model?.presentation?.surface?.kind==='worksheet'?worksheetSource('checkWorksheetState')+'\nconst sheetPlan='+JSON.stringify(ctx.model.presentation.surface)+';':''}

export const COLLECTIONS = Object.freeze([
${rows}
].map(entry => Object.freeze(entry)));

const PRINCIPAL = principal => ({
  actorRoles: Array.isArray(principal?.roles) ? principal.roles.filter(role => typeof role === 'string') : [],
  actorId: typeof principal?.actorId === 'string' ? principal.actorId : null,
});

export function emptyWorld() {
  const world = {};
  for (const collection of COLLECTIONS) world[collection.fieldId] = collection.setting ? collection.initial : collection.counter ? 0 : [];
  return world;
}

export function loadWorld(db) {
  const world = {};
  for (const collection of COLLECTIONS) {
    const rows = db.prepare('SELECT ' + collection.column + ' AS value FROM ' + collection.table + ' ORDER BY row_id').all();
    if (collection.setting) {
      world[collection.fieldId] = !rows.length ? collection.initial : collection.setting==='bool' ? rows[0].value===1 : rows[0].value;
      continue;
    }
    if (collection.counter) {
      world[collection.fieldId] = rows.length ? rows[0].value : 0;
      continue;
    }
    const parsed = rows.length ? JSON.parse(rows[0].value) : [];
    world[collection.fieldId] = Array.isArray(parsed) ? parsed : [];
  }
  return world;
}

export function saveWorld(db, world) {
  // A single entity can hold several NOT NULL list columns. Persist the whole
  // row in the same statement even on the very first transaction.
  for (const table of new Set(COLLECTIONS.map(entry => entry.table))) {
    const fields = COLLECTIONS.filter(entry => entry.table === table);
    const names = fields.map(entry => entry.column);
    const values = fields.map(entry => {
      const value = world[entry.fieldId];
      if (entry.setting==='bool') return Number(value);
      if (entry.setting || entry.counter) return value;
      return JSON.stringify(Array.isArray(value) ? value : []);
    });
    const existing = db.prepare('SELECT row_id FROM ' + table + ' ORDER BY row_id').all();
    if (!existing.length) {
      db.prepare('INSERT INTO ' + table + ' (row_id, ' + names.join(', ') + ') VALUES (1, ' + names.map(() => '?').join(', ') + ')').run(...values);
      continue;
    }
    db.prepare('UPDATE ' + table + ' SET ' + names.map(name => name + ' = ?').join(', ') + ' WHERE row_id = ?').run(...values, existing[0].row_id);
    for (const extra of existing.slice(1)) db.prepare('DELETE FROM ' + table + ' WHERE row_id = ?').run(extra.row_id);
  }
}

export function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* the transaction already ended */ }
    throw error;
  }
}

export function executeCommand(db, actionId, input, principal) {
  return withTransaction(db, () => {
    const world = loadWorld(db);
    ${ctx.model?.presentation?.surface?.kind==='custody'?`if (actionId === 'action.interaction.book' && principal?.roles?.includes('role.owner') &&
        !custodyRegistration(${JSON.stringify({prefix:ctx.model.presentation.surface.prefix})},world['field.interaction.rows'],input ?? {})) {
      return {status: 'denied', reasonCodes: ['BOOKING_INVALID']};
    }
    input = {...input, [actionId.split('.').at(-1)+'.at']:Math.floor(Date.now()/60000)};`:''}
    ${['reviewForm','transfer'].includes(ctx.model?.presentation?.surface?.kind)?`input = {...input, [actionId.split('.').at(-1)+'.at']:Math.floor(Date.now()/60000)};`:''}
    ${list(ctx.model?.actions).filter(a => clockInput(a)).map(a =>
      `if (actionId === ${JSON.stringify(a.id)}) input = {...input, [${JSON.stringify(clockInput(a))}]: (${localBusinessDate})()};`).join('\n    ')}
    ${deliverySource(ctx.flow)}
    const result = runCommand(actionId, {world, input: input ?? {}, ...PRINCIPAL(principal)});
    if (result && result.status === 'allowed' && result.state) {
      ${ctx.model?.presentation?.surface?.kind==='worksheet'?`try {
        const entries=world['field.interaction.rows'];
        const firstCount=entries.findIndex(row=>row.credit);
        if(actionId==='action.interaction.edit'&&firstCount>=0&&entries.findIndex(row=>row.id===input['edit.id'])>firstCount)
          return {status:'denied',reasonCodes:['STOCK_ALREADY_CONSUMED']};
        checkWorksheetState(sheetPlan,result.state);
      } catch { return {status:'denied',reasonCodes:['ESTIMATE_INVALID']}; }`:''}
      ${ctx.model?.presentation?.surface?.kind==='pulse'&&!ctx.model.presentation.surface.save?`// Checking playback settings never persists business data.`:`saveWorld(db, result.state);`}
      ${ctx.activity?.reminder?`if(actionId==='action.activity.interval'){
        db.prepare('UPDATE entity_activity SET interval_started_at = ? WHERE row_id = 1').run(result.state['field.activity.enabled'] ? Date.now() : null);
      }`:''}
    }
    return result;
  });
}

export function executeQuery(db, queryId, input, principal) {
  const world = loadWorld(db);
  ${ctx.activity?`const result=runQuery(queryId,{world,input:input??{},...PRINCIPAL(principal)});
  if(queryId==='query.collection.list'&&result.status==='allowed'&&principal?.roles?.includes('role.owner')){
    result.settings=Object.fromEntries(COLLECTIONS.filter(c=>c.setting).map(c=>[c.fieldId.split('.').at(-1),world[c.fieldId]]));
    ${ctx.activity.reminder?`result.settings.startedAt=db.prepare('SELECT interval_started_at AS anchor FROM entity_activity WHERE row_id = 1').get()?.anchor??null;`:''}
  }
  return result;`:`return runQuery(queryId, {world, input: input ?? {}, ...PRINCIPAL(principal)});`}
}

export {resolveWorld};${ctx.recordTransitions?.length?`

// Backfill only newly declared receipt metadata while holding the same writer
// lock used by the generated commands. No totals or business keys are changed.
const RECORD_TRANSITIONS=${JSON.stringify(ctx.recordTransitions)};
export function migrateStoredRecords(db) {
  return withTransaction(db,()=>{
    const world=loadWorld(db),updates=[];
    for(const transition of RECORD_TRANSITIONS){
      const {store,key,previous,constraints}=transition;
      const source=COLLECTIONS.find(c=>c.fieldId===store);
      if(!source||source.counter)throw Error('Historical collection missing.');
      const current=db.prepare('SELECT row_id, '+source.column+' AS payload FROM '+source.table).all();
      if(!current.length)continue;
      if(current.length!==1||!Array.isArray(JSON.parse(current[0].payload)))throw Error('Unexpected historical collection.');
      let changed=false;
      for(const row of world[store]){
        if(!row||typeof row!=='object'||Array.isArray(row))throw Error('Invalid historical receipt.');
        if(transition.defaults){
          const keys=Object.keys(transition.defaults),missing=keys.filter(k=>!Object.hasOwn(row,k));
          if(missing.length){
            if(missing.length!==keys.length||Object.keys(row).length!==transition.previousKeys.length||
               !transition.previousKeys.every(k=>Object.hasOwn(row,k)))throw Error('Unrecognized historical row shape.');
            Object.assign(row,transition.defaults);changed=true;
          }
          for(const k of keys){
            const v=transition.defaults[k];
            if(v!==null&&(typeof row[k]!==typeof v||typeof v==='number'&&!Number.isSafeInteger(row[k])))throw Error('Historical column has an invalid value.');
          }
          continue;
        }
        if(!Object.hasOwn(row,key)){
          if(!Number.isSafeInteger(previous))throw Error('Verified predecessor required for historical receipt values.');
          row[key]=previous;changed=true;
        }
        if(!Number.isSafeInteger(row[key]))throw Error('Historical receipt has an invalid rate.');
      }
      if(changed)updates.push({source,rowId:current[0].row_id,rows:world[store]});
    }
    validateHistoricalRecords(world,RECORD_TRANSITIONS.flatMap(t=>t.constraints));
    for(const {source,rowId,rows} of updates){
      db.prepare('UPDATE '+source.table+' SET '+source.column+'=? WHERE row_id=?').run(JSON.stringify(rows),rowId);
    }
    return updates.length;
  });
}`:''}
`;
}

/**
 * Deterministic HTTP module.
 *
 * Routes, authentication, CSRF, validation mapping and response shapes are derived from the
 * adopted profile. Unconditional text bounds are enforced before model-owned validation.
 */
function httpModule(ctx) {
  const collections = collectionMap(ctx);
  const routes = [];
  for (const action of ctx.actions) {
    const operation = ctx.operations.find(entry => entry.operationId === action.id);
    if (!operation) continue;
    routes.push({operationId: action.id, method: operation.method, path: operation.path, kind: 'command',
      textLimits: directTextLimits(ctx.actionsById.get(action.id)),
      // Multi-table interactions refresh through their permitted query routes.
      // The complete entity can contain records private to another role.
      roles: action.allowedRoles, inputs: operation.requestProperties, rowFields: /^space[.]llm[.](?:workspace|interaction)[.]/u.test(ctx.model?.id) ? [] : collections.filter(entry => entry.entityId === action.entityId).map(entry => entry.fieldId)});
  }
  for (const query of ctx.queries) {
    const operation = ctx.operations.find(entry => entry.operationId === query.id);
    if (!operation) continue;
    routes.push({operationId: query.id, method: operation.method, path: operation.path, kind: 'query',
      roles: query.allowedRoles, inputs: query.inputs.map(input => input.id), rowField: null});
  }
  const routeRows = routes.map(route => '  ' + JSON.stringify(route)).join(',\n');
  return `// Deterministic HTTP routing for ${oneLine(ctx.title, 120)}.
// Seeded by the platform: paths, roles, CSRF and response shapes are derived from the
// adopted profile. The model only supplies the input rules in lib/validation.mjs.
import {executeCommand, executeQuery} from './repository.mjs';
import {validateOperationInput} from './validation.mjs';
import {CSRF_HEADER} from './auth.mjs';

export const ROUTES = Object.freeze([
${routeRows}
].map(route => Object.freeze({...route, roles: Object.freeze(route.roles), inputs: Object.freeze(route.inputs)})));

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function respond(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('content-length', Buffer.byteLength(body));
  res.end(body);
}

function failure(res, statusCode, code, message, reasonCodes = [], notices = []) {
  respond(res, statusCode, {ok: false, error: {code, message}, reasonCodes, notices});
}

function header(req, name) {
  const headers = req?.headers ?? {};
  for (const [key, value] of Object.entries(headers)) if (key.toLowerCase() === name.toLowerCase()) return value;
  return undefined;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function queryInput(url, inputs) {
  const input = {};
  for (const id of inputs) if (url.searchParams.has(id)) input[id] = url.searchParams.get(id);
  return input;
}

/** Run the model's validator and map every accepted shape to one contract. */
function validated(operationId, rawInput) {
  let verdict;
  try {
    verdict = validateOperationInput(operationId, rawInput);
  } catch (error) {
    return {ok: false, code: typeof error?.code === 'string' && error.code ? error.code : 'INVALID_INPUT',
      message: String(error?.message ?? 'Invalid input.')};
  }
  if (verdict === false) return {ok: false, code: 'INVALID_INPUT', message: 'Invalid input.'};
  if (isPlainObject(verdict) && verdict.ok === false) {
    return {ok: false, code: typeof verdict.code === 'string' && verdict.code ? verdict.code : 'INVALID_INPUT',
      message: String(verdict.message ?? 'Invalid input.')};
  }
  if (isPlainObject(verdict) && verdict.ok === true) return {ok: true, value: isPlainObject(verdict.value) ? verdict.value : rawInput};
  if (isPlainObject(verdict)) return {ok: true, value: verdict};
  return {ok: true, value: rawInput};
}

export async function handleApiRequest(req, res, ctx) {
  const url = ctx?.url ?? new URL(req.url ?? '/', 'http://127.0.0.1');
  const pathname = url.pathname;
  const candidates = ROUTES.filter(route => route.path === pathname);
  if (!candidates.length) return false;
  const method = String(req.method ?? 'GET').toUpperCase();
  const route = candidates.find(candidate => candidate.method === method);
  if (!route) {
    failure(res, 405, 'METHOD_NOT_ALLOWED', 'The declared HTTP method is required.');
    return true;
  }
  const principal = ctx?.principal ?? null;
  if (!principal) {
    failure(res, 401, 'UNAUTHENTICATED', 'An authenticated session is required.');
    return true;
  }
  const roles = Array.isArray(principal.roles) ? principal.roles : [];
  if (route.roles.length && !route.roles.some(role => roles.includes(role))) {
    failure(res, 403, 'ROLE_DENIED', 'The session role is not admitted by this operation.');
    return true;
  }
  if (WRITE_METHODS.has(method)) {
    const token = header(req, CSRF_HEADER);
    if (!token || ctx?.session?.verifyCsrf?.(token) !== true) {
      failure(res, 403, 'CSRF_INVALID', 'A current CSRF token is required.');
      return true;
    }
  }
  let rawInput = {};
  if (route.kind === 'command') {
    let body;
    try {
      body = await ctx.readJson(req);
    } catch {
      failure(res, 400, 'INVALID_INPUT', 'The request body must be a JSON object.');
      return true;
    }
    if (body === undefined || body === null) rawInput = {};
    else if (!isPlainObject(body)) {
      failure(res, 400, 'INVALID_INPUT', 'The request body must be a JSON object.');
      return true;
    } else rawInput = body;
  } else {
    rawInput = queryInput(url, route.inputs);
  }
  // An input adapter must not truncate an over-limit value into an admissible one.
  for (const [id, limits] of Object.entries(route.textLimits ?? {})) {
    if (!Object.hasOwn(rawInput, id)) continue;
    const value = rawInput[id];
    const count = typeof value === 'string' ? Array.from(value.trim()).length : -1;
    if (count < (limits.min ?? 0) || count > (limits.max ?? Infinity)) {
      failure(res, 400, 'INVALID_INPUT', id + ' is outside the declared text length.');
      return true;
    }
  }
  const checked = validated(route.operationId, rawInput);
  if (!checked.ok) {
    failure(res, 400, checked.code, checked.message);
    return true;
  }
  const result = route.kind === 'command'
    ? executeCommand(ctx.db, route.operationId, checked.value, principal)
    : executeQuery(ctx.db, route.operationId, checked.value, principal);
  const notices = Array.isArray(result?.notices) ? result.notices.filter(notice => typeof notice === 'string') : [];
  const reasonCodes = Array.isArray(result?.reasonCodes) ? result.reasonCodes : [];
  if (result?.status === 'allowed') {
    if (route.kind === 'query') {
      respond(res, 200, {rows: Array.isArray(result.rows) ? result.rows : []${ctx.activity?', settings: result.settings':''}});
      return true;
    }
    if (ctx?.extStore && result.state && typeof result.state === 'object') {
      try {
        const now = Date.now();
        for (const items of Object.values(result.state)) {
          if (!Array.isArray(items)) continue;
          for (const item of items) {
            if (item && typeof item === 'object' && (typeof item.id === 'string' || typeof item.id === 'number') && String(item.id).length) {
              ctx.extStore.putIfAbsent('_row_meta', String(item.id), {createdAt: now}, principal?.actorId ?? null);
            }
          }
        }
      } catch { /* metadata persistence is best-effort */ }
    }
    const row = {};
    for (const field of route.rowFields) row[field] = result.state[field];
    respond(res, 200, {ok: true, row: route.rowFields.length ? row : null});
    return true;
  }
  const code = reasonCodes[0] ?? (result?.status === 'blocked' ? 'BLOCKED' : 'GUARD_DENIED');
  const message = notices[0] ?? (result?.status === 'blocked' ? 'The operation is blocked.' : 'The operation is denied.');
  if (code === 'ROLE_DENIED') failure(res, 403, code, message, reasonCodes, notices);
  else if (result?.status === 'blocked' || code === 'CONSTRAINT_VIOLATION') failure(res, 422, code, message, reasonCodes, notices);
  else failure(res, 409, code, message, reasonCodes, notices);
  return true;
}
`;
}

/** Deterministic baseline self-check, seeded once and then owned by the workspace. */
function runChecksModule(ctx, {hasThemeCss = false, hasExtensions = false} = {}) {
  const commandRoutes = ctx.actions.map(action => {
    const operation = ctx.operations.find(entry => entry.operationId === action.id);
    return operation ? {operationId: action.id, method: operation.method, path: operation.path, roles: action.allowedRoles} : null;
  }).filter(Boolean);
  const queryRoutes = ctx.queries.map(query => {
    const operation = ctx.operations.find(entry => entry.operationId === query.id);
    return operation ? {operationId: query.id, method: operation.method, path: operation.path+(query.inputs.length?'?'+new URLSearchParams(query.inputs.map(f=>[f.id,'example'])).toString():''), roles: query.allowedRoles} : null;
  }).filter(Boolean);
  return `// Baseline self-check for ${oneLine(ctx.title, 120)}.
// Seeded once by the platform; extend it with specific business assertions when useful.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {openDatabase, runMigrations, seedCollectionRows} from '../application/lib/db.mjs';
import {handleApiRequest} from '../application/lib/http.mjs';
import {validateOperationInput} from '../application/lib/validation.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TITLE = ${JSON.stringify(ctx.title)};
const COMMANDS = ${JSON.stringify(commandRoutes, null, 2)};
const QUERIES = ${JSON.stringify(queryRoutes, null, 2)};

let passed = 0;
const pending = [];
function check(name, fn) {
  pending.push((async () => {
    try { await fn(); passed += 1; console.log('ok ' + passed + ' - ' + name); }
    catch (error) {
      console.error('not ok - ' + name + ': ' + (error && error.message ? error.message : error));
      process.exitCode = 1;
      throw error;
    }
  })());
}

function response() {
  return {statusCode: 0, body: '', setHeader() {}, end(body) { this.body = body; }};
}

/** Drive the routed handler without listening on a port. */
async function request(method, url, {body, principal = null, csrf = null} = {}) {
  const res = response();
  const headers = {};
  if (csrf) headers['x-csrf-token'] = csrf;
  const handled = await handleApiRequest({method, url, headers}, res, {
    db, url: new URL('http://127.0.0.1' + url), principal,
    session: {verifyCsrf: token => token === 'baseline-csrf'},
    readJson: async () => body, sendJson: () => {},
  });
  return {handled, status: res.statusCode, payload: res.body ? JSON.parse(res.body) : null};
}

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-self-check-'));
const db = openDatabase(directory);
runMigrations(db, path.join(ROOT, 'application', 'migrations'));
seedCollectionRows(db);

const member = {actorId: 'member-1', roles: []};
const declaredRoles = new Set();
for (const route of [...COMMANDS, ...QUERIES]) for (const role of route.roles) declaredRoles.add(role);
member.roles = [...declaredRoles];
const principalFor = route => ({actorId: 'member-1', roles: route?.roles?.length ? route.roles.slice(0, 1) : member.roles.slice(0, 1)});

try {
check('the declared operations all validate their empty input', () => {
  for (const route of [...COMMANDS, ...QUERIES]) {
    let verdict;
    try { verdict = validateOperationInput(route.operationId, {}); }
    catch (error) { continue; }
    assert.ok(verdict === undefined || verdict === null || typeof verdict === 'object' || typeof verdict === 'boolean',
      route.operationId + ' returned an unsupported validation result');
  }
});

check('an unauthenticated request is rejected with 401', async () => {
  const first = QUERIES[0] ?? COMMANDS[0];
  if (!first) return;
  const result = await request(first.method === 'GET' ? 'GET' : 'POST', first.path, {body: {}});
  assert.equal(result.status, 401);
  assert.equal(result.payload.error.code, 'UNAUTHENTICATED');
});

check('a write without a CSRF token is rejected with 403', async () => {
  const command = COMMANDS[0];
  if (!command) return;
  const result = await request(command.method, command.path, {body: {}, principal: principalFor(command)});
  assert.equal(result.status, 403);
  assert.equal(result.payload.error.code, 'CSRF_INVALID');
});

check('an unknown API path falls through to the server', async () => {
  const result = await request('GET', '/api/_unknown');
  assert.equal(result.handled, false);
});

check('the published root page carries the adopted title verbatim', () => {
  const html = fs.readFileSync(path.join(ROOT, 'application', 'public', 'index.html'), 'utf8');
  assert.ok(html.includes(TITLE), 'index.html must contain: ' + TITLE);
  assert.equal(/<style\\b/iu.test(html), false, 'index.html must not contain inline <style> (strict CSP)');
  assert.equal(/\\sstyle\\s*=/iu.test(html), false, 'index.html must not contain inline style= (strict CSP)');
  assert.equal(/<script\\b(?![^>]*\\bsrc\\s*=)/iu.test(html), false, 'index.html must not contain inline <script> (strict CSP)');
  assert.equal(/\\son[a-z]+\\s*=/iu.test(html), false, 'index.html must not contain inline event handlers (strict CSP)');
});
${hasThemeCss ? `
check('the domain theme stylesheet is safe and linked', () => {
  const html = fs.readFileSync(path.join(ROOT, 'application', 'public', 'index.html'), 'utf8');
  assert.match(html, /href\\s*=\\s*["'](?:\\.?\\/)?theme\\.css["']/iu, 'index.html must link theme.css');
  const cssPath = path.join(ROOT, 'application', 'public', 'theme.css');
  assert.ok(fs.existsSync(cssPath), 'application/public/theme.css must exist');
  const css = fs.readFileSync(cssPath, 'utf8');
  assert.ok(Buffer.byteLength(css, 'utf8') >= 1500, 'theme.css must contain domain styling (>=1500 bytes)');
  assert.equal(/@import\\b/iu.test(css), false, 'theme.css must stay offline (@import disallowed)');
  assert.equal(/\\burl\\s*\\(\\s*['"]?\\s*https?:/iu.test(css), false, 'theme.css must not fetch remote URLs');
  assert.equal(/javascript:/iu.test(css), false, 'theme.css must not contain javascript: URLs');
  assert.equal(/expression\\s*\\(/iu.test(css), false, 'theme.css must not contain CSS expression()');
});
` : ''}

check('the browser bundle is parseable and imports the session transport', async () => {
  const source = fs.readFileSync(path.join(ROOT, 'application', 'public', 'app.js'), 'utf8');
  assert.match(source, /auth\\.js/u);
  await import(pathToFileURL(path.join(ROOT, 'application', 'public', 'app.js')).href).catch(error => {
    // A browser bundle may reference DOM globals; a syntax error is still fatal.
    if (error instanceof SyntaxError) throw error;
  });
});
${hasExtensions ? `
check('the product extension module is isolated and loadable', async () => {
  const extPath = path.join(ROOT, 'application', 'lib', 'extensions.mjs');
  assert.ok(fs.existsSync(extPath), 'application/lib/extensions.mjs must exist');
  const src = fs.readFileSync(extPath, 'utf8');
  assert.equal(/\\b(?:db|repository|auth|business-service)\\.mjs\\b/u.test(src), false, 'extensions.mjs must not import sealed core modules');
  assert.equal(/node:(?:sqlite|fs|child_process)|['"]child_process['"]|\\brequire\\s*\\(/u.test(src), false, 'extensions.mjs must use injected ctx.extStore instead of node:sqlite/fs/child_process');
  const mod = await import(pathToFileURL(extPath).href);
  assert.equal(typeof mod.handleExtensionRequest, 'function', 'extensions.mjs must export handleExtensionRequest');
});
` : ''}

check('the declared queries answer through the routed handler', async () => {
  for (const query of QUERIES) {
    const result = await request('GET', query.path, {principal: principalFor(query)});
    assert.equal(result.status, 200, query.operationId + ' answered ' + result.status);
    assert.ok(Array.isArray(result.payload.rows), query.operationId + ' must return rows');
  }
});
await Promise.all(pending);
} finally {
  db.close();
}

// Windows may keep a transient handle on the temp directory; retry briefly and never fail a
// run whose assertions already passed because of cleanup.
try {
  fs.rmSync(directory, {recursive: true, force: true, maxRetries: 5, retryDelay: 50});
} catch {
  try { fs.rmSync(directory, {recursive: true, force: true}); } catch { /* transient lock */ }
}
console.log('PASS ' + passed + ' baseline checks');
`;
}

// Previous shipping runtime before multi-tab session renewal. Only the renderer
// suffix is versioned here. Every byte of the project-specific prefix must match
// the independently reconstructed previous publication.
const PREVIOUS_RENDERERS = new Set(['e5fc8bb8ea3e74bd5488bb98823abf0a6a3b66f24f49ff20e597e2b239f568f9']);
// The last row-list layout. Do not allow one surface to match another
// or treat an edited view, rule or project label as a shipping runtime.
const PREVIOUS_WORKSPACES = new Set(['2ef016e31adba49d98ec94fd4e268a56a30ec0481288d8960b38e2e1f885a651']);
function sameStarterScript(actual, expected) {
  if (!actual || !actual.equals(Buffer.from(actual.toString('utf8')))) return false;
  const source = actual.toString('utf8').replaceAll('\r\n','\n');
  const current = expected.toString('utf8').replaceAll('\r\n','\n');
  const workspace = current.includes('\nfunction workspaceBrowser(');
  const boundary = current.lastIndexOf(workspace?'\nfunction workspaceBrowser(':'\nfunction processBrowser(')+1;
  const renderers = workspace ? PREVIOUS_WORKSPACES : PREVIOUS_RENDERERS;
  return source === current || (boundary > 0 && source.startsWith(current.slice(0,boundary)) &&
    renderers.has(sha256(source.slice(boundary))));
}
function verifiedStarter(priorFixture, manifest, workspaceDir) {
  if (!priorFixture || !workspaceDir) return null;
  let previous;
  try {
    const {profile,specification,developmentInput} = priorFixture;
    previous = buildApplicationScaffold({profile,specification,developmentInput});
  } catch { return null; } // A previous generator may have used a different template.
  if (!previous.prefilled) return null;
  const proof = new Map();
  for (const name of MODEL_AUTHORED_FILES) {
    const entry = manifest.find(f=>f.path===name);
    const expected = previous.files.find(f=>f.path===name)?.bytes;
    const actual = readWorkspaceFile(workspaceDir,name);
    if (!entry?.sha256 || !expected || !actual || sha256(actual)!==entry.sha256) return null;
    if (!actual.equals(expected) && !(name==='application/public/app.js' && sameStarterScript(actual,expected))) return null;
    proof.set(name,entry.sha256);
  }
  return proof;
}

export function buildApplicationScaffold({profile, specification = null, developmentInput = null, baseManifest = null,
  workspaceDir = null, priorFixture = null} = {}) {
  const ctx = scaffoldContext({profile, specification, developmentInput});
  ctx.recordTransitions = ctx.model?.actions?.length ? [...storedChargeTransitions(priorFixture?.specification?.model,ctx.model),...recordExtensions(priorFixture?.specification?.model,ctx.model)] : [];
  const packageRoot = ctx.packageRoot;
  const existing = new Set(list(baseManifest).map(entry => (typeof entry === 'string' ? entry : entry?.path)).filter(Boolean));
  const pkg = relative => `${packageRoot}/${relative}`;
  const effects = specification?.model ? projectPresentationEffects(specification,
    {operationIds:new Set(ctx.operations.map(o=>o.operationId))}) : [];
  if (developmentInput) requireEffectProjection(developmentInput.presentationEffects,effects);
  const view = describeProcessApplication({...ctx,effects});
  ctx.activity=view?.activity;
  ctx.flow=view?.surface?.kind==='flow'?view.surface:null;
  if(ctx.activity?.reminder&&!ctx.migrations.some(m=>/\binterval_started_at INTEGER\b/.test(m.sql))){
    fail('APPLICATION_SCAFFOLD_INVALID','Review the updated application plan to persist the reminder start time.');
  }
  const declaredPaths = new Set(applicationPackagePaths(profile));
  const hasThemeCss = declaredPaths.has(pkg('public/theme.css'));
  const hasExtensions = declaredPaths.has(pkg('lib/extensions.mjs'));
  const customTheme = Boolean(!view && hasThemeCss);
  const customExtensions = Boolean(!view && hasExtensions);
  const authoredPaths = [
    ...MODEL_AUTHORED_FILES,
    ...(customTheme ? [pkg('public/theme.css')] : []),
    ...(customExtensions ? [pkg('lib/extensions.mjs')] : []),
  ];
  const priorModelFiles = authoredPaths.filter(path => existing.has(path));
  const starterProof = view && packageRoot==='application' && priorModelFiles.length===MODEL_AUTHORED_FILES.length
    ? verifiedStarter(priorFixture,baseManifest,workspaceDir) : null;
  const prefilled = Boolean(view && (!priorModelFiles.length || starterProof) && packageRoot === 'application');
  const files = [];
  const push = (path, content, role) => files.push({path, bytes: Buffer.from(content, 'utf8'), role});

  // 1. Deterministic application infrastructure.
  push(pkg('package.json'), applicationPackageJson(ctx), 'application package manifest');
  push(pkg('README.md'), readme(ctx), 'operator documentation');
  push(pkg(ctx.entryPoint), serverModule(ctx), 'application process');
  push(pkg(ctx.managementEntryPoint), manageCli(ctx), 'management CLI');
  push(pkg('lib/db.mjs'), dbModule(ctx), 'SQLite access and ordered migrations');
  push(pkg('lib/auth.mjs'), authModule(ctx), 'sessions, scrypt credentials and CSRF');
  push(pkg('public/auth.js'), publicAuthJs(), 'browser session transport');
  const surfaceStyles=ctx.activity?activityStyles():view?.workspace?linkedStyles+workspaceStyles:view?.linked?linkedStyles:view?.interactive?editorStyles(view.surface.kind):view?.surface?`
.ax-app{--se-font-body:system-ui,'Microsoft YaHei',sans-serif;--se-text:var(--ink);--se-text-muted:var(--muted);--se-surface:white;--se-surface-muted:var(--paper);--se-border:var(--line)}
.ax-app .btn.ghost{color:var(--ax-ink);background:transparent;padding:7px 12px;border:1px solid transparent;font-size:14px}
.ax-app .btn.ghost:hover{background:var(--ax-pale)}.ax-app label{margin:0}.ax-app .ax-field input{margin:0}.ax-app .ax-place{min-height:0}
`+readFileSync(new URL('../../ui/studio/allocation-view.css',import.meta.url),'utf8'):'';
  if (customTheme) {
    push(pkg('public/styles.css'), publicResetCss(), 'minimal neutral reset and accessibility base');
  } else {
    push(pkg('public/styles.css'), publicStylesCss(ctx) + (view ? processStyles : '') + surfaceStyles, 'application styles');
    if (view && hasThemeCss) {
      push(pkg('public/theme.css'), '/* Process application styling is sealed in styles.css. */\n', 'process theme placeholder');
    }
  }
  if (view && hasExtensions) {
    push(pkg('lib/extensions.mjs'), 'export async function handleExtensionRequest() { return false; }\n', 'process extension placeholder');
  }
  for (const migration of ctx.migrations) push(pkg(migration.relative), migration.sql, `SQL migration ${migration.id}`);

  // 2. Semantic RDL service derived from the compiled AST (no hand-written engine).
  push('rdl/generated/business-service.mjs', businessServiceModule(ctx),
    'semantic RDL service (compiled-AST interpreter)');

  // 2b. Deterministic backend runtime derived from the same compiled specification.
  push(pkg('lib/repository.mjs'), repositoryModule(ctx), 'deterministic repository (derived)');
  push(pkg('lib/http.mjs'), httpModule(ctx), 'deterministic HTTP routing (derived)');

  // 2c. Baseline self-check. Seeded once and then owned by the workspace: it is NOT part of
  // the sealed contract, so the model may extend it without invalidating a pinned digest.
  push('tests/run-checks.mjs', runChecksModule(ctx, {hasThemeCss: customTheme, hasExtensions: customExtensions}), 'baseline self-check (seed-once)');

  // 3. Offline-clean preview shell at the workspace root.
  push('index.html', rootIndexHtml(ctx), 'preview shell');
  push('app.js', rootAppJs(), 'preview shell script');
  push('styles.css', rootStylesCss(ctx), 'preview shell styles');
  push('design.md', designMd(ctx), 'design notes');
  push('package.json', rootPackageJson(ctx), 'workspace manifest');
  push('assets/favicon.svg', faviconSvg(ctx), 'business mark');

  // A changed or partially present editor stays entirely in the incremental path.
  if (prefilled) {
    for (const [relative, content] of Object.entries(processApplicationFiles(view))) {
      push(pkg(relative), content, 'adopted process starter (editable)');
    }
  }
  const sealed = files.filter(file => !SEED_ONCE_FILES.includes(file.path) && !authoredPaths.includes(file.path))
    .map(file => ({path: file.path, bytes: file.bytes, role: file.role}));
  const modelFiles = authoredPaths.filter(path => !sealed.some(file => file.path === path));
  // The contract covers every seeded byte with its exact digest, so the model never
  // recomputes a hash. Anything it authors later may be appended but is not required.
  const contractBody = generatedContract(ctx, sealed);
  const contract = {path: 'rdl/generated/generated-contract.json', bytes: Buffer.from(contractBody, 'utf8'),
    role: 'generated contract (bindings + exact seeded digests)'};
  const projection = view ? [
    'Adopted process fields: ' + JSON.stringify(view.form),
    'Display labels: ' + JSON.stringify(ctx.model.presentation.queryLabels),
    ...(view.surface?['Use the adopted interactive surface and preserve operation identities: '+JSON.stringify(view.surface)]:view.collection?[]:view.linked?['Use the adopted column units exactly. Bind every update to its record key.']:['Money is integer cents in storage and HTTP, decimal CNY in forms and totals. Dates use valid YYYY-MM-DD. Monthly totals use the input date and distinguish submissions and completions.']),
    ...(view.approval ? ['Adopted threshold in storage units: ' + JSON.stringify(view.approval)] : []),
  ].join('\n') : '';
  const baseBrief = prefilled ? [
    'All V3 files exist, including the three editable business files compiled from this release. The sealed RDL service already enforces its transitions, guards and role checks.',
    effects.length ? 'Run node tests/run-checks.mjs. Report this baseline separately and keep desktop interactions pending independent verification.' :
      'Run node tests/run-checks.mjs. If it passes, report the result and stop. Do not reimplement the working application. If it fails, fix only the relevant editable file and rerun.',
    projection,
  ].join('\n') : (projection ? projection + '\n' : '') + briefMarkdown(ctx, sealed, modelFiles, priorModelFiles.length > 0);

  const brief = [...effectInstructions(effects),baseBrief].join('\n');
  const notes = effects.map(e=>`${e.id} (${e.queryId}) ${prefilled?'prefilled':'requires implementation review'}. Independent verification pending.`);
  if (ctx.roles.length === 0) notes.push('The adopted model declares no roles; auth.mjs still requires an explicit role at provisioning time.');
  if (!ctx.packageIdentity) notes.push('No development-input package identity was supplied; the contract skeleton leaves it null.');
  if (starterProof) notes.push('Recompiled unchanged starter from the verified prior publication in staging.');
  else if (priorModelFiles.length) notes.push(`${priorModelFiles.length} existing business file(s) remain available for incremental edits.`);
  return {schema: APPLICATION_SCAFFOLD_SCHEMA, title: ctx.title, files, sealedPaths: sealed.map(file => file.path),
    brief, generatedContract: contract, packagePaths: applicationPackagePaths(profile),
    modelFiles, prefilled, starterProof, processApplication: Boolean(view), priorModelFiles, migrations: ctx.migrations.map(migration => migration.relative), roles: ctx.roles, notes};
}

/** True when the harness write boundary admits this relative path. */
export function isAdmittedScaffoldPath(relative, applicationPaths = []) {
  if (typeof relative !== 'string' || !relative.length) return false;
  if (relative.startsWith('application/')) return applicationPaths.includes(relative);
  return ['index.html', 'app.js', 'styles.css', 'design.md', 'package.json'].includes(relative)
    || ['rdl/generated/', 'assets/', 'tests/'].some(prefix => relative.startsWith(prefix));
}

/** Read an existing workspace file for the refresh comparison; null when absent. */
function readWorkspaceFile(workspaceDir, relative) {
  try {
    const file = path.join(workspaceDir, ...relative.split("/"));
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    return fs.readFileSync(file);
  } catch { return null; }
}
export function seedApplicationScaffold({workspaceDir, scaffold, baseManifest = [], applicationPaths = null,
  seedFile, isAllowed = null} = {}) {
  if (!scaffold || scaffold.schema !== APPLICATION_SCAFFOLD_SCHEMA) {
    fail('APPLICATION_SCAFFOLD_INVALID', 'A scaffold produced by buildApplicationScaffold is required.');
  }
  if (typeof workspaceDir !== 'string' || !workspaceDir) fail('APPLICATION_SCAFFOLD_INVALID', 'A staged workspace directory is required.');
  if (typeof seedFile !== 'function') fail('APPLICATION_SCAFFOLD_INVALID', 'A staging writer is required.');
  const paths = applicationPaths ?? scaffold.packagePaths ?? [];
  const admits = typeof isAllowed === 'function' ? isAllowed : path => isAdmittedScaffoldPath(path, paths);
  const existing = new Set(list(baseManifest).map(entry => (typeof entry === "string" ? entry : entry?.path)).filter(Boolean));
  const seeded = [];
  const refreshed = [];
  const skipped = [];
  const modelOwned = new Set(list(scaffold.modelFiles));
  const write = file => {
    if (!admits(file.path, paths)) {
      fail('HARNESS_CHANGE_OUT_OF_SCOPE', `The deterministic scaffold cannot write outside the admitted output set: ${file.path}`);
    }
    seedFile(workspaceDir, file.path, file.bytes);
  };
  // Check the complete set before writing even one file. A race must not leave
  // partially refreshed business files or an inaccurate prefilled task brief.
  if (scaffold.starterProof) {
    for (const name of MODEL_AUTHORED_FILES) {
      const bytes = readWorkspaceFile(workspaceDir,name);
      const expected = scaffold.starterProof.get(name);
      if (!bytes || !expected || !baseManifest.some(f=>f.path===name && f.sha256===expected) || sha256(bytes)!==expected)
        fail('APPLICATION_STARTER_CHANGED','Business files changed during staging. Prepare the upgrade again.');
    }
  }
  for (const file of scaffold.files) {
    if (modelOwned.has(file.path) && !scaffold.starterProof) {
      if (existing.has(file.path)) skipped.push(file.path);
      else { write(file); seeded.push(file.path); }
      continue;
    }
    if (existing.has(file.path)) {
      // A seed-once file belongs to the workspace after the first write: never refreshed.
      if (SEED_ONCE_FILES.includes(file.path)) { skipped.push(file.path); continue; }
      const prior = readWorkspaceFile(workspaceDir, file.path);
      if (prior !== null && prior.equals(file.bytes)) { skipped.push(file.path); continue; }
      write(file);
      refreshed.push(file.path);
      continue;
    }
    write(file);
    seeded.push(file.path);
  }
  const contract = scaffold.generatedContract;
  let contractPath = null;
  if (contract) {
    if (existing.has(contract.path)) {
      const prior = readWorkspaceFile(workspaceDir, contract.path);
      if (prior !== null && prior.equals(contract.bytes)) skipped.push(contract.path);
      else { write(contract); refreshed.push(contract.path); contractPath = contract.path; }
    } else {
      write(contract);
      seeded.push(contract.path);
      contractPath = contract.path;
    }
  }
  // Model-authored files from a previous version are reported as prior work, never rewritten.
  const priorModelFiles = scaffold.starterProof ? [] : scaffold.modelFiles.filter(relative => existing.has(relative));
  for (const relative of priorModelFiles) if (!skipped.includes(relative)) skipped.push(relative);
  // The brief must tell the model that earlier business files are already present.
  const hint = priorModelFiles.length ? '\n## Previous version business files\n\n' + priorModelFiles.map(relative => '`' + relative + '`').join(', ') + ' already exist from the previous adopted version. Read them first and update them incrementally; never delete or rewrite them from scratch.' + '\n' : '';
  return {seeded, refreshed, skipped, contractPath, priorModelFiles, brief: scaffold.brief + hint};
}

/** Deterministic digest of a scaffold; useful for receipts and drift checks. */
export function scaffoldDigest(scaffold) {
  return sha256(list(scaffold?.files).map(file => file.path + String.fromCharCode(0) + sha256(file.bytes)).join(String.fromCharCode(10)));
}

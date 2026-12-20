// Adapter for the AISEP One-Agent deployed application.
// It is derived at runtime from the adopted release specification, the application
// profile contract and the delivered package, then real HTTP calls carry an actual
// provisioned account session (member / moderator). No business state is fabricated.
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';

import {defaultCountReplies, defaultReadReplyRow} from './accept.mjs';
import {portClosed, readJson, sha256} from './lib/util.mjs';

const norm = value => String(value ?? '').toLowerCase();
const has = (value, pattern) => pattern.test(norm(value));

function readBundle(projectDir, baselineId) {
  const versions = path.join(projectDir, 'dsl', 'requirement-space', 'requirements-release', 'versions');
  const name = `${baselineId}.json`;
  const file = path.join(versions, name);
  if (fs.existsSync(file)) return readJson(file, null);
  if (fs.existsSync(versions)) {
    for (const candidate of fs.readdirSync(versions)) {
      if (candidate.endsWith('.json')) return readJson(path.join(versions, candidate), null);
    }
  }
  return null;
}

function findPackageDir(projectDir, revision) {
  const revisions = path.join(projectDir, 'revisions');
  const candidates = [];
  if (revision) candidates.push(path.join(revisions, revision));
  if (fs.existsSync(revisions)) for (const name of fs.readdirSync(revisions)) candidates.push(path.join(revisions, name));
  for (const dir of candidates) {
    const application = path.join(dir, 'application');
    if (fs.existsSync(application)) return application;
  }
  return null;
}

function readCommandLine(text, pattern) {
  const lines = String(text ?? '').split(/\r?\n/u);
  for (const line of lines) {
    if (!pattern.test(line)) continue;
    const cleaned = line.replace(/^[`>*\s-]+/u, '').replace(/[`]+/gu, '').trim();
    if (/manage\.mjs/iu.test(cleaned)) return cleaned;
  }
  return null;
}

// The shared black-box suite asks the adapter for the persisted reply row and the reply
// count. The default reader assumes a relational `replies` table; this adapter instead
// reads the *adopted* schema, which may keep each entity collection as a validated JSON
// column. Both are real observations of the same SQLite file.
function sqliteReplyObserver(dbPath) {
  const open = () => {
    const {DatabaseSync} = process.getBuiltinModule('node:sqlite');
    return new DatabaseSync(dbPath, {readOnly: true, allowExtension: false});
  };
  const records = () => {
    if (!dbPath || !fs.existsSync(dbPath)) return [];
    const database = open();
    try {
      const tables = database.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()
        .map(row => String(row.name));
      const found = [];
      for (const table of tables.slice(0, 16)) {
        let rows = [];
        try { rows = database.prepare(`SELECT * FROM "${table.replaceAll('"', '""')}" LIMIT 2000`).all(); } catch { continue; }
        for (const row of rows) for (const [column, value] of Object.entries(row)) {
          if (typeof value !== 'string' || !value.trimStart().startsWith('[')) continue;
          let parsed = null;
          try { parsed = JSON.parse(value); } catch { continue; }
          if (!Array.isArray(parsed)) continue;
          for (const entry of parsed) if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
            if (Object.keys(entry).some(key => /^reply.?id$/iu.test(key))) found.push({table, column, entry});
          }
        }
      }
      return found;
    } catch { return []; }
    finally { database.close(); }
  };
  const pick = (entry, patterns) => {
    const key = Object.keys(entry).find(name => patterns.some(pattern => pattern.test(name)));
    return key === undefined ? null : entry[key];
  };
  return {
    read: replyId => {
      const record = records().find(({entry}) => String(pick(entry, [/^reply.?id$/iu]) ?? '') === String(replyId));
      if (!record) return null;
      const {entry} = record;
      const rawHidden = pick(entry, [/^hidden$/iu, /hidden/iu]);
      return {replyId: String(replyId), body: pick(entry, [/^body$/iu, /body/iu]),
        authorName: pick(entry, [/^author.?name$/iu, /author/iu]),
        hidden: rawHidden === null || rawHidden === undefined ? null
          : (rawHidden === true || rawHidden === 1 || rawHidden === '1' || rawHidden === 'true'),
        raw: entry};
    },
    count: () => records().length,
  };
}

function shellWords(line) {
  return line.match(/"[^"]*"|'[^']*'|\S+/gu)?.map(word => word.replace(/^["']|["']$/gu, '')) ?? [];
}

function summarize(value, limit = 1600) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return String(text ?? '').slice(0, limit);
}

export async function buildAisepAdapter({app, projectDir, projectId, recorder}) {
  const developmentInput = readJson(path.join(projectDir, 'development', 'development-input.json'), null);
  if (!developmentInput) throw Object.assign(new Error('The adopted development input is missing.'), {code: 'AISEP_DEV_INPUT_MISSING'});
  const baselineId = developmentInput.packageIdentity?.baselineId;
  const releaseFile = baselineId ? readBundle(projectDir, baselineId) : null;
  const bundle = releaseFile?.bundle ?? releaseFile;
  const specification = bundle?.packageV4?.specification ?? null;
  const model = specification?.model ?? null;
  const queries = specification?.queryModule?.queries ?? [];
  if (!developmentInput.applicationProfile) throw Object.assign(new Error('The adopted input has no generated application profile.'),
    {code: 'AISEP_APPLICATION_PROFILE_MISSING'});
  const contract = developmentInput.applicationProfile.contract;
  const operations = contract.http?.operations ?? [];
  const transportRoutes = contract.http?.transportRoutes ?? [];
  const packageDir = findPackageDir(projectDir, app.deployment?.revision) ?? app.packageDir ?? null;
  const databaseFile = contract.database?.file ?? 'application.sqlite';
  let dataDirectory = app.dataDirectory ?? null;
  // The managed endpoint moves on restart, so the live base URL and port are getters.
  // They must exist before account provisioning (session login happens during setup).
  let currentPort = Number(new URL(app.baseUrl).port);
  let currentBaseUrl = app.baseUrl;
  const resolver = {
    label: 'aisep-oneagent',
    roles: null,
    operations: null,
    packageDir,
    dbPath: dataDirectory ? path.join(dataDirectory, databaseFile) : app.dbPath,
  };
  Object.defineProperties(resolver, {
    baseUrl: {get: () => currentBaseUrl, enumerable: true},
    port: {get: () => currentPort, enumerable: true},
    dbPath: {get: () => (dataDirectory ? path.join(dataDirectory, databaseFile) : app.dbPath), enumerable: true},
  });

  // ---- role identity mapping ----
  const roles = model?.roles ?? [];
  const memberRole = roles.find(role => has(role.name ?? role.id, /member|成员|读者|用户|user/iu)) ?? roles[0] ?? null;
  const moderatorRole = roles.find(role => has(role.name ?? role.id, /moderator|moderat|版主|管理|admin/iu) && role.id !== memberRole?.id)
    ?? roles.find(role => role.id !== memberRole?.id) ?? null;

  // ---- operation matching ----
  const byId = new Map(operations.map(operation => [operation.operationId, operation]));
  const objectText = item => `${item?.id ?? ''} ${item?.name ?? ''} ${item?.entityId ?? ''}`;
  const commands = (model?.actions ?? []).filter(action => byId.has(action.id));
  const queryObjects = queries.filter(query => byId.has(query.id));
  const findOp = (list, patterns, exclude = []) => list.find(item => {
    const text = objectText(item);
    if (exclude.includes(item.id)) return false;
    return patterns.every(pattern => pattern.test(norm(text)));
  }) ?? null;
  const createTopic = findOp(commands, [/topic|话题|主题/iu, /create|start|post|add|open|publish|新|建|发布/iu])
    ?? commands.find(action => has(objectText(action), /topic|话题/iu)) ?? null;
  const createReply = findOp(commands, [/repl|comment|回复/iu, /create|post|add|submit|新|发|回/iu], [createTopic?.id])
    ?? commands.find(action => has(objectText(action), /repl|comment|回复/iu)) ?? null;
  const hideReply = findOp(commands, [/repl|comment|回复/iu, /hide|moderat|remove|conceal|suppress|隐藏|删/iu], [createTopic?.id, createReply?.id])
    ?? commands.find(action => has(objectText(action), /hide|隐藏/iu)) ?? null;
  const listTopics = findOp(queryObjects, [/topic|话题|主题/iu, /list|all|index|browse|query|列|查|全部/iu])
    ?? queryObjects.find(query => has(objectText(query), /topic|话题/iu)) ?? null;
  const listReplies = findOp(queryObjects, [/repl|comment|回复/iu, /list|visible|by|for|query|列|查|可见/iu], [listTopics?.id])
    ?? queryObjects.find(query => has(objectText(query), /repl|comment|回复/iu)) ?? null;
  const missing = Object.entries({createTopic, createReply, hideReply, listTopics, listReplies})
    .filter(([, value]) => !value).map(([key]) => key);
  if (missing.length) throw Object.assign(new Error(`Could not map native operations: ${missing.join(', ')}`),
    {code: 'AISEP_OPERATION_MAPPING_FAILED'});
  const routeFor = (declaration, kind) => {
    const operation = byId.get(declaration.id);
    if (!operation) throw Object.assign(new Error(`No HTTP operation for ${declaration.id}`), {code: 'AISEP_ROUTE_MISSING'});
    // The authoritative HTTP surface is the adopted profile: a query input field declared
    // by the native query module must also appear in the operation's requestSchema. Merge
    // both so a filtered query is really called with its parameter (e.g. ?topicId=t-1)
    // instead of being sent as an unparameterized call.
    const inputFields = (declaration.inputFields ?? []).map(field => ({...field}));
    const queryParameters = Object.keys(operation.requestSchema?.properties ?? {});
    for (const id of queryParameters) {
      if (!inputFields.some(field => field.id === id)) inputFields.push({id, valueType: {kind: 'text'}, contractOnly: true});
    }
    return {method: operation.method, path: operation.path, operationId: declaration.id,
      inputFields, queryParameters, kind};
  };
  resolver.operations = {createTopic: routeFor(createTopic, 'command'), createReply: routeFor(createReply, 'command'),
    hideReply: routeFor(hideReply, 'command'), listTopics: routeFor(listTopics, 'query'),
    listVisibleReplies: routeFor(listReplies, 'query')};
  resolver.roles = {member: memberRole?.id ?? null, moderator: moderatorRole?.id ?? null};

  // ---- session accounts ----
  const loginRoute = transportRoutes.find(route => /\/auth\/login$/u.test(String(route.path ?? '')))
    ?? operations.find(operation => /\/auth\/login$/u.test(String(operation.path ?? ''))) ?? null;
  const sessionRoute = transportRoutes.find(route => /\/auth\/session$/u.test(String(route.path ?? ''))) ?? null;
  const provision = await discoverProvisioning({packageDir, contract, memberRole, moderatorRole, dataDirectory, recorder});
  const accounts = {};
  const auth = {mode: loginRoute ? 'session' : 'explicit-role', loginPath: loginRoute?.path ?? null,
    sessionPath: sessionRoute?.path ?? null, csrfHeader: null, provision};

  const scanCsrfHeader = () => {
    if (!packageDir) return 'x-csrf-token';
    const stack = [packageDir];
    while (stack.length) {
      const dir = stack.pop();
      let entries = [];
      try { entries = fs.readdirSync(dir, {withFileTypes: true}); } catch { continue; }
      for (const entry of entries) {
        const absolute = path.join(dir, entry.name);
        if (entry.isDirectory()) { if (!/^(node_modules|data)$/u.test(entry.name)) stack.push(absolute); continue; }
        if (!/\.(mjs|js|ts|json)$/u.test(entry.name) || entry.name.endsWith('.map')) continue;
        let text = '';
        try { text = fs.readFileSync(absolute, 'utf8'); } catch { continue; }
        const match = /(?:csrf|CSRF)[A-Za-z0-9_-]*\s*[:=]\s*['"]([a-z0-9-]+)['"]/u.exec(text)
          ?? /['"](x-csrf-token|csrf-token|x-xsrf-token)['"]/iu.exec(text);
        if (match) return match[1].toLowerCase();
      }
    }
    return 'x-csrf-token';
  };
  auth.csrfHeader = scanCsrfHeader();

  const jar = {};
  const cookieHeader = () => Object.entries(jar).map(([name, value]) => `${name}=${value}`).join('; ');
  const storeCookies = response => {
    const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    for (const cookie of setCookies) {
      const [pair] = cookie.split(';');
      const index = pair.indexOf('=');
      if (index > 0) jar[pair.slice(0, index).trim()] = pair.slice(index + 1).trim();
    }
  };
  const request = async (route, {body, role, query} = {}) => {
    const url = new URL(`http://127.0.0.1:${resolver.port}${route.path}`);
    if (query) for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (Object.keys(jar).length) headers['Cookie'] = cookieHeader();
    if (role && auth.mode === 'explicit-role') { headers['X-Aisep-Caller-Role'] = role; headers['X-Caller-Role'] = role; }
    if (body !== undefined && auth.csrfHeader) {
      const session = await readSession();
      if (session?.csrfToken) headers[auth.csrfHeader] = session.csrfToken;
    }
    const response = await fetch(url, {method: route.method, headers,
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000)});
    storeCookies(response);
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return {status: response.status, text: text.slice(0, 4000), json};
  };
  const readSession = async () => {
    if (!auth.sessionPath) return null;
    try {
      const response = await fetch(`http://127.0.0.1:${resolver.port}${auth.sessionPath}`, {headers: {
        ...(Object.keys(jar).length ? {Cookie: cookieHeader()} : {})}, signal: AbortSignal.timeout(10000)});
      storeCookies(response);
      return await response.json();
    } catch { return null; }
  };
  const login = async (username, password) => {
    const response = await fetch(`http://127.0.0.1:${resolver.port}${auth.loginPath}`, {method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username, password}), signal: AbortSignal.timeout(20000)});
    storeCookies(response);
    const json = await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error(`Login failed for ${username}: HTTP ${response.status}`), {code: 'AISEP_LOGIN_FAILED'});
    return json;
  };

  if (auth.mode === 'session') {
    if (!provision.ok) throw Object.assign(new Error(`Account provisioning could not be performed: ${provision.message}`),
      {code: 'AISEP_PROVISION_FAILED', provision});
    // The generated application has no account deletion/update command, so each
    // acceptance invocation provisions fresh, uniquely named operational accounts.
    // This keeps repeated acceptance runs against the same immutable package valid
    // without touching the generated source or reusing an unknown password.
    const accountSuffix = randomUUID().replace(/-/gu, '').slice(0, 8);
    accounts.member = {username: `tier0_member_${accountSuffix}`, password: `Tier0-m-${randomUUID().slice(0, 12)}!`,
      roleId: memberRole?.id};
    accounts.moderator = {username: `tier0_moderator_${accountSuffix}`, password: `Tier0-d-${randomUUID().slice(0, 12)}!`,
      roleId: moderatorRole?.id};
    const loginFor = roleId => (roleId === moderatorRole?.id ? accounts.moderator : accounts.member);
    try {
      await provision.create({username: accounts.member.username, password: accounts.member.password,
        roleId: memberRole?.id, roleName: memberRole?.name});
      await provision.create({username: accounts.moderator.username, password: accounts.moderator.password,
        roleId: moderatorRole?.id, roleName: moderatorRole?.name});
      await login(accounts.member.username, accounts.member.password);
    } catch (error) {
      throw Object.assign(new Error(`Session provisioning failed: ${error?.message ?? error}`), {code: 'AISEP_PROVISION_FAILED',
        detail: String(error?.message ?? error)});
    }
    Object.assign(resolver, {loginFor});
  }

  // ---- payload helpers ----
  // Accept one candidate name or an ordered list of them. Iterating a bare string
  // would match on single characters and silently mis-map the request body.
  const fieldKey = (fields, candidates) => {
    for (const candidate of (Array.isArray(candidates) ? candidates : [candidates])) {
      const exact = fields.find(field => norm(field.id) === norm(candidate));
      if (exact) return exact.id;
      const partial = fields.find(field => norm(field.id).includes(norm(candidate)));
      if (partial) return partial.id;
    }
    return null;
  };
  const buildBody = (route, entries, role) => {
    const body = {};
    for (const [candidate, value] of entries) {
      const key = fieldKey(route.inputFields, candidate);
      if (key) body[key] = value;
    }
    if (role && auth.mode === 'explicit-role') body.role = role;
    return body;
  };
  const extractRows = (json, keys) => {
    for (const key of keys) if (Array.isArray(json?.[key])) return json[key];
    if (Array.isArray(json)) return json;
    for (const value of Object.values(json ?? {})) if (Array.isArray(value)) return value;
    return [];
  };
  const rowId = (row, candidates) => {
    for (const candidate of candidates) {
      for (const [key, value] of Object.entries(row ?? {})) if (norm(key).includes(norm(candidate))) return value;
    }
    return null;
  };

  // ---- restart control (direct process management over the delivered package) ----
  let child = null;
  const launchReceipt = readJson(path.join(projectDir, 'deployment-application-launches',
    fs.existsSync(path.join(projectDir, 'deployment-application-launches'))
      ? (fs.readdirSync(path.join(projectDir, 'deployment-application-launches')).filter(name => name.endsWith('.json')).sort().at(-1) ?? '')
      : ''), null);
  const managedPid = Number(launchReceipt?.pid ?? 0) || null;
  const killPidTree = async pid => {
    if (!pid) return;
    await new Promise(resolve => {
      const killer = spawn(path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'taskkill.exe'),
        ['/PID', String(pid), '/T', '/F'], {windowsHide: true, stdio: 'ignore'});
      const timer = setTimeout(() => { try { killer.kill(); } catch {} resolve(); }, 8000);
      killer.once('close', () => { clearTimeout(timer); resolve(); });
      killer.once('error', () => { clearTimeout(timer); resolve(); });
    });
  };
  const stop = async () => {
    await killPidTree(managedPid);
    if (child?.pid) await killPidTree(child.pid);
    child = null;
    await portClosed(currentPort, 8000);
  };
  const start = async () => {
    const entry = readJson(path.join(packageDir, 'package.json'), null)?.main ?? contract.launch?.entryPoint ?? 'server.mjs';
    child = spawn(process.execPath, [path.join(packageDir, entry), '--host', '127.0.0.1', '--port', '0',
      '--data-dir', dataDirectory ?? ''], {cwd: packageDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: {SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
        PATH: process.env.PATH}});
    const ready = await new Promise((resolve, reject) => {
      let buffer = '';
      const timer = setTimeout(() => reject(new Error('Application readiness timeout')), 60000);
      child.stdout.on('data', chunk => {
        buffer += chunk.toString('utf8');
        for (const line of buffer.split(/\r?\n/u)) {
          if (!line.trim().startsWith('{')) continue;
          try {
            const value = JSON.parse(line);
            if (value?.schema === 'aisep-generated-application-ready/1' && Number.isInteger(value.port)) {
              clearTimeout(timer); resolve(value);
            }
          } catch { /* partial line */ }
        }
      });
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('close', code => { clearTimeout(timer); reject(new Error(`Application exited with ${code}`)); });
    });
    currentPort = ready.port;
    currentBaseUrl = `http://127.0.0.1:${ready.port}`;
    return {port: currentPort};
  };

  resolver.getBaseUrl = () => currentBaseUrl;
  resolver.getDbPath = () => dataDirectory ? path.join(dataDirectory, databaseFile) : app.dbPath;
  resolver.getPort = () => currentPort;
  resolver.health = async () => {
    try { return (await fetch(`${currentBaseUrl}${contract.http?.healthPath ?? '/health'}`, {signal: AbortSignal.timeout(3000)})).ok; }
    catch { return false; }
  };
  resolver.stop = async () => {
    if (auth.mode === 'session') {
      // Login is expensive only the first time; subsequent restarts reuse the same jar.
    }
    await stop();
  };
  resolver.start = async () => {
    const value = await start();
    if (auth.mode === 'session') {
      jar && Object.keys(jar).forEach(key => delete jar[key]);
      const account = resolver.loginFor(memberRole?.id);
      await login(account.username, account.password);
    }
    return value;
  };
  const switchTo = async role => {
    if (auth.mode !== 'session') return;
    const account = resolver.loginFor(role);
    await login(account.username, account.password);
  };
  resolver.readReplyRow = replyId => {
    // Prefer the adopted-schema observer; fall back to the shared relational reader when
    // the application really stores a `replies` table.
    const observed = sqliteReplyObserver(resolver.getDbPath()).read(replyId);
    return observed ?? defaultReadReplyRow(resolver.getDbPath(), replyId);
  };
  resolver.countReplies = () => {
    try { return sqliteReplyObserver(resolver.getDbPath()).count(); }
    catch { return defaultCountReplies(resolver.getDbPath()); }
  };
  resolver.createTopic = async ({topicId, title, body, authorName, role}) => {
    const route = resolver.operations.createTopic;
    await switchTo(role);
    return request(route, {body: buildBody(route, [['topicId', topicId], ['title', title], ['body', body], ['authorName', authorName]], role)});
  };
  resolver.createReply = async ({replyId, topicId, body, authorName, role}) => {
    const route = resolver.operations.createReply;
    await switchTo(role);
    return request(route, {body: buildBody(route, [['replyId', replyId], ['topicId', topicId], ['body', body], ['authorName', authorName]], role)});
  };
  resolver.hideReply = async ({replyId, role}) => {
    const route = resolver.operations.hideReply;
    await switchTo(role);
    return request(route, {body: buildBody(route, [['replyId', replyId]], role)});
  };
  resolver.listTopics = async ({role}) => {
    const route = resolver.operations.listTopics;
    await switchTo(role);
    const response = await request(route, {role, query: buildBody(route, [], role)});
    return {...response, topics: extractRows(response.json, ['topics', 'items', 'rows', 'data']).map(row => ({
      ...row, topicId: rowId(row, ['topicId', 'topic_id', 'id']), title: rowId(row, ['title']),
      body: rowId(row, ['body', 'content']), authorName: rowId(row, ['authorName', 'author'])}))};
  };
  resolver.listVisibleReplies = async ({topicId, role}) => {
    const route = resolver.operations.listVisibleReplies;
    await switchTo(role);
    const query = buildBody(route, [['topicId', topicId]], role);
    const response = await request(route, {role, query});
    return {...response, query, replies: extractRows(response.json, ['replies', 'items', 'rows', 'data']).map(row => ({
      ...row, replyId: rowId(row, ['replyId', 'reply_id', 'id']), topicId: rowId(row, ['topicId', 'topic_id']),
      body: rowId(row, ['body', 'content']), authorName: rowId(row, ['authorName', 'author']),
      hidden: Boolean(row.hidden ?? row.hiddenAt)}))};
  };

  recorder?.record('aiseup_adapter_ready', {packageDir: path.basename(packageDir ?? ''),
    authMode: auth.mode, provisionMethod: provision.method ?? null, csrfHeader: auth.csrfHeader,
    roles: resolver.roles, operations: Object.fromEntries(Object.entries(resolver.operations).map(([key, value]) =>
      [key, {method: value.method, path: value.path, operationId: value.operationId,
        inputFields: (value.inputFields ?? []).map(field => field.id), queryParameters: value.queryParameters ?? []}])),
    databaseFile, dbPath: resolver.getDbPath()});
  return resolver;
}

// The generated application owns its operator provisioning command. Discovery reads
// only the delivered README plus `manage.mjs --help` / its usage output and never
// edits the generated source or bypasses authentication.
function provisioningSubcommands(combined) {
  for (const rawLine of String(combined).split(/\r?\n/u)) {
    if (!/manage\.mjs/iu.test(rawLine)) continue;
    const cleaned = rawLine.replace(/^[`>*\s#-]+/u, '').replace(/[`]/gu, '').trim();
    const at = cleaned.search(/manage\.mjs/iu);
    if (at < 0) continue;
    const after = cleaned.slice(at + 'manage.mjs'.length).trim();
    if (!after) continue;
    const words = shellWords(after);
    const verbs = [];
    for (const word of words) { if (word.startsWith('-')) break; verbs.push(word); }
    if (verbs.length && verbs.length <= 3 && /(user|account|oper|provision|member)/iu.test(verbs.join(' '))) return verbs;
  }
  return null;
}

async function discoverProvisioning({packageDir, contract, memberRole, moderatorRole, dataDirectory, recorder}) {
  if (!packageDir) return {ok: false, message: 'No application package directory was located.'};
  const readme = ['README.md', 'readme.md', 'README', 'docs/README.md'].map(name => {
    const file = path.join(packageDir, name);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  }).find(Boolean) ?? '';
  const managementEntry = contract.launch?.managementEntryPoint ?? 'manage.mjs';
  // Probe both `--help` and a bare invocation: a management CLI may print usage only
  // on the latter. Both are read-only and bounded.
  const help = `${await runManagementHelp(packageDir, managementEntry)}\n${await runManagementBare(packageDir, managementEntry)}`;
  const combined = `${readme}\n${help}`;
  const verbs = provisioningSubcommands(combined);
  const flags = new Set([...combined.matchAll(/--[A-Za-z][A-Za-z0-9-]*/gu)].map(match => match[0].toLowerCase()));
  const userFlag = ['--username', '--user', '--login', '--name'].find(flag => flags.has(flag)) ?? '--username';
  const passwordFlag = ['--password', '--pass', '--secret'].find(flag => flags.has(flag)) ?? '--password';
  const roleFlags = ['--roles', '--role'].filter(flag => flags.has(flag));
  if (!roleFlags.length) roleFlags.push('--roles', '--role');
  // A management CLI may require the explicit external data directory (the adopted
  // contract stores mutable state outside the immutable package).
  const dataDirFlag = ['--data-dir', '--datadir', '--data'].find(flag => flags.has(flag)) ?? null;
  const base = [process.execPath, managementEntry];
  const usage = {base, verbs, flags: [...flags].slice(0, 40), userFlag, passwordFlag, roleFlags,
    dataDirFlag, dataDirectory: dataDirectory ?? null,
    readmeHasProvisioning: /manage\.mjs[^\n]*(user|account|oper|provision|role)/iu.test(readme), help: summarize(help, 1200)};
  const attemptArgs = ({username, password, roleId, roleName}) => {
    if (!verbs) return [];
    const attempts = [];
    const roles = [...new Set([roleId, roleName].filter(Boolean))];
    const anchor = [...verbs, ...(dataDirFlag && dataDirectory ? [dataDirFlag, dataDirectory] : [])];
    for (const roleFlag of roleFlags) for (const role of roles) {
      attempts.push([managementEntry, ...anchor, userFlag, username, passwordFlag, password, roleFlag, role]);
    }
    attempts.push([managementEntry, ...anchor, userFlag, username, passwordFlag, password]);
    return attempts;
  };
  const result = {ok: Boolean(verbs), method: verbs ? verbs.join(' ') : null, usage,
    message: verbs ? null : 'No account provisioning command was documented in the delivered package.'};
  const sample = attemptArgs({username: '<user>', password: '<secret>', roleId: '<role>', roleName: '<role-name>'});
  result.command = sample.length ? [base[0], ...sample[0]].join(' ') : null;
  result.create = async ({username, password, roleId, roleName}) => {
    const attempts = attemptArgs({username, password, roleId, roleName});
    if (!attempts.length) throw new Error('No provisioning command available.');
    const failures = [];
    for (const args of attempts) {
      const outcome = await runProcess(base[0], args, packageDir);
      if (outcome.code === 0) return {...outcome, args, attempts: failures.length + 1};
      failures.push({args: args.join(' '), code: outcome.code, stderr: summarize(outcome.stderr, 400)});
    }
    throw Object.assign(new Error(`Provisioning failed for every discovered command form: ${summarize(failures, 900)}`),
      {code: 'AISEP_PROVISION_EXIT', attempts: failures});
  };
  recorder?.record('aiseup_provision_discovery', {ok: result.ok, method: result.method, verbs,
    userFlag, passwordFlag, roleFlags, readmeHasProvisioning: usage.readmeHasProvisioning,
    command: result.command, helpSample: summarize(help, 600).replace(/\s+/gu, ' ')});
  return result;
}

function runProcess(command, args, cwd, timeoutMs = 30000) {
  return new Promise(resolve => {
    const child = spawn(command, args, {cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
    let stdout = '', stderr = '';
    const timer = setTimeout(() => { try { child.kill(); } catch {} }, timeoutMs);
    child.stdout.on('data', bytes => { stdout = (stdout + bytes.toString('utf8')).slice(-20000); });
    child.stderr.on('data', bytes => { stderr = (stderr + bytes.toString('utf8')).slice(-8000); });
    child.once('error', error => { clearTimeout(timer); resolve({code: -1, stdout, stderr: String(error?.message ?? error)}); });
    child.once('close', code => { clearTimeout(timer); resolve({code, stdout, stderr}); });
  });
}

async function runManagementHelp(packageDir, entry) {
  const file = path.join(packageDir, entry);
  if (!fs.existsSync(file)) return '';
  const outcome = await runProcess(process.execPath, [file, '--help'], packageDir, 15000);
  return `${outcome.stdout}\n${outcome.stderr}`;
}

async function runManagementBare(packageDir, entry) {
  const file = path.join(packageDir, entry);
  if (!fs.existsSync(file)) return '';
  const outcome = await runProcess(process.execPath, [file], packageDir, 15000);
  return `${outcome.stdout}\n${outcome.stderr}`;
}

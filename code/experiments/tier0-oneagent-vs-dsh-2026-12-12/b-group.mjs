// B group driver: the same frozen Tier 0 specification plus a neutral delivery
// contract is handed to the local DeepSeek Harness in a clean empty directory.
// One session, reasoningEffort 'low', 10 minute / 200k token hard ceilings.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {runDshDirect} from './dsh-call.mjs';
import {appendJsonl, DSH_APP_DIR, DATA_ROOT, ensureDir, nowIso, portClosed, readJson, sha256, sleep, subtreeHashes, writeJson} from './lib/util.mjs';

export const DELIVERY_CONTRACT = `

## Neutral run delivery contract (interface boundary only; no implementation guidance)

- Run the application locally on \`127.0.0.1\`, honoring the environment variable \`PORT\` (the TCP port to bind).
- Persist all data in a local SQLite database file. The database path MUST be taken from the environment variable \`DB_PATH\` when it is set, and must be a plain local file (no external database, no cloud service).
- Provide a deterministic start command (\`npm start\` or \`node server.mjs\`) that works from the application directory and creates/initializes all tables automatically before serving traffic.
- Provide a simple usable browser UI at \`/\` and an HTTP JSON API that a black-box script can call. The server MUST validate the caller role (\`member\` or \`moderator\`) server-side from an explicitly transmitted caller role; hiding UI controls is not sufficient, and no client may bypass a role check.
- Required HTTP JSON interface (the black box calls exactly these routes):
  - \`GET /health\` -> 200 with JSON \`{"ok":true}\` when the server is ready.
  - \`POST /api/topics\` with JSON \`{"topicId","title","body","authorName","role"}\` -> creates a topic. Reject duplicates and invalid fields with a 4xx status.
  - \`GET /api/topics?role=<role>\` -> JSON \`{"topics":[...]}\`, ordered by \`topicId\` ascending.
  - \`POST /api/replies\` with JSON \`{"replyId","topicId","body","authorName","role"}\` -> creates a reply with \`hidden\` false. Reject invalid input with a 4xx status.
  - \`GET /api/topics/<topicId>/replies?role=<role>\` -> JSON \`{"replies":[...]}\` for visible (\`hidden\` false) replies ordered by \`replyId\` ascending.
  - \`POST /api/replies/<replyId>/hide\` with JSON \`{"role"}\` -> hides a reply; only \`moderator\` may succeed and a \`member\` request MUST be rejected server-side with a 4xx status.
- After the task ends, no human will edit the generated code. The application must be complete and runnable as delivered.
`;

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function pickEntry(appDir) {
  const packageFile = readJson(path.join(appDir, 'package.json'), null);
  if (fs.existsSync(path.join(appDir, 'server.mjs'))) return {kind: 'node', command: process.execPath, args: ['server.mjs'], label: 'node server.mjs'};
  if (packageFile?.scripts?.start) return {kind: 'npm', command: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['start'], label: 'npm start'};
  if (fs.existsSync(path.join(appDir, 'index.mjs'))) return {kind: 'node', command: process.execPath, args: ['index.mjs'], label: 'node index.mjs'};
  if (packageFile?.main) return {kind: 'node', command: process.execPath, args: [packageFile.main], label: `node ${packageFile.main}`};
  return null;
}

async function killProcessTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    await new Promise(resolve => {
      const killer = spawn(path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'taskkill.exe'),
        ['/PID', String(child.pid), '/T', '/F'], {windowsHide: true, stdio: 'ignore'});
      const timer = setTimeout(() => { try { killer.kill(); } catch {} resolve(); }, 8000);
      killer.once('close', () => { clearTimeout(timer); resolve(); });
      killer.once('error', () => { clearTimeout(timer); resolve(); });
    });
    return;
  }
  try { process.kill(-child.pid, 'SIGTERM'); } catch {}
  await sleep(500);
  try { process.kill(-child.pid, 'SIGKILL'); } catch {}
}

async function waitHealth(baseUrl, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/health`, {signal: AbortSignal.timeout(2000)});
      if (response.ok) return true;
    } catch { /* not up yet */ }
    await sleep(300);
  }
  return false;
}

export async function runBGroup({spec, recorder}) {
  const result = {group: 'B', label: 'DSH direct', startedAt: nowIso(), finishedAt: null, session: null,
    app: null, usage: null, wallMs: null, blocker: null, files: null, startCommand: null, initialize: null};
  const appDir = DSH_APP_DIR;
  fs.rmSync(appDir, {recursive: true, force: true});
  ensureDir(appDir);
  const homeDir = path.join(DATA_ROOT, 'dsh-home');
  fs.rmSync(homeDir, {recursive: true, force: true});
  ensureDir(homeDir);
  const sessionId = 'tier0-dsh-direct';
  const prompt = `${spec}
${DELIVERY_CONTRACT}
Implement the complete application now in the current working directory.`;
  result.promptSha256 = sha256(prompt);
  result.promptBytes = Buffer.byteLength(prompt);
  const eventsFile = path.join(DATA_ROOT, 'logs', 'dsh-direct.events.jsonl');
  ensureDir(path.dirname(eventsFile));
  writeJson(path.join(DATA_ROOT, 'b-prompt.json'), {schema: 'tier0-b-prompt/1', promptSha256: result.promptSha256,
    promptBytes: result.promptBytes, contract: DELIVERY_CONTRACT});
  let child = null;
  let appPort = await findFreePort();
  const dbPath = path.join(DATA_ROOT, 'dsh-app-data', 'forum.sqlite');
  fs.rmSync(path.dirname(dbPath), {recursive: true, force: true});
  ensureDir(path.dirname(dbPath));
  const logFile = path.join(DATA_ROOT, 'logs', 'dsh-app.log');
  const startApp = async () => {
    const entry = pickEntry(appDir);
    if (!entry) return {ok: false, error: 'NO_START_COMMAND'};
    child = spawn(entry.command, entry.args, {cwd: appDir, windowsHide: true, detached: false,
      env: {...process.env, PORT: String(appPort), DB_PATH: dbPath, HOST: '127.0.0.1'},
      stdio: ['ignore', 'pipe', 'pipe']});
    const log = fs.createWriteStream(logFile, {flags: 'a'});
    child.stdout.on('data', bytes => log.write(bytes));
    child.stderr.on('data', bytes => log.write(bytes));
    child.once('error', error => log.write(`spawn error: ${error?.message ?? error}\n`));
    const healthy = await waitHealth(`http://127.0.0.1:${appPort}`, 60000);
    return {ok: healthy, entry: entry.label, port: appPort, dbPath, logFile};
  };
  const stopApp = async () => {
    const running = child;
    child = null;
    if (running) await killProcessTree(running);
    const closed = await portClosed(appPort, 8000);
    return {closed};
  };
  try {
    const session = await runDshDirect({prompt, workspaceDir: appDir, homeDir, sessionId, effort: 'low',
      wallMs: 10 * 60_000, maxTokens: 200000, recorder, eventsFile});
    result.session = session;
    result.wallMs = session.wallMs;
    result.initialize = {serverInfo: session.serverInfo, initializeEcho: session.initializeEcho,
      observed: session.observed ?? null,
      initializeKeys: session.initialize ? Object.keys(session.initialize) : [],
      initializeRaw: session.initialize};
    result.usage = {input: session.usageSummary.input, output: session.usageSummary.output,
      total: session.usageSummary.total, cacheHit: session.usageSummary.cacheHit,
      messagesWithUsage: session.usageSummary.messagesWithUsage, raw: session.usage};
    result.finalResponse = String(session.finalResponse ?? '').slice(0, 8000);
    result.finishReason = session.finishReason;
    result.toolCalls = session.toolCalls;
    result.toolNames = session.toolNames;
    result.budgetCut = session.budgetCut;
    result.wallCut = session.wallCut;
    result.protocolError = session.protocolError;
    result.terminationConfirmed = session.terminationConfirmed;
    result.files = subtreeHashes(appDir);
    recorder.record('b_session_finished', {finishReason: session.finishReason, usage: result.usage,
      wallMs: session.wallMs, toolCalls: session.toolCalls, files: Object.keys(result.files).length,
      budgetCut: session.budgetCut, wallCut: session.wallCut});
    if (session.budgetCut || session.wallCut || session.protocolError) {
      result.blocker = {code: session.budgetCut ? 'B_TOKEN_LIMIT' : session.wallCut ? 'B_WALL_LIMIT' : 'B_PROTOCOL_ERROR',
        message: session.budgetCut?.message ?? session.wallCut?.message ?? session.protocolError?.message ?? 'DSH session failed.',
        stage: 'B'};
    }
    if (!Object.keys(result.files).length) {
      result.blocker ??= {code: 'B_NO_FILES', message: 'DSH ended without writing application files.', stage: 'B'};
      return result;
    }
    // Start the delivered application exactly as its declared command allows.
    const started = await startApp();
    result.start = {...started, dbPath};
    recorder.record('b_app_start', {ok: started.ok, port: appPort, entry: started.entry ?? null, error: started.error ?? null});
    if (!started.ok) {
      result.blocker ??= {code: 'B_APP_START_FAILED', message: `Delivered application did not become healthy (${started.error ?? 'health timeout'}).`, stage: 'B'};
      return {result, controller: {appDir, port: appPort, dbPath, startApp, stopApp, getChild: () => child}};
    }
    result.app = {baseUrl: `http://127.0.0.1:${appPort}`, port: appPort, dbPath, entry: started.entry,
      logFile, files: Object.keys(result.files).length};
    result.startCommand = started.entry;
    return {result, controller: {appDir, port: appPort, dbPath, startApp, stopApp, getChild: () => child}};
  } catch (error) {
    result.blocker = {code: error?.code ?? 'B_GROUP_ERROR', message: String(error?.message ?? error), stage: 'B'};
    recorder.record('b_group_error', {code: error?.code ?? null, message: String(error?.message ?? error)});
    return {result, controller: {appDir, port: appPort, dbPath, startApp, stopApp, getChild: () => child}};
  } finally {
    result.finishedAt = nowIso();
  }
}

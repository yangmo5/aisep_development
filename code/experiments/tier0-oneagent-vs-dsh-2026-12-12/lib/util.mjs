// Shared utilities for the Tier 0 One-Agent vs DSH experiment.
// Isolation rule: this directory never writes into agent-v1/ or studio.mjs.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const EXP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CODE_ROOT = path.resolve(EXP_ROOT, '..', '..');
export const WORKSPACE_ROOT = path.resolve(CODE_ROOT, '..');
export const DEFAULT_RUN_ID = '20261212-124000';

export const RUN_ID = process.env.TIER0_RUN_ID || process.argv.find(arg => arg.startsWith('--run-id='))?.slice('--run-id='.length) || DEFAULT_RUN_ID;

// `--group-a-only` is the A-group-only rerun entry (full segmented bill): it reuses
// the frozen B group baseline and must never overwrite the original ablation
// artifacts, so it writes to its own roots.
export const GROUP_A_ONLY = process.argv.includes('--group-a-only') || process.env.TIER0_GROUP_A_ONLY === '1';
// `--fast-confirm` swaps the three model-backed review stages for the 0-LLM
// deterministic direct release (A1a → S2 fast-confirm → A2). Group B is still
// never re-run; the slim pipeline has its own isolated roots and receipt.
export const FAST_CONFIRM = process.argv.includes('--fast-confirm') || process.env.TIER0_FAST_CONFIRM === '1';
// `--dsl-only` stops after Stage A1a and its installed working space: it runs the
// zero-LLM D-01..D-04 executable DSL acceptance and never enters S2/A2/Build/Deploy.
// `--dsl-recheck` / `--receipt-dsl` share the same isolated roots (no new model calls).
export const DSL_ONLY = ['--dsl-only', '--dsl-recheck', '--receipt-dsl'].some(flag => process.argv.includes(flag))
  || process.env.TIER0_DSL_ONLY === '1';
// Step 2: the same slim A-group pipeline (A1a → S2 fast-confirm → A2 → B-01..B-04) with
// the deterministic application scaffold pre-seeded into the harness workspace. It only
// changes the run label, the receipt writer and the recorded caps; group B is still
// never re-run.
export const STEP2_SCAFFOLD = ['--step2-scaffold', '--a2-replay', '--receipt-step2'].some(flag => process.argv.includes(flag))
  || process.env.TIER0_STEP2_SCAFFOLD === '1';
// Route A: same slim A-group / A2-replay pipeline, but with the deterministic RDL service
// and the self-contained inline brief. It only changes the run label and receipt writer.
export const ROUTE_A_LITE = ['--route-a-lite', '--receipt-route-a-lite'].some(flag => process.argv.includes(flag))
  || process.env.TIER0_ROUTE_A_LITE === '1';
export const ROUTE_A = ['--route-a', '--receipt-route-a', '--route-a-lite', '--receipt-route-a-lite'].some(flag => process.argv.includes(flag))
  || process.env.TIER0_ROUTE_A === '1' || ROUTE_A_LITE;
export const RUN_LABEL = process.env.TIER0_RUN_LABEL
  || (DSL_ONLY ? 'tier0-step1-dsl' : ROUTE_A_LITE ? 'tier0-route-a-lite' : ROUTE_A ? 'tier0-route-a-slim-a2'
    : STEP2_SCAFFOLD ? 'tier0-step2-scaffold-e2e'
      : FAST_CONFIRM ? 'tier0-slim-e2e' : GROUP_A_ONLY ? 'tier0-b1-full-bill' : 'tier0-oneagent-vs-dsh');
// The frozen run whose B group baseline this run reuses instead of re-running it.
export const FROZEN_BASELINE_RUN_ID = '20261212-124000';
// The frozen production-code snapshot recorded at the end of the previous run (before
// this plan started). The offline gate proves agent-v1/ and studio.mjs still match it.
export const PRETASK_CODE_BASELINE = path.join(EXP_ROOT, 'fixtures', 'pretask-code-baseline.json');

export const DATA_ROOT = path.join(CODE_ROOT, 'data', `${RUN_LABEL}-${RUN_ID}`);
export const EVIDENCE_ROOT = path.join(WORKSPACE_ROOT, 'proposal', 'evidence', `${RUN_LABEL}-${RUN_ID}`);
export const FROZEN_EVIDENCE_ROOT = path.join(WORKSPACE_ROOT, 'proposal', 'evidence', `tier0-oneagent-vs-dsh-${FROZEN_BASELINE_RUN_ID}`);
export const AISEP_DATA = path.join(DATA_ROOT, 'aisep-oneagent');
export const DSH_APP_DIR = path.join(DATA_ROOT, 'dsh-direct-app');
export const LOGS = path.join(DATA_ROOT, 'logs');

export const nowIso = () => new Date().toISOString();
export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const byteLength = value => Buffer.byteLength(value, 'utf8');
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function ensureDir(dir) {
  fs.mkdirSync(dir, {recursive: true});
  return dir;
}

export function ensureRunDirs() {
  for (const dir of [DATA_ROOT, AISEP_DATA, DSH_APP_DIR, LOGS, path.join(DATA_ROOT, 'acceptance')]) ensureDir(dir);
  ensureDir(path.join(EVIDENCE_ROOT));
}

export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

export function writeJson(file, value) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
  return file;
}

export function appendJsonl(file, value) {
  ensureDir(path.dirname(file));
  fs.appendFileSync(file, JSON.stringify(value) + '\n');
  return file;
}

/** Minimal .env reader; never logs values. */
export function loadDotEnv(file) {
  const env = {};
  if (!fs.existsSync(file)) return env;
  const text = fs.readFileSync(file, 'utf8');
  for (const line of text.split(/\r?\n/u)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/u.exec(line);
    if (!match) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    env[match[1]] = value;
  }
  return env;
}

export function collectSecrets(env) {
  return Object.entries(env)
    .filter(([name, value]) => /key|token|password|secret|credential/iu.test(name) && typeof value === 'string' && value.length >= 6)
    .map(([, value]) => value)
    .sort((left, right) => right.length - left.length);
}

/** Redact known secrets plus bearer/cookie-shaped values from any text. */
export function redact(value, secrets = []) {
  let text = typeof value === 'string' ? value : JSON.stringify(value);
  for (const secret of secrets) text = text.split(secret).join('[redacted]');
  return text
    .replace(/((?:api[_-]?key|authorization|cookie|set-cookie|password|secret|token)\s*["']?\s*[:=]\s*["']?)[^\s"',}]{6,}/giu, '$1[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{10,}/gu, 'Bearer [redacted]');
}

/** Deterministic JSON (sorted keys) for hashes. */
export function stableJson(value) {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stableJson(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export class Recorder {
  constructor(name) {
    this.name = name;
    this.file = path.join(LOGS, `${name}.events.jsonl`);
    this.textFile = path.join(LOGS, `${name}.log`);
    this.startedAt = Date.now();
    this.entries = [];
  }

  record(type, payload = {}) {
    const entry = {at: nowIso(), elapsedMs: Date.now() - this.startedAt, stage: this.name, type, ...payload};
    this.entries.push(entry);
    appendJsonl(this.file, entry);
    try { fs.appendFileSync(this.textFile, `[${entry.at}] ${type} ${redact(stableJson(payload)).slice(0, 2000)}\n`); } catch { /* log only */ }
    return entry;
  }
}

/** Small HTTP JSON helper with bounded timeout and raw text capture. */
export async function httpJson(baseUrl, pathname, {method = 'GET', body, timeoutMs = 120000, headers = {}} = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('request-timeout')), timeoutMs);
  const startedAt = Date.now();
  try {
    const response = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: {...(body === undefined ? {} : {'Content-Type': 'application/json'}), ...headers},
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return {status: response.status, ok: response.ok, json, text, elapsedMs: Date.now() - startedAt};
  } finally {
    clearTimeout(timer);
  }
}

export function portClosed(port, timeoutMs = 4000) {
  return new Promise(resolve => {
    const deadline = Date.now() + timeoutMs;
    const attempt = () => {
      const net = {socket: null};
      import('node:net').then(({Socket}) => {
        const socket = new Socket();
        net.socket = socket;
        socket.setTimeout(500);
        socket.once('connect', () => { socket.destroy(); resolve(false); });
        socket.once('timeout', () => { socket.destroy(); if (Date.now() > deadline) resolve(true); else setTimeout(attempt, 150); });
        socket.once('error', () => { socket.destroy(); resolve(true); });
        socket.connect(port, '127.0.0.1');
      }).catch(() => resolve(true));
    };
    attempt();
  });
}

export function portFree(port) {
  return new Promise(resolve => {
    import('node:net').then(({createServer}) => {
      const server = createServer();
      server.once('error', () => resolve(false));
      server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
    }).catch(() => resolve(false));
  });
}

export function subtreeHashes(root) {
  const out = {};
  if (!fs.existsSync(root)) return out;
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else if (entry.isFile()) {
        const relative = path.relative(root, absolute).replaceAll('\\', '/');
        try { out[relative] = sha256(fs.readFileSync(absolute)); } catch { out[relative] = null; }
      }
    }
  };
  walk(root);
  return out;
}

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export function formatMs(ms) {
  if (!Number.isFinite(ms)) return 'n/a';
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}m${String(total % 60).padStart(2, '0')}s`;
}

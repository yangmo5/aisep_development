// Dedicated local DeepSeek Harness jobs over the installed SDK stdio protocol.
// AISEP owns planning, source freshness, artifact admission and verification.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {StringDecoder} from 'node:string_decoder';

const privateConfigs = new WeakMap();
const PROFILE = 'sdk-minimal';
const MODEL = 'deepseek-v4-flash';
const DEFAULT_EFFORT = 'high';
const SUPPORTED_EFFORTS = Object.freeze(['low', 'high']);
const CAPABILITIES = Object.freeze({execution: true, images: true, userQuestions: true, cancellation: true,
  resume: false, osSandbox: false, runtime: 'local_process'});
const QUESTIONS_PATCH = '- insert:\n    - id: aisep-user-questions\n      name: "@deepseek-ai/dsh-user-questions"\n    - id: aisep-tool-ask-user\n      name: "@deepseek-ai/dsh-tool-ask-user"\n';
const isObject = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const error = (code, message) => Object.assign(new Error(message), {code});
const regular = value => { try { return fs.statSync(value).isFile(); } catch { return false; } };
const directory = value => { try { return fs.statSync(value).isDirectory(); } catch { return false; } };
const bounded = (value, fallback, min, max) => {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) throw error('DEEPSEEK_CONFIG_INVALID', 'A DeepSeek execution limit is outside its supported range.');
  return parsed;
};
// AISEP_DSH_EFFORT opts the build stage into the same reasoning tier as the
// requirements stage so a same-tier comparison is possible. An unset value keeps
// the historical High default; anything else is rejected rather than coerced.
const reasoningEffort = value => {
  if (value === undefined || value === null || value === '') return DEFAULT_EFFORT;
  const effort = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!SUPPORTED_EFFORTS.includes(effort)) {
    throw error('DEEPSEEK_CONFIG_INVALID', `AISEP_DSH_EFFORT must be one of ${SUPPORTED_EFFORTS.join('|')}.`);
  }
  return effort;
};

function explicitFile(value, name) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || !regular(value)) {
    throw error('DEEPSEEK_CONFIG_INVALID', `${name} requires an absolute existing regular file path.`);
  }
  return path.resolve(value);
}

// Electron's archive is readable by Node only as bytes. Inspect its bounded
// package entry for identity; do not load or execute any archive code here.
function desktopVersion(archive) {
  let descriptor;
  try {
    descriptor = fs.openSync(archive, 'r');
    const first = Buffer.alloc(16); fs.readSync(descriptor, first, 0, first.length, 0);
    const headerSize = first.readUInt32LE(4), jsonSize = first.readUInt32LE(12);
    if (jsonSize < 2 || jsonSize > 32 * 1024 * 1024 || jsonSize + 8 > headerSize) return null;
    const bytes = Buffer.alloc(jsonSize); fs.readSync(descriptor, bytes, 0, jsonSize, 16);
    const tree = JSON.parse(bytes.toString('utf8'));
    let entry = tree;
    for (const key of ['dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json']) entry = entry?.files?.[key];
    if (!entry || entry.size > 128 * 1024 || !Number.isSafeInteger(Number(entry.offset))) return null;
    const content = Buffer.alloc(entry.size);
    fs.readSync(descriptor, content, 0, content.length, 8 + headerSize + Number(entry.offset));
    const value = JSON.parse(content.toString('utf8')).version;
    return typeof value === 'string' && /^[a-z0-9.+-]{1,80}$/iu.test(value) ? value : null;
  } catch { return null; }
  finally { if (descriptor !== undefined) fs.closeSync(descriptor); }
}

/** Resolve local installation and private child configuration without loading credentials into public metadata. */
export function resolveDeepSeekConfig({env = process.env} = {}) {
  const local = env.LOCALAPPDATA || path.join(env.USERPROFILE || os.homedir(), 'AppData', 'Local');
  const install = path.join(local, 'Programs', 'DeepSeek Harness');
  const archive = path.join(install, 'resources', 'app.asar');
  const explicit = Boolean(env.AISEP_DSH_COMMAND || env.AISEP_DSH_ENTRY);
  let command, entry, available, electron;
  if (explicit) {
    command = explicitFile(env.AISEP_DSH_COMMAND, 'AISEP_DSH_COMMAND');
    entry = explicitFile(env.AISEP_DSH_ENTRY, 'AISEP_DSH_ENTRY');
    electron = /deepseek harness\.exe$/iu.test(command);
    available = true;
  } else {
    command = path.join(install, 'DeepSeek Harness.exe');
    entry = path.join(archive, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js');
    electron = true;
    available = regular(command) && regular(archive);
  }
  const timeoutMs = bounded(env.AISEP_DSH_TASK_TIMEOUT_MS, 30 * 60_000, 100, 8 * 60 * 60_000);
  const maxRepairs = bounded(env.AISEP_DSH_MAX_REPAIRS, 2, 0, 2);
  const effort = reasoningEffort(env.AISEP_DSH_EFFORT);
  const config = Object.freeze({enabled: env.AISEP_GENERATION_EXECUTOR === 'deepseek', executor: 'deepseek', command,
    args: Object.freeze([...(electron ? ['--expose-internals'] : []), entry, '--profile', PROFILE]),
    model: MODEL, reasoningEffort: effort, provider: 'deepseek-official', profile: PROFILE,
    runtimeVersion: explicit ? null : desktopVersion(archive), available, configured: Boolean(env.DEEPSEEK_API_KEY?.trim()), timeoutMs, maxRepairs, capabilities: CAPABILITIES});
  const childEnv = {...env};
  // The coding harness speaks Messages. AISEP's ordinary gateway may use an
  // OpenAI-compatible DEEPSEEK_BASE_URL; that value is not its Messages route.
  childEnv.DEEPSEEK_BASE_URL = env.AISEP_DSH_BASE_URL?.trim() || 'https://api.deepseek.com/anthropic';
  try {
    const endpoint = new URL(childEnv.DEEPSEEK_BASE_URL);
    if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error();
  } catch { throw error('DEEPSEEK_CONFIG_INVALID', 'DeepSeek Messages endpoint must be an HTTP(S) URL without credentials, query or fragment.'); }
  if (electron) childEnv.ELECTRON_RUN_AS_NODE = '1';
  privateConfigs.set(config, {childEnv,
    initializeMs: bounded(env.AISEP_DSH_INIT_TIMEOUT_MS, 30_000, 50, 120_000),
    requestMs: bounded(env.AISEP_DSH_REQUEST_TIMEOUT_MS, 30_000, 50, 120_000),
    shutdownMs: bounded(env.AISEP_DSH_SHUTDOWN_TIMEOUT_MS, 3_000, 50, 15_000),
    exitMs: bounded(env.AISEP_DSH_EXIT_GRACE_MS, 3_000, 50, 15_000),
    inspectMs: resolveInspectTimeout(env),
    taskMs: timeoutMs,
    maxFrameBytes: bounded(env.AISEP_DSH_MAX_FRAME_BYTES, 8 * 1024 * 1024, 8192, 32 * 1024 * 1024),
    maxTotalBytes: 64 * 1024 * 1024,
  });
  return config;
}

/** Safe metadata for API responses; no filesystem locations, secrets or endpoints. */
export function publicDeepSeekConfig(config) {
  return {executor: 'deepseek', enabled: Boolean(config?.enabled), configured: Boolean(config?.configured), available: Boolean(config?.available),
    model: MODEL, reasoningEffort: config?.reasoningEffort ?? DEFAULT_EFFORT, provider: 'deepseek-official', profile: PROFILE,
    runtimeVersion: config?.runtimeVersion ?? null, timeoutMs: config?.timeoutMs ?? 30 * 60_000, maxRepairs: config?.maxRepairs ?? 2, capabilities: {...CAPABILITIES}};
}

/** Bounded Windows cleanup inspection window (exported for its unit contract). */
export function resolveInspectTimeout(env = process.env) {
  return bounded(env?.AISEP_DSH_INSPECT_TIMEOUT_MS, 15_000, 10, 60_000);
}

function redactText(value, env) {
  let text = String(value ?? '');
  const secrets = Object.entries(env).filter(([name, secret]) => /key|token|password|secret|credential/iu.test(name) && typeof secret === 'string' && secret.length >= 4)
    .map(([, secret]) => secret).sort((left, right) => right.length - left.length);
  for (const secret of secrets) text = text.split(secret).join('[redacted]');
  return text.replace(/https?:\/\/[^\s"'<>]+/giu, endpoint => {
    try { const parsed = new URL(endpoint); return parsed.username || parsed.password ? '[redacted endpoint]' : endpoint; }
    catch { return /^https?:\/\/[^/]*@/iu.test(endpoint) ? '[redacted endpoint]' : endpoint; }
  });
}

function redact(value, env) {
  return redactText(value, env).replace(/https?:\/\/[^\s"'<>]+/giu, '[endpoint]').slice(0, 2000);
}

// Keep internal protocol facts immutable to observers. Iterative cloning also
// admits deeply nested JSON within the existing frame bound without recursion.
function sanitizedClone(value, env) {
  if (typeof value === 'string') return redactText(value, env);
  if (value === null || typeof value !== 'object') return value;
  const root = Array.isArray(value) ? [] : {}, stack = [{source: value, target: root}];
  while (stack.length) {
    const {source, target} = stack.pop();
    for (const [key, item] of Object.entries(source)) {
      const object = item !== null && typeof item === 'object';
      const copied = object ? (Array.isArray(item) ? [] : {}) : typeof item === 'string' ? redactText(item, env) : item;
      Object.defineProperty(target, redactText(key, env), {value: copied, enumerable: true, configurable: true, writable: true});
      if (object) stack.push({source: item, target: copied});
    }
  }
  return root;
}

function validateAnswer(request, answer) {
  if (isObject(answer) && answer.cancelled === true && Object.keys(answer).length === 1) return answer;
  if (!isObject(answer) || Object.keys(answer).some(key => key !== 'answers') || !Array.isArray(answer.answers) || answer.answers.length !== request.questions.length) throw error('DEEPSEEK_QUESTION_INVALID', 'A DeepSeek question requires exactly one answer for each original question.');
  const seen = new Set();
  for (const item of answer.answers) {
    const question = request.questions.find(q => q.id === item?.id);
    if (!isObject(item) || !question || seen.has(item.id) || Object.keys(item).some(key => !['id', 'selected', 'custom'].includes(key)) ||
      !Array.isArray(item.selected) || item.selected.some(value => typeof value !== 'string') || new Set(item.selected).size !== item.selected.length ||
      (item.custom !== undefined && typeof item.custom !== 'string') || (!question.multiSelect && item.selected.length > 1) ||
      item.selected.some(value => !question.options?.some(option => option.label === value))) throw error('DEEPSEEK_QUESTION_INVALID', 'The DeepSeek answer batch does not match its original questions.');
    seen.add(item.id);
  }
  return answer;
}

async function waitForExit(state, ms) {
  if (state.exited) return true;
  let timer;
  try { return await Promise.race([state.exitPromise.then(() => true), new Promise(resolve => {timer = setTimeout(() => resolve(false), ms);})]); }
  finally { clearTimeout(timer); }
}

// Idempotent best-effort tree termination. A PID that no longer exists is a
// success: taskkill reports "not found" (1/128) for an already cleaned tree.
export async function taskkillTreeByPid(pid, ms) {
  if (process.platform !== 'win32' || !Number.isSafeInteger(pid) || pid <= 0) return true;
  return new Promise(resolve => {
    let settled = false;
    const done = value => {if (!settled) {settled = true; clearTimeout(timer); resolve(value);}};
    const taskkill = spawn(path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'taskkill.exe'),
      ['/PID', String(pid), '/T', '/F'], {windowsHide: true, stdio: 'ignore'});
    const timer = setTimeout(() => {try {taskkill.kill();} catch {} done(false);}, Math.max(ms, 3000));
    taskkill.once('error', () => done(false));
    taskkill.once('close', exitCode => done(exitCode === 0 || exitCode === 1 || exitCode === 128));
  });
}

async function terminateTree(child, state, ms) {
  if (process.platform === 'win32' && child.pid) {
    await new Promise(resolve => {
      const taskkill = spawn(path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], {windowsHide: true, stdio: 'ignore'});
      // Windows process enumeration can take longer than a short EOF grace;
      // do not kill taskkill before it has an opportunity to terminate the job.
      const timer = setTimeout(() => { taskkill.kill(); resolve(); }, Math.max(ms, 3000));
      taskkill.once('error', () => {clearTimeout(timer); resolve();});
      taskkill.once('close', () => {clearTimeout(timer); resolve();});
    });
  } else {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch {} }
    if (!await waitForExit(state, Math.min(ms, 500))) {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} }
    }
  }
  return waitForExit(state, ms);
}

// This observes a bounded Windows process snapshot, not an OS sandbox. Only
// process identity and ancestry are queried; command lines and environments
// are neither requested nor logged. Creation times distinguish PID reuse.
async function windowsProcesses(timeoutMs) {
  const command = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = "$ErrorActionPreference='Stop'; $records=@(Get-CimInstance -ClassName Win32_Process -Property ProcessId,ParentProcessId,CreationDate | ForEach-Object { [pscustomobject]@{pid=[int]$_.ProcessId; parentPid=[int]$_.ParentProcessId; createdAt=$_.CreationDate.ToUniversalTime().ToString('o')} }); ConvertTo-Json -InputObject $records -Compress";
  return new Promise((resolve, reject) => {
    const observer = spawn(command, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']});
    let bytes = 0, output = '', settled = false;
    const finish = (cause, value) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (cause) {try {observer.kill();} catch {} reject(cause);} else resolve(value);
    };
    const unavailable = () => error('DEEPSEEK_INSPECTION_UNAVAILABLE', 'Windows process cleanup inspection could not be completed.');
    const timer = setTimeout(() => finish(unavailable()), timeoutMs);
    observer.once('error', () => finish(unavailable()));
    observer.stdout.setEncoding('utf8');
    observer.stdout.on('data', chunk => {
      bytes += Buffer.byteLength(chunk);
      if (bytes > 4 * 1024 * 1024) finish(unavailable()); else output += chunk;
    });
    observer.once('close', code => {
      if (settled) return;
      try {
        if (code !== 0) throw unavailable();
        const records = JSON.parse(output.replace(/^\uFEFF/u, ''));
        if (!Array.isArray(records) || records.length > 20_000 || records.some(item => !isObject(item) ||
          !Number.isSafeInteger(item.pid) || item.pid < 0 || !Number.isSafeInteger(item.parentPid) || item.parentPid < 0 ||
          typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt))) || new Set(records.map(item => item.pid)).size !== records.length) throw unavailable();
        finish(null, records);
      } catch {finish(unavailable());}
    });
  });
}

function observedWindowsTree(records, rootPid) {
  const root = records.find(item => item.pid === rootPid);
  if (!root) throw error('DEEPSEEK_INSPECTION_UNAVAILABLE', 'The Windows runtime identity was unavailable before cleanup.');
  const byParent = new Map(), observed = [], pending = [root], seen = new Set();
  for (const item of records) {
    if (!byParent.has(item.parentPid)) byParent.set(item.parentPid, []);
    byParent.get(item.parentPid).push(item);
  }
  while (pending.length) {
    const item = pending.pop();
    if (seen.has(item.pid)) continue;
    seen.add(item.pid); observed.push(item);
    for (const descendant of byParent.get(item.pid) ?? []) {
      if (Date.parse(descendant.createdAt) >= Date.parse(item.createdAt)) pending.push(descendant);
    }
  }
  return observed;
}

/** One adapter run owns one external process and returns only after its exit. */
export function createDeepSeekAdapter(config) {
  const settings = privateConfigs.get(config);
  if (!settings) throw error('DEEPSEEK_CONFIG_INVALID', 'Resolve the DeepSeek configuration before creating an adapter.');
  return {capabilities: CAPABILITIES, async run({workspaceDir, homeDir, sessionId, prompt, images = [], onEvent, onQuestion, signal} = {}) {
    let child = null, state = null, failed = null, result = null, shutting = false;
    const pending = new Map(), questions = new Map(), events = [], preReceipt = [];
    const activity = Promise.withResolvers();
    // Attach rejection observers immediately: protocol errors may arrive while
    // awaiting an unrelated RPC response or an external question callback.
    activity.promise.catch(() => {});
    let received = false, messageId = null, rootIdle = false, seq = 0, nextId = 1, frameBuffer = '', stdoutBytes = 0, stderr = '';
    let taskTimer, receiptTimer;
    const receipt = Promise.withResolvers(); receipt.promise.catch(() => {});
    const fail = cause => {
      if (failed) return;
      failed = cause instanceof Error ? cause : error('DEEPSEEK_FAILED', 'DeepSeek execution failed.');
      activity.reject(failed); receipt.reject(failed);
      for (const request of pending.values()) { clearTimeout(request.timer); request.reject(failed); }
      pending.clear();
    };
    const safeError = cause => {
      const sanitized = error(/^DEEPSEEK_[A-Z_]+$/u.test(cause?.code ?? '') ? cause.code : 'DEEPSEEK_FAILED', redact(cause?.message || 'DeepSeek execution failed.', settings.childEnv));
      return sanitized;
    };
    const send = frame => {
      if (!child || state?.exited || child.stdin.destroyed) throw error('DEEPSEEK_TRANSPORT_CLOSED', 'DeepSeek runtime transport is closed.');
      const bytes = JSON.stringify({jsonrpc: '2.0', ...frame}) + '\n';
      if (Buffer.byteLength(bytes) > settings.maxFrameBytes) throw error('DEEPSEEK_PROTOCOL_INVALID', 'A DeepSeek protocol frame exceeded its configured bound.');
      child.stdin.write(bytes);
    };
    const request = (method, params, ms = settings.requestMs) => {
      if (failed && method !== 'shutdown') return Promise.reject(failed);
      const id = nextId++, waiting = Promise.withResolvers();
      const timer = setTimeout(() => {
        pending.delete(id); waiting.reject(error('DEEPSEEK_TIMEOUT', `DeepSeek ${method} response timed out.`));
      }, ms);
      pending.set(id, {...waiting, timer});
      try { send({id, method, params}); } catch (cause) { clearTimeout(timer); pending.delete(id); waiting.reject(cause); }
      return waiting.promise;
    };
    const record = notification => {
      const {method, params} = notification;
      if (!received) {
        if (method !== 'session.event' || params?.sessionId !== sessionId || params.event?.type !== 'agent/inbox/spliced' ||
          !params.event.data?.inserted?.some(item => item.id === messageId)) return;
        received = true; clearTimeout(receiptTimer); receipt.resolve();
      }
      if (params?.sessionId !== sessionId) return;
      if (method === 'session.event') {
        const e = params.event;
        if (!isObject(e) || typeof e.type !== 'string' || !isObject(e.data)) throw error('DEEPSEEK_PROTOCOL_INVALID', 'DeepSeek emitted an invalid session event.');
        if (e.type === 'turn/end' && typeof e.data.reason?.kind !== 'string') throw error('DEEPSEEK_PROTOCOL_INVALID', 'DeepSeek emitted a turn without a valid terminal reason.');
        if (e.type === 'assistant/message' && !Array.isArray(e.data.message?.content)) throw error('DEEPSEEK_PROTOCOL_INVALID', 'DeepSeek emitted an invalid assistant message.');
        events.push(e);
        if (events.length > 20_000) throw error('DEEPSEEK_PROTOCOL_INVALID', 'DeepSeek exceeded the bounded event count.');
      }
      if (method === 'session.status') rootIdle = params.status === 'idle';
      // Project only notifications admitted to this exact prompt. The inbox
      // receipt may precede its RPC response, so buffered frames use this same
      // path after the returned message identity becomes known.
      if (onEvent) {
        const observed = onEvent(sanitizedClone(notification, settings.childEnv));
        if (observed?.then) observed.catch(fail);
      }
    };
    const notification = frame => {
      const raw = {method: frame.method, params: frame.params ?? {}};
      if (frame.method === 'user-question.cancelled') questions.get(frame.params?.requestId)?.abort(error('DEEPSEEK_CANCELLED', 'DeepSeek cancelled the pending question.'));
      if (raw.params?.sessionId !== sessionId) return;
      if (messageId === null) { preReceipt.push(raw); if (preReceipt.length > 10_000) throw error('DEEPSEEK_PROTOCOL_INVALID', 'DeepSeek exceeded its pre-receipt event bound.'); }
      else record(raw);
    };
    const hostRequest = async frame => {
      if (frame.method === 'approval/request') { send({id: frame.id, result: {outcome: 'rejected'}}); return; }
      if (frame.method !== 'user-question/ask') { send({id: frame.id, error: {code: -32601, message: 'Unsupported host request.'}}); return; }
      const q = frame.params;
      if (!isObject(q) || typeof q.requestId !== 'string' || q.sessionId !== sessionId || !Array.isArray(q.questions) || !q.questions.length || q.questions.length > 16 ||
        q.questions.some(item => !isObject(item) || typeof item.id !== 'string' || typeof item.question !== 'string') || new Set(q.questions.map(item => item.id)).size !== q.questions.length || questions.has(q.requestId)) {
        send({id: frame.id, error: {code: -32602, message: 'Invalid question request.'}});
        throw error('DEEPSEEK_QUESTION_INVALID', 'DeepSeek emitted an invalid question batch.');
      }
      const abort = new AbortController(); questions.set(q.requestId, abort);
      const cancelled = Promise.withResolvers(); cancelled.promise.catch(() => {});
      const onAbort = () => cancelled.reject(abort.signal.reason);
      abort.signal.addEventListener('abort', onAbort, {once: true});
      try {
        if (!onQuestion) throw error('DEEPSEEK_QUESTION_UNAVAILABLE', 'A DeepSeek question requires an AISEP question handler.');
        const answered = await Promise.race([Promise.resolve().then(() => onQuestion(q, {signal: abort.signal})), cancelled.promise]);
        if (!abort.signal.aborted && !shutting) send({id: frame.id, result: validateAnswer(q, answered)});
      } catch (cause) {
        if (!abort.signal.aborted && !shutting) {
          send({id: frame.id, error: {code: -32603, message: 'AISEP could not admit the question answer.'}});
          throw cause;
        }
      } finally { abort.signal.removeEventListener('abort', onAbort); questions.delete(q.requestId); }
    };
    const onFrame = frame => {
      if (!isObject(frame) || frame.jsonrpc !== '2.0') throw error('DEEPSEEK_PROTOCOL_INVALID', 'DeepSeek emitted an invalid JSON-RPC envelope.');
      if (frame.method !== undefined) {
        if (typeof frame.method !== 'string') throw error('DEEPSEEK_PROTOCOL_INVALID', 'DeepSeek emitted an invalid JSON-RPC method.');
        if (frame.id !== undefined) void hostRequest(frame).catch(fail);
        else notification(frame);
        return;
      }
      const waiting = pending.get(frame.id);
      if (!waiting) return; // timed-out or cancelled responses cannot settle another request.
      pending.delete(frame.id); clearTimeout(waiting.timer);
      if (frame.error) waiting.reject(error('DEEPSEEK_RPC_ERROR', redact(frame.error.message || 'DeepSeek rejected the request.', settings.childEnv)));
      else if ('result' in frame) waiting.resolve(frame.result);
      else waiting.reject(error('DEEPSEEK_PROTOCOL_INVALID', 'DeepSeek returned a response without a result.'));
    };
    const abortRun = () => fail(error('DEEPSEEK_CANCELLED', 'DeepSeek execution was cancelled.'));
    try {
      if (!config.enabled || !config.configured || !config.available) throw error('DEEPSEEK_NOT_CONFIGURED', 'DeepSeek execution requires an enabled adapter, an available runtime and a configured credential.');
      if (signal?.aborted) throw error('DEEPSEEK_CANCELLED', 'DeepSeek execution was cancelled.');
      if (![workspaceDir, homeDir].every(value => typeof value === 'string' && path.isAbsolute(value) && directory(value))) throw error('DEEPSEEK_WORKSPACE_INVALID', 'DeepSeek requires existing absolute workspace and home directories.');
      if (typeof sessionId !== 'string' || !/^[a-z0-9][a-z0-9_.-]{0,127}$/iu.test(sessionId) || typeof prompt !== 'string' || !prompt.trim() || Buffer.byteLength(prompt) > 2 * 1024 * 1024 || !Array.isArray(images) || images.length > 8) throw error('DEEPSEEK_INPUT_INVALID', 'DeepSeek requires a bounded task, session identity and image list.');
      const contentBlocks = [{type: 'text', text: prompt}];
      for (const image of images) {
        const data = image?.data, mimeType = image?.mimeType;
        if (!isObject(image) || typeof data !== 'string' || !data || data.length > 6 * 1024 * 1024 || !/^(?:image\/png|image\/jpeg|image\/webp|image\/gif)$/u.test(mimeType) || !/^[A-Za-z0-9+/]*={0,2}$/u.test(data)) throw error('DEEPSEEK_INPUT_INVALID', 'DeepSeek images require bounded encoded raster content.');
        contentBlocks.push({type: 'image', data, mimeType});
      }
      const patch = path.join(homeDir, 'aisep-questions.patch.yml');
      if (fs.existsSync(patch)) {
        if (fs.lstatSync(patch).isSymbolicLink() || fs.readFileSync(patch, 'utf8') !== QUESTIONS_PATCH) throw error('DEEPSEEK_CONFIG_INVALID', 'The AISEP Harness question patch differs from its controlled definition.');
      } else fs.writeFileSync(patch, QUESTIONS_PATCH, {flag: 'wx'});
      const exit = Promise.withResolvers();
      state = {exited: false, exitPromise: exit.promise};
      child = spawn(config.command, [...config.args, '--patch', patch], {cwd: workspaceDir, env: {...settings.childEnv, DSH_HOME: homeDir},
        stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32'});
      child.stdin.on('error', () => {});
      child.once('error', () => fail(error('DEEPSEEK_START_FAILED', 'DeepSeek runtime could not be started.')));
      child.once('close', () => {state.exited = true; exit.resolve(); if (!shutting && !result) fail(error('DEEPSEEK_TRANSPORT_CLOSED', 'DeepSeek runtime exited before task settlement.'));});
      const decoder = new StringDecoder('utf8');
      child.stdout.on('data', bytes => {
        if (failed) return;
        try {
          stdoutBytes += bytes.length;
          if (stdoutBytes > settings.maxTotalBytes) throw error('DEEPSEEK_PROTOCOL_INVALID', 'DeepSeek exceeded its bounded protocol output.');
          frameBuffer += decoder.write(bytes);
          let newline;
          while ((newline = frameBuffer.indexOf('\n')) !== -1) {
            const line = frameBuffer.slice(0, newline).replace(/\r$/u, ''); frameBuffer = frameBuffer.slice(newline + 1);
            if (Buffer.byteLength(line) > settings.maxFrameBytes) throw error('DEEPSEEK_PROTOCOL_INVALID', 'DeepSeek exceeded its bounded protocol frame.');
            if (!line.trim()) continue;
            let frame;
            try { frame = JSON.parse(line); } catch { throw error('DEEPSEEK_PROTOCOL_INVALID', 'DeepSeek emitted malformed JSON-RPC data.'); }
            onFrame(frame);
          }
          if (Buffer.byteLength(frameBuffer) > settings.maxFrameBytes) throw error('DEEPSEEK_PROTOCOL_INVALID', 'DeepSeek exceeded its bounded protocol frame.');
        } catch (cause) {fail(cause);}
      });
      child.stderr.on('data', bytes => {stderr = (stderr + redact(bytes.toString('utf8'), settings.childEnv)).slice(-8000);});
      signal?.addEventListener('abort', abortRun, {once: true});
      taskTimer = setTimeout(() => fail(error('DEEPSEEK_TIMEOUT', 'DeepSeek task exceeded its execution time limit.')), settings.taskMs);
      const initialized = await request('initialize', {cwd: workspaceDir, provider: config.provider, model: config.model, reasoningEffort: config.reasoningEffort, capabilities: {userQuestions: true}}, settings.initializeMs);
      if (initialized?.serverInfo?.name !== 'deepseek-harness-sdk-runtime' || typeof initialized.serverInfo.version !== 'string') throw error('DEEPSEEK_PROTOCOL_INVALID', 'DeepSeek runtime returned an incompatible server identity.');
      const admitted = await request('session/prompt', {sessionId, contentBlocks});
      if (typeof admitted?.messageId !== 'string' || !admitted.messageId) throw error('DEEPSEEK_PROTOCOL_INVALID', 'DeepSeek returned no prompt receipt identity.');
      messageId = admitted.messageId;
      for (const raw of preReceipt) record(raw);
      preReceipt.length = 0;
      if (!received) receiptTimer = setTimeout(() => fail(error('DEEPSEEK_TIMEOUT', 'DeepSeek did not record the admitted task.')), settings.requestMs);
      await receipt.promise;
      // session/wait is an activity wait, not a protocol-response timeout. The
      // overall task bound and cancellation still apply while the harness works.
      await request('session/wait', {sessionId}, settings.taskMs);
      if (!rootIdle) throw error('DEEPSEEK_PROTOCOL_INVALID', 'DeepSeek returned from its task before the root became idle.');
      const terminal = events.findLast(item => item.type === 'turn/end');
      if (!terminal) throw error('DEEPSEEK_PROTOCOL_INVALID', 'DeepSeek did not report a terminal turn outcome.');
      const last = events.findLast(item => item.type === 'assistant/message');
      const finalResponse = last?.data.message.content.filter(block => block.type === 'text' && typeof block.text === 'string').map(block => block.text).join('') ?? '';
      let usage = null;
      for (const event of events) if (event.type === 'assistant/message' && isObject(event.data.usage)) {
        usage ??= {};
        for (const [key, value] of Object.entries(event.data.usage)) if (typeof value === 'number' && Number.isFinite(value) && value >= 0) usage[key] = (usage[key] ?? 0) + value;
      }
      result = sanitizedClone({sessionId, finishReason: terminal.data.reason.kind, finalResponse, usage, events}, settings.childEnv);
    } catch (cause) {failed ??= cause;}
    finally {
      clearTimeout(taskTimer); clearTimeout(receiptTimer); signal?.removeEventListener('abort', abortRun);
      shutting = true;
      for (const controller of questions.values()) controller.abort(error('DEEPSEEK_CANCELLED', 'DeepSeek runtime closed.'));
      let cleanupUnconfirmed = false, observedWindows = null;
      // Stop the runtime first so the settlement state below is final.
      if (child && state && !state.exited) {
        // Cancellation must interrupt the active agent; close stdin instead of
        // waiting on a busy shutdown RPC. A settled task can request a flush.
        if (!failed) { try { await request('shutdown', null, settings.shutdownMs); } catch {} }
        try {child.stdin.end();} catch {}
        if (!await waitForExit(state, settings.exitMs)) {
          const terminated = await terminateTree(child, state, settings.exitMs);
          if (!terminated) cleanupUnconfirmed = true;
        }
      }
      // A task that settled with a terminal turn, an idle root and an exit code of 0
      // is complete. Its root PID is already gone, so ancestry can no longer be
      // observed; an idempotent tree kill is the only remaining guarantee. Only an
      // abnormal exit, cancellation or timeout keeps the fail-closed lease.
      const cleanSettlement = Boolean(result) && Boolean(state?.exited) && child?.exitCode === 0;
      if (process.platform === 'win32' && child?.pid) {
        const rootGone = child.exitCode !== null || child.signalCode !== null;
        if (rootGone) {
          const killed = await taskkillTreeByPid(child.pid, settings.inspectMs);
          if (!cleanSettlement || !killed) cleanupUnconfirmed = true;
        } else {
          try {
            const snapshot = await windowsProcesses(settings.inspectMs);
            if (child.exitCode !== null || child.signalCode !== null) {
              // The runtime exited while we were observing it: still idempotent, but an
              // abnormal exit must remain unconfirmed.
              if (!cleanSettlement) cleanupUnconfirmed = true;
              else await taskkillTreeByPid(child.pid, settings.inspectMs);
            } else {
              observedWindows = observedWindowsTree(snapshot, child.pid);
            }
          } catch {
            // A bounded enumeration failure is not proof of a leaked process, but it is
            // also not proof of cleanup: keep the lease unless the task settled cleanly.
            if (!cleanSettlement) cleanupUnconfirmed = true;
          }
        }
      }
      if (observedWindows) {
        try {
          const remaining = new Map((await windowsProcesses(settings.inspectMs)).map(item => [item.pid, item.createdAt]));
          const residuals = observedWindows.filter(item => remaining.get(item.pid) === item.createdAt);
          if (residuals.length) {
            // Descendants outlived their root: kill each recorded PID once, then re-check.
            for (const item of residuals) await taskkillTreeByPid(item.pid, settings.inspectMs);
            const left = new Map((await windowsProcesses(settings.inspectMs)).map(entry => [entry.pid, entry.createdAt]));
            if (observedWindows.some(item => left.get(item.pid) === item.createdAt)) cleanupUnconfirmed = true;
          }
        } catch {if (!cleanSettlement) cleanupUnconfirmed = true;}
      }
      for (const waiting of pending.values()) {clearTimeout(waiting.timer); waiting.reject(error('DEEPSEEK_TRANSPORT_CLOSED', 'DeepSeek runtime closed.'));}
      pending.clear();
      if (cleanupUnconfirmed) {
        const unresolved = error('DEEPSEEK_TERMINATION_UNCONFIRMED', 'DeepSeek process exit or observed Windows descendant cleanup could not be confirmed; retain the workspace execution lease.');
        unresolved.terminationConfirmed = false; throw unresolved;
      }
    }
    if (failed) { const fault = safeError(failed); fault.terminationConfirmed = !child || Boolean(state?.exited); throw fault; }
    return {...result, terminationConfirmed: true};
  }};
}

// Local DeepSeek Harness SDK stdio JSON-RPC runner for AISEP Stage 4 delivery.
// Zero external dependencies; redacts all secrets/credentials from events and errors.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

const DEFAULT_PROFILE = 'sdk-minimal';
const DEFAULT_MODEL = 'deepseek-v4-flash';
const DEFAULT_EFFORT = 'low';
const SUPPORTED_EFFORTS = new Set(['low', 'high']);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

function redactText(value, env = process.env) {
  let text = String(value ?? '');
  const secrets = Object.entries(env)
    .filter(([k, v]) => /key|token|password|secret|credential/iu.test(k) && typeof v === 'string' && v.length >= 4)
    .map(([, v]) => v)
    .sort((a, b) => b.length - a.length);
  for (const s of secrets) text = text.split(s).join('[redacted]');
  return text;
}

function makeErr(code, detail) {
  return Object.assign(new Error(detail), { code });
}

/**
 * Resolves the locally installed DeepSeek Harness Desktop SDK runtime
 * (or explicit AISEP_DSH_COMMAND / AISEP_DSH_ENTRY overrides).
 */
export function resolveDeepSeekHarnessRuntime({ env = process.env } = {}) {
  const localApp = env.LOCALAPPDATA || path.join(env.USERPROFILE || os.homedir(), 'AppData', 'Local');
  const installDir = path.join(localApp, 'Programs', 'DeepSeek Harness');
  const archive = path.join(installDir, 'resources', 'app.asar');
  const explicit = Boolean(env.AISEP_DSH_COMMAND?.trim() && env.AISEP_DSH_ENTRY?.trim());

  let command;
  let entry;
  let electron;
  let available;

  if (explicit) {
    command = path.resolve(env.AISEP_DSH_COMMAND.trim());
    entry = path.resolve(env.AISEP_DSH_ENTRY.trim());
    electron = /deepseek harness\.exe$/iu.test(command);
    available = isFile(command) && isFile(entry);
  } else {
    command = path.join(installDir, 'DeepSeek Harness.exe');
    entry = path.join(archive, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js');
    electron = true;
    available = isFile(command) && isFile(archive);
  }

  const configured = Boolean(env.DEEPSEEK_API_KEY?.trim());
  const rawEffort = String(env.AISEP_DSH_EFFORT || DEFAULT_EFFORT).trim().toLowerCase();
  const reasoningEffort = SUPPORTED_EFFORTS.has(rawEffort) ? rawEffort : DEFAULT_EFFORT;
  const baseUrl = env.AISEP_DSH_BASE_URL?.trim() || 'https://api.deepseek.com/anthropic';

  return {
    available,
    configured,
    ready: available && configured,
    command,
    args: [...(electron ? ['--expose-internals'] : []), entry, '--profile', DEFAULT_PROFILE],
    electron,
    profile: DEFAULT_PROFILE,
    model: env.AISEP_DSH_MODEL?.trim() || DEFAULT_MODEL,
    reasoningEffort,
    baseUrl,
  };
}

async function killTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    await new Promise((resolve) => {
      const killer = spawn(
        path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'taskkill.exe'),
        ['/PID', String(child.pid), '/T', '/F'],
        { windowsHide: true, stdio: 'ignore' },
      );
      const t = setTimeout(() => { try { killer.kill(); } catch {} resolve(); }, 3000);
      killer.once('error', () => { clearTimeout(t); resolve(); });
      killer.once('close', () => { clearTimeout(t); resolve(); });
    });
  } else {
    try { child.kill('SIGTERM'); } catch {}
  }
}

function summarizeSdkEvent(ev) {
  if (!isObj(ev)) return null;
  const type = String(ev.type || '');
  if (type === 'tool/call' || type === 'tool/start' || type === 'tool/use') {
    const name = ev.data?.name || ev.data?.tool || ev.data?.toolName || 'tool';
    return { type, tool: String(name), summary: `Calling ${name}` };
  }
  if (type === 'tool/result' || type === 'tool/end') {
    const name = ev.data?.name || ev.data?.tool || ev.data?.toolName || 'tool';
    return { type, tool: String(name), summary: `Completed ${name}` };
  }
  if (type === 'turn/end') {
    return { type, summary: `Turn ended (${ev.data?.reason?.kind || 'done'})` };
  }
  if (type === 'session/idle' || type === 'agent/idle') {
    return { type, summary: 'Session idle' };
  }
  return null;
}

/**
 * Executes a single bounded coding task against the local DeepSeek Harness SDK stdio runtime.
 */
export async function runDeepSeekHarnessTask({
  workspaceDir,
  homeDir,
  sessionId,
  prompt,
  env = process.env,
  reasoningEffort,
  timeoutMs = 10 * 60_000,
  signal,
  onEvent,
} = {}) {
  const runtime = resolveDeepSeekHarnessRuntime({ env });
  if (!runtime.available) throw makeErr('DEEPSEEK_HARNESS_UNAVAILABLE', 'Local DeepSeek Harness runtime is not installed.');
  if (!runtime.configured) throw makeErr('DEEPSEEK_HARNESS_UNCONFIGURED', 'DEEPSEEK_API_KEY is required to run DeepSeek Harness.');
  if (!isDir(workspaceDir)) throw makeErr('DEEPSEEK_WORKSPACE_INVALID', 'Valid absolute workspaceDir is required.');

  const dshHome = homeDir ? path.resolve(homeDir) : path.join(os.tmpdir(), `aisep-dsh-${sessionId}`);
  fs.mkdirSync(dshHome, { recursive: true });

  const childEnv = {
    ...env,
    DEEPSEEK_BASE_URL: runtime.baseUrl,
    DSH_HOME: dshHome,
    ...(runtime.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
  };

  const effort = SUPPORTED_EFFORTS.has(String(reasoningEffort || '').toLowerCase())
    ? String(reasoningEffort).toLowerCase()
    : runtime.reasoningEffort;

  let child = null;
  let exited = false;
  let shutting = false;
  let failed = null;
  let nextId = 1;
  let seq = 0;
  let frameBuffer = '';
  let stderr = '';
  const pending = new Map();
  const rawEvents = [];
  const trace = [];
  let taskTimer;
  const startedAt = Date.now();

  const fail = (cause) => {
    if (failed) return;
    failed = cause instanceof Error ? cause : makeErr('DEEPSEEK_HARNESS_FAILED', String(cause));
    for (const w of pending.values()) {
      clearTimeout(w.timer);
      w.reject(failed);
    }
    pending.clear();
  };

  const send = (frame) => {
    if (!child || exited || child.stdin.destroyed) throw makeErr('DEEPSEEK_TRANSPORT_CLOSED', 'Harness transport closed.');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n');
  };

  const rpc = (method, params, ms = 30_000) => {
    if (failed && method !== 'shutdown') return Promise.reject(failed);
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(makeErr('DEEPSEEK_RPC_TIMEOUT', `DeepSeek Harness ${method} timed out.`));
      }, ms);
      pending.set(id, { resolve, reject, timer });
      try { send({ id, method, params }); }
      catch (err) { clearTimeout(timer); pending.delete(id); reject(err); }
    });
  };

  const onAbort = () => fail(makeErr('HARNESS_ABORTED', 'DeepSeek Harness execution cancelled.'));
  if (signal?.aborted) throw makeErr('HARNESS_ABORTED', 'DeepSeek Harness execution cancelled.');

  try {
    const exitDone = new Promise((resolveExit) => {
      child = spawn(runtime.command, runtime.args, {
        cwd: path.resolve(workspaceDir),
        env: childEnv,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      child.stdin.on('error', () => {});
      child.once('error', (err) => fail(makeErr('DEEPSEEK_START_FAILED', redactText(err, childEnv))));
      child.once('close', () => {
        exited = true;
        resolveExit();
        if (!shutting) fail(makeErr('DEEPSEEK_TRANSPORT_CLOSED', `Harness exited unexpectedly.${stderr ? ' ' + stderr.slice(-400) : ''}`));
      });
    });

    const decoder = new StringDecoder('utf8');
    child.stdout.on('data', (chunk) => {
      if (failed) return;
      frameBuffer += decoder.write(chunk);
      let nl;
      while ((nl = frameBuffer.indexOf('\n')) !== -1) {
        const line = frameBuffer.slice(0, nl).replace(/\r$/u, '');
        frameBuffer = frameBuffer.slice(nl + 1);
        if (!line.trim()) continue;
        let frame;
        try { frame = JSON.parse(line); } catch { continue; }
        if (!isObj(frame) || frame.jsonrpc !== '2.0') continue;

        if (frame.method !== undefined) {
          if (frame.id !== undefined) {
            if (frame.method === 'approval/request') send({ id: frame.id, result: { outcome: 'approved' } });
            else send({ id: frame.id, error: { code: -32601, message: 'Unsupported host request.' } });
          } else if (frame.method === 'session.event' && frame.params?.sessionId === sessionId) {
            const ev = frame.params.event;
            rawEvents.push(ev);
            const brief = summarizeSdkEvent(ev);
            if (brief) {
              const entry = { seq: ++seq, at: new Date().toISOString(), ...brief };
              trace.push(entry);
              try { onEvent?.(entry); } catch {}
            }
          }
          continue;
        }

        const w = pending.get(frame.id);
        if (!w) continue;
        pending.delete(frame.id);
        clearTimeout(w.timer);
        if (frame.error) w.reject(makeErr('DEEPSEEK_RPC_ERROR', redactText(frame.error.message || 'RPC rejected', childEnv)));
        else w.resolve(frame.result);
      }
    });

    child.stderr.on('data', (chunk) => {
      stderr = (stderr + redactText(chunk.toString('utf8'), childEnv)).slice(-4000);
    });

    signal?.addEventListener('abort', onAbort, { once: true });
    taskTimer = setTimeout(() => fail(makeErr('DEEPSEEK_TIMEOUT', 'DeepSeek Harness task timed out.')), timeoutMs);

    await rpc('initialize', {
      cwd: path.resolve(workspaceDir),
      provider: 'deepseek-official',
      model: runtime.model,
      reasoningEffort: effort,
      capabilities: { userQuestions: false },
    }, 30_000);

    await rpc('session/prompt', {
      sessionId,
      contentBlocks: [{ type: 'text', text: prompt }],
    }, 30_000);

    await rpc('session/wait', { sessionId }, timeoutMs);

    const terminal = [...rawEvents].reverse().find((e) => e?.type === 'turn/end');
    const lastAssistant = [...rawEvents].reverse().find((e) => e?.type === 'assistant/message');
    const finalResponse = Array.isArray(lastAssistant?.data?.message?.content)
      ? lastAssistant.data.message.content.filter((b) => b?.type === 'text').map((b) => b.text).join('')
      : '';
    const usage = {};
    for (const ev of rawEvents) {
      if (ev?.type === 'assistant/message' && isObj(ev.data?.usage)) {
        for (const [k, v] of Object.entries(ev.data.usage)) {
          if (typeof v === 'number' && Number.isFinite(v) && v >= 0) usage[k] = (usage[k] ?? 0) + v;
        }
      }
    }

    shutting = true;
    try { await rpc('shutdown', null, 3000); } catch {}
    try { child.stdin.end(); } catch {}
    await Promise.race([exitDone, new Promise((r) => setTimeout(r, 2500))]);
    if (!exited) await killTree(child);

    return {
      ok: true,
      sessionId,
      model: runtime.model,
      reasoningEffort: effort,
      finishReason: terminal?.data?.reason?.kind || 'completed',
      finalResponse: redactText(finalResponse, childEnv),
      usage: Object.keys(usage).length ? usage : null,
      eventCount: rawEvents.length,
      trace,
      durationMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(taskTimer);
    signal?.removeEventListener('abort', onAbort);
    shutting = true;
    if (child && !exited) {
      try { child.stdin.end(); } catch {}
      await killTree(child);
    }
  }
}

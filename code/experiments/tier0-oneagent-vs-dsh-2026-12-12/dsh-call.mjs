// Local DeepSeek Harness SDK-stdio caller for the B group (DSH direct output).
// Protocol and usage accounting follow agent-v1/server/harness/deepseek-adapter.mjs,
// but this experiment caller is allowed to pin reasoningEffort = 'low' and enforce
// the Tier 0 wall-clock / token cut-offs from the plan.
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {StringDecoder} from 'node:string_decoder';
import {resolveDeepSeekConfig, publicDeepSeekConfig} from '../../agent-v1/server/harness/deepseek-adapter.mjs';
import {CODE_ROOT, appendJsonl, ensureDir, loadDotEnv, redact, collectSecrets, sleep, sha256} from './lib/util.mjs';

const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 128 * 1024 * 1024;

function fail(code, message) {
  return Object.assign(new Error(message), {code});
}

function childEnvironment(env) {
  const childEnv = {...env};
  childEnv.DEEPSEEK_BASE_URL = String(env.AISEP_DSH_BASE_URL || '').trim() || 'https://api.deepseek.com/anthropic';
  childEnv.ELECTRON_RUN_AS_NODE = '1';
  return childEnv;
}

function sumUsage(events) {
  const usage = {};
  let reported = 0;
  for (const event of events) {
    if (event?.type !== 'assistant/message' || !event.data?.usage || typeof event.data.usage !== 'object') continue;
    reported += 1;
    for (const [key, value] of Object.entries(event.data.usage)) {
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) usage[key] = (usage[key] ?? 0) + value;
    }
  }
  const number = (...values) => {
    for (const value of values) if (typeof value === 'number' && Number.isFinite(value)) return value;
    return null;
  };
  const input = number(usage.prompt_tokens, usage.input_tokens, usage.inputTokens);
  const output = number(usage.completion_tokens, usage.output_tokens, usage.outputTokens);
  const cacheHit = number(usage.prompt_cache_hit_tokens, usage.cache_hit_tokens, usage.cacheReadTokens);
  const total = number(usage.total_tokens, usage.totalTokens) ?? (input !== null && output !== null ? input + output : null);
  return {usage, messages: reported, input, output, total, cacheHit};
}

async function killTree(child) {
  if (!child || !child.pid) return;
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
  try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} }
}

/**
 * Run a single DSH session in workspaceDir.
 * Returns {initialize, finalResponse, finishReason, usage, events, toolCalls, terminated, wallMs, ...}
 */
export async function runDshDirect({prompt, workspaceDir, homeDir, sessionId, effort = 'low', wallMs = 10 * 60_000,
  maxTokens = 200000, recorder = null, eventsFile = null, model = null, provider = null, initializeTimeoutMs = 90000}) {
  ensureDir(workspaceDir);
  ensureDir(homeDir);
  const env = {...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env};
  const resolved = resolveDeepSeekConfig({env: {...env, AISEP_GENERATION_EXECUTOR: 'deepseek'}});
  const secrets = collectSecrets(env);
  if (!resolved.enabled || !resolved.available || !resolved.configured) {
    throw fail('DSH_NOT_AVAILABLE', 'DeepSeek Harness runtime or credential is unavailable.');
  }
  const runtime = {command: resolved.command, args: resolved.args, provider: provider ?? resolved.provider,
    model: model ?? resolved.model, reasoningEffort: effort, runtimeVersion: resolved.runtimeVersion,
    public: publicDeepSeekConfig(resolved)};
  const childEnv = childEnvironment(env);
  const startedAt = Date.now();
  const events = [];
  const questions = new Map();
  const pending = new Map();
  let nextId = 1;
  let child = null;
  let exited = false;
  let frameBuffer = '';
  let stdoutBytes = 0;
  let stderrTail = '';
  let messageId = null;
  let received = false;
  let rootIdle = false;
  let trailingTurnEnd = null;
  let protocolError = null;
  let initializeResult = null;
  let budgetCut = null;
  let resolveFailure;
  const failure = new Promise((_, reject) => { resolveFailure = reject; });
  failure.catch(() => {});

  const log = (type, payload = {}) => {
    const entry = {at: new Date().toISOString(), elapsedMs: Date.now() - startedAt, scope: 'dsh-direct', type, ...payload};
    if (eventsFile) appendJsonl(eventsFile, entry);
    recorder?.record(`dsh_${type}`, payload);
  };

  const settled = () => Boolean(protocolError || budgetCut || exited);

  const sendFrame = frame => {
    if (!child || child.stdin.destroyed || exited) throw fail('DSH_TRANSPORT_CLOSED', 'DSH stdin is closed.');
    const line = JSON.stringify({jsonrpc: '2.0', ...frame}) + '\n';
    if (Buffer.byteLength(line) > MAX_FRAME_BYTES) throw fail('DSH_PROTOCOL_INVALID', 'DSH frame exceeded its bound.');
    child.stdin.write(line);
  };

  const request = (method, params, timeoutMs) => {
    if (protocolError || budgetCut) return Promise.reject(protocolError ?? budgetCut);
    const id = nextId++;
    const waiting = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(fail('DSH_TIMEOUT', `DSH ${method} timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      pending.set(id, {resolve, reject, timer});
    });
    try { sendFrame({id, method, params}); }
    catch (error) { const waiter = pending.get(id); if (waiter) { clearTimeout(waiter.timer); pending.delete(id); waiter.reject(error); } }
    return waiting;
  };

  const handleNotification = frame => {
    const params = frame.params ?? {};
    if (params.sessionId !== sessionId) return;
    if (frame.method === 'session.status') {
      rootIdle = params.status === 'idle';
      return;
    }
    if (frame.method === 'session.event') {
      const event = params.event;
      if (!event || typeof event.type !== 'string' || !event.data) return;
      events.push(event);
      if (event.type === 'turn/end' && typeof event.data?.reason?.kind === 'string') trailingTurnEnd = event;
      if (event.type === 'agent/inbox/spliced' && Array.isArray(event.data?.inserted) && messageId
        && event.data.inserted.some(item => item?.id === messageId)) {
        received = true;
      }
      if (event.type === 'assistant/message' && event.data?.usage) {
        const aggregate = sumUsage(events);
        if (aggregate.total !== null && aggregate.total > maxTokens && !budgetCut) {
          budgetCut = fail('DSH_TOKEN_LIMIT', `DSH exceeded the ${maxTokens} total token ceiling (${aggregate.total}).`);
          resolveFailure(budgetCut);
          return;
        }
      }
      if (event.type === 'tool/call') {
        log('tool_call', {tool: String(event.data?.name ?? event.data?.toolName ?? '').slice(0, 120)});
      }
      return;
    }
    if (frame.method === 'user-question/ask') {
      // The B group is a single autonomous session: no human answers are supplied.
      const requestId = params.requestId;
      questions.set(requestId, true);
      log('question', {questionCount: Array.isArray(params.questions) ? params.questions.length : 0});
      try { sendFrame({id: frame.id, error: {code: -32603, message: 'The Tier 0 evaluation provides no interactive answers.'}}); } catch {}
      return;
    }
    if (frame.method === 'approval/request') {
      try { sendFrame({id: frame.id, result: {outcome: 'rejected'}}); } catch {}
    }
  };

  const onFrame = frame => {
    if (!frame || frame.jsonrpc !== '2.0') {
      protocolError ??= fail('DSH_PROTOCOL_INVALID', 'DSH emitted an invalid JSON-RPC envelope.');
      resolveFailure(protocolError);
      return;
    }
    if (frame.method !== undefined) {
      if (frame.id !== undefined) {
        // Host request already handled inline in handleNotification for questions; unexpected methods get an error.
        if (frame.method !== 'user-question/ask' && frame.method !== 'approval/request') {
          try { sendFrame({id: frame.id, error: {code: -32601, message: 'Unsupported host request.'}}); } catch {}
        }
        return;
      }
      try { handleNotification(frame); } catch (error) { protocolError ??= error; resolveFailure(error); }
      return;
    }
    const waiter = pending.get(frame.id);
    if (!waiter) return;
    pending.delete(frame.id);
    clearTimeout(waiter.timer);
    if (frame.error) waiter.reject(fail('DSH_RPC_ERROR', redact(frame.error.message || 'DSH rejected the request.', secrets)));
    else if ('result' in frame) waiter.resolve(frame.result);
    else waiter.reject(fail('DSH_PROTOCOL_INVALID', 'DSH returned a response without a result.'));
  };

  let exitPromise = Promise.resolve();
  const start = async () => {
    child = spawn(runtime.command, runtime.args, {cwd: workspaceDir, env: {...childEnv, DSH_HOME: homeDir},
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true});
    exitPromise = new Promise(resolve => child.once('close', () => { exited = true; resolve(); }));
    child.stdin.on('error', () => {});
    child.once('error', error => { protocolError ??= fail('DSH_START_FAILED', `DSH could not start: ${error?.message ?? error}`); resolveFailure(protocolError); });
    const decoder = new StringDecoder('utf8');
    child.stdout.on('data', bytes => {
      if (protocolError) return;
      stdoutBytes += bytes.length;
      if (stdoutBytes > MAX_TOTAL_BYTES) {
        protocolError ??= fail('DSH_PROTOCOL_INVALID', 'DSH exceeded its bounded stdout.');
        resolveFailure(protocolError);
        return;
      }
      frameBuffer += decoder.write(bytes);
      let newline;
      while ((newline = frameBuffer.indexOf('\n')) !== -1) {
        const line = frameBuffer.slice(0, newline).replace(/\r$/u, '');
        frameBuffer = frameBuffer.slice(newline + 1);
        if (!line.trim()) continue;
        let frame;
        try { frame = JSON.parse(line); } catch { protocolError ??= fail('DSH_PROTOCOL_INVALID', 'DSH emitted malformed JSON.'); resolveFailure(protocolError); return; }
        onFrame(frame);
      }
    });
    child.stderr.on('data', bytes => { stderrTail = (stderrTail + redact(bytes.toString('utf8'), secrets)).slice(-8000); });
  };

  let wallTimer = null;
  let wallCut = null;
  try {
    log('start', {workspace: path.basename(workspaceDir), model: runtime.model, effort: runtime.reasoningEffort,
      runtimeVersion: runtime.runtimeVersion});
    await start();
    wallTimer = setTimeout(() => {
      wallCut = fail('DSH_WALL_LIMIT', `DSH session exceeded the ${Math.round(wallMs / 1000)}s wall-clock ceiling.`);
      resolveFailure(wallCut);
    }, wallMs);
    const raced = promise => Promise.race([promise, failure]);
    initializeResult = await raced(request('initialize', {cwd: workspaceDir, provider: runtime.provider,
      model: runtime.model, reasoningEffort: runtime.reasoningEffort, capabilities: {userQuestions: false}},
    initializeTimeoutMs));
    log('initialize', {result: initializeResult});
    if (initializeResult?.serverInfo?.name !== 'deepseek-harness-sdk-runtime') {
      throw fail('DSH_PROTOCOL_INVALID', 'DSH runtime returned an incompatible server identity.');
    }
    const admitted = await raced(request('session/prompt', {sessionId, contentBlocks: [{type: 'text', text: prompt}]}, 60000));
    if (typeof admitted?.messageId !== 'string' || !admitted.messageId) throw fail('DSH_PROTOCOL_INVALID', 'DSH returned no prompt receipt.');
    messageId = admitted.messageId;
    const receiptDeadline = Date.now() + 60000;
    while (!received && Date.now() < receiptDeadline && !protocolError && !budgetCut && !budgetCut && !wallCut) {
      await Promise.race([sleep(100), failure]).catch(() => {});
      if (Date.now() >= receiptDeadline) break;
    }
    if (!received) log('receipt_timeout', {});
    await raced(request('session/wait', {sessionId}, wallMs));
    // The wait response settles when the root task ends; confirm idle and terminal turn.
    const terminal = events.findLast(event => event.type === 'turn/end');
    if (!terminal && !rootIdle) {
      // Give buffered notifications one short chance to arrive.
      for (let index = 0; index < 20 && !events.findLast(event => event.type === 'turn/end'); index += 1) await sleep(100);
    }
    const last = events.findLast(event => event.type === 'assistant/message');
    const finalResponse = last?.data?.message?.content?.filter?.(block => block?.type === 'text' && typeof block.text === 'string')
      ?.map(block => block.text).join('') ?? '';
    const aggregate = sumUsage(events);
    const toolCalls = events.filter(event => event.type === 'tool/call').map(event => String(event.data?.name ?? event.data?.toolName ?? ''));
    const finishReason = events.findLast(event => event.type === 'turn/end')?.data?.reason?.kind ?? null;
    // The SDK runtime's initialize response carries no model echo in this build; capture
    // any model/effort actually reported by session events so the receipt stays truthful.
    const observed = {};
    for (const event of events) {
      const data = event?.data ?? {};
      const message = data.message ?? {};
      if (!observed.model && typeof message.model === 'string') observed.model = message.model;
      if (!observed.model && typeof data.model === 'string') observed.model = data.model;
      if (!observed.reasoningEffort && typeof data.reasoningEffort === 'string') observed.reasoningEffort = data.reasoningEffort;
      if (!observed.provider && typeof message.provider === 'string') observed.provider = message.provider;
    }
    const result = {
      ok: !protocolError && !budgetCut && !wallCut && (finishReason === 'stop' || finishReason === 'end_turn' || finishReason === 'completed' || finishReason === 'finished'),
      initialize: initializeResult,
      initializeEcho: {provider: runtime.provider, model: runtime.model, reasoningEffort: runtime.reasoningEffort},
      observed,
      runtime: {model: runtime.model, reasoningEffort: runtime.reasoningEffort},
      serverInfo: initializeResult?.serverInfo ?? null,
      finishReason,
      rootIdle,
      finalResponse,
      usage: aggregate.usage,
      usageSummary: {input: aggregate.input, output: aggregate.output, total: aggregate.total,
        cacheHit: aggregate.cacheHit, messagesWithUsage: aggregate.messages},
      toolCalls: toolCalls.length,
      toolNames: [...new Set(toolCalls)].slice(0, 40),
      eventCount: events.length,
      wallMs: Date.now() - startedAt,
      budgetCut: budgetCut ? {reason: budgetCut.code, message: budgetCut.message} : null,
      wallCut: wallCut ? {message: wallCut.message} : null,
      protocolError: protocolError ? {code: protocolError.code, message: protocolError.message} : null,
      stderrTail: redact(stderrTail.slice(-4000), secrets),
      promptSha256: sha256(prompt),
      sessionId,
      terminationConfirmed: false,
    };
    log('result', {finishReason, finalResponseChars: finalResponse.length, usage: result.usageSummary,
      toolCalls: result.toolCalls, wallMs: result.wallMs});
    // Graceful shutdown before process-tree cleanup.
    try { await Promise.race([request('shutdown', null, 5000), sleep(5500)]); } catch {}
    try { child.stdin.end(); } catch {}
    await Promise.race([exitPromise, sleep(3000)]);
    return result;
  } finally {
    clearTimeout(wallTimer);
    for (const waiter of pending.values()) { clearTimeout(waiter.timer); waiter.reject(fail('DSH_TRANSPORT_CLOSED', 'DSH transport closed.')); }
    pending.clear();
    for (const requestId of questions.keys()) questions.delete(requestId);
    if (child && !exited) {
      await killTree(child);
      await Promise.race([exitPromise, sleep(4000)]);
    }
  }
}

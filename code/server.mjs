import { createHash, randomUUID } from 'node:crypto';
import { existsSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { SAMPLES, createDeepSeekDecider, createDemoDecider } from './lib/deciders.mjs';
import { runWorkflow } from './lib/workflow.mjs';

const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/InterVariable.woff2', ['InterVariable.woff2', 'font/woff2']],
]);
const publicPath = fileURLToPath(new URL('./public/', import.meta.url));
const defaultData = fileURLToPath(new URL('./data/', import.meta.url));
const idPattern = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const runFilePattern = new RegExp(`^(${idPattern})\\.json$`);
const runRoutePattern = new RegExp(`^/api/runs/(${idPattern})(/confirm)?$`);
const candidateHashPattern = /^[a-f0-9]{64}$/;
const runningLimit = 2;
const maxBodyBytes = 80_000;
const maxPromptChars = 10_000;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  if (request.headers['content-type']?.split(';', 1)[0].trim() !== 'application/json') {
    throw new RequestError(415, '请求应当使用 JSON。');
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > maxBodyBytes) throw new RequestError(413, '请求内容过长。');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {
    // The client receives the same response for all malformed JSON payloads.
  }
  throw new RequestError(400, '请求 JSON 无效。');
}

function addEvent(run, event, at = new Date().toISOString(), elapsedMs = Date.parse(at) - Date.parse(run.startedAt)) {
  const previousElapsed = run.events.at(-1)?.elapsedMs ?? 0;
  run.events.push({
    ...event,
    seq: run.events.length + 1,
    at,
    elapsedMs: Math.max(previousElapsed, elapsedMs),
  });
}

function finishRun(run, result, elapsedMs) {
  Object.assign(run, result, { endedAt: new Date().toISOString() });
  if (run.status === 'candidate') {
    run.candidateHash = hashCandidate(run.candidate);
  }
  addEvent(run, { type: 'run.finished', data: { status: run.status } }, run.endedAt, elapsedMs);
}

function hashCandidate(candidate) {
  return createHash('sha256').update(JSON.stringify(candidate)).digest('hex');
}

function candidateMatches(run, hash) {
  return Boolean(run.candidate) && typeof hash === 'string' && candidateHashPattern.test(hash)
    && hash === run.candidateHash && hash === hashCandidate(run.candidate)
    && (run.status !== 'confirmed' || run.confirmation?.candidateHash === hash);
}

function claimDataDirectory(dataDir) {
  // SQLite holds the writer lock for this process and releases it on exit, including crashes.
  const lock = new DatabaseSync(join(dataDir, '.writer.sqlite'));
  try {
    lock.exec('BEGIN IMMEDIATE');
    return lock;
  } catch (error) {
    lock.close();
    if (error.errcode === 5) {
      const busy = new Error('运行数据目录正在被另一个 AISEP 服务使用。');
      busy.code = 'AISEP_DATA_DIR_BUSY';
      throw busy;
    }
    throw error;
  }
}

function allowedRequest(request) {
  const host = request.headers.host ?? '';
  return /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(host)
    && (!request.headers.origin || request.headers.origin === `http://${host}`);
}

function setSecurityHeaders(response) {
  response.setHeader('x-content-type-options', 'nosniff');
  response.setHeader('x-frame-options', 'DENY');
  response.setHeader('referrer-policy', 'no-referrer');
  response.setHeader('content-security-policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
}

export async function createServer({ env = process.env, dataDir = defaultData, fetchImpl = fetch } = {}) {
  await mkdir(dataDir, { recursive: true });
  const writer = claimDataDirectory(dataDir);
  const shutdown = new AbortController();
  const runs = new Map();
  const active = new Set();
  const model = env.AISEP_MODEL?.trim() || 'deepseek-flash';
  const apiKey = env.DEEPSEEK_API_KEY?.trim() || '';
  const liveAvailable = Boolean(apiKey);
  const modes = [
    { id: 'demo', label: '本地示例', available: true, model: 'scenario' },
    { id: 'live', label: '真实模型', available: liveAvailable, model },
  ];

  function save(run) {
    const finalPath = join(dataDir, `${run.id}.json`);
    const tempPath = join(dataDir, `${run.id}.${randomUUID()}.tmp`);
    try {
      writeFileSync(tempPath, JSON.stringify(run, null, 2), { encoding: 'utf8', flag: 'wx', flush: true });
      renameSync(tempPath, finalPath);
    } catch (error) {
      if (error.code !== 'EEXIST') {
        try { unlinkSync(tempPath); } catch { /* Keep the original write error. */ }
      }
      throw error;
    }
    runs.set(run.id, { ...run, events: [...run.events] });
  }

  try {
    for (const file of await readdir(dataDir)) {
      const match = runFilePattern.exec(file);
      if (!match) continue;
      let record;
      try {
        record = JSON.parse(await readFile(join(dataDir, file), 'utf8'));
        if (record.id !== match[1] || !Array.isArray(record.events) || !Number.isFinite(Date.parse(record.startedAt))
          || (['candidate', 'confirmed'].includes(record.status) && !candidateMatches(record, record.candidateHash))) {
          throw new Error('Invalid saved run');
        }
      } catch {
        console.warn(`无法读取运行记录 ${match[1]}。`);
        continue;
      }
      if (record.status === 'running') {
        finishRun(record, { status: 'interrupted', message: '服务结束时运行尚未完成，可重新提交需求。' });
        save(record);
      } else {
        runs.set(record.id, record);
      }
    }
  } catch (error) {
    writer.close();
    throw error;
  }

  async function execute(run, started) {
    let checkpoint;
    function recordEvent(event) {
      if (shutdown.signal.aborted) return;
      addEvent(run, event, undefined, performance.now() - started);
      checkpoint ??= setImmediate(() => {
        checkpoint = undefined;
        if (shutdown.signal.aborted) return;
        try {
          save(run);
        } catch {
          // Keep serving the last saved prefix and retry at the next checkpoint.
        }
      });
    }
    let result;
    try {
      const decide = run.mode === 'demo' ? createDemoDecider(run.prompt) : createDeepSeekDecider({ apiKey, model, fetchImpl });
      result = await runWorkflow({
        prompt: run.prompt,
        decide: (packet, { signal }) => decide(packet, { signal: AbortSignal.any([signal, shutdown.signal]) }),
        emit: recordEvent,
      });
    } catch {
      result = { status: 'failed', message: '运行未能完成，请检查模型配置后重试。' };
    }
    clearImmediate(checkpoint);
    if (shutdown.signal.aborted) {
      active.delete(run.id);
      return;
    }
    const finalRun = { ...run, events: [...run.events] };
    finishRun(finalRun, result, performance.now() - started);
    try {
      save(finalRun);
    } catch {
      const saved = runs.get(run.id);
      const failed = { ...saved, events: [...saved.events] };
      finishRun(failed, { status: 'failed', message: '无法保存运行结果，请检查本地数据目录。' });
      runs.set(run.id, failed);
    } finally {
      active.delete(run.id);
    }
  }

  async function createRun(request, response) {
    const { prompt, mode } = await readJson(request);
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > maxPromptChars) {
      throw new RequestError(400, `请输入 1 至 ${maxPromptChars} 字符的需求。`);
    }
    const selected = modes.find(item => item.id === mode);
    if (!selected) throw new RequestError(400, '运行模式无效。');
    if (!selected.available) throw new RequestError(503, '服务端尚未配置 DeepSeek API Key。');
    if (mode === 'demo' && !SAMPLES.some(sample => sample.prompt === prompt)) {
      throw new RequestError(400, '本地示例请选择内置需求。自定义需求请选择真实模型。');
    }
    if (active.size >= runningLimit) throw new RequestError(429, '已有两个运行正在执行，请稍后再试。');
    const started = performance.now();
    const run = {
      id: randomUUID(), mode, model: selected.model, prompt, status: 'running',
      startedAt: new Date().toISOString(), events: [],
    };
    addEvent(run, { type: 'run.started', data: { mode, model: run.model } }, run.startedAt);
    active.add(run.id);
    try {
      save(run);
    } catch {
      active.delete(run.id);
      throw new RequestError(500, '无法创建本地运行记录。');
    }
    sendJson(response, 202, run);
    void execute(run, started);
  }

  async function confirm(request, response, id) {
    const { candidateHash } = await readJson(request);
    if (typeof candidateHash !== 'string' || !candidateHashPattern.test(candidateHash)) {
      throw new RequestError(400, '请提交候选的 SHA-256 版本哈希。');
    }
    const run = runs.get(id);
    if (run.status !== 'candidate' && run.status !== 'confirmed') {
      throw new RequestError(409, '该运行没有可确认的候选。');
    }
    if (!candidateMatches(run, candidateHash)) {
      throw new RequestError(409, '候选版本不匹配，请重新打开候选。');
    }
    if (run.status === 'confirmed') return sendJson(response, 200, run);
    const at = new Date().toISOString();
    const next = { ...run, status: 'confirmed', confirmation: { candidateHash, at }, events: [...run.events] };
    addEvent(next, { type: 'candidate.confirmed', data: { candidateHash } }, at);
    save(next);
    sendJson(response, 200, next);
  }

  const server = createHttpServer(async (request, response) => {
    setSecurityHeaders(response);
    try {
      if (shutdown.signal.aborted) throw new RequestError(503, '此服务已关闭，请启动新的 AISEP 服务。');
      if (!allowedRequest(request)) throw new RequestError(403, '此工作台仅接受本机同源请求。');
      const path = new URL(request.url, 'http://localhost').pathname;
      const method = request.method;
      if (method === 'GET' && staticFiles.has(path)) {
        const [file, mime] = staticFiles.get(path);
        const content = await readFile(join(publicPath, file));
        response.writeHead(200, { 'content-type': mime, 'cache-control': 'no-store' });
        return response.end(content);
      }
      if (method === 'GET' && path === '/api/config') return sendJson(response, 200, { modes, samples: SAMPLES });
      if (path === '/api/runs') {
        if (method === 'POST') return await createRun(request, response);
        if (method === 'GET') {
          const history = [...runs.values()].reverse().sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 30)
            .map(({ id, mode, model, prompt, status, startedAt }) => ({ id, mode, model, prompt, status, startedAt }));
          return sendJson(response, 200, { runs: history });
        }
      }
      const match = runRoutePattern.exec(path);
      if (match && runs.has(match[1])) {
        if (match[2] && method === 'POST') return await confirm(request, response, match[1]);
        if (!match[2] && method === 'GET') return sendJson(response, 200, runs.get(match[1]));
      }
      throw new RequestError(404, '没有找到该资源。');
    } catch (error) {
      if (!response.headersSent) {
        sendJson(response, error instanceof RequestError ? error.status : 500, {
          error: error instanceof RequestError ? error.message : '本地服务处理请求失败。',
        });
      }
    }
  });
  server.once('close', () => {
    shutdown.abort();
    writer.close();
  });
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const envPath = new URL('./.env', import.meta.url);
  if (existsSync(envPath)) process.loadEnvFile(envPath);
  const port = Number(process.env.AISEP_PORT ?? 4317);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('AISEP_PORT must be in 1..65535.');
  const server = await createServer({ dataDir: process.env.AISEP_DATA_DIR || defaultData });
  server.listen(port, '127.0.0.1', () => console.log(`AISEP 工作台 http://127.0.0.1:${port}`));
}

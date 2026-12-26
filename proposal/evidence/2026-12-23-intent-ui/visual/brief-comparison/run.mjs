import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { DEFAULT_BASE_URL, OpenAIChatClient, loadEnvFile, normalizeUsageDetail, resolveModelConfig } from '../../../../../code/agent-v1/server/model.mjs';
import { createMeter } from '../../../../../code/kernel/gen/usage.mjs';
import { parseHtml } from '../../../../../code/kernel/gen/pipeline.mjs';
import { checkResources } from '../../../../../code/kernel/client/page.mjs';

const repo = resolve(import.meta.dirname, '../../../../..');
const root = import.meta.dirname;
const claimDir = join(root, '../live-requests');
const read = file => readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const local = file => relative(repo, file).replaceAll('\\', '/');
const save = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const same = (left, right) => assert.equal(JSON.stringify(left), JSON.stringify(right));
const ledgerFile = digest => join(claimDir, `${digest}.json`);
const index = json(join(root, 'inputs/audit.json'));

function verifiedRequest(record) {
  const wire = read(join(repo, record.file));
  const body = JSON.parse(wire);
  const [system, user] = body.messages;
  assert.equal(sha(wire), record.sha256);
  assert.equal(sha(system.content), record.systemSha256);
  assert.equal(sha(user.content), record.dataSha256);
  const data = JSON.parse(user.content);
  assert.equal(sha(JSON.stringify([body.model, body.reasoning_effort, system.content, data])), record.claimSha256);
  assert.equal(Buffer.byteLength(JSON.stringify(body.messages)) + 256, record.inputReservation);
  same([system.role, user.role, body.stream, body.temperature], ['system', 'user', false, 0.2]);
  return { record, wire, body, system: system.content, data };
}

function candidates() {
  const cases = { practice: 'low', shipment: 'high' };
  const archived = new Set(index.reports.flatMap(item => item.input.claimSha256 ?? []).concat(index.shortVisualDigests));
  return Object.entries(cases).map(([caseId, effort]) => {
    const evidence = index.reports.find(row => row.case === caseId);
    const a = verifiedRequest(evidence.input);
    const [b, c] = ['B', 'C'].map(arm => ({ caseId, arm, ...verifiedRequest(evidence.variants[arm]) }));
    const { brief, ...without } = a.data;
    assert.ok(brief);
    same(without, b.data);
    same(b.data, c.data);
    same(a.system, b.system);
    assert.notEqual(b.system, c.system);
    for (const job of [b, c]) {
      same([job.body.model, job.body.reasoning_effort, job.body.max_tokens], ['deepseek-flash', effort, 32768]);
      assert.ok(!archived.has(job.record.claimSha256));
      archived.add(job.record.claimSha256);
    }
    return [b, c];
  });
}

function ask(meter, job) {
  return meter.forLevel(`${job.caseId}.${job.arm}`)('ui', job.system, job.data, 0, { effort: job.body.reasoning_effort });
}

async function verifySerializer(jobs) {
  const scratch = mkdtempSync(join(repo, 'tmp/brief-comparison-wire-'));
  for (const job of jobs) {
    const dir = join(scratch, `${job.caseId}-${job.arm}`);
    mkdirSync(dir);
    let match = false;
    const stub = new OpenAIChatClient({ baseUrl: 'https://offline.invalid', model: job.body.model, apiKey: 'local-placeholder',
      maxRetries: 0, async fetchImpl(_url, options) {
        match = options.body === job.wire;
        return Response.json({ choices: [{ message: { content: '' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } });
      } });
    const meter = createMeter(dir, stub);
    await ask(meter, job);
    assert.ok(match, 'WIRE_MISMATCH');
    assert.equal(meter.summary().calls, 1);
  }
}

function measuredUsage(response, apiKey) {
  if (!response.ok) return Promise.resolve(null);
  return response.clone().json().then(result => {
    const { raw, ...usage } = normalizeUsageDetail(result.usage);
    const model = result.model;
    const modelId = typeof model === 'string' && /^[\w.:-]{1,100}$/u.test(model) && !model.includes(apiKey) ? model : null;
    return { ...usage, modelId };
  }).catch(() => null);
}

async function run(pairs) {
  const jobs = pairs.flat();
  const configuration = loadEnvFile(join(repo, 'code/.env'), { ...process.env });
  const config = resolveModelConfig(configuration);
  if (!config.apiKey || config.model !== jobs[0].body.model) throw Object.assign(new Error(), { code: 'MODEL_CONFIG_MISMATCH' });
  const endpoint = new URL(`${config.baseUrl}/chat/completions`);
  assert.ok(['http:', 'https:'].includes(endpoint.protocol) && !['4383', '4385'].includes(endpoint.port), 'ENDPOINT_OUT_OF_SCOPE');
  const out = mkdtempSync(join(root, 'live-'));
  const settings = { model: config.model, historicalEndpoint: 'unknown',
    defaultDeepSeekEndpoint: endpoint.href === `${DEFAULT_BASE_URL}/chat/completions`,
    endpointIdentitySha256: sha(endpoint.origin + endpoint.pathname),
    configuredTimeoutMs: Number(configuration.AISEP_V1_MODEL_TIMEOUT_MS) > 0 ? config.timeoutMs : null,
    maxInFlight: 2, maxAttempts: 4, maxCompletion: 131072, inputReservation: 49950 };
  save(join(out, 'settings.json'), settings);
  process.stdout.write(`Frozen comparison evidence ${local(out)}\n`);
  const nativeFetch = globalThis.fetch;
  const active = new Map();
  globalThis.fetch = async (url, options) => {
    const job = active.get(sha(options.body));
    assert.ok(job && !job.sent && options.body === job.wire && options.method === 'POST', 'WIRE_OR_ATTEMPT_MISMATCH');
    assert.equal(new URL(url).href, endpoint.href, 'ENDPOINT_CHANGED');
    try {
      save(ledgerFile(job.record.claimSha256), { run: local(job.dir), attempt: 1,
        requestSha256: job.record.sha256, sentAt: new Date().toISOString() });
    } catch (error) {
      if (error.code === 'EEXIST') job.alreadyClaimed = true;
      throw error;
    }
    job.sent = true;
    const response = await nativeFetch(url, { ...options, redirect: 'error' });
    job.httpStatus = response.status;
    job.serviceUsage = measuredUsage(response, config.apiKey);
    return response;
  };

  async function one(job) {
    const { caseId, arm, record } = job;
    job.dir = join(out, caseId, arm);
    mkdirSync(job.dir, { recursive: true });
    const receipt = { caseId, arm, wireSha256: record.sha256, claimSha256: record.claimSha256, sent: false };
    if (existsSync(ledgerFile(record.claimSha256))) {
      receipt.status = 'already-claimed';
      receipt.claim = local(ledgerFile(record.claimSha256));
    } else {
      active.set(record.sha256, job);
      try {
        const meter = createMeter(job.dir);
        assert.equal(meter.summary().mode, 'live');
        let html;
        try {
          const text = await ask(meter, job);
          html = parseHtml(text);
          checkResources(html);
        } catch (error) {
          receipt.status = job.alreadyClaimed ? 'already-claimed' : error.code ?? 'INVALID_HTML';
        }
        receipt.sent = Boolean(job.sent);
        receipt.httpStatus = job.httpStatus ?? null;
        receipt.serviceUsage = await job.serviceUsage ?? null;
        receipt.meter = meter.summary();
        const calls = read(join(job.dir, 'usage.jsonl')).trim().split(/\r?\n/u).filter(Boolean).map(JSON.parse).filter(entry => entry.event === 'call');
        assert.ok(calls.length <= 1);
        receipt.call = calls[0] ?? null;
        if (receipt.call?.output) {
          const raw = readFileSync(join(job.dir, receipt.call.output));
          receipt.originalReply = { sha256: sha(raw), bytes: raw.length };
        }
        if (!receipt.status && html) {
          writeFileSync(join(job.dir, 'index.html'), html, { flag: 'wx' });
          receipt.status = 'html';
          receipt.htmlSha256 = sha(html);
        }
      } finally {
        active.delete(record.sha256);
      }
    }
    save(join(job.dir, 'result.json'), receipt);
    process.stdout.write(`${caseId}.${arm} ${receipt.status} ${receipt.call?.tokens ?? 'unknown'}\n`);
    return receipt;
  }

  const results = [];
  const start = performance.now();
  try {
    for (const pair of pairs) {
      const settled = await Promise.allSettled(pair.map(one));
      for (const [i, result] of settled.entries()) {
        const job = pair[i];
        results.push(result.status === 'fulfilled' ? result.value :
          { caseId: job.caseId, arm: job.arm, sent: Boolean(job.sent), status: 'runner-error' });
      }
      if (results.some(result =>
        (result.sent && result.call?.tokens == null) || (!result.sent && result.status !== 'already-claimed'))) break;
    }
  } finally {
    globalThis.fetch = nativeFetch;
    const attempts = jobs.filter(job => job.sent).length;
    save(join(out, 'summary.json'), { settings, attempts, measuredRequests: results.filter(row => row.sent && row.call?.tokens != null).length,
      wallMs: Math.round(performance.now() - start), results });
  }
}

try {
  const pairs = candidates();
  const jobs = pairs.flat();
  assert.equal(jobs.length, 4);
  assert.equal(jobs.reduce((sum, job) => sum + job.record.inputReservation, 0), 49950);
  await verifySerializer(jobs);
  if (process.argv.length === 2) {
    process.stdout.write(`4 frozen bodies verified through the production metering path. ${jobs.filter(job => existsSync(ledgerFile(job.record.claimSha256))).length} already claimed. No network.\n`);
  } else if (process.argv.length === 3 && process.argv[2] === '--send-frozen') {
    await run(pairs);
  } else throw Object.assign(new Error(), { code: 'INVALID_ARGUMENTS' });
} catch (error) {
  process.stderr.write(`Frozen comparison stopped (${/^[A-Z_]+$/u.test(error.code ?? '') ? error.code : 'PREFLIGHT_OR_STORAGE'}).\n`);
  process.exitCode = 1;
}

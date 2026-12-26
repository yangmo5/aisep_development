import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_BASE_URL, OpenAIChatClient } from '../../../../../code/agent-v1/server/model.mjs';
import { generateUi, parseHtml } from '../../../../../code/kernel/gen/pipeline.mjs';
import { createMeter } from '../../../../../code/kernel/gen/usage.mjs';
import { validateUi } from '../../../../../code/kernel/ui-check.mjs';
import { json, loadCases, read, root as baselineRoot, save, sha256 } from '../task-first/cases.mjs';

const ceiling = 85000;
const completionAllowance = 32768;
const mode = process.argv[2];
assert.ok(['prepare', 'live'].includes(mode), 'Expected prepare or live');
const location = join(import.meta.dirname, 'live');
const frozen = json(join(baselineRoot, 'live', 'plan.json')).plan;
const baseline = json(join(baselineRoot, 'live', 'summary.json')).results;
const cases = loadCases();
const stop = code => Object.assign(new Error(code), { code });
const endpoint = `${DEFAULT_BASE_URL}/chat/completions`;
const inspect = (contract, html, options) => validateUi(contract, html, { ...options, checkCreate: true });

function checkInput(item, expected, instruction, payload) {
  const { scenarios, ...contract } = item.contract;
  const { direction, ...design } = item.design;
  assert.deepEqual(payload.contract, contract);
  assert.deepEqual(payload.design, design);
  assert.deepEqual(payload.labels, item.labels);
  assert.deepEqual(Object.keys(payload).sort(), ['contract', 'design', 'direction', ...(item.labels ? ['labels'] : [])].sort());
  const messages = [{ role: 'system', content: instruction }, { role: 'user', content: JSON.stringify(payload) }];
  assert.deepEqual({ id: item.id, inputs: item.inputs, inputSha256: sha256(JSON.stringify([instruction, payload])),
    reserved: Buffer.byteLength(JSON.stringify(messages)) + 256 + completionAllowance }, expected);
  return messages;
}

function checkWire(url, request, oldWire) {
  assert.equal(new URL(url).href, endpoint);
  const body = JSON.parse(request.body);
  assert.deepEqual([request.method, body.model, body.stream, body.max_tokens, body.thinking],
    ['POST', 'deepseek-flash', false, completionAllowance, { type: 'disabled' }]);
  assert.ok(!Object.hasOwn(body, 'reasoning_effort'));
  const original = Object.fromEntries(Object.entries(body).map(([key, value]) =>
    key === 'thinking' ? ['reasoning_effort', 'low'] : [key, value]));
  assert.ok(sha256(JSON.stringify(original)) === oldWire, 'Only the thinking setting may differ from the frozen request');
  return { method: request.method, model: body.model, maxTokens: body.max_tokens, temperature: body.temperature,
    stream: body.stream, thinking: body.thinking, reasoningEffortSent: false, baselineWireSha256: oldWire,
    offWireSha256: sha256(request.body) };
}

async function preflight(item, expected, old) {
  assert.equal(item.id, old.id);
  assert.deepEqual([old.requested, old.httpStatus, old.call.reasoningEffort, old.call.maxTokens], [true, 200, 'low', completionAllowance]);
  let wire;
  const client = new OpenAIChatClient({ apiKey: 'offline-fixture-key', maxRetries: 0, async fetchImpl(url, request) {
    assert.ok(!wire);
    wire = checkWire(url, request, old.wireSha256);
    return Response.json({ choices: [{ message: { content: '' }, finish_reason: 'stop' }] });
  } });
  await assert.rejects(generateUi({ ...item, dir: import.meta.dirname, async ask(stage, instruction, payload, retry) {
    assert.deepEqual([stage, retry], ['ui', 0]);
    await client.chat(checkInput(item, expected, instruction, payload), [],
      { reasoningEffort: 'off', maxTokens: completionAllowance });
    throw stop('PREFLIGHT_COMPLETE');
  } }), { code: 'PREFLIGHT_COMPLETE' });
  assert.ok(wire);
  return { ...expected, wire };
}

function responseMetrics(result) {
  const { usage } = result;
  const counts = {};
  const fields = [['prompt_tokens', usage], ['completion_tokens', usage], ['total_tokens', usage],
    ['prompt_cache_hit_tokens', usage], ['prompt_cache_miss_tokens', usage],
    ['reasoning_tokens', usage], ['completion_tokens_details.reasoning_tokens', usage?.completion_tokens_details],
    ['output_tokens_details.reasoning_tokens', usage?.output_tokens_details]];
  for (const [path, container] of fields) {
    const key = path.split('.').at(-1);
    if (container && Object.hasOwn(container, key)) counts[path] = Number.isSafeInteger(container[key]) ? container[key] : null;
  }
  return { usageFields: counts, contentBytes: Buffer.byteLength(result.content),
    reasoningContentBytes: Buffer.byteLength(result.reasoningContent) };
}

const plan = await Promise.all(cases.map((item, index) => preflight(item, frozen[index], baseline[index])));
assert.equal(plan.length, 2);
assert.equal(new Set(plan.map(row => row.wire.offWireSha256)).size, plan.length);
if (mode === 'prepare') {
  console.log(JSON.stringify({ mode: 'offline', calls: 0, ceiling, plan }, null, 2));
} else {
  // One immutable run. Even an interrupted request must never be retried in a new process.
  mkdirSync(location);
  const claims = join(location, 'claims');
  mkdirSync(claims);
  save(join(location, 'plan.json'), { ceiling, completionAllowance, maxRetries: 0, plan });
  let requests = 0;
  let knownTokens = 0;
  let halted;
  const results = [];

  async function render(item, expected) {
    const dir = join(location, item.id);
    mkdirSync(dir);
    const meter = createMeter(dir);
    const send = meter.forLevel(item.id);
    let result;
    let failure;
    let sent;
    let reply;
    let httpStatus;
    let candidate;

    const originalChat = OpenAIChatClient.prototype.chat;
    OpenAIChatClient.prototype.chat = async function (messages, tools, options) {
      assert.equal(this.maxRetries, 0);
      const originalFetch = this.fetchImpl;
      this.fetchImpl = async (url, request) => {
        assert.ok(!sent && requests < plan.length);
        assert.ok(knownTokens + expected.reserved <= ceiling);
        const wire = checkWire(url, request, expected.wire.baselineWireSha256);
        assert.deepEqual(wire, expected.wire);
        sent = { ...wire, ordinal: requests + 1, case: item.id, time: new Date().toISOString() };
        save(join(claims, `${wire.offWireSha256}.json`), sent);
        ++requests;
        const response = await originalFetch(url, { ...request, redirect: 'error' });
        httpStatus = response.status;
        return response;
      };
      try {
        const response = await originalChat.call(this, messages, tools, { ...options, reasoningEffort: 'off' });
        reply = responseMetrics(response);
        return response;
      } finally {
        this.fetchImpl = originalFetch;
      }
    };

    try {
      result = await generateUi({ ...item, dir, inspect, ask(stage, instruction, payload, retry) {
        if (retry) throw stop('ONE_REQUEST_PER_CASE');
        assert.equal(stage, 'ui');
        checkInput(item, frozen.find(row => row.id === item.id), instruction, payload);
        return send(stage, instruction, payload, retry, { autoEffort: true });
      } });
    } catch (error) {
      failure = error.code ?? 'LOCAL_ERROR';
    } finally {
      OpenAIChatClient.prototype.chat = originalChat;
    }

    const calls = read(join(dir, 'usage.jsonl')).split(/\r?\n/u).filter(Boolean).map(JSON.parse).filter(row => row.event === 'call');
    assert.ok(calls.length <= 1);
    const call = calls[0];
    if (sent && call?.finish === 'stop' && call.output && !result) {
      // Let Chrome inspect a complete rejected page under the same host CSP, never as an accepted render.
      const raw = read(join(dir, call.output));
      let html;
      try { html = parseHtml(raw); } catch { /* No complete document to replay. */ }
      if (html && /<\/html\s*>$/iu.test(html)) {
        candidate = 'diagnostic.html';
        writeFileSync(join(dir, candidate), html, { flag: 'wx' });
      }
    }
    const failureFile = join(dir, 'ui-failure-1.json');
    const rejected = existsSync(failureFile) ? json(failureFile).failure : undefined;
    const report = { id: item.id, requested: Boolean(sent), httpStatus, sent, reply, call, meter: meter.summary(),
      status: rejected?.code ?? failure ?? 'html', ...(rejected && { failure: rejected }),
      ...(candidate && { diagnosticPage: candidate }), ...(result && { htmlSha256: sha256(result.html) }) };
    save(join(dir, 'result.json'), report);
    console.log(`${item.id}: ${report.status}, ${call?.tokens ?? 'unknown'} tokens, ${reply?.contentBytes ?? 'unknown'} output bytes`);
    return report;
  }

  try {
    for (const [index, item] of cases.entries()) {
      const expected = plan[index];
      if (knownTokens + expected.reserved > ceiling) {
        halted = 'NEXT_FULL_ALLOWANCE_EXCEEDS_BUDGET';
        break;
      }
      const report = await render(item, expected);
      results.push(report);
      knownTokens += report.call?.tokens ?? 0;
      if (!report.requested || report.call?.tokens == null || report.call.tokens > expected.reserved) {
        halted = report.requested ? 'UNSETTLED_OR_OVERRUN_USAGE' : 'REQUEST_NOT_SENT';
        break;
      }
    }
  } finally {
    save(join(location, 'summary.json'), { ceiling, requests, knownTokens, halted, results });
    assert.ok(knownTokens <= ceiling);
  }
}

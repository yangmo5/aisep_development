import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_BASE_URL } from '../../../../../code/agent-v1/server/model.mjs';
import { generateUi } from '../../../../../code/kernel/gen/pipeline.mjs';
import { createMeter } from '../../../../../code/kernel/gen/usage.mjs';
import { validateUi } from '../../../../../code/kernel/ui-check.mjs';
import { json, loadCases, read, root, save, sha256 } from './cases.mjs';

const ceiling = 130000;
const endpoint = `${DEFAULT_BASE_URL}/chat/completions`;
const mode = process.argv[2];
assert.ok(['prepare', 'live'].includes(mode), 'Expected prepare or live');
const cases = loadCases();
const claims = join(root, 'claims');
const requestStop = code => Object.assign(new Error(code), { code });
const wireHash = (instruction, payload) => sha256(JSON.stringify([instruction, payload]));
const inspect = (contract, html, options) => validateUi(contract, html, { ...options, checkCreate: true });

function verifyInput(item, instruction, payload) {
  const { scenarios, ...withoutScenarios } = item.contract;
  const { direction, ...withoutDirection } = item.design;
  assert.deepEqual(payload.contract, withoutScenarios);
  assert.deepEqual(payload.design, withoutDirection);
  assert.deepEqual(payload.labels, item.labels);
  assert.deepEqual(Object.keys(payload).sort(), ['contract', 'design', 'direction', ...(item.labels ? ['labels'] : [])].sort());
  const turns = [{ role: 'system', content: instruction }, { role: 'user', content: JSON.stringify(payload) }];
  return { id: item.id, inputs: item.inputs, inputSha256: wireHash(instruction, payload),
    reserved: Buffer.byteLength(JSON.stringify(turns)) + 256 + 32768 };
}

async function planned(item) {
  let plan;
  await assert.rejects(generateUi({ ...item, dir: root, async ask(stage, instruction, payload, retry) {
    assert.deepEqual([stage, retry], ['ui', 0]);
    plan = verifyInput(item, instruction, payload);
    throw requestStop('INPUT_CAPTURED');
  } }), { code: 'INPUT_CAPTURED' });
  return plan;
}

const plan = await Promise.all(cases.map(planned));
const reserved = plan.reduce((sum, item) => sum + item.reserved, 0);
assert.ok(plan.length === 2 && reserved < ceiling);
assert.equal(new Set(plan.map(item => item.inputSha256)).size, 2);
if (mode === 'prepare') {
  console.log(JSON.stringify({ reserved, ceiling, plan }, null, 2));
} else {
  mkdirSync(claims, { recursive: true });
  const location = join(root, 'live');
  mkdirSync(location);
  save(join(location, 'plan.json'), { reserved, ceiling, plan });
  const originalFetch = globalThis.fetch;
  const results = [];
  let requests = 0;

  async function render(item, expected) {
    const dir = join(location, item.id);
    mkdirSync(dir);
    let requested = false;
    let httpStatus;
    let wireSha256;
    let result;
    let status = 'html';

    globalThis.fetch = async (url, options) => {
      assert.ok(requests < plan.length && !requested);
      assert.equal(new URL(url).href, endpoint);
      const body = JSON.parse(options.body);
      const [instruction, payload] = body.messages;
      assert.deepEqual([options.method, body.model, body.reasoning_effort, body.max_tokens, body.stream],
        ['POST', 'deepseek-flash', 'low', 32768, false]);
      assert.equal(wireHash(instruction.content, JSON.parse(payload.content)), expected.inputSha256);
      wireSha256 = sha256(options.body);
      save(join(claims, `${expected.inputSha256}.json`), { case: item.id, wireSha256, ordinal: requests + 1, time: new Date().toISOString() });
      requested = true;
      requests++;
      const response = await originalFetch(url, { ...options, redirect: 'error' });
      httpStatus = response.status;
      return response;
    };

    const meter = createMeter(dir);
    const send = meter.forLevel(item.id);
    try {
      result = await generateUi({ ...item, dir, inspect, ask(stage, instruction, payload, retry) {
        if (retry) throw requestStop('ONE_REQUEST_PER_CASE');
        assert.deepEqual(verifyInput(item, instruction, payload), expected);
        return send(stage, instruction, payload, retry, { autoEffort: true });
      } });
    } catch (error) {
      status = error.code ?? 'LOCAL_ERROR';
    } finally {
      globalThis.fetch = originalFetch;
    }
    const calls = read(join(dir, 'usage.jsonl')).split(/\r?\n/u).filter(Boolean).map(JSON.parse).filter(row => row.event === 'call');
    assert.ok(calls.length <= 1);
    const firstFailure = join(dir, 'ui-failure-1.json');
    const reason = existsSync(firstFailure) ? json(firstFailure).failure : undefined;
    const report = { id: item.id, status: reason?.code ?? status, requested, httpStatus, wireSha256, call: calls[0],
      ...(reason && { failure: reason }), ...(result && { htmlSha256: sha256(result.html) }), meter: meter.summary() };
    save(join(dir, 'result.json'), report);
    console.log(`${item.id} ${report.status} ${report.call?.tokens ?? 'unknown'} tokens`);
    return report;
  }

  try {
    for (const [index, item] of cases.entries()) {
      const report = await render(item, plan[index]);
      results.push(report);
      if (!report.requested || report.call?.tokens == null || report.call.tokens > plan[index].reserved) break;
    }
  } finally {
    const knownTokens = results.reduce((sum, item) => sum + (item.call?.tokens ?? 0), 0);
    save(join(location, 'summary.json'), { ceiling, reserved, requests, knownTokens, results });
    assert.ok(knownTokens <= ceiling);
  }
}

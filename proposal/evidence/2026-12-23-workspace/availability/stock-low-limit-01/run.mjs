import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModelClient, loadEnvFile, resolveModelConfig } from '../../../../../code/agent-v1/server/model.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const json = path => JSON.parse(read(path));
const out = (name, value) => writeFileSync(new URL(name, import.meta.url), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const sha = text => createHash('sha256').update(text).digest('hex');
const bytes = text => Buffer.byteLength(text);
const mode = process.argv[2];
assert.ok(['--preflight', '--send', '--verify-saved'].includes(mode));
const live = mode === '--send';
const verifySaved = mode === '--verify-saved';
const seal = new URL('launch.json', import.meta.url);
if (live && existsSync(seal)) throw new Error('The one authorized transport attempt was already started.');
const proof = live || verifySaved ? json('preflight.json') : undefined;
const savedUsage = verifySaved ? json('usage.jsonl') : undefined;
const savedPage = verifySaved ? read('candidate.html') : undefined;
if (verifySaved) assert.equal(savedUsage.finish, 'stop');

const archived = '../live-stock-01/';
const historicalPrompt = read('historical-ui-prompt.txt');
const conversation = json(archived + 'kernel/conversation.json');
const { input, candidate } = conversation.interruptedView;
delete conversation.interruptedView;
const original = json(archived + 'answer.json');
const ledger = original.ledger.filter(call => call.level === 'stock-live-answer' && call.event === 'call').sort((a, b) => a.call - b.call);
const results = ledger.map(call => {
  const dir = call.path.replaceAll('\\', '/').replace(/usage\.jsonl$/u, '');
  return read(archived + dir + call.output);
});
const diagnostics = json(archived + 'kernel/1f9f8eae-9afb-4205-b128-69937b2bd787/ui-before-alignment/ui-failure-1.json');
assert.deepEqual(ledger.map(({stage, retry, finish}) => [stage, retry, finish]),
  [['contract', 0, 'stop'], ['expectation', 0, 'stop'], ['ui', 0, 'length'], ['ui', 1, 'length']]);
assert.equal(results[2], diagnostics.previousOutput);

// The original process imported these modules before the later prompt and CSS changes.
// Only this process sees the archived prompt and pre-composition HTML parsing.
const prompts = new URL('../../../../../code/kernel/gen/prompts.mjs', import.meta.url);
const pipeline = new URL('../../../../../code/kernel/gen/pipeline.mjs', import.meta.url);
const hooks = registerHooks({ load(url, context, next) {
  if (url === prompts.href) {
    const current = readFileSync(prompts, 'utf8').replace('export const uiPrompt =', 'const laterUiPrompt =');
    assert.ok(current.includes('const laterUiPrompt ='));
    return { format:'module', shortCircuit:true, source:current + '\nexport const uiPrompt = ' + JSON.stringify(historicalPrompt) + ';\n' };
  }
  if (url === pipeline.href) {
    const current = readFileSync(pipeline, 'utf8');
    const laterParse = 'return includeVisualFoundation(parseHtml(updated));';
    assert.ok(current.includes(laterParse));
    return { format:'module', shortCircuit:true, source:current.replace(laterParse, 'return parseHtml(updated);') };
  }
  return next(url, context);
} });
const { createKernelTrial } = await import('../../../../../code/agent-v1/server/core/kernel-trial.mjs');
const { version } = await import('../../../../../code/kernel/gen/change.mjs');
const { limits } = await import('../../../../../code/kernel/gen/usage.mjs');
const { validateUi } = await import('../../../../../code/kernel/ui-check.mjs');
hooks.deregister();
assert.deepEqual(limits, { calls: 20, tokens: 400000 });

const env = loadEnvFile(new URL('../../../../../code/.env', import.meta.url), { ...process.env });
const config = resolveModelConfig(env);
assert.equal(config.model, ledger[3].model);
assert.ok(config.apiKey, 'The configured Studio model needs a credential.');
const { scenarios, ...viewContract } = candidate.contract;
const captures = [];
let releaseExpectation, expectTimer, actual, checked, transportOptions, preflight, installed;

function offlineResponse(i) {
  const row = ledger[i];
  return Response.json({ choices: [{ message: { content:results[i] }, finish_reason:row.finish }],
    usage: { prompt_tokens:row.promptTokens, completion_tokens:row.completionTokens, total_tokens:row.tokens,
      completion_tokens_details:{ reasoning_tokens:row.reasoningTokens } } });
}

function recordCounters(json) {
  const usage = json?.usage;
  const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
  const amount = usage?.total_cost ?? usage?.cost;
  const currency = usage?.currency;
  return {
    promptTokens: count(usage?.prompt_tokens), completionTokens: count(usage?.completion_tokens),
    reasoningTokens:count(usage?.completion_tokens_details?.reasoning_tokens ?? usage?.reasoning_tokens),
    totalTokens:count(usage?.total_tokens),
    cachedPromptTokens:count(usage?.prompt_cache_hit_tokens ?? usage?.prompt_tokens_details?.cached_tokens),
    uncachedPromptTokens:count(usage?.prompt_cache_miss_tokens),
    billingAmount: typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 ? amount : null,
    currency: typeof currency === 'string' && /^[A-Z]{3}$/u.test(currency) ? currency : null,
  };
}

async function fetchAttempt(url, req) {
  const position = captures.length;
  const wire = JSON.parse(req.body);
  assert.equal(req.method, 'POST');
  assert.ok(url === client.chatUrl() && new URL(url).pathname.endsWith('/chat/completions'));
  assert.equal(wire.model, ledger[position]?.model, 'The attempt slots are fixed by the archive.');
  assert.equal(wire.max_tokens, ledger[position].maxTokens);
  assert.equal(wire.reasoning_effort, ledger[position].reasoningEffort);
  const data = JSON.parse(wire.messages[1].content);
  captures.push({ wire, data });
  if (position === 0) {
    assert.equal(data.answer, input.answers.map(answer => answer.text).join('\n'));
    return offlineResponse(0);
  }
  if (position === 1) {
    assert.ok(Array.isArray(data.queries) && Array.isArray(data.sources));
    return new Promise(resolve => {
      // Keep the original parallel expectation reservation until the fourth launch.
      releaseExpectation = () => { clearTimeout(expectTimer); resolve(offlineResponse(1)); };
      expectTimer = setTimeout(releaseExpectation, 10000);
      expectTimer.unref();
    });
  }
  assert.deepEqual(data.contract, viewContract);
  assert.equal(JSON.stringify(data.labels), JSON.stringify(candidate.labels));
  assert.equal(JSON.stringify(data.design), JSON.stringify(candidate.design));
  assert.deepEqual(Object.keys(data), position === 2
    ? ['contract', 'direction', 'labels', 'design']
    : ['contract', 'direction', 'labels', 'design', 'previousOutput', 'failure']);
  if (position === 2) return offlineResponse(2);
  assert.equal(position, 3);
  assert.equal(wire.messages[0].content, captures[2].wire.messages[0].content);
  assert.deepEqual(data, { ...captures[2].data, ...diagnostics });
  assert.ok(!wire.stream && !wire.response_format && !wire.thinking && wire.temperature === 0.2);
  releaseExpectation();

  const allowance = messages => bytes(JSON.stringify(messages)) + 256;
  const observedAtLaunch = ledger[0].tokens + ledger[2].tokens;
  const reservedAtLaunch = allowance(captures[1].wire.messages) + ledger[1].maxTokens;
  const inputAllowance = allowance(wire.messages);
  const available = limits.tokens - observedAtLaunch - reservedAtLaunch - inputAllowance;
  const cap = Math.min(available, 65536);
  assert.equal(cap, 65536);
  assert.ok(cap + inputAllowance + ledger.slice(0, 3).reduce((sum, entry) => sum + entry.tokens, 0) <= limits.tokens);
  const replay = { ...wire, max_tokens:cap };
  const { max_tokens:baselineLimit, ...baselineBody } = wire;
  const { max_tokens:replayLimit, ...replayBody } = replay;
  assert.deepEqual(replayBody, baselineBody);
  assert.equal(JSON.stringify(replayBody), JSON.stringify(baselineBody));
  assert.ok(!JSON.stringify(replay).includes(config.apiKey));
  preflight = {
    archivedTurnStarted:original.started, originalSnapshot:'reconstructed from historical code and the archived candidate',
    originalResponseUsage:{ promptTokens:ledger[3].promptTokens, completionTokens:ledger[3].completionTokens,
      reasoningTokens:ledger[3].reasoningTokens, finish:ledger[3].finish, ms:ledger[3].ms, visibleBytes:bytes(results[3]) },
    baselineBodySha256:sha(req.body), testBodySha256:sha(JSON.stringify(replay)),
    bodyWithoutCapSha256:sha(JSON.stringify(baselineBody)), onlyChangedField:'max_tokens',
    instructionSha256:sha(wire.messages[0].content), userMessageSha256:sha(wire.messages[1].content),
    historicalUiPromptSha256:sha(historicalPrompt), contractSha256:sha(JSON.stringify(candidate.contract)),
    userFields:Object.keys(data), previousOutputBytes:bytes(data.previousOutput), correction:data.failure.code,
    model:wire.model, effort:wire.reasoning_effort, temperature:wire.temperature, stream:wire.stream,
    baselineLimit, testLimit:replayLimit, transportTimeoutMs:transportOptions.requestTimeoutMs ?? config.timeoutMs,
    roundLimits:limits, observedAtLaunch, reservedAtLaunch, inputAllowance, available,
    roundCall:4, uiAttempt:2, transportRetries:0, previousSlots:'three archived responses, no network',
  };
  if (verifySaved) {
    assert.deepEqual(preflight, proof);
    return Response.json({ choices:[{ message:{ content:savedPage }, finish_reason:'stop' }],
      usage:{ prompt_tokens:savedUsage.promptTokens, completion_tokens:savedUsage.completionTokens,
        total_tokens:savedUsage.totalTokens, completion_tokens_details:{ reasoning_tokens:savedUsage.reasoningTokens } } });
  }
  if (!live) return offlineResponse(3);
  assert.deepEqual(preflight, proof);

  const started = new Date().toISOString();
  const start = performance.now();
  writeFileSync(seal, JSON.stringify({ started, roundCall:4, requestBodySha256:preflight.testBodySha256,
    max_tokens:cap, authorizedTransports:1 }) + '\n', { flag:'wx' });
  actual = { event:'call', mode:'live', stage:'ui', retry:1, call:4, transportAttempt:1, started,
    model:wire.model, maxTokens:cap, reasoningEffort:wire.reasoning_effort,
    status:null, finish:null, visibleBytes:null, ...recordCounters() };
  // Do not follow a redirect or make a retry. Inspect only response metrics and public HTML.
  try {
    const response = await globalThis.fetch(url, { ...req, body:JSON.stringify(replay), redirect:'manual' });
    actual.status = response.status;
    return { ok:response.ok, status:response.status, async text() {
      try {
        const raw = await response.text();
        let body;
        try { body = JSON.parse(raw); } catch { actual.response = raw.length ? 'non-json' : 'empty'; }
        if (body) {
          Object.assign(actual, recordCounters(body));
          const { finish_reason:finish, message } = body.choices?.[0] ?? {};
          if (['stop', 'length', 'content_filter', 'tool_calls'].includes(finish)) actual.finish = finish;
          if (typeof message?.content === 'string') actual.visibleBytes = bytes(message.content);
          if (!response.ok) {
            const error = body.error;
            if (typeof error?.code === 'string' && /^[a-zA-Z0-9_-]{1,50}$/u.test(error.code)) actual.providerCode = error.code;
            if (typeof error?.message === 'string' && /\bmax_tokens\b|maximum (?:completion|output) tokens/iu.test(error.message)) {
              actual.rejection = 'The endpoint rejected max_tokens.';
            }
          }
        }
        return raw;
      } finally { actual.ms = Math.round(performance.now() - start); }
    } };
  } catch (error) {
    actual.ms = Math.round(performance.now() - start);
    actual.transport = req.signal.aborted ? 'timeout' : 'network';
    throw error;
  }
}

const client = createModelClient(config, { maxRetries:0, fetchImpl:fetchAttempt });
const modelClient = {
  model:client.model,
  timeoutMs:Number(env.AISEP_V1_MODEL_TIMEOUT_MS) > 0 ? config.timeoutMs : undefined,
  async chat(turns, tools, options) {
    transportOptions = options;
    const target = captures.length === 3;
    const result = await client.chat(turns, tools, options);
    if (target && live && (result.content.includes(config.apiKey) || /<\/?think(?:ing)?\b/iu.test(result.content))) {
      actual.response = 'non-page content withheld';
      return { ...result, content:'' };
    }
    return result;
  },
};

using scratch = mkdtempDisposableSync(join(tmpdir(), 'aisep-stock-low-'));
mkdirSync(join(scratch.path, 'kernel'));
writeFileSync(join(scratch.path, 'kernel', 'conversation.json'), JSON.stringify(conversation));
let result;
const trial = createKernelTrial(scratch.path, { modelClient, designReview:true, async inspect(contract, html, options) {
  assert.ok(verifySaved || live && actual?.finish === 'stop');
  assert.match(html, /<\/html>\s*$/iu);
  if (verifySaved) assert.equal(html, savedPage);
  else writeFileSync(new URL('candidate.html', import.meta.url), html, { flag:'wx' });
  checked = await validateUi(contract, html, { ...options, checkCreate:true });
  out(verifySaved ? 'ui-check-replay.json' : 'ui-check.json', checked);
  return checked;
} });
try {
  const turn = await trial.submit({ requestId:'stock-live-answer',
    intakeRequestId:input.intakeRequestId, intakeHash:input.intakeHash, answers:input.answers });
  const working = join(scratch.path, 'kernel', 'working.sqlite');
  if (turn.status === 'prototype' && existsSync(working)) {
    installed = version(working);
    assert.deepEqual(installed.contract, candidate.contract);
    assert.equal(installed.number, 1);
    out('work-version.json', installed);
  }
  result = { status:turn.status, checks:turn.result.verification, stages:turn.result.stageSummary, installed:Boolean(installed) };
} catch (error) {
  result = { status:'failed', code:error.code ?? error.name,
    failure:error.failure?.code ?? (typeof error.failure === 'string' ? error.failure : undefined), installed:false };
} finally {
  clearTimeout(expectTimer);
  trial.close();
  if (actual) {
    actual.finished = new Date().toISOString();
    actual.billStatus = actual.billingAmount === null ? 'provider monetary amount unavailable' : 'reported by provider';
    actual.usageStatus = actual.totalTokens === null ? 'provider token cost unknown' : 'reported by provider';
    actual.result = result;
    writeFileSync(new URL('usage.jsonl', import.meta.url), JSON.stringify(actual) + '\n', { flag:'wx' });
  }
}
if (verifySaved) out('saved-page-replay.json', { transports:0, result });
else if (!live) {
  assert.equal(captures.length, 4, JSON.stringify(result));
  assert.ok(preflight, 'The reconstructed correction did not reach the transport.');
  assert.deepEqual(result, { status:'failed', code:'UI_INVALID', failure:'OUTPUT_TRUNCATED', installed:false });
  out('preflight.json', preflight);
} else if (!actual) {
  throw new Error('Live transmission was blocked by preflight: ' + JSON.stringify(result));
}
console.log(JSON.stringify({ mode, transport:actual?.status, report:actual ?? preflight, result }));

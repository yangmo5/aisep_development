import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { OpenAIChatClient } from '../../server/model.mjs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { readKernelRuns } from '../../server/core/kernel-orchestration.mjs';
import { createMeter } from '../gen/usage.mjs';
import { generateCandidate } from '../gen/pipeline.mjs';
import { turnExecution } from '../gen/route-plan.mjs';
import { tempFile } from './database.mjs';
import { example } from './example.mjs';

const readCalls = dir => readFileSync(join(dir, 'usage.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter(x => x.event === 'call');
const usage = total => ({ prompt_tokens: 1, completion_tokens: total - 1, total_tokens: total });

test('requested and locked product effort reaches the provider and is recorded per call', async t => {
  const dir = dirname(tempFile(t)), bodies = [];
  const client = new OpenAIChatClient({ model:'deepseek-flash', apiKey:'synthetic-test-key', maxRetries:0,
    fetchImpl: async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return { ok:true, status:200, async text() { return JSON.stringify({
        id:'synthetic', choices:[{ message:{ content:'{}' }, finish_reason:'stop' }], usage:usage(10),
      }); } };
    } });
  const meter = createMeter(dir, client), ask = meter.forLevel('synthetic');
  await ask('productDraft', 'p', {}, 0, { effort:'high', lockEffort:true });
  await ask('productReview', 'p', {}, 0, { effort:'max' });
  await ask('productReview', 'p', {}, 0, { effort:'off', lockEffort:true });
  await ask('productReview', 'p', {}, 0, { effort:'medium' });
  assert.deepEqual(bodies.map(x => x.reasoning_effort ?? x.thinking?.type), ['high', 'max', 'disabled', 'high']);
  const log = readCalls(dir);
  assert.deepEqual(log.map(x => x.requestedEffort), ['high','max','off','medium']);
  assert.deepEqual(log.map(x => x.effectiveEffort), ['high','max','off','high']);
  assert.deepEqual(log.map(x => x.effortSource), ['locked','caller','locked','caller']);
  assert.equal(meter.summary().calls, 4);
  assert.equal(meter.summary().tokens, 40);
});

test('auto route follows risk and real answers, while an ordinary read stays lightweight', async t => {
  const seen = [];
  const stop = async (stage, _prompt, _data, _retry, options) => {
    seen.push({ stage, options });
    throw Object.assign(new Error('inspected'), { code:'INSPECTED' });
  };
  await assert.rejects(generateCandidate({ text:'记录结果', intake:true, designReview:true, thinkingMode:'boost',
    orchestration:{}, ask:stop, dir:dirname(tempFile(t)) }), { code:'INSPECTED' });
  assert.equal(seen.at(-1).stage, 'productDraft');
  assert.equal(seen.at(-1).options.effort, 'high');
  assert.equal(seen.at(-1).options.effortDecision.reason, 'explicit-boost');
  await assert.rejects(generateCandidate({ text:'记录结果', orchestration:{}, ask:stop, dir:dirname(tempFile(t)),
    resume:{ decisions:[{ text:'何时生效？', options:['现在','以后'], reason:'影响不同' }], answer:'以后', replies:['以后'] },
  }), { code:'INSPECTED' });
  assert.equal(seen.at(-1).stage, 'contract');
  assert.equal(seen.at(-1).options.effort, 'high');
  assert.equal(seen.at(-1).options.effortDecision.reason, 'clarified');
  await assert.rejects(generateCandidate({ text:'为什么这样计算？', previous:{ contract:example() }, conversation:true,
    orchestration:{}, ask:stop, dir:dirname(tempFile(t)) }), { code:'INSPECTED' });
  assert.equal(seen.at(-1).options?.effort, undefined);
});

test('a model route carries its public risk basis into the selected task', async t => {
  const seen = [];
  const ask = async (stage, _prompt, _data, _retry, options) => {
    seen.push({ stage, options });
    if (stage === 'triage') return JSON.stringify({ route:'structure', plan:false, boost:true,
      reason:'已有记录的适用范围和操作权限需要核对' });
    throw Object.assign(new Error('inspected'), { code:'INSPECTED' });
  };
  await assert.rejects(generateCandidate({ text:'为多个角色新增模块和审批流程，处理权限与关联。',
    intake:true, designReview:true, orchestration:{}, enablePreTriage:true, ask, dir:dirname(tempFile(t)),
  }), { code:'INSPECTED' });
  const call = seen.find(item => item.stage === 'productDraft');
  assert.equal(call.options.effort, 'high');
  assert.equal(call.options.effortDecision.strategySource, 'model');
  assert.deepEqual(call.options.effortDecision.strategyReasons, ['已有记录的适用范围和操作权限需要核对']);
});

test('meter records a routed risk basis with the effective effort', async t => {
  const dir = dirname(tempFile(t));
  const meter = createMeter(dir, { model:'deepseek-flash', async chat() {
    return { content:'{}', finishReason:'stop', usage:usage(10) };
  } });
  await meter.forLevel('risk')('contract', 'p', {}, 0, { effort:'high', effortDecision:{
    source:'strategy', reason:'risk', strategySource:'model', strategyReasons:['已有记录的适用范围和操作权限需要核对'],
  } });
  const [call] = readCalls(dir);
  assert.equal(call.effectiveEffort, 'high');
  assert.equal(call.routeStrategySource, 'model');
  assert.deepEqual(call.routeStrategyReasons, ['已有记录的适用范围和操作权限需要核对']);
});

test('budget limits automatic effort, never a locked choice, and explains retry or truncation', async t => {
  const dir = dirname(tempFile(t)), requests = [];
  const meter = createMeter(dir, { model:'deepseek-flash', async chat(_turns, _tools, options) {
    requests.push(options);
    return { content:'{}', finishReason:'stop', usage:usage(requests.length === 1 ? 385000 : 10) };
  } });
  const ask = meter.forLevel('budget');
  await ask('contract', 'p', {});
  await ask('contract', 'p', {}, 0, { effort:'high', effortDecision:{ source:'strategy', reason:'structural' } });
  await ask('contract', 'p', { failure:{ code:'OUTPUT_TRUNCATED' } }, 1,
    { effort:'high', effortDecision:{ source:'strategy', reason:'structural' } });
  await ask('contract', 'p', { failure:{ code:'REPLAY_FAILED' } }, 1, { effort:'high', lockEffort:true });
  assert.deepEqual(requests.map(x => x.reasoningEffort), ['low','low','low','high']);
  const calls = readCalls(dir);
  assert.equal(calls[1].effortSource, 'strategy');
  assert.equal(calls[1].effortReason, 'budget-limited');
  assert.equal(calls[1].routeEffortReason, 'structural');
  assert.equal(calls[2].effortReason, 'budget-limited');
  assert.equal(calls[2].retryReason, 'output-truncated');
  assert.equal(calls[3].effortSource, 'locked');
});

test('an explicit boost is not downgraded as an automatic budget preference', async t => {
  const dir = dirname(tempFile(t)), requests = [];
  const meter = createMeter(dir, { model:'deepseek-flash', async chat(_turns, _tools, options) {
    requests.push(options);
    return { content:'{}', finishReason:'stop', usage:usage(requests.length === 1 ? 385000 : 10) };
  } });
  const ask = meter.forLevel('explicit-boost');
  await ask('contract', 'p', {});
  await ask('contract', 'p', {}, 0, {
    effort:'high', effortDecision:{ source:'strategy', reason:'explicit-boost' },
  });
  assert.equal(requests[1].reasoningEffort, 'high');
  const call = readCalls(dir)[1];
  assert.equal(call.effortSource, 'explicit');
  assert.equal(call.routeEffortReason, 'explicit-boost');
  assert.equal(call.effectiveEffort, 'high');
});

test('explicit boost also reaches a compact contract retry after truncation', async t => {
  const calls = [];
  const ask = async (stage, _prompt, data, retry, options) => {
    calls.push({ stage, failure:data.failure, effort:options?.effort, reason:options?.effortDecision?.reason });
    if (!retry) throw Object.assign(new Error('clipped'), {
      code:'OUTPUT_TRUNCATED', previousOutput:'{', diagnostic:{ code:'OUTPUT_TRUNCATED' },
    });
    throw Object.assign(new Error('inspected'), { code:'INSPECTED' });
  };
  await assert.rejects(generateCandidate({ text:'记录结果', thinkingMode:'boost', orchestration:{},
    ask, dir:dirname(tempFile(t)) }), { code:'INSPECTED' });
  assert.deepEqual(calls.map(call => call.effort), ['high','high']);
  assert.equal(calls[1].failure.code, 'OUTPUT_TRUNCATED');
  assert.equal(calls[1].reason, 'explicit-boost');
});

test('an automatic clarified route can retry a clipped contract with lower effort', async t => {
  const calls = [];
  const ask = async (stage, _prompt, data, retry, options) => {
    calls.push({ stage, failure:data.failure, effort:options?.effort, reason:options?.effortDecision?.reason });
    if (!retry) throw Object.assign(new Error('clipped'), {
      code:'OUTPUT_TRUNCATED', previousOutput:'{', diagnostic:{ code:'OUTPUT_TRUNCATED' },
    });
    throw Object.assign(new Error('inspected'), { code:'INSPECTED' });
  };
  await assert.rejects(generateCandidate({ text:'记录结果', orchestration:{}, ask, dir:dirname(tempFile(t)),
    resume:{ decisions:[{ text:'何时生效？', options:['现在','以后'], reason:'影响不同' }], answer:'以后', replies:['以后'] },
  }), { code:'INSPECTED' });
  assert.deepEqual(calls.map(call => call.effort), ['high','low']);
  assert.equal(calls[0].reason, 'clarified');
  assert.equal(calls[1].failure.code, 'OUTPUT_TRUNCATED');
});

test('a caller effort survives semantic retry unless it explicitly permits adaptation', async t => {
  const dir = dirname(tempFile(t)), requests = [];
  const meter = createMeter(dir, { model:'deepseek-flash', async chat(_turns, _tools, options) {
    requests.push(options);
    return { content:'{}', finishReason:'stop', usage:usage(10) };
  } });
  const ask = meter.forLevel('retry-policy');
  const failure = { failure:{ code:'REPLAY_FAILED' } };
  await ask('contract', 'p', failure, 1, { effort:'low' });
  await ask('contract', 'p', failure, 1, { effort:'low', lockEffort:false });
  await ask('contract', 'p', failure, 1, { effort:'low', lockEffort:true });
  assert.deepEqual(requests.map(request => request.reasoningEffort), ['low','high','low']);
  const calls = readCalls(dir);
  assert.deepEqual(calls.map(call => call.effortSource), ['caller','adaptive','locked']);
  assert.equal(calls[1].effortReason, 'semantic-retry');
});

test('a compact truncation retry records its actual low choice and cause', async t => {
  const dir = dirname(tempFile(t));
  const meter = createMeter(dir, { model:'deepseek-flash', async chat() {
    return { content:'{}', finishReason:'stop', usage:usage(10) };
  } });
  await meter.forLevel('retry')('contract', 'p', { failure:{ code:'OUTPUT_TRUNCATED' } }, 1, { effort:'low' });
  const [call] = readCalls(dir);
  assert.equal(call.effectiveEffort, 'low');
  assert.equal(call.effortReason, 'output-truncated');
  assert.equal(call.retryReason, 'output-truncated');
});

test('large routed contract protects completion budget, while locked and small work remain explicit', async t => {
  const dir = dirname(tempFile(t)), requests = [];
  const meter = createMeter(dir, { model:'deepseek-flash', async chat(_turns, _tools, options) {
    requests.push(options);
    return { content:'{}', finishReason:'stop', usage:usage(10) };
  } });
  const ask = meter.forLevel('large');
  const route = { effort:'high', effortDecision:{ source:'strategy', reason:'clarified' } };
  await ask('contract', 'p', { text:'文'.repeat(10000) }, 0, route);
  await ask('contract', 'p', { text:'文'.repeat(10000) }, 0, { ...route, lockEffort:true });
  await ask('contract', 'p', { text:'small' }, 0, route);
  assert.deepEqual(requests.map(x => x.reasoningEffort), ['low','high','high']);
  const calls = readCalls(dir);
  assert.equal(calls[0].effortReason, 'output-budget-risk');
  assert.equal(calls[0].routeEffortReason, 'clarified');
  assert.equal(calls[1].effortSource, 'locked');
  assert.equal(calls[2].effortReason, 'route-choice');
});

test('trial service forwards routed effort into the actual wire request and execution record', async t => {
  const project = dirname(tempFile(t)), bodies = [];
  const client = new OpenAIChatClient({ model:'deepseek-flash', apiKey:'synthetic-test-key', maxRetries:0,
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body), data = JSON.parse(body.messages[1].content);
      bodies.push(body);
      const response = data.draft === undefined ? { designDraft:'记录并查看任务。' } : {
        brief:'按身份处理任务。', decisions:[{ text:'谁可以执行？', options:['成员','管理员'], reason:'权限不同' }],
      };
      return { ok:true, status:200, async text() { return JSON.stringify({ choices:[{
        message:{ content:JSON.stringify(response) }, finish_reason:'stop',
      }], usage:usage(10) }); } };
    } });
  const trial = createKernelTrial(project, { modelClient:client, designReview:true, orchestration:true,
    runtimePolicy:{ routing:{ enablePlanGate:false, enablePreTriage:false } } });
  t.after(() => trial.close());
  const turn = await trial.submit({ requestId:'routed', text:'为多个角色新增模块和审批流程，处理权限与关联。',
    session:trial.view().kernel.session });
  assert.equal(turn.status, 'clarification');
  assert.deepEqual(bodies.map(body => body.reasoning_effort), ['high','high']);
  const root = join(project, 'kernel');
  const run = readdirSync(root).map(name => join(root, name)).find(path => existsSync(join(path, 'usage.jsonl')));
  const calls = readCalls(run);
  assert.deepEqual(calls.map(call => call.effortSource), ['strategy','strategy']);
  assert.ok(calls.every(call => call.routeEffortReason === 'structural' && call.effectiveEffort === 'high'));
  const trace = readKernelRuns(project).find(item => item.requestId === 'routed');
  assert.ok(trace.nodes.some(node => node.executor === 'model' && node.effort === 'high'));
  assert.equal(turn.result.trialWork.calls, 2);
});

test('a verify task preference is not silently replaced by a downstream unlocked hint', async () => {
  const seen = [];
  const execution = turnExecution({ orchestration:{}, ask:async (_stage, _prompt, _data, _retry, options) => {
    seen.push(options);
    return '{}';
  } });
  const verify = execution.ask('verify', { effort:'high' });
  await verify('expectation', 'p', {}, 0, { effort:'low' });
  await verify('expectation', 'p', {}, 0, { effort:'low', lockEffort:true });
  await verify('expectation', 'p', {}, 1, { effort:'low' });
  const render = execution.ask('render', { effort:'low' });
  await render('ui', 'p', {}, 0, { effort:'high' });
  assert.deepEqual(seen.map(options => options.effort), ['high','low','low','high']);
  assert.equal(seen[1].lockEffort, true);
});

test('a high render task survives an unlocked native-page hint without changing style subtasks', async () => {
  const seen = [];
  const execution = turnExecution({ orchestration:{}, ask:async (_stage, _prompt, _data, _retry, options) => {
    seen.push(options);
    return '{}';
  } });
  const render = execution.ask('render', { effort:'high' });
  await render('ui', 'p', {}, 0, { effort:'low' });
  await render('ui', 'p', {}, 0, { effort:'low', lockEffort:true });
  await render('ui', 'p', {}, 0, { effort:'off' });
  await render('ui', 'p', {}, 1, { effort:'low' });
  assert.deepEqual(seen.map(options => options.effort), ['high','low','off','low']);
});

test('task effort overrides are attributable in the actual meter record', async t => {
  const dir = dirname(tempFile(t)), requests = [];
  const meter = createMeter(dir, { model:'deepseek-flash', async chat(_turns, _tools, options) {
    requests.push(options);
    return { content:'{}', finishReason:'stop', usage:usage(10) };
  } });
  const execution = turnExecution({ orchestration:{}, ask:meter.forLevel('task-effort') });
  await execution.ask('render', { effort:'high' })('ui', 'p', {}, 0, { effort:'low' });
  assert.equal(requests[0].reasoningEffort, 'high');
  const [call] = readCalls(dir);
  assert.equal(call.effortSource, 'task');
  assert.equal(call.effortReason, 'task-choice');
  assert.equal(call.overriddenEffort, 'low');
});


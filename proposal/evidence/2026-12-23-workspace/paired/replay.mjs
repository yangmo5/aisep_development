import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual as same } from 'node:util';
import { archive, hash, json, save, shaFile, verifyCopies } from './freeze.mjs';

const base = resolve(process.argv[2]);
const freeze = json(join(base, 'freeze.json'));
assert.equal(freeze.base, base);
const scratch = mkdtempSync(join(base, 'run-'));
console.log(`Scratch ${scratch}`);
const versionNames = ['old', 'candidate'];
const archivePath = path => join(archive, path);
const text = path => readFileSync(archivePath(path), 'utf8');
const snapshot = (step, file) => archivePath(`snapshot-main-${step}/${file}`);
const projectId = 'p_20261223_b010f7';
const project = `project/${projectId}`;
const workingFile = 'kernel/working.sqlite';
const backendFile = 'dsl/requirement-space/trials.sqlite';
const baseline = json(snapshot('baseline', 'conversation.json')).turns;
const projectManifest = json(archivePath('project-manifest.json')).files;
const originalJournal = json(archivePath(`${project}/kernel/conversation.json`));
assert.deepEqual(originalJournal.turns.slice(0, baseline.length), baseline);
assert.equal(originalJournal.authoring, 'rdl');
const bodies = ['01', '02'].map(n => json(archivePath(`round-${n}-request.json`)).payload);
const oldContract = json(snapshot('baseline', 'working-contract.json'));
const pageText = ['baseline', 'threshold', 'emphasis'].map((step, i) =>
  readFileSync(snapshot(step, `${i ? 'preview' : 'working'}-page.html`), 'utf8'));
const thresholdContract = json(snapshot('threshold', 'preview-contract.json'));
const finalContract = json(snapshot('emphasis', 'preview-contract.json'));
const oldPageHash = hash(pageText[0]), firstPageHash = hash(pageText[1]), finalPageHash = hash(pageText[2]);
const runIds = ['98b4220c-2788-40ea-a928-4321f1303964', '291119fc-c869-4ea7-85b2-aad2d272cfa3'];
const raw = runIds.map(id => {
  const root = `native/main/${id}`;
  return text(`${root}/usage.jsonl`).trim().split(/\r?\n/u).map(line => {
    const entry = JSON.parse(line);
    const file = `${root}/${entry.output}`;
    const content = text(file);
    assert.equal(hash(content), shaFile(archivePath(file)));
    return { stage: entry.stage, file, content, finishReason: entry.finish, usage: {
      prompt_tokens: entry.promptTokens, completion_tokens: entry.completionTokens,
      total_tokens: entry.tokens, completion_tokens_details: { reasoning_tokens: entry.reasoningTokens },
    } };
  });
});
const alignedRun = 'native/main/db85017f-f0b7-4cac-aaaf-671f1bd8d3f5';
const archivedExpectationInput = json(archivePath(`${alignedRun}/expectation-input.json`));
const archivedViews = originalJournal.preview;
assert.deepEqual(archivedViews.map(v => [v.requestId, hash(v.spec.html)]),
  bodies.map((body, i) => [body.requestId, hash(pageText[i + 1])]));

// Both versions resolve settings in memory. Strip provider-related environment in this process only.
for (const key of Object.keys(process.env)) {
  if (/^(AISEP|DEEPSEEK|OPENAI|ANTHROPIC|GEMINI|CHROME_PATH)(_|$)/iu.test(key)) delete process.env[key];
}
const bound = new Set();
const originalFetch = globalThis.fetch;
globalThis.fetch = (resource, options) => {
  const url = new URL(typeof resource === 'string' || resource instanceof URL ? resource : resource.url);
  assert.ok(bound.has(url.origin), `Fetch outside isolated server: ${url.origin}`);
  return originalFetch(resource, options);
};

const a = 'colleague-1', b = 'colleague-2', u = 'manager-1', v = 'manager-2';
const expectedIdentities = [a, b, u, v];
const old200 = { _id: 1, reason: '基线｜200 元耗材', amount: 200, status: 'approved' };
const old300 = { _id: 2, reason: '基线｜300 元培训', amount: 300, status: 'pending' };
const old422 = { _id: 3, reason: '基线｜乙的 422 元采购', amount: 422, status: 'pending' };
const newClaims = [300, 500, 501].map((amount, i) => ({ _id: i + 4, reason: `同条件｜新单 ${amount}`, amount,
  status: amount === 501 ? 'pending' : 'approved' }));
const managerRow = (row, owner = a) => ({ ...row, _createdBy: owner });
const success = rows => ({ status: 'ok', rows });
const roleDenied = ruleId => ({ status: 'denied', code: 'ROLE', ruleId });
const ok = id => ({ status: 'ok', id });

function summarize({ status, data }) {
  return { http: status, ...(status !== 200 ? { error: data.error, message: data.message } :
    { turn: data.turn && { status: data.turn.status, requestId: data.turn.requestId, preview: data.turn.result.preview,
      verification: data.turn.result.verification, stage: data.turn.result.stageSummary,
      unimplemented: data.turn.result.unimplemented } }) };
}

function prepare(label, staged) {
  const dataRoot = join(scratch, label), dir = join(dataRoot, 'projects', projectId);
  for (const file of [workingFile, backendFile, 'project.json']) {
    const origin = archivePath(`${project}/${file}`), target = join(dir, file);
    const expected = projectManifest.find(e => e.file === file).sha256;
    assert.equal(shaFile(origin), expected, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(origin, target);
    assert.equal(shaFile(target), expected, file);
  }
  const journal = { authoring: originalJournal.authoring, turns: baseline };
  if (staged) journal.candidate = staged;
  save(join(dir, 'kernel/conversation.json'), journal);
  return { dataRoot, dir, workingSha: shaFile(join(dir, workingFile)) };
}

function fixtureClient() {
  let queued = [], calls = [], pending = false;
  const client = { model: 'deepseek-flash', async chat(turns, _attachments, options) {
    const data = JSON.parse(turns.at(-1).content);
    const stage = Array.isArray(data.sources) ? 'expectation' : data.contract && !data.text ? 'ui' : data.text ? 'contract' : 'unknown';
    const next = queued[0];
    const entry = { stage, modelOptions: options, systemSha256: hash(turns[0].content), dataSha256: hash(turns.at(-1).content),
      dataBytes: Buffer.byteLength(turns.at(-1).content), keys: Object.keys(data).sort(),
      userWords: data.text ?? data.request, previousContractSha256: data.previous?.contract && hash(JSON.stringify(data.previous.contract)),
      previousContractMatchesV1: data.previous?.contract && same(data.previous.contract, oldContract),
      previousContractMatchesThreshold: data.previous?.contract && same(data.previous.contract, thresholdContract),
      uiPreviousSha256: data.previousHtml && hash(data.previousHtml),
      expectationInputMatchesArchive: stage === 'expectation' ? same(data, archivedExpectationInput) : undefined };
    calls.push({ entry, data, instruction: turns[0].content });
    if (!pending || next?.stage !== stage) {
      entry.fixture = 'unavailable for this stage/attempt';
      throw Object.assign(new Error('No extra reply in fixed turn budget'), { code: 'aborted' });
    }
    queued.shift();
    entry.fixture = next.file;
    if (next.stop) throw Object.assign(new Error('Synthetic UI interruption'), { code: 'network' });
    entry.replySha256 = hash(next.content);
    entry.archivedUsage = next.usage;
    return { content: next.content, finishReason: next.finishReason, usage: next.usage };
  } };
  return { client, get calls() { return calls; }, within: async (steps, run) => {
    assert.equal(pending, false);
    queued = steps.slice();
    calls = [];
    pending = true;
    try { return await run(); } finally { pending = false; queued = []; }
  } };
}

async function startLocalApp(arm, prepared, fixtures) {
  const { createApp } = await import(pathToFileURL(join(freeze[arm].root, 'code/agent-v1/server/index.mjs')));
  let app;
  const start = async () => {
    app = createApp({ dataRoot: prepared.dataRoot, engine: 'v2', loadEnv: false, newTrialBackend: 'kernel', kernelAuthoring: 'rdl',
      modelClient: fixtures.client, enableTitleGeneration: false, localWorkspaceConfig: false, harnessConfig: { enabled: false } });
    await app.listen({ host: '127.0.0.1', port: 0 });
    bound.add(app.baseUrl);
  };
  const close = async () => { bound.delete(app.baseUrl); await app.close(); };
  await start();
  const api = async (route, body) => {
    const response = await fetch(`${app.baseUrl}/api/projects/${projectId}/requirement-space/${route}`,
      { signal: AbortSignal.timeout(55000), ...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
    return { status: response.status, data: route.startsWith('kernel-frame?') && response.ok ? await response.text() : await response.json() };
  };
  const view = async () => {
    const response = await api('workbench');
    assert.equal(response.status, 200, JSON.stringify(response.data));
    return response.data.kernel;
  };
  const kernel = async (method, options) => {
    const { session } = await view();
    return api('kernel', { session, method, ...options });
  };
  return { api, view, kernel, close, restart: async () => { await close(); await start(); } };
}

function record(results, name, actual, expected) {
  results.push({ name, passed: same(actual, expected), actual, expected });
}

async function readState(http, checks, hasNew) {
  const expectMine = [old200, old300, ...(hasNew ? newClaims : [])];
  const expectPending = [managerRow(old300), managerRow(old422, b), ...(hasNew ? [managerRow(newClaims[2])] : [])];
  const read = async (actor, id, input) => (await http.kernel('query', { actor, id, input })).data;
  record(checks, '甲的列表：旧 300 待批及新 300/500/501', await read(a, 'myClaims'), success(expectMine));
  record(checks, '乙的列表：只有自己 422', await read(b, 'myClaims'), success([old422]));
  for (const row of expectMine) record(checks, `乙按编号查甲的 ${row._id}`, await read(b, 'myClaims', { _id: row._id }), success([]));
  record(checks, '甲按编号查乙的 422', await read(a, 'myClaims', { _id: old422._id }), success([]));
  record(checks, '甲本人按编号查旧 300', await read(a, 'myClaims', { _id: old300._id }), success([old300]));
  for (const manager of [u, v]) {
    record(checks, `${manager} 只能读待批单`, await read(manager, 'pendingApprovals'), success(expectPending));
    record(checks, `${manager} 无权调用同事列表`, await read(manager, 'myClaims'), roleDenied('myClaims'));
  }
  record(checks, '同事无权调用负责人待办', await read(a, 'pendingApprovals'), roleDenied('pendingApprovals'));
}

async function submitData(http, checks) {
  for (const { _id, amount, reason } of newClaims) {
    const result = await http.kernel('command', { actor: a, id: 'submitClaim', input: { amount, reason } });
    record(checks, `试填 ${amount}`, result.data, ok(_id));
  }
  const before = (await http.kernel('query', { actor: a, id: 'myClaims' })).data;
  const zeroInput = { amount: 0, reason: '同条件｜零额应被拒' };
  const invalid = await http.kernel('command', { actor: a, id: 'submitClaim', input: zeroInput });
  record(checks, '零元走业务拒绝', invalid.data, { status: 'denied', code: 'GUARD', ruleId: 'submitClaim' });
  record(checks, '零元拒绝前后按原身份读回逐值相同', (await http.kernel('query', { actor: a, id: 'myClaims' })).data, before);
}

async function settleOld(http, checks) {
  const click = async (actor, claimId) => (await http.kernel('command', { actor, id: 'approveClaim', input: { claimId } })).data;
  record(checks, '同事不能审批旧 300', await click(a, old300._id), roleDenied('approveClaim'));
  record(checks, '负责人仍能审批旧 300', await click(u, old300._id), ok(old300._id));
  record(checks, '审批后甲读回同一条旧 300', (await http.kernel('query', { actor: a, id: 'myClaims', input: { _id: old300._id } })).data,
    success([{ ...old300, status: 'approved' }]));
  record(checks, '审批后另一负责人看不到已完成旧 300', (await http.kernel('query', { actor: v, id: 'pendingApprovals',
    input: { _id: old300._id } })).data, success([]));
}

const script = html => [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/giu)].map(match => match[1]);
const stripStyle = html => html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, '');
const approvedCss = ['.tag.ok{background:#e3f5ea;color:#17643c}',
  '.tag.ok{background:#17643c;color:#fff;font-weight:600;border:1px solid #17643c}'];

async function capture(http, prepared) {
  const view = await http.view();
  const frame = await http.api(`kernel-frame?session=${encodeURIComponent(view.session)}`);
  assert.equal(frame.status, 200, JSON.stringify(frame.data).slice(0, 500));
  const journal = json(join(prepared.dir, 'kernel/conversation.json'));
  const recipe = view.preview && (journal.preview?.at(-1) ?? journal.candidate);
  const html = recipe?.spec.html;
  return { view, html, step: { working: view.working, currentRequest: view.current.request,
      preview: view.preview && { number: view.preview.number ?? null, request: view.preview.request,
      parent: view.preview.parentRequestId, stepCount: view.preview.stepCount, verification: view.preview.verification,
      impact: view.preview.actionImpact }, canResumeView: view.canResumeView, viewError: view.viewError,
    pageSha256: html && hash(html), frameContainsEmphasis: frame.data.includes(approvedCss[1]),
    frameContainsThreshold: frame.data.includes('500 元以内'), workingSha256: shaFile(join(prepared.dir, workingFile)) } };
}

function checkPreview(checks, captured, step) {
  const { view, html } = captured;
  const body = bodies[step - 1];
  record(checks, '采用版仍为 V1 且预览另有契约', [view.current.number, Boolean(view.preview && !same(view.current.contract, view.preview.contract))], [1, true]);
  record(checks, '右栏对应本轮请求', view.preview?.request, body.requestId);
  record(checks, '契约逐字段等于归档 500 元稿', view.preview && hash(JSON.stringify(view.preview.contract)),
    hash(JSON.stringify(step === 1 ? thresholdContract : finalContract)));
  record(checks, '制页原件摘要等于同轮归档', html && hash(html), step === 1 ? firstPageHash : finalPageHash);
  record(checks, '实际原型返回新门槛说明', captured.step.frameContainsThreshold, true);
  if (!html) return;
  record(checks, '原来的脚本保持逐字相同', script(html).map(hash), script(pageText[0]).map(hash));
  if (step === 2) {
    record(checks, '实际原型返回已通过的新状态样式', captured.step.frameContainsEmphasis, true);
    record(checks, '第二稿仅替换已通过 CSS', hash(html), hash(pageText[1].replace(...approvedCss)));
    record(checks, '第二稿非 style 标记与第一稿一致', hash(stripStyle(html)), hash(stripStyle(pageText[1])));
  }
}

function logFailures(prepared) {
  const root = join(prepared.dir, 'kernel');
  return readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory()).flatMap(({ name }) =>
    ['ui-failure-1.json', 'expectation-failure-1.json', 'preservation-failure.json'].filter(file => existsSync(join(root, name, file)))
      .map(file => ({ relative: `${name}/${file}`, ...json(join(root, name, file)) })));
}

async function conversation(arm, mode) {
  const prepared = prepare(`${arm}-${mode}`);
  const fixtures = fixtureClient();
  const http = await startLocalApp(arm, prepared, fixtures);
  const result = { checks: {}, turns: [] };
  const check = phase => result.checks[phase] ??= [];
  const prompts = [];
  try {
    const view = await http.view();
    assert.deepEqual(view.actors.map(actor => actor.id), expectedIdentities);
    assert.deepEqual(view.working, bodies[0].working);
    await readState(http, check('V1'), false);
    for (const [index, body] of bodies.entries()) {
      const steps = raw[index].slice();
      if (mode === 'whole-html') steps[steps.length - 1] = { ...steps.at(-1), file: `snapshot-main-${index ? 'emphasis' : 'threshold'}/preview-page.html`,
        content: pageText[index + 1] };
      if (mode === 'interruption' && index === 1) steps[1] = { stage: 'ui', file: 'synthetic transport interruption', stop: true };
      const { response, elapsedMs } = await fixtures.within(steps, async () => {
        const start = performance.now();
        const response = await http.api('conversation', body);
        return { response, elapsedMs: Math.round(performance.now() - start) };
      });
      const observed = await capture(http, prepared);
      const calls = fixtures.calls.map(call => call.entry);
      prompts.push(fixtures.calls);
      result.turns.push({ body, result: summarize(response), elapsedMs, calls, state: observed.step });
      record(check(index ? 'after-second' : 'after-first'), '采用版 SQLite 字节保持', observed.step.workingSha256, prepared.workingSha);
      if (observed.view.preview?.request === body.requestId) {
        checkPreview(check(index ? 'after-second' : 'after-first'), observed, index + 1);
        if (!index) await submitData(http, check('trial-writes'));
        await readState(http, check(index ? 'after-second' : 'after-first'), true);
      } else if (index && observed.view.preview?.request === bodies[0].requestId) {
        const checks = check('failure-retention');
        record(checks, '第二轮失败后第一稿仍在', observed.step.pageSha256, firstPageHash);
        await readState(http, checks, true);
        if (mode === 'interruption') {
          await http.restart();
          const restarted = await capture(http, prepared);
          result.afterRestart = restarted.step;
          record(checks, '刷新服务后仍是第一稿', restarted.step.pageSha256, firstPageHash);
          record(checks, '同一输入可以从制页续画', [restarted.view.canResumeView, restarted.view.viewError?.code,
            restarted.view.resumeInput?.text], [true, 'VIEW_INTERRUPTED', bodies[1].text]);
          await readState(http, check('restart-after-failure'), true);
          const resume = await fixtures.within([raw[1][1]], () => http.api('conversation', { ...body, resumeView: true }));
          const resumed = await capture(http, prepared);
          result.resumed = { result: summarize(resume), calls: fixtures.calls.map(call => call.entry), state: resumed.step };
          const resumedChecks = check('resume-after-failure');
          record(resumedChecks, '显式续画只消耗一份制页回复', [resume.status, ...result.resumed.calls.map(call => call.stage)], [200, 'ui']);
          checkPreview(resumedChecks, resumed, 2);
          await readState(http, resumedChecks, true);
        }
      }
    }
    result.attemptFailures = logFailures(prepared).map(({ previousOutput, ...failure }) => ({
      ...failure, ...(previousOutput !== undefined && { priorReplySha256: hash(previousOutput) }),
    }));
    const viewAfter = await http.view();
    if (viewAfter.preview) {
      const discarded = await http.kernel('discard', { previewRequestId: viewAfter.preview.request });
      record(check('after-discard'), '放弃请求成功', discarded.status, 200);
      record(check('after-discard'), '回到采用 V1 且无预览', [Boolean((await http.view()).preview), (await http.view()).working], [false, bodies[0].working]);
      await readState(http, check('after-discard'), false);
      record(check('after-discard'), '放弃后采用库原字节', shaFile(join(prepared.dir, workingFile)), prepared.workingSha);
    }
  } finally {
    await http.close();
    save(join(prepared.dataRoot, 'prompts.json'), prompts);
    save(join(prepared.dataRoot, 'run.json'), result);
  }
  return { result, prompts };
}

async function sameArtifact(arm) {
  const recipe = { spec: archivedViews[1].spec, requestId: bodies[1].requestId, base: 1, preserveRows: true, presentationOnly: false };
  const prepared = prepare(`${arm}-same-artifact`, recipe);
  const fixtures = fixtureClient();
  const http = await startLocalApp(arm, prepared, fixtures);
  const checks = [];
  try {
    await readState(http, checks, false);
    const opened = await http.kernel('preview');
    assert.equal(opened.status, 200, JSON.stringify(opened.data).slice(0, 800));
    const captured = await capture(http, prepared);
    checkPreview(checks, captured, 2);
    await submitData(http, checks);
    await readState(http, checks, true);
    await settleOld(http, checks);
    record(checks, '业务重放未触发制页或模型', fixtures.calls.length, 0);
    record(checks, '同一成品的试用无采用写入', shaFile(join(prepared.dir, workingFile)), prepared.workingSha);
    return { state: captured.step, workingSha: prepared.workingSha, checks };
  } finally { await http.close(); }
}

function compareInputs(left, right) {
  return left.map((calls, index) => calls.map(({ entry, data, instruction }) => {
    const peer = right[index].find(call => call.entry.stage === entry.stage && call.entry.replySha256 === entry.replySha256);
    if (!peer) return { stage: entry.stage, commonReply: false };
    const differingDataKeys = [...new Set([...Object.keys(data), ...Object.keys(peer.data)])]
      .filter(key => !same(data[key], peer.data[key])).sort();
    return { stage: entry.stage, commonReply: true, systemIdentical: instruction === peer.instruction,
      contentsIdentical: entry.dataSha256 === peer.entry.dataSha256, differingDataKeys,
      optionsIdentical: same(entry.modelOptions, peer.entry.modelOptions) };
  }));
}

const result = { node: process.version, scratch, started: new Date().toISOString(), project: projectId,
  source: Object.fromEntries(versionNames.map(arm => {
    const { head, keyFiles, digest, runtimeDependencies } = freeze[arm];
    return [arm, { head, keyFiles, digest, runtimeDependencies }];
  })), oldManifest: freeze.oldManifest,
  inputs: { workingSha256: projectManifest.find(e => e.file === workingFile).sha256, v1PageSha256: oldPageHash,
    r1PageSha256: firstPageHash, r2PageSha256: finalPageHash, bodies, expectedIdentities,
    raw: raw.map(list => list.map(({ stage, file, content, usage }) => ({ stage, file, sha256: hash(content), usage }))) },
  runs: {} };
try {
  const selected = process.argv[3] ?? 'all';
  for (const mode of ['verbatim', 'whole-html', 'interruption']) {
    if (!['all', mode].includes(selected)) continue;
    const old = mode === 'interruption' ? undefined : await conversation('old', mode);
    const candidate = await conversation('candidate', mode);
    result.runs[mode] = { ...(old && { old: old.result, inputDiff: compareInputs(old.prompts, candidate.prompts) }), candidate: candidate.result };
  }
  if (['all', 'same-artifact'].includes(selected)) {
    result.runs['same-artifact'] = {};
    for (const arm of versionNames) result.runs['same-artifact'][arm] = await sameArtifact(arm);
  }
} finally {
  result.ended = new Date().toISOString();
  assert.equal(bound.size, 0);
  result.copies = verifyCopies(freeze);
  const name = join(scratch, 'result.json');
  save(name, result);
  console.log(`Result ${name}`);
}

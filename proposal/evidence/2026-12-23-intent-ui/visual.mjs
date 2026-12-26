import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { loadEnvFile, resolveModelConfig } from '../../../code/agent-v1/server/model.mjs';
import { generateUi } from '../../../code/kernel/gen/pipeline.mjs';
import { createMeter, responseText } from '../../../code/kernel/gen/usage.mjs';
import { openKernel } from '../../../code/kernel/runtime/runtime.mjs';

const here = import.meta.dirname;
export const repo = resolve(here, '../../..');
export const evidence = join(here, 'visual');
const scratch = join(repo, 'tmp', 'intent-ui');
const frozen = join(scratch, 'frozen', 'code', 'kernel', 'gen', 'prompts.mjs');
const guidance = '先看用户高频任务。工作型软件首屏直接办事，避免宣传与解释性文案。集中一个清楚的视觉焦点，以文字层级、对齐和留白组织内容，避免嵌套卡片和装饰渐变。为数字、状态和操作预留稳定空间，选择适配数据的控件，兼顾键盘、空白、出错及完成状态。桌面窄工作区和独立窗口均不遮挡。';
const arms = ['A', 'B', 'C'];
const effort = 'low';
const componentFiles = [
  'proposal/evidence/2026-12-23-intent-ui/visual.mjs',
  'code/kernel/gen/pipeline.mjs',
  'code/kernel/gen/prompts.mjs',
  'code/kernel/gen/view-design.mjs',
  'code/kernel/gen/usage.mjs',
  'code/kernel/ui-check.mjs',
  'code/kernel/ui-display.mjs',
  'code/kernel/client/aisep-base.css',
];

export const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
export const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
export const hash = value => createHash('sha256').update(value).digest('hex');
export const repoPath = path => relative(repo, path).replaceAll('\\', '/');
export const safeId = value => typeof value === 'string' && /^[a-z][a-z0-9-]*$/u.test(value);
export const isWithin = (path, root) => {
  const suffix = relative(root, path);
  return Boolean(suffix) && !isAbsolute(suffix) && !/^\.\.(?:[/\\]|$)/u.test(suffix);
};

export function isolateTemp() {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'visual-browser-'));
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = dir;
  return dir;
}

const fail = code => Object.assign(new Error(code), { code });
const cliError = error => {
  const code = /^[A-Z][A-Z_]+$/u.test(error.code ?? '') ? error.code : error.name;
  const site = String(error.stack ?? '').match(/(?:visual|second)\.mjs:\d+:\d+/u)?.[0] ?? '';
  process.stderr.write(`visual: ${code} ${site}\n`);
  process.exitCode = 1;
};

function archivedCases() {
  const checks = readJson(join(evidence, 'cases.json'));
  return ['food', 'score', 'board'].map(id => {
    const dir = join(here, '..', '2026-12-22-design-review', `studio-${id}`, 'answer');
    const source = join(dir, 'contract.json');
    const designSource = join(dir, 'design.json');
    const labelSource = join(dir, 'labels.json');
    return {
      id, source, contract: readJson(source), check: checks[id], archive: join(dir, 'ui', 'index.html'),
      design: readJson(designSource), designSource,
      ...(existsSync(labelSource) && { labels: readJson(labelSource), labelSource }),
    };
  });
}

function fourthCase(path) {
  const source = realpathSync(resolve(path));
  const inScratch = dirname(source) === realpathSync(scratch) && basename(source).startsWith('visual-');
  assert.ok((inScratch || isWithin(source, realpathSync(evidence))) && /\.json$/iu.test(source), 'Use an experiment JSON file');
  const { contract, check, dryHtml, dryHtmlFile, design, labels } = readJson(source);
  assert.ok(dryHtml === undefined || typeof dryHtml === 'string');
  let archive;
  if (dryHtmlFile !== undefined) {
    assert.ok(dryHtml === undefined && /^[a-z0-9-]+\.html$/iu.test(dryHtmlFile));
    archive = realpathSync(join(dirname(source), dryHtmlFile));
    assert.equal(dirname(archive), dirname(source));
    if (inScratch) assert.ok(basename(archive).startsWith('visual-'));
  }
  return { id: 'fourth', source, contract, check, dryHtml, archive, design, labels };
}

function snapshot(run, item) {
  const { scenarios, ...business } = item.contract;
  const contract = { ...business, scenarios: [] };
  using kernel = openKernel(contract, { externDir: item.externDir });
  assert.ok(item.check?.title && item.check?.actor && item.check?.steps?.length, 'Missing local check');
  const query = contract.queries.find(q => q.id === item.check.query);
  assert.ok(query?.fields.includes('_id') && !query.input?.length, 'A parameterless read with stable row IDs is required');
  const dir = join(run, item.id);
  mkdirSync(dir);
  writeJson(join(dir, 'contract.json'), contract);
  writeJson(join(dir, 'check.json'), item.check);
  return { ...item, contract, business, dir, sourceHash: hash(readFileSync(item.source)) };
}

// Capture the production author's actual UI request before any meter or provider is created.
async function previewInput(item) {
  const stop = Symbol('captured');
  let captured;
  try {
    await generateUi({
      contract: item.contract, design: item.design, labels: item.labels, dir: item.dir, externDir: item.externDir,
      ask(stage, prompt, data, retry) {
        assert.equal(stage, 'ui');
        assert.equal(retry, 0);
        captured = { stage, prompt, data };
        throw stop;
      },
    });
  } catch (error) {
    if (error !== stop) throw error;
  }
  assert.ok(captured, 'Missing production UI request');
  return captured;
}

function requestFor(item, arm, stage, prompt, data, retry) {
  assert.equal(stage, 'ui');
  assert.ok(retry === 0 || retry === 1, 'At most one regular repair');
  assert.deepEqual(data.contract, item.business, 'The author must receive the same contract without scenarios');
  if (item.pinned) {
    // Later production authors omit design.direction when also forwarding direction.business.
    // Keep the original experiment's full design in every arm, after checking both sources.
    const {direction,...other} = item.design;
    assert.ok(isDeepStrictEqual(data.design,item.design) || (direction && isDeepStrictEqual(data.design,other)
      && isDeepStrictEqual(data.direction?.business,direction)));
    assert.ok(prompt === item.pinned.production && isDeepStrictEqual(data.direction,item.pinned.direction));
    data = {...data,design:item.design};
    prompt = item.pinned.instruction;
  }
  assert.deepEqual(data.design, item.design, 'The author must receive the same historical design');
  assert.deepEqual(data.labels, item.labels, 'The author must receive the same labels when present');
  const allowed = ['contract', 'direction', 'design', 'labels', ...(retry ? ['failure', 'previousOutput'] : [])];
  assert.ok(Object.keys(data).every(key => allowed.includes(key)), 'An unexpected author input requires review');
  const request = {
    stage,
    prompt: arm === 'C' ? prompt : item.frozenPrompt + (arm === 'B' ? '\n' + guidance : ''),
    data: {
      contract: data.contract,
      ...(arm === 'C' && data.direction && { direction: data.direction }),
      ...(data.labels && { labels: data.labels }),
      ...(data.design && { design: data.design }),
    },
    retry,
    effort,
  };
  if (retry) Object.assign(request.data, { previousOutput: data.previousOutput, failure: repairReason(data.failure) });
  return request;
}

// Only a generic UI protocol diagnostic goes back to the author. The offline action
// script, sample, expected rows, and screenshots never take this path.
function repairReason(reason) {
  if (reason?.code === 'OUTPUT_TRUNCATED') return {
    code: 'OUTPUT_TRUNCATED',
    reason: '上次输出未完成。缩短输出并保留完整 HTML、必要样式和可用交互。',
  };
  return {
    code: 'UI_INVALID',
    reason: '请修正首稿的 HTML 或界面协议。确认初始化查询、真实记录标记、可执行控件和离线资源约束，返回完整页面。',
  };
}

function configuredModel() {
  const vars = loadEnvFile(join(repo, 'code', '.env'), { ...process.env });
  const { apiKey, baseUrl, model, timeoutMs } = resolveModelConfig(vars);
  if (!apiKey) throw fail('MODEL_NOT_CONFIGURED');
  return { apiKey, baseUrl, model, timeoutMs, deadline: vars.AISEP_V1_MODEL_TIMEOUT_MS };
}

function claimLiveRequest({ model }, request, dir) {
  const claims = join(evidence, 'live-requests');
  mkdirSync(claims, { recursive: true });
  const digest = hash(JSON.stringify([model, request.effort, request.prompt, request.data]));
  try {
    writeJson(join(claims, digest + '.json'), { run: repoPath(dir), attempt: request.retry + 1 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw fail('DUPLICATE_REQUEST');
  }
}

async function execute(item, arm, planned, dir, liveConfig, round) {
  const dry = !liveConfig;
  if (dry && !item.archive && item.dryHtml === undefined) return { status: 'no-offline-html', calls: 0 };
  const html = dry ? item.dryHtml ?? readFileSync(item.archive, 'utf8') : undefined;
  let simulatedAttempts = 0;
  const meter = createMeter(dir, dry ? {
    model: 'archived-html',
    async chat(messages, tools, options) {
      assert.deepEqual(tools, []);
      assert.equal(options.reasoningEffort, effort);
      assert.deepEqual(JSON.parse(messages[1].content).contract, item.business);
      const clipped = item.id === 'food' && arm === 'B' && simulatedAttempts++ === 0;
      return {
        content: clipped ? html.slice(0, 100) : html, finishReason: clipped ? 'length' : 'stop',
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      };
    },
  } : undefined);
  const metered = meter.forLevel(`${item.id}.${arm}`);
  let revision = 0;
  let modelConfigConsistent;
  const reused = [];
  let result;
  try {
    const page = await generateUi({
      contract: item.contract, design: item.design, labels: item.labels, dir, externDir: item.externDir,
      async ask(stage, prompt, data, retry) {
        assert.equal(retry, revision++);
        const request = requestFor(item, arm, stage, prompt, data, retry);
        if (!retry) assert.deepEqual(request, planned);
        else writeJson(join(dir, 'request-2.json'), request);
        if (!dry) {
          modelConfigConsistent = isDeepStrictEqual(configuredModel(), liveConfig);
          if (!modelConfigConsistent) throw fail('MODEL_CONFIG_CHANGED');
          const prior = round?.admit({ id: item.id, arm, request, dir, model: liveConfig.model });
          if (prior) {
            writeJson(join(dir, `reuse-${retry + 1}.json`), prior.record);
            reused.push(prior.record);
            return responseText({ content: prior.content, finishReason: prior.record.finish });
          }
          claimLiveRequest(liveConfig, request, dir);
        }
        return metered(stage, request.prompt, request.data, retry, { effort });
      },
    });
    result = {
      status: 'generated', attempts: page.attempts, uiFile: 'ui/index.html',
      htmlHash: hash(readFileSync(page.uiFile)), visualReview: arm === 'C' ? page.visualReview : undefined,
    };
  } catch (error) {
    result = { status: 'failed', code: /^[A-Z_]+$/u.test(error.code ?? '') ? error.code : error.name };
  }
  const usage = meter.summary();
  const ledger = readFileSync(join(dir, 'usage.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  assert.ok(ledger.filter(row => row.event === 'call').every(row => row.reasoningEffort === effort));
  return { ...result, calls: usage.calls, usage, modelConfigConsistent, ...(reused.length && { reused }),
    firstDraft: reused.find(row => row.retry === 0)?.output ?? ledger.find(row => row.event === 'call' && !row.retry)?.output ?? null };
}

function verifyPreflight(path, manifest, matrix) {
  const dryRun = realpathSync(resolve(path));
  if (dirname(dryRun) !== realpathSync(evidence) || !basename(dryRun).startsWith('dry-')) {
    throw fail('INVALID_PREFLIGHT');
  }
  const dryManifest = readJson(join(dryRun, 'manifest.json'));
  const drySummary = readJson(join(dryRun, 'summary.json'));
  if (dryManifest.mode !== 'dry-run' || !drySummary.complete || drySummary.actualCalls !== 0 ||
      !isDeepStrictEqual(dryManifest.sources, manifest.sources) ||
      !isDeepStrictEqual(dryManifest.cases.map(item => item.id), manifest.cases.map(item => item.id)) ||
      !isDeepStrictEqual(dryManifest.arms, manifest.arms)) throw fail('PREFLIGHT_CHANGED');
  for (const { item, arm, request } of matrix) {
    const prior = readJson(join(dryRun, item.id, arm, 'request-1.json'));
    if (!isDeepStrictEqual(prior, request)) throw fail('PREFLIGHT_CHANGED');
  }
  return repoPath(dryRun);
}

async function main() {
  const [mode = '--dry-run', ...args] = process.argv.slice(2);
  const live = mode === '--live';
  const { values: { fourth, preflight, round2 } } = parseArgs({
    args, options: { fourth: { type: 'string' }, preflight: { type: 'string' }, round2: { type: 'boolean' } },
  });
  if (!['--dry-run', '--live'].includes(mode) || preflight && !live) throw fail('INVALID_ARGUMENTS');
  const temp = isolateTemp();
  if (round2) {
    if (fourth || live && !preflight) throw fail('INVALID_ARGUMENTS');
    const { runSecond } = await import('./visual/second.mjs');
    return runSecond({ live, temp, preflight, archivedCases, snapshot, previewInput, requestFor, configuredModel,
      execute, componentFiles, frozen, arms, guidance, effort });
  }
  const cases = fourth ? [fourthCase(fourth)] : archivedCases();
  const run = mkdtempSync(join(evidence, live ? 'live-' : 'dry-'));
  process.stdout.write(repoPath(run) + '\n');
  const old = await import(pathToFileURL(frozen).href);
  const matrix = [];
  const casesInfo = [];
  for (const original of cases) {
    const item = snapshot(run, original);
    item.frozenPrompt = old.uiPrompt + '\n' + old.viewBindings(item.contract);
    const initial = await previewInput(item);
    const requests = arms.map(arm => requestFor(item, arm, initial.stage, initial.prompt, initial.data, 0));
    const [a, b, c] = requests;
    assert.deepEqual(a.data, b.data);
    const { direction, ...cCommon } = c.data;
    assert.deepEqual(a.data, cCommon);
    assert.equal(b.prompt, a.prompt + '\n' + guidance);
    const productionReady = Boolean(direction?.checks?.length && Array.isArray(direction?.practices) &&
      c.prompt !== a.prompt && c.prompt !== b.prompt);
    casesInfo.push({
      id: item.id, source: repoPath(item.source), sourceHash: item.sourceHash,
      ...(item.designSource && { design: repoPath(item.designSource), designHash: hash(readFileSync(item.designSource)) }),
      ...(item.labelSource && { labels: repoPath(item.labelSource), labelsHash: hash(readFileSync(item.labelSource)) }),
      ...(!live && item.archive && { archive: repoPath(item.archive), archiveHash: hash(readFileSync(item.archive)) }),
      contractHash: hash(readFileSync(join(item.dir, 'contract.json'))),
      checkHash: hash(readFileSync(join(item.dir, 'check.json'))), productionReady,
    });
    for (const [index, arm] of arms.entries()) {
      const dir = join(item.dir, arm);
      mkdirSync(dir);
      const request = requests[index];
      writeJson(join(dir, 'request-1.json'), request);
      matrix.push({ item, arm, request, dir });
    }
  }
  const manifest = {
    mode: live ? 'live' : 'dry-run', effort, callsPerCell: 2,
    dryInjectedTruncation: !live && !fourth ? 'food/B' : null,
    cases: casesInfo, arms, sources: Object.fromEntries([...componentFiles, repoPath(frozen)]
      .map(path => [path, hash(readFileSync(join(repo, path)))])),
  };
  if (live && casesInfo.some(item => !item.productionReady)) throw fail('PRODUCTION_DIRECTION_NOT_READY');
  if (preflight) manifest.preflight = verifyPreflight(preflight, manifest, matrix);
  writeJson(join(run, 'manifest.json'), manifest);
  const config = live ? configuredModel() : undefined;
  const cells = [];
  for (const { item, arm, request, dir } of matrix) {
    const result = await execute(item, arm, request, dir, config);
    writeJson(join(dir, 'result.json'), result);
    cells.push({ case: item.id, arm, status: result.status, code: result.code, calls: result.calls });
  }
  const calls = cells.reduce((total, cell) => total + cell.calls, 0);
  const complete = cells.every(cell => cell.status !== 'failed');
  writeJson(join(run, 'summary.json'), { complete, actualCalls: live ? calls : 0, simulatedCalls: live ? 0 : calls, cells });
  process.stdout.write(`${cells.filter(cell => cell.status === 'generated').length}/${cells.length} HTML · ${live ? calls : 0} actual model calls\n`);
  if (!complete) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(cliError);
}

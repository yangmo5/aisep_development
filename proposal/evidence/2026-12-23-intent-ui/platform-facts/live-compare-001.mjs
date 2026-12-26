import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = resolve(import.meta.dirname, '../../../..');
const evidence = import.meta.dirname;
const run = join(evidence, 'live-compare-001');
const frozenRuntime = join(repo, 'tmp/intent-ui/candidate/proposal/evidence/2026-12-23-intent-ui/candidate-runtime.mjs');
const profile = Object.freeze({ model: 'deepseek-flash', effort: 'high', maxTokens: 32768, maxCalls: 4, maxKnownTokens: 90000 });
const sha256 = value => createHash('sha256').update(value).digest('hex');
const read = file => readFileSync(join(repo, file), 'utf8');
const readJson = file => JSON.parse(read(file));
const writeJson = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });

const cases = [
  {
    id: 'poll-slots',
    text: readJson('proposal/evidence/2026-12-23-intent-ui/studio/poll-slots/requests/50273aa7-7fa3-4fd8-b2d3-f795cf419aa7/turn.json').result.productDraft
      ? readJson('proposal/evidence/2026-12-23-intent-ui/studio/poll-slots/requests/50273aa7-7fa3-4fd8-b2d3-f795cf419aa7/turn.json').result.understanding.facts[0]
      : '我想给社团做个选时间的小工具，每个人可以勾好几个空档，一眼看出哪个时间最多人能来。',
    draft: read('proposal/evidence/2026-12-23-intent-ui/studio/poll-slots/requests/50273aa7-7fa3-4fd8-b2d3-f795cf419aa7/model/ea8fa2ad-585a-466a-9b5c-efc90b0485fb/raw/01.txt'),
    baseline: readJson('proposal/evidence/2026-12-23-intent-ui/studio/poll-slots/requests/50273aa7-7fa3-4fd8-b2d3-f795cf419aa7/turn.json').result,
  },
  {
    id: 'lab-r3',
    text: '我们有几台共享仪器。实验室的同事自己挑一台、选开始和结束时间预约，用同一台的时间别撞上。',
    draft: read('proposal/evidence/2026-12-23-intent-ui/studio/lab-r3/requests/074de9bd-950b-42ff-b89c-2a363ad44de7/generation/product-draft.md'),
    baseline: readJson('proposal/evidence/2026-12-23-intent-ui/studio/lab-r3/requests/074de9bd-950b-42ff-b89c-2a363ad44de7/turn.json').result,
  },
  {
    id: 'roster-required',
    text: '想给合租室友做个水电费分摊小工具，输入本月账单，大家能看自己要付多少。',
    draft: readJson('proposal/evidence/2026-12-22-design-review/necessary/01/input-1.json').data.draft,
    baseline: readJson('proposal/evidence/2026-12-22-design-review/necessary/01/input-1.json'),
  },
  {
    id: 'bike-log',
    text: 'I need a personal bicycle maintenance log. Record each service date, task and cost in dollars. Show the total of all recorded costs and let me temporarily filter the list by task without changing that total. Only I will use it.',
    draft: read('proposal/evidence/2026-12-23-intent-ui/outcome-review/live/bike-log/product-draft.md'),
    baseline: readJson('proposal/evidence/2026-12-23-intent-ui/outcome-review/live/bike-log/intake.json'),
  },
];

function oldDecisions(value) {
  return value?.decisions ?? value?.intake?.questions ?? value?.result?.decisions ??
    value?.result?.intake?.questions ?? value?.data?.decisions ?? [];
}

function oldBrief(value) {
  return value?.brief ?? value?.result?.brief ?? value?.data?.brief;
}

function flatText(value) {
  return JSON.stringify(value ?? '');
}

async function main() {
  mkdirSync(run);
  const { loadProjectRuntime } = await import(pathToFileURL(frozenRuntime).href);
  const { generateCandidate } = await import(pathToFileURL(join(repo, 'code/kernel/gen/pipeline.mjs')).href);
  const { productReviewContext } = await import(pathToFileURL(join(repo, 'code/agent-v1/server/knowledge/decision-guidance.mjs')).href);
  const { productReviewPrompt } = await import(pathToFileURL(join(repo, 'code/kernel/gen/product-review.mjs')).href);
  const runtime = await loadProjectRuntime(repo, repo, profile.model);

  writeJson(join(run, 'run-started.json'), {
    mode: 'live',
    profile,
    selection: cases.map(item => item.id),
    calls: 0,
    retries: 0,
    productReviewPromptSha256: sha256(productReviewPrompt),
    productionEntry: 'code/kernel/gen/pipeline.mjs:generateCandidate -> reviewProduct -> productReviewPrompt',
    draftReuse: 'archived product-draft only',
    noHiddenRetry: true,
  });

  const rows = [];
  for (const item of cases) {
    const dir = join(run, item.id);
    mkdirSync(dir);
    const meter = runtime.createMeter(dir);
    const call = meter.forLevel(`platform-facts-${item.id}`);
    let reviewInput;
    let reviewInstruction;
    let retrySeen = false;
    async function ask(stage, instruction, data, retry = 0) {
      if (stage === 'productDraft') {
        if (retry !== 0) throw Object.assign(new Error('ARCHIVE_DRAFT_RETRY'), { code: 'ARCHIVE_DRAFT_RETRY' });
        return item.draft;
      }
      if (stage !== 'productReview' || retry !== 0) {
        retrySeen ||= retry !== 0;
        throw Object.assign(new Error('UNEXPECTED_MODEL_STAGE'), { code: 'UNEXPECTED_MODEL_STAGE' });
      }
      reviewInput = structuredClone(data);
      reviewInstruction = instruction;
      return call(stage, instruction, data, retry, { effort: profile.effort });
    }

    let result;
    let error;
    try {
      result = await generateCandidate({
        ask,
        text: item.text,
        dir,
        designReview: true,
        reviewContext: productReviewContext,
      });
    } catch (cause) {
      error = { code: cause.code ?? 'RUN_CASE_ERROR' };
    }

    const summary = meter.summary();
    const reviewFiles = reviewInput ? {
      dataFields: Object.keys(reviewInput),
      dataSha256: sha256(JSON.stringify(reviewInput)),
      instructionSha256: sha256(reviewInstruction),
      textSha256: sha256(item.text),
      draftSha256: sha256(item.draft),
    } : undefined;
    const currentDecisions = result?.decisions ?? [];
    const currentText = flatText({ decisions: currentDecisions, brief: result?.brief });
    const oldText = flatText({ decisions: oldDecisions(item.baseline), brief: oldBrief(item.baseline) });
    const row = {
      id: item.id,
      text: item.text,
      ...(error ? { error } : { decisions: currentDecisions, brief: result?.brief }),
      baseline: { decisions: oldDecisions(item.baseline), brief: oldBrief(item.baseline) },
      comparison: {
        oldQuestionCount: oldDecisions(item.baseline).length,
        newQuestionCount: currentDecisions.length,
        oldContainsNameReconstruction: /姓名|名单中选|自填/u.test(oldText),
        newContainsNameReconstruction: /姓名|名单中选|自填/u.test(currentText),
        oldContainsInstrumentRegistration: /登记.*仪器|录入.*仪器|全员/u.test(oldText),
        newContainsInstrumentRegistration: /登记.*仪器|录入.*仪器|全员/u.test(currentText),
        oldContainsSyntheticBusinessSeed: /已有|预先|现有|提供/u.test(oldText),
        newContainsSyntheticBusinessSeed: /已有|预先|现有|提供/u.test(currentText),
      },
      reviewRequest: reviewFiles,
      meter: summary,
      retrySeen,
    };
    writeJson(join(dir, 'comparison.json'), row);
    rows.push(row);
  }

  const total = rows.reduce((sum, row) => sum + row.meter.knownTokens, 0);
  const calls = rows.reduce((sum, row) => sum + row.meter.calls, 0);
  writeJson(join(run, 'run-finished.json'), {
    mode: 'live',
    profile,
    finishedAt: new Date().toISOString(),
    calls,
    knownTokens: total,
    retries: rows.reduce((sum, row) => sum + row.meter.product.retries + row.meter.binding.retries, 0),
    noDuplicateRequestResends: true,
    noAutomaticRetries: rows.every(row => !row.retrySeen),
    rows: rows.map(({ id, error, comparison, reviewRequest, meter }) => ({ id, ...(error ? { error } : {}), comparison, reviewRequest, meter })),
  });
  console.log(JSON.stringify({ calls, knownTokens: total, rows: rows.map(row => ({ id: row.id, error: row.error, questions: row.comparison.newQuestionCount })) }));
}

main().catch(error => {
  console.error(JSON.stringify({ code: error.code ?? 'RUN_ABORTED' }));
  process.exitCode = 1;
});

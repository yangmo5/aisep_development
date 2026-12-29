import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  selectUiPattern,
  getUiPatternCatalog,
} from '../../server/knowledge/ui-pattern-library.mjs';
import {
  assembleGuidancePack,
} from '../../server/knowledge/guidance-pack.mjs';
import { provesCommitment, recognizedCommitment } from '../../server/knowledge/decision-commitments.mjs';
import { adviseQuestions, productReviewContext, reviewReady } from '../../server/knowledge/decision-guidance.mjs';
import { requestedOperations, operationClauses } from '../../server/knowledge/operation-topics.mjs';
import { selectPractices } from '../../server/knowledge/practices.mjs';
import {
  deriveFallbackPresentation,
  validatePresentation,
  walkPresentationNode,
} from '../dsl/index.mjs';
import { generateNativePresentation } from '../gen/presentation-gen.mjs';
import { reviewProduct } from '../gen/product-intake.mjs';
import { productReviewPrompt } from '../gen/product-review.mjs';
import { checked, receive } from '../gen/contract-helpers.mjs';
import { generateCandidate } from '../gen/pipeline.mjs';
import { DEFAULT_MAX_RETRIES, OpenAIChatClient } from '../../server/model.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { prototypePage } from '../http.mjs';
import { tempFile } from './database.mjs';

function makeLiveCounterContract({ includeSetupModalCmd = false } = {}) {
  const commands = [
    {
      id: 'addA',
      sources: ['s1'],
      roles: ['operator'],
      input: [],
      guard: true,
      effects: [{ op: 'insert', entity: 'counterSession', set: { sideA: 1, sideB: 0, roundNo: 1, status: 'active' } }],
      modifies: ['counterSession.sideA', 'counterSession.sideB', 'counterSession.roundNo', 'counterSession.status'],
      ensures: [['ge', ['row', 'sideA'], 0]],
    },
    {
      id: 'addB',
      sources: ['s1'],
      roles: ['operator'],
      target: { entity: 'counterSession', by: 'sessionId' },
      input: [{ id: 'sessionId', type: 'ref(counterSession)', required: true }],
      guard: ['eq', ['row', 'status'], 'active'],
      effects: [{ op: 'update', entity: 'counterSession', set: { sideB: ['add', ['row', 'sideB'], 1] } }],
      modifies: ['counterSession.sideB'],
      ensures: [['ge', ['row', 'sideB'], 0]],
    },
    {
      id: 'resetSession',
      sources: ['s1'],
      roles: ['operator'],
      input: [],
      guard: true,
      effects: [{ op: 'insert', entity: 'counterSession', set: { sideA: 0, sideB: 0, roundNo: 2, status: 'active' } }],
      modifies: ['counterSession.sideA', 'counterSession.sideB', 'counterSession.roundNo', 'counterSession.status'],
      ensures: [['eq', ['row', 'sideA'], 0]],
    },
  ];
  if (includeSetupModalCmd) {
    commands.push({
      id: 'configureSession',
      sources: ['s1'],
      roles: ['operator'],
      input: [
        { id: 'labelA', type: 'text', required: true },
        { id: 'labelB', type: 'text', required: true },
      ],
      guard: ['gt', ['len', ['input', 'labelA']], 0],
      effects: [{ op: 'insert', entity: 'counterSession', set: { sideA: 0, sideB: 0, roundNo: 1, status: 'active' } }],
      modifies: ['counterSession.sideA', 'counterSession.sideB', 'counterSession.roundNo', 'counterSession.status'],
      ensures: [['eq', ['row', 'status'], 'active']],
    });
  }
  return {
    version: 'rdl-k/1',
    roles: ['operator'],
    sources: [{ id: 's1', text: 'Live two-side counter console with reset.' }],
    entities: [
      {
        id: 'counterSession',
        fields: [
          { id: 'sideA', type: 'integer', required: true, min: 0 },
          { id: 'sideB', type: 'integer', required: true, min: 0 },
          { id: 'roundNo', type: 'integer', required: true, min: 1 },
          { id: 'status', type: 'enum', values: ['active', 'finished'], required: true, default: 'active' },
        ],
      },
    ],
    queries: [
      {
        id: 'listSessions',
        sources: ['s1'],
        roles: ['operator'],
        entity: 'counterSession',
        where: true,
        fields: ['_id', 'sideA', 'sideB', 'roundNo', 'status'],
      },
    ],
    commands,
    invariants: [],
    scenarios: [],
    gaps: [],
  };
}

function collectConsoleStats(presentation) {
  let topLevelButtons = 0;
  let displayTexts = 0;
  let lastMetrics = 0;
  let liveBadges = 0;
  let modals = 0;
  const visit = (node, nestedHidden = false) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'modal') modals += 1;
    if (node.type === 'button' && !nestedHidden) topLevelButtons += 1;
    if (node.type === 'text' && node.role === 'display' && !nestedHidden) displayTexts += 1;
    if (node.type === 'metric' && node.aggregate === 'last' && !nestedHidden) lastMetrics += 1;
    if (node.type === 'badge' && node.query && node.field && !nestedHidden) liveBadges += 1;
    const inOverlay = nestedHidden || node.type === 'modal' || node.type === 'drawer';
    for (const k of ['children', 'headerActions']) {
      if (Array.isArray(node[k])) node[k].forEach((c) => visit(c, inOverlay));
    }
    if (Array.isArray(node.rowActions)) node.rowActions.forEach((c) => visit(c, true));
    for (const k of ['content', 'item']) if (node[k]) visit(node[k], inOverlay);
    if (Array.isArray(node.items)) node.items.forEach((t) => visit(t?.content, inOverlay));
    if (Array.isArray(node.steps)) node.steps.forEach((s) => visit(s?.content, inOverlay));
  };
  for (const v of presentation?.views || []) visit(v?.root, false);
  return { topLevelButtons, displayTexts, lastMetrics, liveBadges, modals };
}

test('live-interactive-console UI pattern matches scoreboard/counter consoles and never misclassifies todo, personal ledger, or 2-role console', () => {
  const catalog = getUiPatternCatalog();
  assert.equal(catalog.patterns.length, 6);
  const consoleCard = catalog.patterns.find((p) => p.id === 'live-interactive-console');
  assert.ok(consoleCard);
  assert.equal(consoleCard.createPlacement, 'inline-console');
  assert.equal(consoleCard.rowActionPlacement, 'console-buttons');

  // Cold-start text-estimate for S3 scoreboard
  const s3Cold = selectUiPattern({
    text: '帮我做一个乒乓球计分器，两个人打比赛，能实时加分和开新一局。',
  });
  assert.equal(s3Cold.patternId, 'live-interactive-console');
  assert.equal(s3Cold.navigation, 'single');
  assert.equal(s3Cold.accent, 'emerald');
  assert.equal(s3Cold.createPlacement, 'inline-console');
  assert.equal(s3Cold.rowActionPlacement, 'console-buttons');
  assert.equal(s3Cold.metrics.liveConsoleTextCue, true);

  // Contract-based selection even without domain text cue
  const contract = makeLiveCounterContract();
  const contractSel = selectUiPattern({ text: '', contract });
  assert.equal(contractSel.patternId, 'live-interactive-console');
  assert.equal(contractSel.metrics.integerFields, 3);
  assert.equal(contractSel.metrics.zeroExtraInputCommands, 3);

  // Non-misclassification 1: Todo list (0 integer fields) -> single-user-utility
  const todoCold = selectUiPattern({ text: '个人待办清单工具' });
  assert.equal(todoCold.patternId, 'single-user-utility');
  const todoContract = selectUiPattern({
    text: '个人待办清单工具',
    contract: {
      roles: ['owner'],
      entities: [{ id: 'todo', fields: [{ id: 'title', type: 'text' }, { id: 'done', type: 'boolean' }] }],
      commands: [
        { id: 'addTodo', roles: ['owner'], input: [{ id: 'title', type: 'text', required: true }] },
        { id: 'toggleTodo', roles: ['owner'], target: { entity: 'todo', by: 'todoId' }, input: [{ id: 'todoId', type: 'ref(todo)', required: true }] },
      ],
    },
  });
  assert.equal(todoContract.patternId, 'single-user-utility');

  // Non-misclassification 2: Personal ledger & monthly budget -> single-user-utility
  const ledgerText = '给我做一个我自己用的日常记账本，能记每笔收入和支出，顺便能看本月总共花了多少、还剩多少预算。';
  const ledgerCold = selectUiPattern({ text: ledgerText });
  assert.equal(ledgerCold.patternId, 'single-user-utility');
  const ledgerSingleEntity = selectUiPattern({
    text: '个人日常记账与月度预算',
    contract: {
      roles: ['owner'],
      entities: [{
        id: 'ledger',
        fields: [
          { id: 'amount', type: 'integer', required: true },
          { id: 'budgetLimit', type: 'integer', required: true },
          { id: 'kind', type: 'enum', values: ['income', 'expense'] },
        ],
      }],
      commands: [
        { id: 'addEntry', roles: ['owner'], input: [{ id: 'amount', type: 'integer', required: true }, { id: 'kind', type: 'enum', required: true }] },
        { id: 'setBudget', roles: ['owner'], input: [{ id: 'budgetLimit', type: 'integer', required: true }] },
        { id: 'deleteEntry', roles: ['owner'], target: { entity: 'ledger', by: 'entryId' }, input: [{ id: 'entryId', type: 'ref(ledger)', required: true }] },
      ],
    },
  });
  assert.equal(ledgerSingleEntity.patternId, 'single-user-utility');

  // Non-misclassification 3: 2-role stateful-console stays stateful-console
  const twoRoleConsole = selectUiPattern({
    text: '值班调度操作台：操作员和管理员切换工位状态',
    contract: {
      roles: ['operator', 'admin'],
      entities: [{
        id: 'station',
        fields: [
          { id: 'countA', type: 'integer' },
          { id: 'countB', type: 'integer' },
          { id: 'state', type: 'enum', values: ['online', 'offline'] },
        ],
      }],
      commands: [
        { id: 'toggle', roles: ['operator', 'admin'], target: { entity: 'station', by: 'id' }, input: [{ id: 'id', type: 'ref(station)', required: true }] },
        { id: 'reset', roles: ['admin'], input: [] },
      ],
    },
  });
  assert.equal(twoRoleConsole.patternId, 'stateful-console');
});

test('deriveFallbackPresentation builds valid inline-console with display readouts, metric(last), top-level buttons, zero modals for zero-input cmds, and CSP HTML', () => {
  const contract = makeLiveCounterContract();
  const labels = {
    entities: { counterSession: '实时操作台' },
    fields: {
      'counterSession.sideA': 'A 方',
      'counterSession.sideB': 'B 方',
      'counterSession.roundNo': '轮次',
      'counterSession.status': '状态',
    },
    commands: { addA: 'A 方 +1', addB: 'B 方 +1', resetSession: '开新一轮' },
    values: { active: '进行中', finished: '已结束' },
  };
  const uiHints = {
    navigationHint: 'single',
    themePreset: 'clean-saas',
    accent: 'emerald',
    density: 'comfortable',
    radius: 'medium',
    createPlacement: 'inline-console',
    rowActionPlacement: 'console-buttons',
    lockShell: true,
  };

  const presentation = deriveFallbackPresentation(contract, labels, { title: '实时操作台' }, uiHints);
  const check = validatePresentation(contract, presentation);
  assert.equal(check.ok, true, JSON.stringify(check.errors));
  assert.equal(presentation.navigation, 'single');
  assert.equal(presentation.theme.accent, 'emerald');

  const stats = collectConsoleStats(presentation);
  assert.ok(stats.displayTexts >= 2, `Expected >=2 display text nodes, got ${stats.displayTexts}`);
  assert.ok(stats.lastMetrics >= 2, `Expected >=2 last metrics, got ${stats.lastMetrics}`);
  assert.ok(stats.liveBadges >= 1, `Expected >=1 live badge, got ${stats.liveBadges}`);
  assert.ok(stats.topLevelButtons >= 3, `Expected >=3 top-level direct buttons, got ${stats.topLevelButtons}`);
  assert.equal(stats.modals, 0, 'Zero-input commands must not be wrapped in modal triggers');

  // Verify every direct console button has size: 'lg'
  const directBtns = [];
  walkPresentationNode(presentation.views[0].root, (n, _p, slot) => {
    if (n.type === 'button' && slot !== 'rowActions') directBtns.push(n);
  });
  assert.equal(directBtns.length, 3);
  assert.ok(directBtns.every((b) => b.size === 'lg'));

  // Extra required-input command goes into modal headerAction while zero-input commands stay direct
  const contractWithSetup = makeLiveCounterContract({ includeSetupModalCmd: true });
  const pWithSetup = deriveFallbackPresentation(contractWithSetup, labels, { title: '实时操作台' }, uiHints);
  assert.equal(validatePresentation(contractWithSetup, pWithSetup).ok, true);
  const setupStats = collectConsoleStats(pWithSetup);
  assert.equal(setupStats.topLevelButtons, 3);
  assert.equal(setupStats.modals, 1);

  // beta_P catches unprojected fields on query-backed text and badge nodes
  const badPresentation = structuredClone(presentation);
  badPresentation.views[0].root.children.push(
    { id: 'bad_txt', type: 'text', role: 'display', query: 'listSessions', field: 'secretUnprojected' },
    { id: 'bad_bdg', type: 'badge', query: 'listSessions', field: 'missingStatus' },
  );
  const badCheck = validatePresentation(contract, badPresentation);
  assert.equal(badCheck.ok, false);
  const unproj = badCheck.errors.filter((e) => e.code === 'UNPROJECTED_FIELD');
  assert.equal(unproj.length, 2);

  // CSP-safe HTML rendering
  const html = renderPresentationHtml({ contract, presentation, labels });
  const [framed, mime, csp] = prototypePage(html);
  assert.equal(mime, 'text/html; charset=utf-8');
  assert.match(csp, /script-src 'sha256-/u);
  assert.match(csp, /style-src 'sha256-/u);
  assert.ok(framed.includes('dsl-text-display'));
  assert.ok(framed.includes("node.aggregate === 'last'"));
  assert.ok(framed.includes('capCmd?.ids'));
});

test('generateNativePresentation inline-console guard falls back to basePresentation when LLM degrades to modal-only CRUD', async () => {
  const contract = makeLiveCounterContract();
  const labels = {
    entities: { counterSession: '实时操作台' },
    commands: { addA: 'A 方 +1', addB: 'B 方 +1', resetSession: '开新一轮' },
  };
  const pack = assembleGuidancePack({
    text: '帮我做一个乒乓球计分器，两个人打比赛，能实时加分和开新一局。',
    spec: { number: 1, contract },
  });
  assert.equal(pack.slices.uiHints.patternId, 'live-interactive-console');
  assert.equal(pack.slices.uiHints.createPlacement, 'inline-console');

  // 1. Mock LLM returning a degraded modal-only CRUD table
  const degradedCrud = {
    version: 'aisep-p/1',
    brandTitle: 'CRUD Table',
    navigation: 'single',
    theme: { preset: 'clean-saas', accent: 'emerald', density: 'comfortable', radius: 'medium' },
    views: [
      {
        id: 'view_counterSession',
        title: '记录列表',
        roles: ['operator'],
        root: {
          id: 'root_crud',
          type: 'stack',
          dir: 'v',
          gap: 'md',
          children: [
            {
              id: 'm_total',
              type: 'metric',
              label: '总数',
              query: 'listSessions',
              aggregate: 'count',
            },
            {
              id: 'card_tbl',
              type: 'card',
              title: '历史表',
              headerActions: [
                {
                  id: 'modal_addA',
                  type: 'modal',
                  title: '新增',
                  triggerLabel: '新增',
                  content: { id: 'form_addA', type: 'form', command: 'addA', fields: [] },
                },
              ],
              children: [
                {
                  id: 'tbl_sessions',
                  type: 'table',
                  query: 'listSessions',
                  columns: [
                    { field: '_id', label: '#' },
                    { field: 'sideA', label: 'A' },
                    { field: 'sideB', label: 'B' },
                  ],
                  rowActions: [
                    { id: 'row_addB', type: 'button', label: 'B+1', command: 'addB', size: 'sm' },
                  ],
                },
              ],
            },
          ],
        },
      },
    ],
  };

  const seenFailures = [];
  const resFallback = await generateNativePresentation({
    ask: async (_stage, _guide, payload) => {
      if (payload.failure) seenFailures.push(payload.failure);
      return JSON.stringify(degradedCrud);
    },
    contract,
    labels,
    guidancePack: pack,
  });

  assert.equal(resFallback.attempts, 2, 'Guard should reject degraded CRUD and retry once');
  assert.equal(seenFailures.length, 1);
  assert.equal(seenFailures[0][0].code, 'CONSOLE_STRUCTURE_DEGRADED');
  assert.equal(resFallback.mode, 'fallback');
  assert.equal(validatePresentation(contract, resFallback.presentation).ok, true);
  const fbStats = collectConsoleStats(resFallback.presentation);
  assert.ok(fbStats.topLevelButtons >= 2);
  assert.ok(fbStats.displayTexts >= 1);
  assert.ok(fbStats.lastMetrics >= 2);

  // 2. Mock LLM preserving inline-console structure succeeds on attempt 1
  const validConsole = deriveFallbackPresentation(contract, labels, { title: '精修操作台' }, pack.slices.uiHints);
  const resNative = await generateNativePresentation({
    ask: async () => JSON.stringify(validConsole),
    contract,
    labels,
    guidancePack: pack,
  });
  assert.equal(resNative.attempts, 1);
  assert.equal(resNative.mode, 'native');
  assert.equal(resNative.title, '精修操作台');
});

test('provesCommitment & recognizedCommitment accept all 14 real S3 phrasings (baseline + Phase 3 R2-R10) and strictly reject invalid/conflicting variants', async () => {
  const s3Prompt = '帮我做一个乒乓球计分器，两个人打比赛，能实时加分和开新一局。';
  const validPairs = [
    // Baseline 5 variants
    [
      '单局如何判定胜出并结束？',
      '先到11分且领先2分者胜出，10:10后需领先2分；胜出后锁定比分，直到开新一局',
    ],
    [
      '当前局达到什么条件算自动结束？',
      '先得11分且领先2分者赢下本局；10平后需领先2分，赢下后锁定本局比分，点“开新一局”才进入下一局。',
    ],
    [
      '每局计分器的胜局规则怎么定？',
      '按乒乓球单局规则：先到11分且领先2分（10平后需领先2分）时自动判定本局结束并锁定比分，直到开新一局',
    ],
    [
      '单局判定方式怎么处理？',
      '采用标准乒乓球规则：先得11分且领先2分者胜，10平后需领先2分；结束后锁定该局比分，开新局再继续',
    ],
    [
      '本局怎么结束？',
      '按标准规则：先到11分赢，10平后须领先2分；本局结束后锁定比分，直到重新开局。',
    ],
    // Phase 3 real N=10 R2-R10 phrasings
    [
      '打到什么程度算这一局结束（系统要不要自动判一局结束，并锁定比分）？',
      '采用标准乒乓球规则：先到11分且领先2分者胜；10平后需领先2分；一局结束即锁定比分，只能通过开新一局继续',
    ],
    [
      '单局比分达到结束条件时，计分器怎么处理？',
      '达到11分且领先2分（10平后需领先2分）自动判定该局结束并锁定比分，之后只能执行“开新一局”',
    ],
    [
      '一局怎样判定结束，结束后还能否继续加分？',
      '采用标准单局：先到11分且领先2分获胜，10平后需领先2分；结束后锁定本局比分，只能开新一局',
    ],
    [
      '一方达到赢局条件时，这一局如何结束和记分？',
      '标准规则：先到11分且领先2分赢下该局，10平后需领先2分；赢局后锁定比分，直到开新一局',
    ],
    [
      '一局怎样结束并判定这一局的结果？',
      '按标准规则：先到 11 分且领先 2 分赢下这一局，10 平后需领先 2 分；一局结束后该局比分锁定，点“开新一局”才能继续打',
    ],
    [
      '一局比赛在什么情况下结束，结束后还能不能继续加分？',
      '按标准乒乓球规则：先到11分且领先2分赢得该局；10平后需领先2分；结束后锁定比分，直到点“开新一局”。',
    ],
    [
      '一局达到可能胜分条件时，采用标准单局规则自动判定并锁定比分，还是只显示比分、由计分操作者随时加分并手动开新一局？',
      '标准单局规则：先到 11 分且领先 2 分者胜；10 平后需领先 2 分；达到胜分条件后显示该局结束并锁定比分，直到开新一局。',
    ],
    [
      '每局如何判定结束并锁定比分？',
      '采用标准乒乓规则：先到 11 分且领先 2 分获胜（10 平后需领先 2 分）；一局结束后锁定该局比分，直到点“开新一局”。',
    ],
    [
      '一局如何结束？',
      '按标准11分制：先到11分且领先2分者胜；10平后需领先2分；该局结束后锁定比分、不再接受加分，直到开新一局清零。',
    ],
  ];

  for (const [question, option] of validPairs) {
    assert.equal(
      provesCommitment('game-winning-score', s3Prompt, question, option),
      true,
      `Expected provesCommitment=true for Q="${question}" O="${option}"`,
    );
    assert.equal(
      recognizedCommitment('game-winning-score', option),
      true,
      `Expected recognizedCommitment=true for O="${option}"`,
    );
  }

  // Verify locking phrasings like 不再变化 / 不能继续加分 are also accepted
  for (const lockPhrase of ['不再接受加分', '不再变化', '不能继续加分']) {
    const opt = `按标准规则：先到11分且领先2分者胜，10平后需领先2分；结束后锁定比分、${lockPhrase}，直到开新一局。`;
    assert.equal(provesCommitment('game-winning-score', s3Prompt, '一局如何结束？', opt), true, lockPhrase);
  }

  // Verify adviseQuestions pins all R2-R10 as 'practice' while keeping R6 Q2 (history retention) as 'ai'
  const r6Cards = [
    {
      id: 'q0',
      text: validPairs[9][0],
      options: [{ id: 'o0', text: validPairs[9][1] }, { id: 'o1', text: '不判胜负，自由加分' }],
      recommendation: { kind: 'ai', optionId: 'o0', reason: '标准赛制结果明确。' },
    },
    {
      id: 'q1',
      text: '开新一局后，上一局的比分怎么处理？',
      options: [{ id: 'o0', text: '保留每一局比分，开新局只把当前局归零，可回看历史各局' }, { id: 'o1', text: '直接覆盖清零，不保留历史' }],
      recommendation: { kind: 'ai', optionId: 'o0', reason: '便于回看每局比分。' },
    },
  ];
  const advised = await adviseQuestions(r6Cards, [], s3Prompt, () => assert.fail('brief path is local'), '双人乒乓球计分');
  assert.equal(advised[0].recommendation.kind, 'practice');
  assert.equal(advised[0].recommendation.basis, 'game-winning-score');
  assert.equal(advised[1].recommendation.kind, 'ai');

  // Negative rejections: missing deuce, wrong numbers (15/21/5), cap, sudden death, carry-over, best-of-5, unauthorized extra rules, source conflicts
  const invalidOptions = [
    ['missing deuce', '先到11分即赢下本局，结束后锁定比分。'],
    ['wrong target 21', '先到21分且领先2分者胜，20平后需领先2分。'],
    ['wrong target 15', '先到15分算赢，14平后领先2分。'],
    ['score cap', '先到11分且领先2分者胜，10平后需领先2分，15分封顶。'],
    ['sudden death', '先到11分且领先2分，10平后一分定胜负。'],
    ['carry over', '先到11分且领先2分，10平后需领先2分，剩余分带入下一局。'],
    ['best of 5', '五局三胜：先到11分且领先2分者胜，10平后需领先2分。'],
    ['serve rule', '先到11分且领先2分者胜，10平后需领先2分，每2分换发球。'],
    ['timer rule', '先到11分且领先2分者胜，10平后需领先2分，超时倒计时结束。'],
    ['negated margin', '先到11分者胜，10平后无需领先2分。'],
    ['unrelated leaderboard', '先到11分且领先2分者胜，10平后需领先2分，并生成排行榜。'],
    ['too long', `先到11分且领先2分者胜，10平后需领先2分；${'补充说明'.repeat(35)}`],
  ];
  for (const [label, option] of invalidOptions) {
    assert.equal(
      provesCommitment('game-winning-score', s3Prompt, '本局怎么结束？', option),
      false,
      `Expected false for ${label}: ${option}`,
    );
  }
  assert.equal(
    provesCommitment('game-winning-score', '做一个乒乓球计分器，先到11分就结束，不用追2分。', '本局怎么结束？', validPairs[0][1]),
    false,
    'Conflicting user source rule must be rejected',
  );
  // Unrelated sport never gets practice pin
  const badmintonAdvised = await adviseQuestions(
    [r6Cards[0]], [], '做一个羽毛球计分器，两个人打比赛，能实时加分和开新一局。',
    () => assert.fail('brief path is local'), '双人羽毛球计分',
  );
  assert.equal(badmintonAdvised[0].recommendation.kind, 'ai');
});

test('Phase 3.5 Fix B: missingReferences ignores policyChecks when decisions exist, game-scoring-rules requires 1 question, and product-intake appends compact addendum', async t => {
  const s4Prompt = '做一个团队会议室预约工具，大家按日期和时间段订会议室，别把同一间撞期了。';
  const s3Prompt = '帮我做一个乒乓球计分器，两个人打比赛，能实时加分和开新一局。';

  // 1. When decisions.length > 0, reviewReady does NOT re-open for policyChecks (interval-policy)
  const s4Reopen = reviewReady(s4Prompt, {
    brief: '按资源与时间段预约会议室，避免同日撞期。',
    decisions: [{
      text: '预约是否允许全员取消？',
      options: ['仅创建者或管理员可取消', '任何成员均可取消'],
      reason: '避免误取消他人预约。',
    }],
  });
  assert.equal(s4Reopen, undefined, 'policyChecks like interval-policy must not reopen reviewReady when decisions already exist');

  // 2. When decisions.length > 0 but an uncovered uniqueDecisionBasis practice (game-scoring-rules) is missing, reviewReady still catches it
  const s3Reopen = reviewReady(s3Prompt, {
    brief: '双人乒乓球实时计分台。',
    decisions: [{
      text: '开新一局后是否保留历史局分？',
      options: ['保留历史局分', '仅保留当前局'],
      reason: '方便复盘。',
    }],
  });
  assert.ok(s3Reopen?.practices?.some((p) => p.id === 'game-scoring-rules'));

  // 3. productReviewContext for S3 explicitly instructs asking 1 focused scoring-end question (not skipping to 0)
  const s3Ctx = productReviewContext(s3Prompt);
  const s3Guide = s3Ctx.decisionGuidance?.find((g) => g.basis === 'game-winning-score');
  assert.ok(s3Guide);
  assert.match(s3Guide.instruction, /保留1道.*单局如何结束/u);
  assert.match(s3Guide.instruction, /先到11分且领先2分/u);

  // 4. product-intake appends domain-neutral compact-restraint addendum ONLY when templateChecks[0].sourceId === 'compact-intake-restraint'
  const dir = dirname(tempFile(t));
  const seenPrompts = [];
  const ask = async (stage, prompt) => {
    seenPrompts.push({ stage, prompt });
    if (stage === 'productDraft') return '主流程草案。\n@ 边界';
    return JSON.stringify({ brief: '简洁理解。', decisions: [], choices: [] });
  };
  await reviewProduct({
    ask,
    dir,
    text: '简洁需求测试。',
    reviewContext: () => ({
      practices: [],
      checks: ['基础检查'],
      templateChecks: [{ sourceId: 'compact-intake-restraint', text: '简洁需求追问收敛：最多0-2题。' }],
    }),
    receive,
    checked,
  });
  const compactReviewPrompt = seenPrompts.find((c) => c.stage === 'productReview').prompt;
  assert.notEqual(compactReviewPrompt, productReviewPrompt);
  assert.match(compactReviewPrompt, /decisions 严格控制在 0 到 2 题/u);
  assert.match(compactReviewPrompt, /disposition="outside" 或 "deferred"/u);

  // Non-compact review keeps productReviewPrompt untouched
  seenPrompts.length = 0;
  await reviewProduct({
    ask,
    dir,
    text: '非简洁需求测试。',
    reviewContext: () => ({
      practices: [],
      checks: ['基础检查'],
      templateChecks: [{ sourceId: 'other-template', text: '普通检查。' }],
    }),
    receive,
    checked,
  });
  assert.equal(seenPrompts.find((c) => c.stage === 'productReview').prompt, productReviewPrompt);
});

test('S4 hits interval-policy + booking-intervals and S1-S6 + Sample 1/2 guidancePacks carry tightened rules within strict budgets', () => {
  const prompts = {
    S1: '我想做一个小团队用的采购入库和领料出库工具，能登记商品库存，入库加库存、出库减库存，库存不够就不让出。',
    S2: '帮我做一个小公司费用报销工具，员工提报销单，主管审批通过后财务打款。',
    S3: '帮我做一个乒乓球计分器，两个人打比赛，能实时加分和开新一局。',
    S4: '做一个团队会议室预约工具，大家按日期和时间段订会议室，别把同一间撞期了。',
    S5: '做一个小研发团队用的 Bug 跟踪工具，测试提 Bug、开发认领修复、测试验证通过才算关闭。',
    S6: '给我做一个我自己用的日常记账本，能记每笔收入和支出，顺便能看本月总共花了多少、还剩多少预算。',
    Sample1: '做一个二手手机双盲质检与仲裁复核系统：收货员登记待检设备，两名质检员分别独立录入检测项、成色分级与质检证据；双方提交前互不可见且禁止同一质检员重复提交；两人结论一致自动通过并锁定终态，存在分歧自动转入待主管复核仲裁状态，由主管给出终裁；终态锁定后禁止修改检测证据，保留完整合规证据与操作审计。',
    Sample2: '构建一套6实体企业采购与库存管控 ERP 平台：包含供应商主档、物料目录、仓库库存台账、部门预算池、采购申请审批单与入库收货单。采购员提交采购申请时须校验部门预算累计不超额并按金额门槛路由审批，审批通过后仓管按单收货入库原子更新可用库存，禁止同一收货单重复过账。',
  };

  // S4 interval-policy & booking-intervals check
  const s4Ops = requestedOperations(prompts.S4);
  assert.equal(s4Ops.get('interval-policy'), true, 'S4 must hit interval-policy');
  assert.ok(operationClauses(prompts.S4).has('enterprise_workflow_app:booking-intervals'));
  assert.ok(selectPractices(prompts.S4).some((p) => p.id === 'interval-policy'));

  const packs = {};
  for (const [id, text] of Object.entries(prompts)) {
    const pack = assembleGuidancePack({ text });
    packs[id] = pack;
    assert.ok(pack.slices.intakeChecks.length <= 4, `${id} intakeChecks count <= 4`);
    assert.ok(pack.slices.intakeChecks.reduce((n, x) => n + x.text.length, 0) <= 500, `${id} intakeChecks chars <= 500`);
    assert.ok(pack.slices.contractRules.length <= 6, `${id} contractRules count <= 6`);
    assert.ok(pack.slices.contractRules.reduce((n, x) => n + x.text.length, 0) <= 900, `${id} contractRules chars <= 900`);
    assert.ok(pack.slices.verificationChecks.length <= 6, `${id} verificationChecks count <= 6`);
    assert.ok(pack.slices.verificationChecks.reduce((n, x) => n + x.text.length, 0) <= 900, `${id} verificationChecks chars <= 900`);
  }

  // S1: inventory_management + stock-retry + compact-single-item rule + intake restraint
  assert.ok(packs.S1.layers.L2.matchedTemplates.some((t) => t.id === 'inventory_management'));
  assert.ok(packs.S1.layers.L2.matchedPractices.some((p) => p.id === 'stock-retry'));
  assert.ok(packs.S1.slices.intakeChecks.some((c) => c.sourceId === 'compact-intake-restraint'));
  const s1Rule = packs.S1.slices.contractRules.find((r) => r.sourceId === 'inventory_management:compact-single-item')?.text ?? '';
  assert.match(s1Rule, /整数初始库存（>=0/u);
  assert.match(s1Rule, /严禁强制单独期初建账步骤或小数精度配置/u);
  assert.match(s1Rule, /stock>=qty/u);
  assert.match(s1Rule, /真实写权限隔离/u);
  assert.ok(!s1Rule.endsWith('…'), 'S1 compact-single-item rule must not be truncated');

  // S2: expense_reimbursement + tightened flat 3-role rule (no boss/guest/outsider/finance_lead/supervisorId/dup-gate) + verification
  assert.ok(packs.S2.layers.L2.matchedTemplates.some((t) => t.id === 'expense_reimbursement'));
  assert.ok(packs.S2.layers.L2.matchedPractices.some((p) => p.id === 'guarded-transitions'));
  assert.ok(packs.S2.slices.intakeChecks.some((c) => c.sourceId === 'compact-intake-restraint'));
  const s2Rule = packs.S2.slices.contractRules.find((r) => r.sourceId === 'expense_reimbursement')?.text ?? '';
  assert.match(s2Rule, /employee\/manager\/finance/u);
  assert.match(s2Rule, /单一报销单实体/u);
  assert.match(s2Rule, /boss\/guest\/outsider\/finance_lead/u);
  assert.match(s2Rule, /supervisorId/u);
  assert.match(s2Rule, /重复确认闸门/u);
  assert.match(s2Rule, /\["eq",\["row","_createdBy"\],\["actor\.id"\]\]/u);
  assert.match(s2Rule, /approved/u);
  assert.match(s2Rule, /paid（不可逆终态/u);
  assert.ok(!s2Rule.endsWith('…'), 'S2 expense_reimbursement rule must not be truncated');

  // S3: live-interactive-console + game-scoring-rules + zero-required-input & any-state reset rule
  assert.equal(packs.S3.slices.uiHints.patternId, 'live-interactive-console');
  assert.equal(packs.S3.slices.uiHints.createPlacement, 'inline-console');
  assert.ok(packs.S3.layers.L2.matchedPractices.some((p) => p.id === 'game-scoring-rules'));
  const s3Rule = packs.S3.slices.contractRules.find((r) => r.sourceId === 'ui-pattern:live-interactive-console')?.text ?? '';
  assert.match(s3Rule, /所有加分与开新局命令均零必填输入/u);
  assert.match(s3Rule, /进行中active或已结束finished/u);
  assert.match(s3Rule, /0:0.*active.*清空胜者/u);
  assert.ok(!s3Rule.endsWith('…'), 'S3 live-interactive-console rule must not be truncated');
  assert.ok(packs.S3.slices.intakeChecks.some((c) => c.sourceId === 'compact-intake-restraint'));

  // S4: interval-policy + booking-intervals + exact AST room equality + ["actor.id"] cancel guard
  assert.ok(packs.S4.layers.L2.matchedPractices.some((p) => p.id === 'interval-policy'));
  assert.ok(packs.S4.layers.L2.matchedClauses.some((c) => c.clauseId === 'enterprise_workflow_app:booking-intervals'));
  const s4Rule = packs.S4.slices.contractRules.find((r) => r.sourceId === 'enterprise_workflow_app:booking-intervals')?.text ?? '';
  assert.match(s4Rule, /无target的insert/u);
  assert.match(s4Rule, /\["eq",\["row","roomId"\],\["input","roomId"\]\]/u);
  assert.match(s4Rule, /status==active/u);
  assert.match(s4Rule, /start<existing\.end && end>existing\.start/u);
  assert.match(s4Rule, /严禁在exists内写\["row","_id"\]致误拦其他房间/u);
  assert.match(s4Rule, /now\(\)/u);
  assert.match(s4Rule, /\["eq",\["row","_createdBy"\],\["actor\.id"\]\]/u);
  assert.match(s4Rule, /取消后不阻塞重约/u);
  assert.ok(!s4Rule.endsWith('…'), 'S4 booking-intervals rule must not be truncated');
  assert.ok(packs.S4.slices.intakeChecks.some((c) => c.sourceId === 'compact-intake-restraint'));

  // S5: ticket_service_desk + 4-stage lifecycle rule & verification
  assert.ok(packs.S5.layers.L2.matchedTemplates.some((t) => t.id === 'ticket_service_desk'));
  const s5Rule = packs.S5.slices.contractRules.find((r) => r.sourceId === 'ticket_service_desk')?.text ?? '';
  assert.match(s5Rule, /open→in_progress→pending_verify→closed/u);
  assert.match(s5Rule, /严禁开发直接关闭/u);
  const s5Verify = packs.S5.slices.verificationChecks.find((v) => v.sourceId === 'ticket_service_desk')?.text ?? '';
  assert.match(s5Verify, /打回至in_progress/u);
  assert.ok(packs.S5.slices.intakeChecks.some((c) => c.sourceId === 'compact-intake-restraint'));

  // S6: personal-ledger + single-user-utility + targetless insert amount>0 + single-param _id delete + KPI rule
  assert.equal(packs.S6.slices.uiHints.patternId, 'single-user-utility');
  assert.ok(packs.S6.layers.L2.matchedClauses.some((c) => c.clauseId === 'financial_reporting:personal-ledger'));
  const s6Rule = packs.S6.slices.contractRules.find((r) => r.sourceId === 'financial_reporting:personal-ledger')?.text ?? '';
  assert.match(s6Rule, /amount>0/u);
  assert.match(s6Rule, /按_id直接删除/u);
  assert.match(s6Rule, /删除命令仅收目标_id一个入参/u);
  assert.match(s6Rule, /target\.where/u);
  assert.match(s6Rule, /KPI/u);
  assert.ok(!s6Rule.endsWith('…'), 'S6 personal-ledger rule must not be truncated');
  assert.ok(packs.S6.slices.intakeChecks.some((c) => c.sourceId === 'compact-intake-restraint'));
});

test('Phase 3.5 Fix D: pipeline.mjs stays < 900 lines and honors configured maxSelfHealRounds in orchestrated standard mode', async t => {
  const pipelineLines = readFileSync(fileURLToPath(new URL('../gen/pipeline.mjs', import.meta.url)), 'utf8').split(/\r?\n/u).length;
  assert.ok(pipelineLines < 900, `pipeline.mjs must stay < 900 lines (got ${pipelineLines})`);

  const validContract = makeLiveCounterContract();
  for (const cmd of validContract.commands) cmd.ensures = [];
  validContract.scenarios = [{
    id: 'smoke',
    sources: ['s1'],
    steps: [
      { actor: { id: 'op1', roles: ['operator'] }, command: 'addA', input: {}, expect: { status: 'ok', id: 1 } },
      { actor: { id: 'op1', roles: ['operator'] }, command: 'addB', input: { sessionId: 1 }, expect: { status: 'ok', id: 1 } },
    ],
  }];

  // 1. With orchestration + maxSelfHealRounds=2 (boost=false), contract gets 2 self-heal retries (3 total attempts) and succeeds on attempt 3
  const dir1 = dirname(tempFile(t));
  let calls1 = 0;
  const res1 = await generateCandidate({
    dir: dir1,
    text: 'Live two-side counter console with reset.',
    maxSelfHealRounds: 2,
    orchestration: { acceptContract() {} },
    ask: async () => {
      calls1 += 1;
      if (calls1 < 3) return JSON.stringify({ contract: { broken: true } });
      return JSON.stringify({ contract: validContract, labels: { entities: { counterSession: '实时台' } } });
    },
  });
  assert.equal(calls1, 3, 'Orchestrated run with maxSelfHealRounds=2 must allow 2 self-heal retries (3 attempts total)');
  assert.equal(res1.report.passed, true);

  // 2. With orchestration + maxSelfHealRounds=1, contract stops after 1 retry (2 attempts total)
  const dir2 = dirname(tempFile(t));
  let calls2 = 0;
  await assert.rejects(
    generateCandidate({
      dir: dir2,
      text: 'Live two-side counter console with reset.',
      maxSelfHealRounds: 1,
      orchestration: { acceptContract() {} },
      ask: async () => {
        calls2 += 1;
        return JSON.stringify({ contract: { broken: true } });
      },
    }),
    { code: 'CONTRACT_INVALID' },
  );
  assert.equal(calls2, 2, 'Orchestrated run with maxSelfHealRounds=1 must stop after 1 retry (2 attempts total)');
});

test('Phase 3.7: reviewProduct enforces hard 2-question cap only when compact-intake-restraint is active', async t => {
  const makeQuestion = (n) => ({
    text: `核心业务问题 ${n}？`,
    options: [`方案 ${n}A`, `方案 ${n}B`],
    reason: `方案 ${n}A 结果更明确。`,
  });

  // 1. compactRestraint=true: rejects 3 questions on attempt 1 with QUESTION_INVALID diagnostic, succeeds on retry with 2 questions
  const dir1 = dirname(tempFile(t));
  let reviewAttempts1 = 0;
  const retryFailures1 = [];
  const res1 = await reviewProduct({
    dir: dir1,
    text: '简洁团队流程测试需求。',
    reviewContext: () => ({
      practices: [],
      checks: ['基础检查'],
      templateChecks: [{ sourceId: 'compact-intake-restraint', text: '简洁需求追问收敛：最多0-2题。' }],
    }),
    receive,
    checked,
    ask: async (stage, _prompt, payload) => {
      if (stage === 'productDraft') return '主流程草案。\n@ 边界1\n@ 边界2\n@ 边界3';
      reviewAttempts1 += 1;
      if (payload?.failure) retryFailures1.push(payload.failure);
      if (reviewAttempts1 === 1) {
        return JSON.stringify({
          brief: '简洁业务理解。',
          decisions: [makeQuestion(1), makeQuestion(2), makeQuestion(3)],
          choices: [],
        });
      }
      return JSON.stringify({
        brief: '简洁业务理解。',
        decisions: [makeQuestion(1), makeQuestion(2)],
        choices: [],
      });
    },
  });
  assert.equal(reviewAttempts1, 2);
  assert.equal(retryFailures1.length, 1);
  assert.equal(retryFailures1[0].path, 'decisions');
  assert.match(retryFailures1[0].reason, /最多保留 2 道核心业务问题/u);
  assert.equal(res1.decisions.length, 2);

  // 2. compactRestraint=true: allows up to maxRetries=2 (3 total attempts) before failing with PRODUCT_REVIEW_INVALID
  const dir2 = dirname(tempFile(t));
  let reviewAttempts2 = 0;
  await assert.rejects(
    reviewProduct({
      dir: dir2,
      text: '简洁团队流程测试需求。',
      reviewContext: () => ({
        practices: [],
        checks: ['基础检查'],
        templateChecks: [{ sourceId: 'compact-intake-restraint', text: '简洁需求追问收敛：最多0-2题。' }],
      }),
      receive,
      checked,
      ask: async (stage) => {
        if (stage === 'productDraft') return '主流程草案。\n@ 边界1\n@ 边界2\n@ 边界3';
        reviewAttempts2 += 1;
        return JSON.stringify({
          brief: '简洁业务理解。',
          decisions: [makeQuestion(1), makeQuestion(2), makeQuestion(3)],
          choices: [],
        });
      },
    }),
    (err) => err?.code === 'PRODUCT_REVIEW_INVALID' && err?.attempts === 3 && err?.failure?.path === 'decisions',
  );
  assert.equal(reviewAttempts2, 3);

  // 3. compactRestraint=false: accepts 3-4 questions cleanly on attempt 1 without rejecting
  const dir3 = dirname(tempFile(t));
  let reviewAttempts3 = 0;
  const res3 = await reviewProduct({
    dir: dir3,
    text: '完整多模块复杂需求测试，不触发简洁收敛约束。',
    reviewContext: () => ({
      practices: [],
      checks: ['基础检查'],
      templateChecks: [{ sourceId: 'other-template', text: '普通检查。' }],
    }),
    receive,
    checked,
    ask: async (stage) => {
      if (stage === 'productDraft') return '主流程草案。\n@ 边界1\n@ 边界2\n@ 边界3\n@ 边界4';
      reviewAttempts3 += 1;
      return JSON.stringify({
        brief: '完整业务理解。',
        decisions: [makeQuestion(1), makeQuestion(2), makeQuestion(3), makeQuestion(4)],
        choices: [],
      });
    },
  });
  assert.equal(reviewAttempts3, 1);
  assert.equal(res3.decisions.length, 4);
});

test('Phase 3.9 Fix 1: cold-start designReview in standard mode defers auto grill-me to reviewProduct (enforcing <=2 cap & clarify-before-plan), while designReview:false and explicit grill-me keep runGrillMeGate', async t => {
  const s2Prompt = '帮我做一个小公司费用报销工具，员工提报销单，主管审批通过后财务打款。';
  const s4Prompt = '做一个团队会议室预约工具，大家按日期和时间段订会议室，别把同一间撞期了。';
  const makeQuestion = (n) => ({
    text: `核心业务问题 ${n}？`,
    options: [`方案 ${n}A`, `方案 ${n}B`],
    reason: `方案 ${n}A 边界更清晰。`,
  });

  // 1. designReview: true + thinkingMode: 'standard' on compact VAGUE_TEXT_CUE prompts (S2 & S4) runs reviewProduct, NEVER runGrillMeGate, and enforces <= 2 cap
  for (const prompt of [s2Prompt, s4Prompt]) {
    const dir = dirname(tempFile(t));
    const pack = assembleGuidancePack({ text: prompt });
    const seenStages = [];
    let reviewCalls = 0;
    const out = await generateCandidate({
      dir,
      text: prompt,
      designReview: true,
      thinkingMode: 'standard',
      guidancePack: pack,
      reviewContext: () => ({
        practices: [],
        checks: ['基础检查'],
        templateChecks: pack.slices.intakeChecks,
      }),
      ask: async (stage, instruction) => {
        seenStages.push({ stage, isGrill: instruction.includes('grill-me') });
        if (stage === 'productDraft') return '主流程草案。\n@ 边界1\n@ 边界2\n@ 边界3';
        if (stage === 'productReview') {
          reviewCalls += 1;
          if (reviewCalls === 1) {
            return JSON.stringify({
              brief: '简洁业务理解。',
              decisions: [makeQuestion(1), makeQuestion(2), makeQuestion(3)],
              choices: [],
            });
          }
          return JSON.stringify({
            brief: '简洁业务理解。',
            decisions: [makeQuestion(1), makeQuestion(2)],
            choices: [],
          });
        }
        throw new Error(`Unexpected stage: ${stage}`);
      },
    });
    assert.equal(seenStages.some((s) => s.isGrill), false, 'must NOT call runGrillMeGate on cold designReview standard start');
    assert.ok(seenStages.some((s) => s.stage === 'productReview'), 'must run reviewProduct');
    assert.equal(reviewCalls, 2, 'must enforce compact <= 2 cap via retry');
    assert.equal(out.decisions.length, 2);
  }

  // 2. Plan-gate ordering invariant with deferAutoGrillToProductReview:
  //    (a) If reviewProduct returns questions, return them FIRST and do NOT run generatePlanProposal.
  const complexVague = '帮我做一个多角色多模块的审批管理系统，包含审批流与权限隔离，简单一点看着办';
  const dirPlanA = dirname(tempFile(t));
  const stagesA = [];
  const outPlanA = await generateCandidate({
    dir: dirPlanA,
    text: complexVague,
    designReview: true,
    thinkingMode: 'standard',
    enablePlanGate: true,
    reviewContext: () => ({ practices: [], checks: [] }),
    ask: async (stage, instruction) => {
      stagesA.push({ stage, isGrill: instruction.includes('grill-me'), isPlan: instruction.includes('方案规划（plan）') });
      if (stage === 'productDraft') return '复杂审批草案。\n@ 权限范围';
      if (stage === 'productReview' && !instruction.includes('方案规划（plan）')) {
        return JSON.stringify({ brief: '多角色审批系统', decisions: [makeQuestion(1)], choices: [] });
      }
      throw new Error(`Unexpected stage before clarification settled: ${stage}`);
    },
  });
  assert.equal(stagesA.some((s) => s.isGrill), false);
  assert.equal(stagesA.some((s) => s.isPlan), false, 'must not emit premature plan when reviewProduct has decisions');
  assert.equal(outPlanA.decisions.length, 1);
  assert.equal(outPlanA.planProposal, undefined);

  //    (b) If reviewProduct returns 0 decisions, THEN run generatePlanProposal.
  const dirPlanB = dirname(tempFile(t));
  const stagesB = [];
  const outPlanB = await generateCandidate({
    dir: dirPlanB,
    text: complexVague,
    designReview: true,
    thinkingMode: 'standard',
    enablePlanGate: true,
    reviewContext: () => ({ practices: [], checks: [] }),
    ask: async (stage, instruction) => {
      if (stage === 'productDraft') {
        stagesB.push('productDraft');
        return '复杂审批草案。';
      }
      if (instruction.includes('方案规划（plan）')) {
        stagesB.push('planProposal');
        return JSON.stringify({
          title: '多角色审批系统实施计划',
          summary: '分模块实施多角色审批系统',
          modules: ['角色隔离', '审批流转'],
          steps: [{ title: '定义实体与角色', detail: '建表与权限' }],
          risks: ['越权访问'],
        });
      }
      if (stage === 'productReview' && !instruction.includes('grill-me')) {
        stagesB.push('productReview');
        return JSON.stringify({ brief: '多角色审批系统', decisions: [], choices: [] });
      }
      throw new Error(`Unexpected stage: ${stage}`);
    },
  });
  assert.deepEqual(stagesB, ['productDraft', 'productReview', 'planProposal']);
  assert.ok(outPlanB.planProposal, 'must emit planProposal once reviewProduct returns 0 decisions');

  // 3. designReview: false (standard mode) still uses runGrillMeGate
  const dirNoDesign = dirname(tempFile(t));
  const stagesNoDesign = [];
  const outNoDesign = await generateCandidate({
    dir: dirNoDesign,
    text: s2Prompt,
    designReview: false,
    thinkingMode: 'standard',
    ask: async (stage, instruction) => {
      stagesNoDesign.push({ stage, isGrill: instruction.includes('grill-me') });
      return JSON.stringify({ brief: '报销工具', decisions: [makeQuestion(1)] });
    },
  });
  assert.equal(stagesNoDesign.length, 1);
  assert.equal(stagesNoDesign[0].isGrill, true);
  assert.equal(outNoDesign.decisions.length, 1);

  // 4. Explicit thinkingMode: 'grill-me' still uses runGrillMeGate even when designReview: true
  const dirExplicitGrill = dirname(tempFile(t));
  const stagesExplicit = [];
  const outExplicit = await generateCandidate({
    dir: dirExplicitGrill,
    text: s4Prompt,
    designReview: true,
    thinkingMode: 'grill-me',
    reviewContext: () => ({ practices: [], checks: [] }),
    ask: async (stage, instruction) => {
      stagesExplicit.push({ stage, isGrill: instruction.includes('grill-me') });
      return JSON.stringify({ brief: '会议室预约', decisions: [makeQuestion(1)] });
    },
  });
  assert.equal(stagesExplicit.length, 1);
  assert.equal(stagesExplicit[0].isGrill, true);
  assert.equal(outExplicit.decisions.length, 1);
});

test('Phase 3.9 Fix 2: guidance-pack emits zero _actor substrings across S1-S6 + Sample 1/2 and enforces exact AST/S3/S4/S6 rules within budgets', () => {
  const prompts = {
    S1: '我想做一个小团队用的采购入库和领料出库工具，能登记商品库存，入库加库存、出库减库存，库存不够就不让出。',
    S2: '帮我做一个小公司费用报销工具，员工提报销单，主管审批通过后财务打款。',
    S3: '帮我做一个乒乓球计分器，两个人打比赛，能实时加分和开新一局。',
    S4: '做一个团队会议室预约工具，大家按日期和时间段订会议室，别把同一间撞期了。',
    S5: '做一个小研发团队用的 Bug 跟踪工具，测试提 Bug、开发认领修复、测试验证通过才算关闭。',
    S6: '给我做一个我自己用的日常记账本，能记每笔收入和支出，顺便能看本月总共花了多少、还剩多少预算。',
    Sample1: '做一个二手手机双盲质检与仲裁复核系统：收货员登记待检设备，两名质检员分别独立录入检测项、成色分级与质检证据；双方提交前互不可见且禁止同一质检员重复提交；两人结论一致自动通过并锁定终态，存在分歧自动转入待主管复核仲裁状态，由主管给出终裁；终态锁定后禁止修改检测证据，保留完整合规证据与操作审计。',
    Sample2: '构建一套6实体企业采购与库存管控 ERP 平台：包含供应商主档、物料目录、仓库库存台账、部门预算池、采购申请审批单与入库收货单。采购员提交采购申请时须校验部门预算累计不超额并按金额门槛路由审批，审批通过后仓管按单收货入库原子更新可用库存，禁止同一收货单重复过账。',
  };

  for (const [id, text] of Object.entries(prompts)) {
    const pack = assembleGuidancePack({ text });
    const serializedSlices = JSON.stringify(pack.slices);
    assert.equal(serializedSlices.includes('_actor'), false, `${id} guidancePack slices must NEVER emit _actor`);
    assert.ok(pack.slices.intakeChecks.length <= 4 && pack.slices.intakeChecks.reduce((n, x) => n + x.text.length, 0) <= 500, `${id} intakeChecks budget`);
    assert.ok(pack.slices.contractRules.length <= 6 && pack.slices.contractRules.reduce((n, x) => n + x.text.length, 0) <= 900, `${id} contractRules budget`);
    assert.ok(pack.slices.verificationChecks.length <= 6 && pack.slices.verificationChecks.reduce((n, x) => n + x.text.length, 0) <= 900, `${id} verificationChecks budget`);
  }

  const s2Pack = assembleGuidancePack({ text: prompts.S2 });
  const s3Pack = assembleGuidancePack({ text: prompts.S3 });
  const s4Pack = assembleGuidancePack({ text: prompts.S4 });
  const s6Pack = assembleGuidancePack({ text: prompts.S6 });

  const s2Rule = s2Pack.slices.contractRules.find((r) => r.sourceId === 'expense_reimbursement')?.text ?? '';
  assert.ok(s2Rule.includes('["actor.id"]'));

  const s4Rule = s4Pack.slices.contractRules.find((r) => r.sourceId === 'enterprise_workflow_app:booking-intervals')?.text ?? '';
  const s4Verify = s4Pack.slices.verificationChecks.find((v) => v.sourceId === 'enterprise_workflow_app:booking-intervals')?.text ?? '';
  assert.ok(s4Rule.includes('无target的insert'));
  assert.ok(s4Rule.includes('["eq",["row","roomId"],["input","roomId"]]'));
  assert.ok(s4Rule.includes('["eq",["row","_createdBy"],["actor.id"]]'));
  assert.ok(s4Verify.includes('["eq",["row","_createdBy"],["actor.id"]]'));

  const s6Rule = s6Pack.slices.contractRules.find((r) => r.sourceId === 'financial_reporting:personal-ledger')?.text ?? '';
  const s6Verify = s6Pack.slices.verificationChecks.find((v) => v.sourceId === 'financial_reporting:personal-ledger')?.text ?? '';
  assert.ok(s6Rule.includes('删除命令仅收目标_id一个入参'));
  assert.ok(s6Rule.includes('target.where'));
  assert.ok(s6Verify.includes('仅收目标_id一个入参'));

  const s3Rule = s3Pack.slices.contractRules.find((r) => r.sourceId === 'ui-pattern:live-interactive-console')?.text ?? '';
  const s3Verify = s3Pack.slices.verificationChecks.find((v) => v.sourceId === 'ui-pattern:live-interactive-console')?.text ?? '';
  assert.ok(s3Rule.includes('所有加分与开新局命令均零必填输入'));
  assert.ok(s3Rule.includes('进行中active或已结束finished'));
  assert.ok(s3Verify.includes('零必填输入'));
  assert.ok(s3Verify.includes('进行中或已结束任意状态'));
});

test('Phase 3.9 Fix 3: OpenAIChatClient retries transient HTTP 429/503 up to DEFAULT_MAX_RETRIES (4) with exponential backoff and Retry-After support', async () => {
  assert.equal(DEFAULT_MAX_RETRIES, 4);

  const okResponse = () => ({
    ok: true,
    status: 200,
    headers: new Headers(),
    text: async () => JSON.stringify({
      id: 'req-ok',
      choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
    }),
  });

  // 1. Exponential backoff without Retry-After: 4 retries (5 attempts total) -> sleeps [2000, 4000, 8000, 12000]
  const sleeps1 = [];
  let attempts1 = 0;
  const client1 = new OpenAIChatClient({
    apiKey: 'test-key',
    baseUrl: 'http://example.invalid',
    model: 'deepseek-flash',
    sleep: async (ms) => { sleeps1.push(ms); },
    fetchImpl: async () => {
      attempts1 += 1;
      if (attempts1 <= 4) {
        return { ok: false, status: 429, headers: new Headers(), text: async () => 'rate limited' };
      }
      return okResponse();
    },
  });
  const res1 = await client1.chat([{ role: 'user', content: 'hi' }]);
  assert.equal(res1.content, 'ok');
  assert.equal(attempts1, 5);
  assert.deepEqual(sleeps1, [2000, 4000, 8000, 12_000]);

  // 2. Respects numeric Retry-After on HTTP 429 and 503 (capped at 12_000ms)
  const sleeps2 = [];
  let attempts2 = 0;
  const client2 = new OpenAIChatClient({
    apiKey: 'test-key',
    baseUrl: 'http://example.invalid',
    model: 'deepseek-flash',
    sleep: async (ms) => { sleeps2.push(ms); },
    fetchImpl: async () => {
      attempts2 += 1;
      if (attempts2 === 1) {
        return { ok: false, status: 429, headers: new Headers({ 'Retry-After': '4' }), text: async () => 'slow down' };
      }
      if (attempts2 === 2) {
        return { ok: false, status: 503, headers: new Headers({ 'retry-after': '25' }), text: async () => 'unavailable' };
      }
      return okResponse();
    },
  });
  const res2 = await client2.chat([{ role: 'user', content: 'hi' }]);
  assert.equal(res2.content, 'ok');
  assert.equal(attempts2, 3);
  assert.deepEqual(sleeps2, [4000, 12_000]);

  // 3. Exhausts all 5 attempts (4 retries) on persistent HTTP 503 and throws ModelRequestError
  const sleeps3 = [];
  let attempts3 = 0;
  const client3 = new OpenAIChatClient({
    apiKey: 'test-key',
    baseUrl: 'http://example.invalid',
    model: 'deepseek-flash',
    sleep: async (ms) => { sleeps3.push(ms); },
    fetchImpl: async () => {
      attempts3 += 1;
      return { ok: false, status: 503, headers: new Headers(), text: async () => 'still down' };
    },
  });
  await assert.rejects(
    client3.chat([{ role: 'user', content: 'hi' }]),
    (err) => err?.status === 503 && err?.retryable === true,
  );
  assert.equal(attempts3, 5);
  assert.deepEqual(sleeps3, [2000, 4000, 8000, 12_000]);
});

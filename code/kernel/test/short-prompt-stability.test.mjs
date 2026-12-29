import test from 'node:test';
import assert from 'node:assert/strict';
import {
  selectUiPattern,
  getUiPatternCatalog,
} from '../../server/knowledge/ui-pattern-library.mjs';
import {
  assembleGuidancePack,
} from '../../server/knowledge/guidance-pack.mjs';
import { provesCommitment } from '../../server/knowledge/decision-commitments.mjs';
import { requestedOperations, operationClauses } from '../../server/knowledge/operation-topics.mjs';
import { selectPractices } from '../../server/knowledge/practices.mjs';
import {
  deriveFallbackPresentation,
  validatePresentation,
  walkPresentationNode,
} from '../dsl/index.mjs';
import { generateNativePresentation } from '../gen/presentation-gen.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { prototypePage } from '../http.mjs';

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

test('provesCommitment accepts all 5 real S3 phrasing variants and strictly rejects invalid or conflicting variants', () => {
  const s3Prompt = '帮我做一个乒乓球计分器，两个人打比赛，能实时加分和开新一局。';
  const validPairs = [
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
  ];

  for (const [question, option] of validPairs) {
    assert.equal(
      provesCommitment('game-winning-score', s3Prompt, question, option),
      true,
      `Expected provesCommitment=true for Q="${question}" O="${option}"`,
    );
  }

  // Negative rejections: missing deuce, wrong target score, sudden death / cap, conflicting source text
  assert.equal(
    provesCommitment('game-winning-score', s3Prompt, '本局怎么结束？', '先到11分即赢下本局，结束后锁定比分。'),
    false,
    'Missing 10-all deuce rule must be rejected',
  );
  assert.equal(
    provesCommitment('game-winning-score', s3Prompt, '本局怎么结束？', '先到21分且领先2分者胜，20平后需领先2分。'),
    false,
    'Wrong target score (21) must be rejected',
  );
  assert.equal(
    provesCommitment('game-winning-score', s3Prompt, '本局怎么结束？', '先到15分算赢，14平后领先2分。'),
    false,
    'Wrong target score (15) must be rejected',
  );
  assert.equal(
    provesCommitment('game-winning-score', '做一个乒乓球计分器，先到11分就结束，不用追2分。', '本局怎么结束？', validPairs[0][1]),
    false,
    'Conflicting user source rule must be rejected',
  );
});

test('S4 hits interval-policy + booking-intervals and S1-S6 guidancePacks stay within slice budgets with expected patterns', () => {
  const prompts = {
    S1: '我想做一个小团队用的采购入库和领料出库工具，能登记商品库存，入库加库存、出库减库存，库存不够就不让出。',
    S2: '帮我做一个小公司费用报销工具，员工提报销单，主管审批通过后财务打款。',
    S3: '帮我做一个乒乓球计分器，两个人打比赛，能实时加分和开新一局。',
    S4: '做一个团队会议室预约工具，大家按日期和时间段订会议室，别把同一间撞期了。',
    S5: '做一个小研发团队用的 Bug 跟踪工具，测试提 Bug、开发认领修复、测试验证通过才算关闭。',
    S6: '给我做一个我自己用的日常记账本，能记每笔收入和支出，顺便能看本月总共花了多少、还剩多少预算。',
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
  assert.ok(packs.S1.slices.contractRules.some((r) => r.sourceId === 'inventory_management:compact-single-item'));

  // S2: expense_reimbursement + guarded-transitions + intake restraint
  assert.ok(packs.S2.layers.L2.matchedTemplates.some((t) => t.id === 'expense_reimbursement'));
  assert.ok(packs.S2.layers.L2.matchedPractices.some((p) => p.id === 'guarded-transitions'));
  assert.ok(packs.S2.slices.intakeChecks.some((c) => c.sourceId === 'compact-intake-restraint'));

  // S3: live-interactive-console + game-scoring-rules + live-console contract rule
  assert.equal(packs.S3.slices.uiHints.patternId, 'live-interactive-console');
  assert.equal(packs.S3.slices.uiHints.createPlacement, 'inline-console');
  assert.ok(packs.S3.layers.L2.matchedPractices.some((p) => p.id === 'game-scoring-rules'));
  assert.ok(packs.S3.slices.contractRules.some((r) => r.sourceId === 'ui-pattern:live-interactive-console'));
  assert.ok(packs.S3.slices.intakeChecks.some((c) => c.sourceId === 'compact-intake-restraint'));

  // S4: interval-policy + booking-intervals + intake restraint
  assert.ok(packs.S4.layers.L2.matchedPractices.some((p) => p.id === 'interval-policy'));
  assert.ok(packs.S4.layers.L2.matchedClauses.some((c) => c.clauseId === 'enterprise_workflow_app:booking-intervals'));
  assert.ok(packs.S4.slices.contractRules.some((r) => r.sourceId === 'enterprise_workflow_app:booking-intervals'));
  assert.ok(packs.S4.slices.intakeChecks.some((c) => c.sourceId === 'compact-intake-restraint'));

  // S5: ticket_service_desk + intake restraint
  assert.ok(packs.S5.layers.L2.matchedTemplates.some((t) => t.id === 'ticket_service_desk'));
  assert.ok(packs.S5.slices.intakeChecks.some((c) => c.sourceId === 'compact-intake-restraint'));

  // S6: personal-ledger + single-user-utility + targetless-insert contract rule + intake restraint
  assert.equal(packs.S6.slices.uiHints.patternId, 'single-user-utility');
  assert.ok(packs.S6.layers.L2.matchedClauses.some((c) => c.clauseId === 'financial_reporting:personal-ledger'));
  assert.ok(packs.S6.slices.contractRules.some((r) => r.sourceId === 'financial_reporting:personal-ledger'));
  assert.ok(packs.S6.slices.intakeChecks.some((c) => c.sourceId === 'compact-intake-restraint'));
});

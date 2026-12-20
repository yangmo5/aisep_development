'use strict';
/* ============================================================
   P11-Lite app core — constants, state, helpers, overlays, events, boot.
   Rendering lives in app-render.js (same IIFE; concatenated by build.mjs).
   No network requests. Data is the inline JSON snapshot plus page constants.
   ============================================================ */

const EXPECTED_SCHEMA = 'aisep-p11-lite-data/1';
const DATA_EL_ID = 'p11-data';
const FIXTURES = ['no-data', 'schema', 'freeze', 'snapshot-expired', 'no-compat', 'required-missing', 'no-gaps'];
const FIXTURE_LABEL = {
  'no-data': '数据快照未加载（E-02）',
  schema: 'schema 不匹配（E-03）',
  freeze: '冻结校验失败（E-04）',
  'snapshot-expired': '快照时间不可信（E-14）',
  'no-compat': '当前 case 无 compat 快照（E-06）',
  'required-missing': 'required 维度缺失（E-09）',
  'no-gaps': '当前 case 无缺口（E-16）'
};

/* ---- Page constants: from already-published P10 reports (design §10.2).
       Deliberately NOT read from p11-lite-data.json: task-90 did not read held-out. */
const HELDOUT = {
  sealed: true,
  exploratory: true,
  samples: { cases: 32, drafts: 96 },
  compat: { value: 0.895071, threshold: 0.8, belowThresholdDrafts: 0 },
  exactM8: { value: 0.40625, passed: 13, eligible: 32, different: 19, inconclusive: 0, macroSemanticConsistency: 0.887763 },
  v4: { status: 'NOT EXECUTED', externalEvidence: false },
  verified: { count: 0 },
  hardGates: { cleanDrafts: 96, violations: 0, bindingRefs: 183, missingRefs: 0 },
  sources: [
    'experiments/studio-2026-11-21/p10-heldout/report.md §0/§2/§3/§4',
    'experiments/studio-2026-11-21/p10-heldout-review.md §0/§1',
    'experiments/studio-2026-11-21/p9-heldout/m8-result.json （由报告披露）'
  ],
  note: 'held-out 仅聚合披露，无 case 内容 / ID / 分布。'
};

const HISTORY_GAPS = {
  rows: [
    { construct: 'Role', count: 7, note: '角色省略 / 覆盖 / 执行' },
    { construct: 'Query', count: 5, note: '查询构造 / 派生链' },
    { construct: 'Presentation', count: 4, note: '菜单 / 报表事实缺口' },
    { construct: 'Invariant', count: 1, note: '配置条件未结构化' },
    { construct: '覆盖与测量债务', count: 18, note: '覆盖 / 测量债务，非已证能力缺口' }
  ],
  contractUnverified: { total: 15, roleGroups: 11, entity: 3, recordRules: 1 },
  source: 'docs/requirements-compilation/p5-dsl-gap-plan.md §0/§3/§4（历史 P5 held-out 归因，已公开报告）'
};

const G_CARDS = [
  {
    id: 'G1', severity: 'gap', title: 'V4 NOT EXECUTED',
    body: '真实 Odoo 登录 / ACL / 菜单 / 报表未执行；compat 不是 V4 证据。',
    not: '不是安装证明 / 不是 ACL 证明 / 不是菜单报表证明',
    source: 'p10-heldout/report.md §4 · p10-heldout-review.md §0'
  },
  {
    id: 'G2', severity: 'gap', title: 'verified = 0',
    body: '无 executionEvidence；validated 不等于 verified。',
    not: '不是能力结论 / 不承认 self-claim',
    source: 'p10-heldout 硬门 · p10-heldout-review.md §1'
  },
  {
    id: 'G3', severity: 'major', title: 'exact M8 0.406',
    body: '13/32；跨说法 exact 语义一致仍低；compat 不改善 M8。',
    not: '不是 compat 分 / 不是执行结果',
    source: 'p9-heldout/m8-result.json · p10-heldout/report.md §3'
  },
  {
    id: 'G4', severity: 'major', title: 'exploratory',
    body: 'P10 held-out 无新 public E2E gate；兼容 PASS 仅限 compat 层目标。',
    not: '不是泛化能力结论 / 不是正式验收',
    source: 'p10-heldout-review.md §0'
  },
  {
    id: 'G5', severity: 'major', title: 'presentation / configInvariants 弱',
    body: '公开+dev 聚合 presentation 0.468、configInvariants 0.650；近似分可能偏乐观。',
    not: '不是真实菜单 / 报表 / 轴命中证据',
    source: 'p10-compat/report.md §3/§4'
  }
];

const DIMS = [
  { key: 'entityModel', zh: '实体模型', required: true },
  { key: 'fields', zh: '字段', required: false },
  { key: 'actions', zh: '动作', required: true },
  { key: 'guards', zh: '守卫', required: false },
  { key: 'effects', zh: '效果', required: false },
  { key: 'acl', zh: '权限 / 记录范围', required: false },
  { key: 'queries', zh: '查询', required: false },
  { key: 'presentation', zh: '演示（V2 投影）', required: false },
  { key: 'configInvariants', zh: '配置 / 不变量', required: false }
];
const FALLBACK_WEIGHTS = {
  entityModel: 0.16, fields: 0.08, actions: 0.2, guards: 0.1, effects: 0.14,
  acl: 0.14, queries: 0.06, presentation: 0.08, configInvariants: 0.04
};
const GAP_META = {
  'verification.not-executed': { label: '验证未执行', construct: 'Evidence', severity: 'evidence' },
  'binding.skipped': { label: '绑定省略（fail-closed）', construct: 'Binding', severity: 'major' },
  'binding.unavailable-operation': { label: '操作不可用（fail-closed）', construct: 'Binding', severity: 'major' },
  'binding.not-applicable': { label: '绑定 not-applicable', construct: 'Binding', severity: 'minor' },
  'compat.weak-dimension': { label: '兼容弱维', construct: 'Compat', severity: 'minor' },
  'm8.mismatch': { label: 'M8 语义不一致', construct: 'Evidence', severity: 'major' },
  'plan.appDomain-approx': { label: 'appDomain 跨域近似', construct: 'State', severity: 'minor' },
  'requirement.open-hole': { label: '需求未决问题', construct: 'Requirement', severity: 'minor' }
};
const SEVERITY_ORDER = { blocker: 0, major: 1, minor: 2, evidence: 3 };
const KIND_TEXT = { exact: 'exact', alias: 'alias', 'parent-child': 'parent-child', partial: 'partial', missing: 'missing' };
const SPLIT_TEXT = { public: '公开', dev: 'dev' };

/* ---------------------------------------------------------------- state */
const state = {
  data: null,
  fixture: null,
  dataError: null,
  dataWarn: null,
  caseId: null,
  caseError: null,
  variantId: null,
  variantNotice: null,
  gapOnly: false,
  splitTab: 'public',
  search: '',
  listActive: 0,
  listOpen: false,
  drawerOpen: false,
  sourcesOpen: false,
  view: 'B',
  openDims: new Set(),
  openGaps: new Set(),
  tipKey: null
};
let CASE_INDEX = new Map();
let SNAPSHOT = { generatedAt: null, validation: null, freezeChecks: [], problems: [] };

/* ---------------------------------------------------------------- tiny helpers */
const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
const fmt = (n, d) => (typeof n === 'number' && Number.isFinite(n)) ? n.toFixed(d == null ? 3 : d) : '—';
const fmtInt = (n) => (typeof n === 'number' && Number.isFinite(n)) ? String(n) : '—';
const pctWidth = (n) => Math.max(0, Math.min(1, typeof n === 'number' ? n : 0)) * 100;
const shortHash = (h, n) => h ? String(h).slice(0, n == null ? 10 : n) + '…' : '—';
const splitText = (s) => SPLIT_TEXT[s] || '未知';
const has = (v) => v !== null && v !== undefined && v !== '';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const srcShort = (p) => String(p || '').replace(/^experiments\/studio-2026-11-21\//, '').replace(/^agent-v1\//, '');
const firstSentence = (s, max) => {
  const text = String(s || '').replace(/\s+/g, ' ').trim();
  if (text.length <= (max || 160)) return text;
  return text.slice(0, max || 160) + '…';
};
const kindChip = (kind, extra) => {
  const k = String(kind == null ? '' : kind);
  const cls = ['exact', 'alias', 'parent-child', 'partial', 'missing'].includes(k) ? k : 'unknown';
  return '<span class="chip ' + cls + '" title="匹配 kind：' + esc(k || '未知') + '">' + esc(KIND_TEXT[k] || k || '未知') + '</span>' + (extra || '');
};
const statusChip = (status) => {
  const s = String(status || '').toUpperCase();
  if (s === 'PASS') return '<span class="chip pass">PASS</span>';
  if (s === 'NOT EXECUTED') return '<span class="chip notexec"><span class="lock-icon" aria-hidden="true">🔒</span>NOT EXECUTED</span>';
  if (s === 'EXECUTED') return '<span class="chip exact">EXECUTED</span>';
  return '<span class="chip unknown" title="未知状态枚举">' + esc(status || '未知') + '</span>';
};
const chipFor = (text, cls) => '<span class="chip ' + (cls || '') + '">' + esc(text) + '</span>';

/* ---------------------------------------------------------------- data loading / validation */
function parseFixtureParam() {
  try {
    const v = new URLSearchParams(location.search).get('fixture');
    return FIXTURES.includes(v) ? v : null;
  } catch (e) { return null; }
}

function cloneData(d) {
  return JSON.parse(JSON.stringify(d));
}

function freezeChecksFor(d) {
  const frozen = d && d.referenceResults && d.referenceResults.p10Compat && d.referenceResults.p10Compat.frozen;
  const byPath = new Map(((d && d.sources) || []).map((s) => [s.path, s.sha256]));
  const defs = [
    { label: 'catalog', file: 'experiments/studio-2026-11-21/p10-compat/catalog.json', field: 'catalogSha256' },
    { label: 'metric', file: 'experiments/studio-2026-11-21/p10-compat/metric-spec.json', field: 'metricSha256' },
    { label: 'binding', file: 'experiments/studio-2026-11-21/p10-compat/binding-spec.json', field: 'bindingSha256' },
    { label: 'freeze', file: 'experiments/studio-2026-11-21/p10-compat/freeze.json', field: 'freezeSha256' }
  ];
  return defs.map((def) => {
    const expected = frozen ? frozen[def.field] : null;
    const actual = byPath.get(def.file) || null;
    const ok = !!expected && !!actual && expected === actual;
    return { label: def.label, expected, actual, ok };
  });
}

function validateSnapshot(d) {
  const problems = [];
  if (!d || typeof d !== 'object') {
    problems.push({ code: 'E-02', title: '数据快照不可用', desc: '内联数据不存在或不是合法 JSON。' });
    return { problems, freezeChecks: [] };
  }
  if (d.schema !== EXPECTED_SCHEMA) {
    problems.push({ code: 'E-03', title: 'schema 不匹配，已停止渲染数字', desc: '期望 ' + EXPECTED_SCHEMA + '，实际 ' + String(d.schema) + '。fail-closed：A/B/C 的数字区不渲染。' });
  }
  if (!Array.isArray(d.cases) || !d.cases.length) {
    problems.push({ code: 'E-02', title: '数据快照未装载 case', desc: 'cases 为空或结构不正确。' });
  }
  const freezeChecks = freezeChecksFor(d);
  const badFreeze = freezeChecks.filter((c) => !c.ok && (c.expected || c.actual));
  if (badFreeze.length) {
    problems.push({
      code: 'E-04',
      title: '冻结校验失败，禁止展示分数与 kind',
      desc: '三 sha 与 p10-compat/freeze.json 不一致：' + badFreeze.map((c) => c.label).join(' / ') + '。fail-closed。'
    });
  }
  // Never allow a self-claimed verified badge: verified=true requires V3/V4 execution evidence.
  const illegalVerified = (d.cases || []).filter((c) => {
    const v = c && c.verification;
    if (!v || v.verified !== true) return false;
    const levels = v.levels || {};
    return levels.V3 !== 'EXECUTED' || levels.V4 !== 'EXECUTED';
  });
  if (illegalVerified.length) {
    problems.push({
      code: 'E-04',
      title: '数据契约违例：verified=true 但无 V3/V4 executionEvidence',
      desc: '涉及 ' + illegalVerified.length + ' 个 case；本页面拒绝渲染任何 verified 徽章（fail-closed）。'
    });
  }
  return { problems, freezeChecks };
}

function loadSnapshot() {
  state.fixture = parseFixtureParam();
  const el = document.getElementById(DATA_EL_ID);
  if (!el) {
    return { data: null, problems: [{ code: 'E-02', title: '数据快照未加载', desc: '缺少内联数据块 #' + DATA_EL_ID + '。' }], freezeChecks: [] };
  }
  let raw;
  try { raw = JSON.parse(el.textContent); }
  catch (err) {
    return { data: null, problems: [{ code: 'E-02', title: '数据快照 JSON 解析失败', desc: String(err && err.message || err) }], freezeChecks: [] };
  }
  let d = raw;
  if (state.fixture === 'no-data') {
    return { data: null, problems: [{ code: 'E-02', title: '数据快照未加载（测试夹具）', desc: 'fixture=no-data：模拟数据请求失败；四联披露与 G1–G5 仍显示。' }], freezeChecks: [] };
  }
  if (state.fixture === 'schema') {
    d = cloneData(raw);
    d.schema = 'aisep-p11-lite-data/0';
  }
  if (state.fixture === 'freeze') {
    d = cloneData(raw);
    if (d.referenceResults && d.referenceResults.p10Compat && d.referenceResults.p10Compat.frozen) {
      d.referenceResults.p10Compat.frozen.catalogSha256 = '0000000000000000000000000000000000000000000000000000000000000000';
    }
  }
  const check = validateSnapshot(d);
  let warn = null;
  if (state.fixture === 'snapshot-expired') {
    d = cloneData(raw);
    d.generatedAt = null;
    if (d.referenceResults && d.referenceResults.p10Compat && d.referenceResults.p10Compat.frozen) {
      d.referenceResults.p10Compat.frozen.frozenAt = null;
    }
    warn = { code: 'E-14', title: '快照时间不可信，只读展示，请核对 freeze.json', desc: 'fixture=snapshot-expired：generatedAt / frozenAt 缺失；数字仍按数据快照展示，但不得当作最新。' };
  }
  return { data: d, problems: check.problems, freezeChecks: check.freezeChecks, warn };
}

/* ---------------------------------------------------------------- case access + fixtures */
function currentCase() {
  if (!state.data || state.caseError) return null;
  return CASE_INDEX.get(state.caseId) || null;
}

function casesForSplit(split) {
  return (state.data && state.data.cases || []).filter((c) => c.split === split);
}

function defaultCase() {
  const list = state.data && state.data.cases || [];
  return list.find((c) => c.split === 'public') || list[0] || null;
}

/* Per-case test fixtures, applied at view time only (never mutates the snapshot). */
function effectiveCase(c) {
  if (!c) return null;
  if (state.fixture === 'no-compat') {
    const copy = Object.assign({}, c, { compat: null });
    return copy;
  }
  if (state.fixture === 'required-missing') {
    const copy = cloneData(c);
    if (copy.compat && copy.compat.dimensions && copy.compat.dimensions.entityModel) {
      copy.compat.dimensions.entityModel = { atoms: 0, mean: 0 };
    }
    if (copy.binding && copy.binding.contract) {
      copy.binding.contract = Object.assign({}, copy.binding.contract, { ok: true });
    }
    return copy;
  }
  if (state.fixture === 'no-gaps') {
    const copy = cloneData(c);
    copy.gaps = [];
    if (copy.binding) {
      copy.binding.skipped = [];
      copy.binding.unavailableOperations = [];
    }
    return copy;
  }
  return c;
}

function caseGaps(c) {
  return (c && c.gaps || []).filter((g) => g && g.kind !== 'verification.not-executed');
}

function gapSeverity(g) {
  const meta = GAP_META[g.kind] || { severity: 'minor' };
  if (g.kind === 'compat.weak-dimension') {
    return isNum(g.weight) && g.weight >= 0.14 ? 'major' : 'minor';
  }
  return meta.severity || 'minor';
}

function sortedGaps(c) {
  return caseGaps(c).slice().sort((a, b) => {
    const sa = SEVERITY_ORDER[gapSeverity(a)] == null ? 9 : SEVERITY_ORDER[gapSeverity(a)];
    const sb = SEVERITY_ORDER[gapSeverity(b)] == null ? 9 : SEVERITY_ORDER[gapSeverity(b)];
    return sa - sb;
  });
}

function weightsFor(c) {
  const w = (state.data && state.data.metricDefinitions && state.data.metricDefinitions.compat && state.data.metricDefinitions.compat.dimensionWeights) || FALLBACK_WEIGHTS;
  const sum = DIMS.reduce((acc, d) => acc + (isNum(w[d.key]) ? w[d.key] : 0), 0);
  return { weights: w, sum };
}

function presentationRefs(c) {
  const p = c && c.binding && c.binding.presentation;
  if (!p) return [];
  const out = [];
  ['menus', 'actions', 'views', 'reports'].forEach((kind) => {
    (p[kind] || []).forEach((row) => out.push({ kind: kind, ref: row && row.ref, row: row }));
  });
  return out;
}

function presentationCount(c) {
  return presentationRefs(c).length;
}

function isSealedKey(key) {
  const k = String(key || '').toLowerCase();
  if (!k) return false;
  if (/^p4h[-_]/.test(k)) return true;
  if (/^p[-_]?held/.test(k)) return true;
  if (/(^|[-_])held(out)?([-_]|$)/.test(k) || /(^|[-_])sealed([-_]|$)/.test(k)) return true;
  return false;
}

function loadedVariantId(c) {
  if (!c) return null;
  return c.split === 'dev' ? 'v.formal' : null;
}

function variantTabs(c) {
  if (!c) return [];
  if (c.split === 'public') return [{ id: null, label: '单说法', loaded: true, note: 'public case 为单条自然语言说法（benchmark 内部 train/dev split 仍属公开数据）。' }];
  return [
    { id: 'v.formal', label: 'formal', loaded: true, note: 'Lite 数据快照装载的评分 draft。' },
    { id: 'v.colloquial', label: 'colloquial', loaded: false, note: 'Lite 数据快照未装载该说法的 evaluationDraft；只有 plan hash 稳定性记录。' },
    { id: 'v.checklist', label: 'checklist', loaded: false, note: 'Lite 数据快照未装载该说法的 evaluationDraft；只有 plan hash 稳定性记录。' }
  ];
}

/* ---------------------------------------------------------------- hash + navigation */
function parseHash() {
  const raw = String(location.hash || '').replace(/^#/, '');
  const p = new URLSearchParams(raw);
  return { caseId: p.get('case'), variant: p.get('variant'), gap: p.get('gap') === '1' };
}

function writeHash(mode) {
  const p = new URLSearchParams();
  if (state.caseId) p.set('case', state.caseId);
  const v = loadedVariantId(currentCase());
  if (v) p.set('variant', v);
  if (state.gapOnly) p.set('gap', '1');
  const hash = '#' + p.toString();
  if (location.hash === hash) return;
  try { history[(mode || 'replace') + 'State'](null, '', hash); } catch (e) { location.hash = hash; }
}

function selectCase(id, opts) {
  const options = opts || {};
  const caseObj = CASE_INDEX.get(id);
  if (!caseObj) {
    state.caseError = 'unknown';
    state.caseId = null;
    renderAll();
    return;
  }
  state.caseId = id;
  state.caseError = null;
  state.variantNotice = null;
  state.openDims.clear();
  state.openGaps.clear();
  state.listOpen = false;
  closeCasePopover();
  if (options.variant && caseObj.split === 'dev' && options.variant !== 'v.formal') {
    state.variantNotice = 'URL 请求的说法 ' + options.variant + ' 未在 Lite 数据快照中装载；当前保持已装载的 v.formal（不静默改写数据）。';
  }
  renderAll();
  ['panelA', 'panelB', 'panelC'].forEach(function (id) { const el = document.getElementById(id); if (el) el.scrollTop = 0; });
  if (window.innerWidth < 768) window.scrollTo(0, 0);
  if (options.push !== false) writeHash(options.push === 'push' ? 'push' : 'replace');
  if (!options.silent) {
    const c = effectiveCase(caseObj);
    const compat = c && c.compat ? 'compat ' + fmt(c.compat.value, 3) : '无 compat 快照';
    announce('已切换到 ' + id + '；' + compat + '；V4 NOT EXECUTED；verified = 0。');
  }
}

function applyHash(opts) {
  const options = opts || {};
  const h = parseHash();
  if (h.gap !== state.gapOnly) state.gapOnly = h.gap;
  if (h.caseId) {
    if (isSealedKey(h.caseId)) {
      state.caseError = 'sealed';
      state.caseId = null;
      renderAll();
      return;
    }
    if (!CASE_INDEX.has(h.caseId)) {
      state.caseError = 'unknown';
      state.caseId = null;
      renderAll();
      return;
    }
    if (h.caseId !== state.caseId) {
      selectCase(h.caseId, { push: false, silent: true, variant: h.variant });
      return;
    }
    const loaded = loadedVariantId(currentCase());
    if (h.variant && loaded && h.variant !== loaded) {
      state.variantNotice = 'URL 请求的说法 ' + h.variant + ' 未在 Lite 数据快照中装载；当前保持已装载的 v.formal（不静默改写数据）。';
    }
    renderAll();
    return;
  }
  if (!state.caseId && !state.caseError) {
    const first = defaultCase();
    if (first) {
      selectCase(first.id, { push: false, silent: true, variant: h.variant });
      writeHash('replace');
      return;
    }
  }
  renderAll();
}

function navigateCase(direction) {
  const c = currentCase();
  if (!c) return;
  const list = casesForSplit(c.split);
  const idx = list.findIndex((x) => x.id === c.id);
  const target = list[idx + direction];
  if (!target) {
    showToast(direction > 0 ? '已到当前子集的最后一个 case' : '已到当前子集的第一个 case');
    return;
  }
  selectCase(target.id, { push: 'push' });
}

/* ---------------------------------------------------------------- overlays */
let tipAnchor = null;
function tipFor(key) {
  const c = effectiveCase(currentCase());
  const dimKey = key && key.indexOf('dim.') === 0 ? key.slice(4) : null;
  const caveatId = key && key.indexOf('caveat.') === 0 ? key.slice(7) : null;
  const knownId = key && key.indexOf('known.') === 0 ? key.slice(6) : null;
  const weights = c ? weightsFor(c).weights : FALLBACK_WEIGHTS;

  if (key === 'heldout.compat') {
    return {
      title: 'compat 0.895 — sealed held-out 近似兼容',
      body: '<b>0.895071</b>（展示 0.895）· 96 drafts / 32 cases · 冻结目标 ≥ 0.80 · 低于阈值 0/96 · exploratory。P10 在冻结 catalog / metric / binding 下做静态近似评估。',
      not: '不是安装证明 / 不是 ACL 证明 / 不是菜单报表证明 / 不是 M8 / 不是 verified。',
      source: HELDOUT.sources[0] + '；p10-compat/out/compat-heldout.json（由报告披露，不重读 sealed）。'
    };
  }
  if (key === 'heldout.m8') {
    return {
      title: 'exact M8 0.406 — 跨说法语义一致',
      body: '<b>0.40625</b>（展示 0.406）· passed <b>13</b> / eligible <b>32</b> · different 19 · inconclusive 0 · macroSemanticConsistency 0.887763。度量 aisep-m8-semantic/1 未改。',
      not: '不是 compat（0.895）的另一种写法；compat 与 M8 非同一度量，禁止拼接成“M8 0.895”。',
      source: 'experiments/studio-2026-11-21/p9-heldout/m8-result.json；p10-heldout/report.md §3。'
    };
  }
  if (key === 'heldout.v4') {
    return {
      title: 'V4 NOT EXECUTED — 未执行真实 Odoo',
      body: 'external evidence provided = <b>false</b>。P10 held-out 的 96 drafts 未做真实 Odoo V4（登录 / ACL / 菜单 / 报表）。历史隔离 test DB 的 V4 366/366 PASS 属 p5-dsl-h3 的 sample draft，未回写 executionEvidence，不覆盖本工作台 case。',
      not: '不是 V4 通过 / 不是 executionEvidence / 不升级 verified。',
      source: 'p10-heldout/report.md §4；p8-v4/public-evidence.json；p5-v4-result.json。'
    };
  }
  if (key === 'heldout.verified') {
    return {
      title: 'verified = 0 — 最多 validated',
      body: '验证五态：rejected / incomplete / unverified / validated / verified。升级到 verified 需要经 adapter 校验的 V3/V4 executionEvidence；held-out drafts verified 自报 <b>0</b>。',
      not: 'validated ≠ verified；不承认 self-claim；页面不提供任何可伪造 verified 的交互。',
      source: 'p10-heldout 硬门；p10-heldout-review.md §1。'
    };
  }
  if (key === 'case.compat') {
    if (!c || !c.compat) return { title: '无 compat 快照', body: '当前 case 的 compat 数据缺失；按 E-06 不显示 0 或 split 均值来顶替。', not: '不是 0 分；是“未装载”。', source: 'p11-lite-data.json#' + esc(state.caseId || '') };
    const sc = c.compat.splitContext || {};
    return {
      title: '本 draft compat = ' + fmt(c.compat.value, 6),
      body: '展示 3 位小数 ' + fmt(c.compat.value, 3) + '；公式 Σ weight × mean(atoms)，vacuous 维剔除后重归一。阈值 ' + fmt(c.compat.threshold || 0.8, 2) + '。本 case 分与 split 聚合、sealed held-out 0.895 是三层口径，不互相替代。',
      not: '不是执行结果 / 不是语义等价 / 不是 held-out 全局分。',
      source: c.compat.sourcePath || 'p10-compat/out/compat.json'
    };
  }
  if (key === 'case.threshold') {
    return {
      title: '冻结目标 ≥ 0.80（近似口径）',
      body: 'P10 冻结 compat 目标阈值 0.80；它是“可近似映射”目标，不是执行通过线、不是 M8 阈值、不是 V4 验收线。',
      not: '不是安装/执行通过；不表示 verified。',
      source: 'p10-compat/freeze.json；p10-compat/report.md §0。'
    };
  }
  if (key === 'case.split') {
    return {
      title: 'public / dev 子集口径',
      body: 'public = P4 公开 30 case（benchmark 内部 train/dev 仍为公开数据）；dev = P9 公开 dev 15 case × 3 说法。public 的 plan 来自 p8-plan，评分对象是 p6-generation draft；dev 计划与 draft 同源（p9-dev）。',
      not: '不是 held-out；不表示泛化能力。',
      source: 'p11-lite-data.json#boundaries；p10-compat/report.md §0。'
    };
  }
  if (dimKey) {
    if (!c || !c.compat || !c.compat.dimensions || !c.compat.dimensions[dimKey]) {
      return { title: '该维度数据未提供', body: '当前 case 的 compat.dimensions 未包含 ' + dimKey + '；缺数据不得用 0 冒充。', not: '不是 0 分；是“不含该维度”。', source: 'p11-lite-data.json#cases[].compat' };
    }
    const d = c.compat.dimensions[dimKey];
    const w = isNum(weights[dimKey]) ? weights[dimKey] : null;
    const dimZh = (DIMS.find((x) => x.key === dimKey) || {}).zh || dimKey;
    let extra = '';
    if (dimKey === 'presentation' && d.atoms > 0 && d.mean === 0) extra = '计分口径注意（task-90 caveat C-1）：P10 compat-eval 对 presentation 使用类别名而非 kindMatch，导致 atoms>0 且 mean=0；0 不代表未绑定/未建模。';
    if (dimKey === 'configInvariants') extra = '计分口径注意（task-90 caveat C-2）：catalog.profileConfigAxes 全空 → 所有 configCondition 固定 partial=0.65，不代表轴命中。';
    return {
      title: dimZh + ' — mean ' + fmt(d.mean, 3),
      body: '权重 <b>' + fmt(w, 2) + '</b> × mean(atoms) <b>' + fmt(d.mean, 3) + '</b> · atoms <b>' + fmtInt(d.atoms) + '</b>。' + esc(extra),
      not: '不是真实 Odoo 执行评分；atom 明细未装载时以维度分与绑定映射为准。',
      source: (c.compat.sourcePath || 'p10-compat/out/compat.json') + '；metric-spec 冻结权重。'
    };
  }
  if (key === 'contract') {
    const contract = c && c.binding && c.binding.contract;
    if (!contract) return { title: '契约数据未装载', body: '当前 case 未提供 binding.contract。', not: '不默认 ok。', source: 'p11-lite-data.json#cases[].binding.contract' };
    return {
      title: 'Binding 契约 = ' + (contract.ok ? 'ok' : contract.skipped ? 'skipped' : '未通过'),
      body: 'required：entityOdooModel=' + String(contract.required.entityOdooModel) + '、roleGroups=' + String(contract.required.roleGroups) + '、presentation=' + String(contract.required.presentation) + '、recordRules=' + String(contract.required.recordRules) + '。actual：entity=' + fmtInt(contract.actual.entityOdooModel) + '、roles=' + fmtInt(contract.actual.roleGroups) + '、presentation=' + fmtInt(contract.actual.presentation) + '、recordRules=' + fmtInt(contract.actual.recordRules) + '。',
      not: 'ok ≠ 执行通过；契约只校验绑定投影形状，不是 V3/V4。',
      source: c.binding.sourcePath || 'p6-generation/results/*.json#finalize.contract'
    };
  }
  if (key === 'hardgate') {
    const hg = c && c.evaluationDraft && c.evaluationDraft.validation && c.evaluationDraft.validation.hardGate;
    return {
      title: '硬门（本 case）',
      body: hg ? 'hardGate ok=' + String(hg.ok) + ' · violations ' + fmtInt(hg.total) + ' · checked ' + esc(JSON.stringify(hg.checked || {})) + '。' : '当前 case 未装载 hardGate 明细。',
      not: '不是 V3/V4 执行证据；不升级 verified。',
      source: 'p6-generation/results/*.json#finalize；p9-dev/results/*#verification。'
    };
  }
  if (key === 'verification') {
    return {
      title: '验证阶梯 V0–V4',
      body: 'V0 schema 校验；V1 compile/gate；V2 绑定投影；V3 AISEP 确定性模拟器执行；V4 真实 Odoo。verified 需要 V3/V4 executionEvidence；当前 6/6 case 最多 validated，verified=false。',
      not: 'V2 projection PASS 不等于执行；V3/V4 未执行。',
      source: 'p11-lite-data.json#metricDefinitions.verification；p10-heldout/report.md §4。'
    };
  }
  if (key === 'm8.case' || key === 'm8.dev') {
    const m8 = c && c.exactM8;
    if (key === 'm8.dev') {
      const dev = (state.data && state.data.referenceResults && state.data.referenceResults.p9Dev && state.data.referenceResults.p9Dev.aggregate) || {};
      return {
        title: 'dev exact M8 = ' + fmt(dev.m8, 3) + '（13/15）',
        body: 'dev 45 drafts 由结构化 plan 确定性物化（llmAttempts=0，无 cache/复用/rebind），度量的是 plan 跨说法稳定性，不是自由生成（LLM）保真度。',
        not: '不是生成模型能力指标；与 public 单说法不可平均。',
        source: 'p9-dev/out/p9-dev.json；p9-dev/report.md §3/§4.5。'
      };
    }
    if (m8 && m8.eligible) {
      return {
        title: '本 case exact M8 = ' + fmt(m8.score, 4) + '（' + esc(m8.status) + '）',
        body: 'M8 = 同 case 多说法 draft 语义等价通过率；本 case 状态 ' + esc(m8.status) + '。聚合 dev 13/15 = ' + fmt(m8.aggregate && m8.aggregate.m8, 3) + '。',
        not: '不是 compat；不引用 held-out 0.406 当作本 case M8。',
        source: m8.sourcePath || 'p9-dev/out/p9-dev.json'
      };
    }
    return {
      title: '本 case exact M8：N/A',
      body: 'public 单说法语料无多说法 pair，eligible=0/M8 分母=0，因此不可计算；显示 N/A，不显示 0。',
      not: 'N/A ≠ 0 分；也不引用 held-out 0.406 当本 case 分。',
      source: (m8 && m8.sourcePath) || 'p6-m8-metric/out/public-single-results.json'
    };
  }
  if (key === 'freeze') {
    const checks = SNAPSHOT.freezeChecks || [];
    const frozen = state.data && state.data.referenceResults && state.data.referenceResults.p10Compat && state.data.referenceResults.p10Compat.frozen;
    return {
      title: '冻结先于评估 · sha 校验',
      body: (frozen ? 'frozenAt ' + esc(frozen.frozenAt) + '。' : '') + checks.map((c) => c.label + ' ' + shortHash(c.actual, 8) + (c.ok ? ' ✓' : ' ✗')).join(' · ') + '。',
      not: '不是本 case 的 V3/V4 执行证据；是 P10 冻结产物校验。',
      source: 'p10-compat/freeze.json；p11-lite-data.json#validation。'
    };
  }
  if (key === 'coverage' || key === 'catalog') {
    const cat = state.data && state.data.catalogSummary;
    const counts = cat && cat.counts || {};
    const lim = (state.data && state.data.knownLimitations || []).find((x) => x.id === 'catalog-coverage');
    return {
      title: 'P10 catalog 覆盖',
      body: '<b>' + fmtInt(counts.models) + '</b> models（6 pinned exact）· <b>' + fmtInt(counts.actions) + '</b> actions · <b>' + fmtInt(counts.groups) + '</b> groups · <b>' + fmtInt(counts.aclFacts) + '</b> ACL facts · <b>' + fmtInt(counts.presentation) + '</b> presentation · <b>' + fmtInt(counts.appFamilies) + '</b> app families。' + (lim ? ' ' + esc(lim.detail) : ''),
      not: 'catalog 是受约束近似层，不是官方产品；未收录模型/动作按 missing 计。',
      source: 'p10-compat/catalog.json；p10-compat/report.md §4.5。'
    };
  }
  if (key === 'v4ref') {
    const v4 = c && c.v4Evidence;
    if (!v4) return { title: '无历史 V4 参考', body: '当前 case 未提供历史 V4 参考工件。', not: '不表示 V4 通过。', source: 'p11-lite-data.json#cases[].v4Evidence' };
    return {
      title: '历史 V4 参考 — 不适用本 draft',
      body: 'P8-3 sample 绑定 p5-dsl-h3 的另一份 draftHash（' + shortHash(v4.reference && v4.reference.draftHash, 12) + '）；V3/V4 EXECUTED，V4 artifact ' + esc((v4.reference && v4.reference.v4Artifact && v4.reference.v4Artifact.verdict) || 'PASS') + ' · 366/366，隔离库 ' + esc((v4.reference && v4.reference.v4Artifact && v4.reference.v4Artifact.isolatedDb) || '') + '。applicableToThisDraft=false。',
      not: '不是本 draft verified；不得升级任何状态或显示绿色通过。',
      source: v4.sourcePath || 'p8-v4/public-evidence.json'
    };
  }
  if (key && key.indexOf('g') === 0 && /^g[1-5]$/.test(key)) {
    const g = G_CARDS.find((x) => x.id.toLowerCase() === key);
    if (g) return { title: g.title, body: g.body, not: g.not, source: g.source };
  }
  if (caveatId) {
    const cav = (state.data && state.data.caveats || []).find((x) => x.id === caveatId);
    if (cav) return {
      title: '数据口径注意 · ' + cav.id,
      body: esc(cav.observation) + (cav.impactExample ? ' <b>示例：</b>' + esc(cav.impactExample) : ''),
      not: '这是数据解释口径，不是新的实验结论。',
      source: (cav.evidence || []).join(' · ')
    };
  }
  if (knownId) {
    const lim = (state.data && state.data.knownLimitations || []).find((x) => x.id === knownId);
    if (lim) return { title: '已知限制 · ' + lim.id, body: esc(lim.detail), not: '不是执行证明；限制不会因界面展示消失。', source: lim.source };
  }
  return {
    title: '口径说明',
    body: '该标记用于解释相邻数字的口径、公式与来源。',
    not: '不是执行证据。',
    source: 'P11-Lite 设计文档 §6.3。'
  };
}

function closeTip() {
  if (!state.tipKey) return;
  const pop = $('#tipPopover');
  pop.hidden = true;
  pop.innerHTML = '';
  state.tipKey = null;
  if (tipAnchor && document.contains(tipAnchor)) { try { tipAnchor.focus({ preventScroll: true }); } catch (e) {} }
  tipAnchor = null;
}

function openTip(key, anchor) {
  if (state.tipKey === key) { closeTip(); return; }
  const content = tipFor(key);
  const pop = $('#tipPopover');
  pop.innerHTML =
    '<button class="icon-btn tip-close" type="button" data-action="close-tip" aria-label="关闭口径说明">×</button>' +
    '<div class="tip-title">' + content.title + '</div>' +
    '<div class="tip-body">' + content.body + '</div>' +
    (content.not ? '<div class="tip-not">这不是什么：' + content.not + '</div>' : '') +
    (content.source ? '<div class="tip-src">来源：' + content.source + '</div>' : '');
  pop.hidden = false;
  state.tipKey = key;
  tipAnchor = anchor || null;
  const r = (anchor || document.body).getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  let left = Math.min(Math.max(8, r.left), vw - w - 8);
  let top = r.bottom + 8;
  if (top + h > vh - 8) top = Math.max(8, r.top - h - 8);
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
}

function closeCasePopover() {
  const pop = $('#casePopover');
  if (!pop || pop.hidden) return;
  pop.hidden = true;
  $('#caseScrim').hidden = true;
  state.listOpen = false;
  const trigger = $('#caseTrigger');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.focus({ preventScroll: true });
}

function renderCaseList() { /* implemented in app-render.js */ }

function openCasePopover() {
  const pop = $('#casePopover');
  state.listOpen = true;
  state.search = '';
  $('#cpSearch').value = '';
  state.listActive = Math.max(0, visibleCaseOptions().findIndex((o) => o.id === state.caseId));
  renderCaseList();
  pop.hidden = false;
  const trigger = $('#caseTrigger');
  trigger.setAttribute('aria-expanded', 'true');
  const r = trigger.getBoundingClientRect();
  pop.style.left = Math.min(Math.max(8, r.left), window.innerWidth - pop.offsetWidth - 8) + 'px';
  pop.style.top = (r.bottom + 8) + 'px';
  if (window.innerWidth < 768) $('#caseScrim').hidden = false;
  setTimeout(() => { $('#cpSearch').focus({ preventScroll: true }); }, 0);
}

function openSources() {
  state.sourcesOpen = true;
  renderSourcesSheet();
  $('#sourcesSheet').hidden = false;
  $('#sheetScrim').hidden = false;
  $('#sourcesClose').focus({ preventScroll: true });
}

function closeSources() {
  if (!state.sourcesOpen) return;
  state.sourcesOpen = false;
  $('#sourcesSheet').hidden = true;
  $('#sheetScrim').hidden = true;
  $('#sourcesBtn').focus({ preventScroll: true });
}

function toggleGapOnly() {
  state.gapOnly = !state.gapOnly;
  writeHash('replace');
  renderAll();
  announce(state.gapOnly ? '只看缺口已开启；四联披露与全局固定缺口仍显示。' : '只看缺口已关闭。');
}

function toggleCase(err) {
  if (err === 'sealed') {
    state.caseError = 'sealed';
    state.caseId = null;
  } else {
    state.caseError = 'unknown';
    state.caseId = null;
  }
  renderAll();
}

function clearFixture() {
  const url = new URL(location.href);
  url.searchParams.delete('fixture');
  location.href = url.toString();
}

function showToast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => { el.hidden = true; }, 2400);
}

function announce(msg) {
  const el = $('#announcer');
  if (el) el.textContent = msg;
}

function visibleCaseOptions() {
  if (!state.data) return [];
  const q = state.search.trim().toLowerCase();
  let list = state.data.cases;
  if (q) {
    list = list.filter((c) => {
      const hay = [c.id, c.area, c.profileId, c.app && c.app.label, c.split].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  } else if (state.splitTab) {
    list = list.filter((c) => c.split === state.splitTab);
  }
  return list;
}

/* ---------------------------------------------------------------- layout metrics */
function measureChrome() {
  const top = $('#topbar');
  const strip = $('#honestyStrip');
  const topH = top ? top.offsetHeight : 60;
  const stripH = strip ? strip.offsetHeight : 96;
  document.documentElement.style.setProperty('--topbar-h', topH + 'px');
  document.documentElement.style.setProperty('--strip-h', stripH + 'px');
}
function onResize() {
  measureChrome();
  if (window.innerWidth >= 768) {
    $('#caseScrim').hidden = true;
    document.body.classList.remove('drawer-open');
    state.drawerOpen = false;
    const btn = $('#drawerBtn');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }
  if (state.tipKey) closeTip();
  if (state.listOpen) {
    const pop = $('#casePopover');
    const trigger = $('#caseTrigger');
    const r = trigger.getBoundingClientRect();
    if (window.innerWidth < 768) { $('#caseScrim').hidden = false; }
    else {
      pop.style.left = Math.min(Math.max(8, r.left), window.innerWidth - pop.offsetWidth - 8) + 'px';
      pop.style.top = (r.bottom + 8) + 'px';
    }
  }
}

/* ---------------------------------------------------------------- events */
function wireEvents() {
  $('#caseTrigger').addEventListener('click', () => { state.listOpen ? closeCasePopover() : openCasePopover(); });
  $('#cpClose').addEventListener('click', closeCasePopover);
  $('#prevCase').addEventListener('click', () => navigateCase(-1));
  $('#nextCase').addEventListener('click', () => navigateCase(1));
  $('#sourcesBtn').addEventListener('click', openSources);
  $('#sourcesClose').addEventListener('click', closeSources);
  $('#drawerBtn').addEventListener('click', () => {
    state.drawerOpen = !state.drawerOpen;
    document.body.classList.toggle('drawer-open', state.drawerOpen);
    $('#drawerBtn').setAttribute('aria-expanded', String(state.drawerOpen));
    $('#caseScrim').hidden = !state.drawerOpen;
    if (state.drawerOpen) $('#drawerBtn').focus();
  });
  $('#caseScrim').addEventListener('click', () => {
    if (document.body.classList.contains('drawer-open')) {
      document.body.classList.remove('drawer-open');
      state.drawerOpen = false;
      $('#drawerBtn').setAttribute('aria-expanded', 'false');
      $('#caseScrim').hidden = true;
    } else { closeCasePopover(); }
  });
  $('#sheetScrim').addEventListener('click', closeSources);
  $('#sourcesSheet').addEventListener('click', (e) => e.stopPropagation());
  $('#tipPopover').addEventListener('click', (e) => e.stopPropagation());

  $('#cpSearch').addEventListener('input', (e) => {
    state.search = e.target.value;
    state.listActive = 0;
    renderCaseList();
  });
  $('#cpSearch').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const opts = visibleCaseOptions();
      if (!opts.length) return;
      state.listActive = (state.listActive + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
      renderCaseList();
      const el = $('#cpList [data-index="' + state.listActive + '"]');
      if (el) el.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const opts = visibleCaseOptions();
      const target = opts[state.listActive];
      if (target) selectCase(target.id, { push: 'push' });
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeCasePopover();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      state.listActive = e.key === 'Home' ? 0 : Math.max(0, visibleCaseOptions().length - 1);
      renderCaseList();
    }
  });
  $('#cpTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-split-tab]');
    if (!btn || btn.disabled) return;
    state.splitTab = btn.getAttribute('data-split-tab');
    state.search = '';
    $('#cpSearch').value = '';
    state.listActive = 0;
    renderCaseList();
  });
  $('#cpList').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const opts = visibleCaseOptions();
      if (!opts.length) return;
      state.listActive = (state.listActive + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
      renderCaseList();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const opts = visibleCaseOptions();
      const target = opts[state.listActive];
      if (target) selectCase(target.id, { push: 'push' });
    } else if (e.key === 'Escape') { closeCasePopover(); }
  });

  $('#mobileTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-view-btn]');
    if (!btn) return;
    setView(btn.getAttribute('data-view-btn'));
  });

  document.addEventListener('click', onDocumentClick);
  document.addEventListener('keydown', onDocumentKeydown);
  window.addEventListener('hashchange', () => applyHash());
  window.addEventListener('resize', onResize);
  window.addEventListener('scroll', () => { if (state.tipKey) closeTip(); }, true);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measureChrome).catch(() => {});
}

function onDocumentClick(e) {
  if (state.listOpen && !e.target.closest('#casePopover') && !e.target.closest('#caseTrigger')) {
    closeCasePopover();
  }
  const tipBtn = e.target.closest('[data-tip]');
  if (tipBtn) {
    e.preventDefault();
    const key = tipBtn.getAttribute('data-tip');
    openTip(key, tipBtn);
    return;
  }
  if (e.target.closest('[data-action="close-tip"]')) { closeTip(); return; }
  if (state.tipKey && !e.target.closest('#tipPopover') && !e.target.closest('[data-tip]')) closeTip();

  const caseOpt = e.target.closest('[data-case-id]');
  if (caseOpt) {
    e.preventDefault();
    selectCase(caseOpt.getAttribute('data-case-id'), { push: 'push' });
    return;
  }
  const act = e.target.closest('[data-action]');
  if (!act) return;
  const action = act.getAttribute('data-action');
  if (action === 'toggle-gap') { toggleGapOnly(); return; }
  if (action === 'clear-fixture') { clearFixture(); return; }
  if (action === 'retry') { location.reload(); return; }
  if (action === 'first-case') {
    const first = defaultCase();
    if (first) selectCase(first.id, { push: 'push' });
    return;
  }
  if (action === 'close-sealed') {
    const first = defaultCase();
    if (first) selectCase(first.id, { push: 'push' });
    else applyHash();
    return;
  }
  if (action === 'toggle-dim') {
    const key = act.getAttribute('data-dim');
    if (!key) return;
    if (state.openDims.has(key)) state.openDims.delete(key); else state.openDims.add(key);
    renderAll();
    return;
  }
  if (action === 'toggle-gap-item') {
    const idx = act.getAttribute('data-gap-index');
    if (state.openGaps.has(idx)) state.openGaps.delete(idx); else state.openGaps.add(idx);
    renderAll();
    return;
  }
  if (action === 'scroll-dim') {
    const key = act.getAttribute('data-dim');
    scrollPanelTo('B', '#b-dim-' + key);
    return;
  }
  if (action === 'scroll-binding') {
    const sec = act.getAttribute('data-section');
    scrollPanelTo('B', '#b-bind-' + sec);
    return;
  }
  if (action === 'expand-requirement') {
    const q = $('#requirementQuote');
    if (!q) return;
    const open = q.classList.toggle('is-open');
    act.textContent = open ? '收起原文' : '展开原文';
    act.setAttribute('aria-expanded', String(open));
    return;
  }
  if (action === 'open-sources') { openSources(); return; }
  if (action === 'focus-search') { openCasePopover(); return; }
}

function onDocumentKeydown(e) {
  const tag = (e.target && e.target.tagName || '').toLowerCase();
  const typing = tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable);
  if (e.key === 'Escape') {
    const anchor = document.activeElement;
    if (anchor && anchor.getAttribute && anchor.getAttribute('data-action') === 'toggle-gap' && state.gapOnly) { toggleGapOnly(); return; }
    if (state.tipKey) { closeTip(); return; }
    if (state.sourcesOpen) { closeSources(); return; }
    if (state.listOpen) { closeCasePopover(); return; }
    if (document.body.classList.contains('drawer-open')) {
      document.body.classList.remove('drawer-open');
      state.drawerOpen = false;
      $('#drawerBtn').setAttribute('aria-expanded', 'false');
      $('#caseScrim').hidden = true;
      return;
    }
    return;
  }
  if (typing) return;
  if (e.key === '[') { e.preventDefault(); navigateCase(-1); return; }
  if (e.key === ']') { e.preventDefault(); navigateCase(1); return; }
  if (e.key === '/') { e.preventDefault(); openCasePopover(); return; }
  if (e.key === '?') { e.preventDefault(); openSources(); return; }
  if ((e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') && e.target && e.target.id === 'caseTrigger' && !state.listOpen) {
    e.preventDefault();
    openCasePopover();
  }
}

function setView(view) {
  state.view = view;
  const ws = $('#workspace');
  if (ws) ws.setAttribute('data-view', view);
  $$('#mobileTabs [data-view-btn]').forEach((btn) => btn.setAttribute('aria-selected', String(btn.getAttribute('data-view-btn') === view)));
  const target = $('#block-' + view.toLowerCase());
  if (target && window.innerWidth < 768) target.scrollIntoView({ block: 'start', behavior: 'auto' });
}

function scrollPanelTo(panel, selector) {
  const scroller = $(panel === 'B' ? '#panelB' : panel === 'C' ? '#panelC' : '#panelA');
  let el = selector === '#panelTop' ? scroller : scroller.querySelector(selector);
  if (!el && panel === 'B' && selector === '#b-bind-contract') el = scroller.querySelector('#b-bind');
  if (!el && panel === 'B') el = scroller.querySelector('#b-bind');
  if (!el) return;
  if (window.innerWidth < 768 && panel !== 'A') setView(panel);
  const container = $(panel === 'B' ? '#block-b' : panel === 'C' ? '#block-c' : '#block-a');
  if (window.innerWidth < 768) {
    if (container) container.scrollIntoView({ block: 'start' });
    setTimeout(() => flashElement(el), 60);
    return;
  }
  const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 8;
  scroller.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
  flashElement(el);
}

function flashElement(el) {
  el.classList.remove('is-highlight');
  void el.offsetWidth;
  el.classList.add('is-highlight');
  setTimeout(() => el.classList.remove('is-highlight'), 950);
}

/* ---------------------------------------------------------------- boot */
function boot() {
  const loaded = loadSnapshot();
  state.data = loaded.data;
  state.dataError = (loaded.problems && loaded.problems.length) ? loaded.problems[0] : null;
  state.dataWarn = loaded.warn || null;
  SNAPSHOT = {
    generatedAt: state.data && state.data.generatedAt || null,
    validation: state.data && state.data.validation || null,
    freezeChecks: loaded.freezeChecks || [],
    problems: loaded.problems || []
  };
  if (state.data) {
    CASE_INDEX = new Map((state.data.cases || []).map((c) => [c.id, c]));
    const first = defaultCase();
    state.caseId = first ? first.id : null;
    state.splitTab = 'public';
  }
  state.view = window.innerWidth < 768 ? 'B' : 'B';
  wireEvents();
  applyHash({ initial: true });
  if (!parseHash().caseId && state.caseId) writeHash('replace');
  measureChrome();
  renderAll();
  document.body.classList.remove('is-booting');
  if (state.dataError) announce('数据校验失败：' + state.dataError.title);
}

window.__P11__ = {
  get data() { return state.data; },
  getState() {
    return {
      caseId: state.caseId,
      caseError: state.caseError,
      fixture: state.fixture,
      gapOnly: state.gapOnly,
      splitTab: state.splitTab,
      caseCount: state.data ? state.data.cases.length : 0,
      constants: HELDOUT,
      freezeChecks: SNAPSHOT.freezeChecks
    };
  },
  selectCase(id, opts) { selectCase(id, opts || { push: 'push' }); },
  setGapOnly(v) { if (!!v !== state.gapOnly) toggleGapOnly(); },
  selectView(v) { setView(v); },
  openCasePicker() { openCasePopover(); },
  openSources() { openSources(); },
  closeAll() { closeTip(); closeSources(); closeCasePopover(); }
};

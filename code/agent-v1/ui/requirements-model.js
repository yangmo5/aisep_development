/* Generic requirements authoring. All untrusted values stay in DOM text/value. */
import {el, clear, prettyJson} from './dom.js';
import {api as defaultApi} from './api.js';
import {
  buildCommandForm, buildQueryList, projectQueryRows, describeInteractionObservation,
  locateSourceObligations, interactionSubject, parseActorRoles, subjectRoleCompatibility,
  queryById, actionById, STATUS_LABELS,
} from './requirements-query.js';
import {
  createInteractionTrace, appendCommandStep, appendQueryStep, resetInteractionTrace, traceStale,
  validateTraceActualOnly, serializeTraceForSave, diffWorlds, traceObjectHash, traceWorldHash,
  INTERACTION_TRACE_SCHEMA, INTERACTION_TRACE_MODES,
} from './requirements-trace.js';

const array = value => Array.isArray(value) ? value : [];
const text = value => typeof value === 'string' ? value : value?.message || value?.text || value?.code || prettyJson(value);
const fullWidth = {width: '100%', boxSizing: 'border-box'};
const preStyle = {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '420px', overflow: 'auto'};
const groups = ['goals', 'terms', 'roles', 'entities', 'actions', 'constraints', 'qualities', 'questions', 'acceptance', 'scenarios'];
const groupLabels = {goals: '目标', terms: '术语', roles: '角色', entities: '实体', actions: '动作', constraints: '约束', qualities: '质量要求', questions: '澄清问题', acceptance: '验收标准', scenarios: '独立场景'};
const identity = state => JSON.stringify([state?.model || null, state?.sourceCurrent !== false, state?.questionDispositions || null, state?.questionDispositionEvaluation || null]);
const semanticIdentity = state => state?.compilation?.semanticHash || JSON.stringify({...state?.model, presentation: undefined});
const packageFingerprint = state => JSON.stringify([state?.revision ?? 0, state?.sourceCurrent !== false, state?.model, state?.compilation, state?.templates, state?.questionDispositions, state?.questionDispositionEvaluation, state?.approval, state?.run]);
const dispositionReviewIdentity = state => JSON.stringify([state?.revision ?? 0, identity(state), state?.reviewReadiness, state?.compilation?.readiness?.review]);

function objects(model) {
  return groups.flatMap(group => array(model?.[group]).flatMap(item => [item, ...array(item.fields), ...array(item.inputFields), ...array(item.steps).map(step => ({...step, sourceRefs: item.sourceRefs}))]));
}
function objectIds(model) {return objects(model).map(item => item.id).filter(value => typeof value === 'string' && value);}
function section(title, ...children) { return el('section', {class: 'gate-card'}, el('h3', {text: title}), ...children); }
function details(title, ...children) { return el('details', {}, el('summary', {text: title}), ...children); }
function list(values, empty = '暂无记录') { return array(values).length ? el('ul', {}, ...values.map(value => el('li', {text: text(value)}))) : el('p', {class: 'pane-sub', text: empty}); }

/** A separate mount preserves its drafts across sales specialization updates. */
export function renderRequirementsModelPanel(container, {projectId, api = defaultApi, toast, view, onError} = {}) {
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/requirements-model`;
  let state = view || {initialized: false, revision: 0};
  let loaded = Boolean(view);
  let busy = false;
  let errorText = '';
  let statusText = '';
  let draftText = state.model ? prettyJson(state.model) : '';
  let draftBaseText = draftText;
  let draftRevision = state.revision ?? 0;
  let draftIdentity = identity(state);
  let renderEpoch = 0;
  let stateEpoch = 0;
  let controls = [];
  let draftStatus;
  let title = '';
  let sourceText = '';
  let feedback = '';
  let review = '';
  const answers = new Map();
  const coverage = new Map();
  const reviewedDispositionHashes = new Map();
let obligationReviewHash = null;
let obligationAmendEdits = '[]';
let obligationAmendReason = '';
  let packageReceipt = null;
  let packageIdentity = '';
  let previousReview = '';
  let syncReview = '';
  let previousSyncReview = '';
  let exploreAction = array(state.model?.actions)[0]?.id || '';
  let exploreState = '{}';
  let exploreInput = '{}';
  let exploreRoles = '';
  let observation = null;
  // T08 结构化语义预览状态（纯投影 + 类型表单草稿；执行仍走 perform('explore')）
  let semanticDraft = null;
  let semanticAction = '';
  let semanticWorldJSON = '{}';
  let semanticInputJSON = '{}';
  let semanticJSONDirty = false;
  let semanticJSONStatus = '';
  let semanticValidation = null;
  let semanticHistory = [];
  let semanticCompareIndex = 0;
  let semanticObservation = null;
  let semanticFeedbackTarget = '';
  let semanticFeedbackText = '';
  let semanticFeedbackPreview = null;
  let semanticFeedbackStatus = '';
  let semanticNodes = null;
  let semanticRenderView = null;
  let compilationRun = view?.compilationRun || null;
  let compilationRunIdentity = identity(state);
  let refreshWaiters = [];
  // T10 交互观察轨迹/查询列表状态（全部为 actual；expect 由独立人工动作输入）
  let trace = null;
  let traceMode = 'synthetic';
  let traceRoles = '';
  let traceActorId = '';
  let traceWorldJSON = '{}';
  let commandActionId = '';
  let commandInputJSON = '{}';
  let queryId = '';
  let queryInputJSON = '{}';
  let commandObservation = null;
  let queryObservation = null;
  let traceStatus = '';
  let traceError = '';
  let savedTraceId = '';
  let savedTraceSummary = null;
  let acceptanceExpectedJSON = '';
  let acceptanceBasis = '';
  let acceptanceConfirm = false;
  let acceptanceScenarioLink = '';
  let acceptanceReceipt = null;
  let structuredFeedbackTarget = '';
  let structuredFeedbackText = '';
  let structuredFeedbackMode = 'current';
  let structuredFeedbackConflict = null;
  let structuredFeedbackStatus = '';

  const dirty = () => draftText !== draftBaseText;
  const staleDraft = () => dirty() && (draftRevision !== (state.revision ?? 0) || draftIdentity !== identity(state));
  const writable = () => loaded && state.initialized && state.sourceCurrent !== false && !dirty();
  const pendingDispositions = () => array(state.questionDispositionEvaluation?.pendingSourceResolutions);
  // N07: composed scenarios are the authority once the candidate is composed; the legacy
  // `model.scenarios` array is only a compatibility projection (usually empty). A query-only
  // composed project counts its declared scenarios here, and the legacy model/1|2 path keeps
  // its original condition.
  const runnableScenarioCount = () => {
    if (state.specification) {
      const composed = state.specification?.counts?.scenarios;
      if (Number.isSafeInteger(composed)) return composed;
    }
    return array(state.model?.scenarios).length;
  };
  const runnableSimulationReady = () => {
    if (state.specification) {
      const composed = state.specification?.readiness?.simulation?.ready;
      if (typeof composed === 'boolean') return composed;
      return state.composition?.validation?.gates?.scenarios?.ok === true;
    }
    return state.compilation?.readiness?.simulation?.ready === true;
  };
  const reviewReady = () => state.reviewReadiness?.ready === true || (!state.reviewReadiness && (state.compilation?.readiness?.review?.ready === true || (!state.compilation?.readiness?.review && state.questionDispositionEvaluation?.readyForReview === true)));
  const mappedDispositionReviews = () => pendingDispositions().filter(item => reviewedDispositionHashes.get(item.id) === item.proposalHash).map(item => ({id: item.id, proposalHash: item.proposalHash}));
  const dispositionsReviewed = () => mappedDispositionReviews().length === pendingDispositions().length;
 const obligationReviewSubmittable = () => !state.assessment || state.assessment.ready === true || (state.sourceObligations && array(state.assessment?.blockers).length > 0 && array(state.assessment?.blockers).every(blocker => blocker?.code === 'SOURCE_OBLIGATION_REVIEW_REQUIRED') && (state.sourceObligationEvaluation?.reviewCurrent === true || obligationReviewHash === state.sourceObligationEvaluation?.ledgerHash));
  const mappedCoverage = () => array(state.model?.sources).map(source => {
    const entry = coverage.get(source.id) || {};
    return {sourceId: source.id, objectIds: [...new Set(String(entry.objects || '').split(/[\s,，]+/).filter(Boolean))], rationale: String(entry.rationale || '').trim()};
  });
  const coverageComplete = () => {
    const lookup = new Map(objects(state.model).map(item => [item.id, item]));
    const entries = mappedCoverage();
    return entries.length > 0 && entries.every(entry => entry.objectIds.length > 0 && entry.objectIds.every(id => array(lookup.get(id)?.sourceRefs).includes(entry.sourceId)) && entry.rationale);
  };
  function draftMessage() {
    if (staleDraft()) return '服务端版本或来源已变化。未保存候选已保留，请复制草稿后明确丢弃并重新核对当前版本；当前草稿不能直接覆盖较新版本。';
    if (dirty()) return '候选尚未保存。请先保存并审查诊断，再进行人工批准、独立模拟或导出。';
    return '当前显示已保存候选；保存候选不会自动批准需求。';
  }
  function updateControls() {
    container.setAttribute('aria-busy', String(busy));
    for (const {node, enabled} of controls) node.disabled = busy || !enabled();
    if (draftStatus) draftStatus.textContent = draftMessage();
  }
  function adopt(payload, {saved = false} = {}) {
    if (!payload || typeof payload !== 'object') return false;
    if (Number.isFinite(payload.revision) && Number.isFinite(state.revision) && payload.revision < state.revision) return false;
    const nextIdentity = identity(payload);
    if (dispositionReviewIdentity(payload) !== dispositionReviewIdentity(state) || payload.sourceCurrent === false) reviewedDispositionHashes.clear();
    if (payload.sourceCurrent === false && (payload.sourceDrift?.contentHash !== state.sourceDrift?.contentHash || payload.sourceDrift?.valid !== state.sourceDrift?.valid)) {
      if (syncReview.trim()) previousSyncReview = syncReview;
      syncReview = '';
    }
    if (semanticIdentity(payload) !== semanticIdentity(state)) {
      exploreState = '{}'; exploreInput = '{}'; exploreRoles = ''; observation = null;
      resetSemanticPreview();
    }
    if (nextIdentity !== identity(state)) {
      if (review.trim() || [...coverage.values()].some(item => item.objects || item.rationale)) previousReview = prettyJson({reviewText: review, coverage: mappedCoverage()});
      review = ''; coverage.clear();
      for (const id of answers.keys()) {
        const before = array(state.model?.questions).find(question => question.id === id);
        const after = array(payload.model?.questions).find(question => question.id === id);
        if (!after || after.answer || JSON.stringify(before) !== JSON.stringify(after)) answers.delete(id);
      }
    }
    const retainDraft = dirty() && !saved;
    state = payload;
    loaded = true;
    stateEpoch += 1;
    if (payload.compilationRun) {compilationRun = payload.compilationRun; compilationRunIdentity = nextIdentity;}
    if (!retainDraft) {
      draftText = state.model ? prettyJson(state.model) : '';
      draftBaseText = draftText;
      draftRevision = state.revision ?? 0;
      draftIdentity = nextIdentity;
    }
    return true;
  }
  function explainError(error) {
    const payload = error?.payload;
    const code = payload?.code || payload?.errorCode || (typeof payload?.error === 'string' ? payload.error : '');
    const explanation = typeof payload?.message === 'string' && payload.message.trim() ? payload.message : error?.message || '通用需求操作失败';
    return `${explanation}${error?.status ? `（HTTP ${error.status}）` : ''}${code ? ` · ${code}` : ''}`;
  }
  function reportError(error) {
    errorText = explainError(error);
    if (typeof toast === 'function') toast(errorText, 'danger');
    if (typeof onError === 'function') onError(error);
  }
  function continueQueuedRefresh() {
    if (!refreshWaiters.length) return;
    const waiters = refreshWaiters; refreshWaiters = [];
    // GET does not emit model writes, so an event during a mutation causes one
    // follow-up read without creating a refresh loop from our own write event.
    void refresh().then(payload => {for (const resolve of waiters) resolve(payload);}, () => {for (const resolve of waiters) resolve(null);});
  }
  async function refresh() {
    if (busy) return new Promise(resolve => refreshWaiters.push(resolve));
    busy = true; updateControls();
    try {
      const payload = await api.getJson(endpoint);
      adopt(payload); errorText = '';
      return payload;
    } catch (error) { reportError(error); return null; }
    finally { busy = false; render(); continueQueuedRefresh(); }
  }
  async function perform(action, body = {}, options = {}) {
    if (busy) return;
    const epoch = stateEpoch;
    const expectedRevision = action === 'replace' ? draftRevision : (state.revision ?? 0);
    busy = true; errorText = ''; statusText = '';
    if (action === 'compile') {statusText = 'AI 正在梳理原话、形成候选与澄清问题…'; render();}
    else updateControls();
    try {
      const payload = action === 'compile'
        ? await api.postJson(`${endpoint}/compile`, {expectedRevision})
        : await api.postJson(endpoint, {action, expectedRevision, ...body});
      const current = stateEpoch === epoch || payload?.revision > state.revision;
      if (!current) {statusText = '当前模型在操作期间已更新，请核对较新候选。'; return;}
      adopt(payload, {saved: action === 'replace'});
      if (action === 'export') {packageReceipt = payload?.result || null; packageIdentity = packageFingerprint(state); statusText = '已生成可审查的版本化需求包。';}
      else if (action === 'replace') statusText = '候选已保存；请核对诊断、来源覆盖和独立期望。';
      else if (action === 'answer') {answers.delete(body.questionId); statusText = '回答已作为新的来源记录，请审查候选模型。';}
      else if (action === 'feedback') {feedback = ''; statusText = '原始反馈已保留为来源；模型修改仍需明确提案与人工批准。';}
      else if (action === 'approve') statusText = '已记录本次人工审查。独立模拟和外部验证状态单独显示。';
      else if (action === 'sync-source') {
        syncReview = '';
        statusText = payload?.result?.sourceSync?.historyMode === 'metadata-only'
          ? '已同步文件格式或元数据变化，未新增原话来源。候选语义未变化，请核对当前诊断与证据状态。'
          : '已追加当前导入来源并保留历史原话。请重新解释候选、审查覆盖与人工批准。';
      }
      else if (action === 'import-history') statusText = '已按顺序保留项目历史原始反馈，当前候选等待 AI 梳理与人工审查。';
      else if (action === 'compile') statusText = 'AI 梳理已返回；请审查候选、诊断与澄清问题，人工批准仍需单独完成。';
      else if (action === 'explore') {
        observation = payload?.result?.observation || null;
        if (observation?.state && typeof observation.state === 'object') exploreState = prettyJson(observation.state);
      }
      return payload;
    } catch (error) {
      statusText = '';
      const checkpoint = error?.payload;
      if (action === 'compile' && checkpoint?.compilationRun && checkpoint.model && Number.isSafeInteger(checkpoint.revision) && (stateEpoch === epoch || checkpoint.revision > state.revision)) adopt(checkpoint);
      reportError(error);
      if (typeof options.onError === 'function') {try {options.onError(error);} catch { /* 附加错误处理不得覆盖主错误 */ }}
      if (error?.status === 409) {
        try {adopt(await api.getJson(endpoint));} catch (refreshError) {errorText += `；读取当前版本失败：${explainError(refreshError)}`;}
      }
    } finally {busy = false; render(); continueQueuedRefresh();}
  }
  function button(name, label, handler, enabled = () => true, primary = false) {
    const epoch = renderEpoch;
    const node = el('button', {type: 'button', class: `btn small ${primary ? 'primary' : 'ghost'}`, 'data-requirements-model-action': name, text: label,
      on: {click: async () => {if (busy || epoch !== renderEpoch || !enabled()) return; await handler();}}});
    controls.push({node, enabled});
    return node;
  }
  function field(name, label, value, onValue, {rows = 3, input = false, enabled = () => true} = {}) {
    const epoch = renderEpoch;
    const node = el(input ? 'input' : 'textarea', {value, rows, style: fullWidth, 'aria-label': label, 'data-requirements-model-field': name});
    node.addEventListener('input', () => {if (busy || epoch !== renderEpoch || !enabled()) return; onValue(node.value); updateControls();});
    controls.push({node, enabled});
    return el('label', {style: {display: 'block', margin: '10px 0'}}, el('span', {text: label}), node);
  }
  function select(name, label, value, options, onValue, enabled = writable) {
    const epoch = renderEpoch;
    const node = el('select', {style: fullWidth, 'aria-label': label, 'data-requirements-model-field': name}, ...options.map(([id, label]) => el('option', {value: id, text: label, selected: id === value})));
    node.value = value;
    node.addEventListener('change', () => {if (busy || epoch !== renderEpoch || !enabled()) return; onValue(node.value);});
    controls.push({node, enabled});
    return el('label', {style: {display: 'block', margin: '10px 0'}}, el('span', {text: label}), node);
  }
  function renderReadiness() {
    const compilation = state.compilation || {};
    const readiness = compilation.readiness || {};
    const card = section('诊断与验证边界',
      el('p', {'data-requirements-model-readiness': 'specification', text: `规格完整性：${readiness.specification?.ready === true ? '当前通过' : pendingDispositions().length && reviewReady() ? '内容已可审查，来源解释待人工采纳' : '待补充'} · 人工批准：${state.approval?.current === true ? '当前有效' : '尚未批准或已过期'}`}),
      el('p', {'data-requirements-model-readiness': 'simulation', text: `模拟可执行性：${readiness.simulation?.ready === true ? '可运行' : '待补充或存在不支持项'} · 外部运行、性能、安全及真实业务证据：待提供。`}),
      el('p', {class: 'pane-sub', text: '规格就绪、隔离合成数据模拟通过和正式系统验证是三个不同状态。此面板不将模拟结果视为真实业务验收。'}),
      list(readiness.specification?.blockers, '规格无待补充项'), list(readiness.simulation?.blockers, '模拟无待补充项'));
    if (array(compilation.diagnostics).length) card.appendChild(details('完整编译诊断', el('pre', {style: preStyle, text: prettyJson(compilation.diagnostics)})));
    if (state.reviewReadiness || state.questionDispositionEvaluation) card.appendChild(el('p', {'data-requirements-model-readiness': 'review', text: `内容审查就绪：${reviewReady() ? '可进入最终整体审查' : '仍有待补充项'} · 已有来源处置待审 ${pendingDispositions().length} 项；来源引用校验不证明自然语言解释正确。`}));
    if (state.assessment || state.sourceObligations) {
      const obligationEvaluation = state.sourceObligationEvaluation || {};
      const counts = obligationEvaluation.counts || {};
      card.appendChild(el('p', {'data-requirements-model-readiness': 'obligations', text: obligationEvaluation.ledgerHash
        ? `逐条来源义务：${counts.total ?? 0} 条 · mapped ${counts.mapped ?? 0} · partial ${counts.partial ?? 0} · missing ${counts.missing ?? 0} · 人工审查 ${obligationEvaluation.reviewCurrent ? '当前有效' : '待审或已过期'}`
        : '逐条来源义务：尚未建立台账（旧候选须重新审查）'}));
      if (state.assessment?.needsReview) card.appendChild(el('p', {role: 'status', 'data-requirements-model-assessment': 'needs-review', text: '当前候选未通过 requirements-assessment/2 的逐条来源义务门；旧批准不作为新门通过证据。'}));
      for (const coverageItem of array(state.sourceObligationEvaluation?.sourceCoverage)) {
        if (!array(coverageItem.uncoveredRanges).length) continue;
        card.appendChild(el('p', {'data-requirements-model-uncovered': coverageItem.sourceId, text: `${coverageItem.sourceId} 仍有未分解原文区间 ${coverageItem.uncoveredRanges.length} 段，必须拆分或明确记录保留缺口后才能完成分母审查。`}));
        for (const range of coverageItem.uncoveredRanges) card.appendChild(el('blockquote', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, text: `[${range.start},${range.end}) ${range.text}`}));
      }
    }
    if (compilation.coverage) card.appendChild(details('编译器来源追踪', el('pre', {style: preStyle, text: prettyJson(compilation.coverage)})));
    if (state.templates) card.appendChild(details('工程模板来源、检查与待补充问题',
      list(state.templates.gaps, '当前选用模板无未补充输入'), el('pre', {style: preStyle, text: prettyJson(state.templates)})));
    return card;
  }
  function renderMigration() {
    const schema = state.model?.schema || '';
    if (!state.initialized || schema === 'aisep-requirements-model/2') return null;
    return section('语言版本迁移（显式、不可隐式升级）',
      el('p', {'data-requirements-model-migration': 'status', text: `当前候选语言版本：${schema || '未声明'}（v1）。迁移到 aisep-requirements-model/2 是显式步骤：以当前候选的克隆生成 v2 新版本，原有对象、id 与 sourceRefs 保留（不会凭空新增或重写业务对象；旧对象以 clone 行为保留，迁移也不复制出第二套对象身份）；世界状态字段、实体初始状态与场景语义需显式补全。迁移不生成业务回答、不创建批准或正式 run。已有来源、真实回答与问题保留，迁移后必须重新审查候选并重新人工批准。`}),
      el('p', {class: 'pane-sub', text: '若当前项目仍在使用 v1，请不要通过编辑候选 JSON 静默升级；先完成本迁移，再按 v2 诊断继续审查。服务端仍执行原有迁移校验。'}),
      button('migrate-v2', '显式迁移到 aisep-requirements-model/2', () => perform('migrate', {targetSchema: 'aisep-requirements-model/2'}), writable, true));
  }
  function renderCompiler() {
    const card = section('AI 梳理与澄清',
      el('p', {text: '使用当前项目配置的模型，在有限调用内读取原始来源、梳理通用候选和澄清问题。此操作会保存模型提案；请随后逐条审查，人工批准和独立验收单独进行。'}),
      button('compile', 'AI 梳理与澄清', () => perform('compile'), writable, true));
    if (compilationRun) {
      const count = value => Array.isArray(value) ? value.length : Number.isFinite(value) ? value : '未提供';
      card.appendChild(el('p', {'data-requirements-model-compilation-run': 'status', text: `${compilationRunIdentity === identity(state) ? '本轮' : '历史'} AI 梳理 · ${compilationRun.status || '状态未提供'} · 模型调用 ${count(compilationRun.calls)} · 工具调用 ${count(compilationRun.toolCalls)}`}));
      if (compilationRun.summary) card.appendChild(el('p', {text: text(compilationRun.summary)}));
      if (compilationRun.usageMissing) card.appendChild(el('p', {class: 'pane-sub', text: '服务提供方未返回完整用量；无法据此核实全部 token 消耗。'}));
      card.appendChild(details('本轮调用、用量及限制', el('pre', {style: preStyle, text: prettyJson(compilationRun)})));
    }
    return card;
  }
  function renderSources() {
    return details('原始来源与用户反馈', ...array(state.model?.sources).map(source => el('section', {'data-requirements-model-source': source.id},
      el('h4', {text: `${source.id} · ${source.kind || 'source'}`}), el('p', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, text: source.text || ''}))));
  }
  function renderCandidate() {
    const card = section('候选 DSL · 人工或模型提案',
      el('p', {text: groups.map(key => `${groupLabels[key]} ${array(state.model?.[key]).length}`).join(' · ')}),
      el('p', {class: 'pane-sub', text: '可编辑完整 JSON，或让对话中的模型通过需求工具提交候选。候选只表达提案；人工审查、来源覆盖和独立验收期望须单独确认。'}),
      field('candidate', '候选需求模型 JSON', draftText, value => {draftText = value;}, {rows: 20}));
    draftStatus = el('p', {role: 'status', 'data-requirements-model-draft-status': 'true', text: draftMessage()}); card.appendChild(draftStatus);
    card.appendChild(button('save', '保存候选并编译', async () => {
      let model;
      try {model = JSON.parse(draftText);} catch (error) {errorText = `候选 JSON 无效：${error.message}`; render(); return;}
      if (!model || typeof model !== 'object' || Array.isArray(model)) {errorText = '候选必须是 JSON 对象。'; render(); return;}
      await perform('replace', {model});
    }, () => dirty() && !staleDraft() && state.sourceCurrent !== false, true));
    card.appendChild(button('discard', '丢弃未保存候选，采用当前服务端版本', () => {
      draftText = state.model ? prettyJson(state.model) : ''; draftBaseText = draftText; draftRevision = state.revision ?? 0; draftIdentity = identity(state); errorText = ''; render();
    }, () => dirty()));
    card.appendChild(details('DSL 编辑说明',
      el('p', {text: '顶层包含 sources、goals、terms、roles、entities、actions、constraints、qualities、questions、acceptance、scenarios 和 presentation。各语义对象使用稳定 id 和 sourceRefs；不要删除原始来源。actions 声明角色、输入、guard 和 effects；scenarios 独立填写初始数据、动作及 expect，不能从执行结果自动生成期望。'}),
      el('p', {text: '澄清回答会增加 user_answer 来源；原始反馈增加 feedback 来源。它们不会自动改写动作或批准模型。未能表达的需求应保留为问题或质量要求，编译诊断会说明待补充内容。'})));
    return card;
  }
  function renderQuestions() {
    const card = section('逐项澄清');
    const questions = array(state.model?.questions);
    if (!questions.length) card.appendChild(el('p', {class: 'pane-sub', text: '暂无澄清问题；请继续核对原始来源是否有遗漏。'}));
    for (const question of questions) {
      card.appendChild(el('h4', {text: `${question.id} · ${question.blocking ? '阻塞问题' : '问题'}`}));
      card.appendChild(el('p', {text: question.text || ''}));
      if (question.answer) {
        card.appendChild(el('p', {text: `已保存回答：${question.answer.text || ''}` }));
        card.appendChild(el('p', {class: 'pane-sub', text: '已保存回答保留为不可替换的原话。若含义发生变化，请新增澄清问题或原始反馈。'}));
        continue;
      }
      const evaluation = state.questionDispositionEvaluation || {};
      const pending = pendingDispositions().find(item => item.questionId === question.id);
      const accepted = array(evaluation.acceptedSourceResolutions).find(item => item.questionId === question.id);
      const stale = array(evaluation.staleSourceResolutions).filter(item => item.questionId === question.id);
      if (pending || accepted) {
        const disposition = pending || accepted;
        card.appendChild(el('p', {'data-requirements-model-question-disposition': disposition.id, text: pending ? '模型提出：已有来源覆盖，待最终审查。原问题保留，尚未形成用户回答或人工批准。' : '已依据已有来源处置，人工规格审查已采纳。原问题与真实回答历史继续保留。'}));
        card.appendChild(el('p', {text: `当前修订 ${state.revision ?? 0} · 处置 ${disposition.id} · 提案哈希 ${disposition.proposalHash}`}));
        card.appendChild(el('p', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, text: `模型解释：${disposition.rationale || ''}`}));
        for (const evidence of array(disposition.sourceEvidence)) {
          card.appendChild(el('p', {class: 'pane-sub', text: `${evidence.sourceId} · 原文范围 ${evidence.start}–${evidence.end}（UTF-16）`}));
          card.appendChild(el('blockquote', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, 'data-requirements-model-disposition-evidence': disposition.id, text: evidence.text || ''}));
        }
        card.appendChild(el('p', {class: 'pane-sub', text: pending ? '请在下方最终规格审查中逐项核对并勾选；无需重复回答已明确的业务问题。' : '来源或原问题变化会使此处置过期；新候选仍按当前版本核对。'}));
        if (pending) {
          card.appendChild(button(`reject-${disposition.id}`, '拒绝该来源解释', () => perform('review-disposition', {proposalId: disposition.id, proposalHash: disposition.proposalHash, decision: 'rejected', reviewText: review.trim()}), () => writable() && Boolean(review.trim())));
          card.appendChild(button(`revoke-${disposition.id}`, '撤销该来源解释', () => perform('review-disposition', {proposalId: disposition.id, proposalHash: disposition.proposalHash, decision: 'revoked', reviewText: review.trim()}), () => writable() && Boolean(review.trim())));
        } else if (accepted) {
          card.appendChild(button(`revoke-${disposition.id}`, '撤销已采纳的来源解释', () => perform('review-disposition', {proposalId: disposition.id, proposalHash: disposition.proposalHash, decision: 'revoked', reviewText: review.trim()}), () => writable() && Boolean(review.trim())));
        }
        continue;
      }
      if (stale.length) card.appendChild(details('历史来源解释已过期，待按当前来源重新提案', ...stale.map(item => el('pre', {style: preStyle, text: prettyJson(item)}))));
      card.appendChild(field(`answer-${question.id}`, '用自己的话回答', answers.get(question.id) || '', value => answers.set(question.id, value), {enabled: writable}));
      card.appendChild(button(`answer-${question.id}`, '保存回答为来源', () => perform('answer', {questionId: question.id, text: answers.get(question.id)}), () => writable() && Boolean(answers.get(question.id)?.trim())));
    }
    return card;
  }
  function renderExploration() {
    const actions = array(state.model?.actions);
    const selected = actions.find(item => item.id === exploreAction) || actions[0];
    exploreAction = selected?.id || '';
    const card = section('合成操作探索 · 通用原型', el('p', {text: '按照当前候选声明的动作、角色及类型操作合成数据，观察允许、拒绝或受阻的结果。结果用于澄清需求；独立验收仍使用下方场景中的人工期望。'}));
    if (!selected) {card.appendChild(el('p', {class: 'pane-sub', text: '候选尚未声明动作。请先补充实体、字段、动作及其角色、guard 与 effects。'})); return card;}
    card.appendChild(select('explore-action', '选择模型声明的动作', exploreAction, actions.map(item => [item.id, `${item.name || item.id} · ${item.id}`]), value => {
      const next = actions.find(item => item.id === value);
      if (next?.entityId !== selected.entityId) exploreState = '{}';
      exploreAction = value; exploreInput = '{}'; observation = null; render();
    }));
    card.appendChild(el('p', {class: 'mono', text: `实体：${selected.entityId || '尚未声明'} · 允许角色：${array(selected.allowedRoles).join('、') || '公开动作'}`}));
    const entity = array(state.model?.entities).find(item => item.id === selected.entityId);
    card.appendChild(details('字段及输入类型', el('pre', {style: preStyle, text: prettyJson({entityFields: array(entity?.fields), actionInputFields: array(selected.inputFields)})})));
    card.appendChild(field('explore-roles', '本次模拟角色 ID（逗号或空格分隔，不自动授权）', exploreRoles, value => {exploreRoles = value;}, {input: true, enabled: writable}));
    card.appendChild(field('explore-state', '当前合成实体状态 JSON（字段 ID → 值）', exploreState, value => {exploreState = value;}, {rows: 5, enabled: writable}));
    card.appendChild(field('explore-input', '动作输入 JSON（输入字段 ID → 值）', exploreInput, value => {exploreInput = value;}, {rows: 4, enabled: writable}));
    card.appendChild(button('explore', '执行本次合成操作', async () => {
      let entityState; let input;
      try {
        entityState = JSON.parse(exploreState); input = JSON.parse(exploreInput);
        if (!entityState || typeof entityState !== 'object' || Array.isArray(entityState) || !input || typeof input !== 'object' || Array.isArray(input)) throw new Error('状态和输入都必须是 JSON 对象。');
      } catch (error) {errorText = `合成操作参数无效：${error.message}`; render(); return;}
      await perform('explore', {entityId: selected.entityId, state: entityState, actionId: selected.id, actorRoles: exploreRoles.split(/[\s,，]+/).filter(Boolean), input});
    }, () => writable() && Boolean(selected.entityId)));
    card.appendChild(button('explore-reset', '重置本轮合成数据', () => {exploreState = '{}'; exploreInput = '{}'; exploreRoles = ''; observation = null; render();}, writable));
    if (observation) {
      card.appendChild(el('p', {role: 'status', text: `最近合成操作：${observation.status || '未返回状态'} · ${array(observation.reasonCodes).join('、') || '无拒绝原因'}`}));
      card.appendChild(details('本次操作观察（非验收结果）', el('pre', {style: preStyle, text: prettyJson(observation)})));
    }
    return card;
  }
  /* ---- T10：查询列表、连续交互（actual 轨迹）与独立验收预期保存 ---- */
  function currentSpecIdentity() {return state.specification?.identity || state.currentPins?.specIdentity || null;}
  function currentSpecHash() {return currentSpecIdentity()?.specHash || state.currentPins?.specHash || null;}
  function interactionStale() {
    if (!trace) return {stale: false, reasons: []};
    // A saved trace is bound to its save revision (save-trace itself is a new revision);
    // the in-memory steps keep their creation revision until the save receipt arrives.
    const base = savedTraceSummary?.savedRevision ?? trace.baseRevision;
    return traceStale({...trace, baseRevision: base}, {revision: state.revision, specIdentity: currentSpecIdentity()});
  }
  function interactionLists() {return buildQueryList({queries: array(state.queries), bindings: array(state.presentationBindings), model: state.model, specIdentity: currentSpecIdentity()});}
  function interactionForms() {return buildCommandForm({actions: array(state.model?.actions), model: state.model, bindings: array(state.presentationBindings)});}
  function objectByTarget(target) {
    const [kind, indexText] = String(target || '').split(':');
    const index = Number(indexText);
    if (!Number.isSafeInteger(index) || index < 0) return null;
    if (kind === 'query') {
      const query = array(state.queries)[index];
      return query ? {kind, index, object: query, id: query.id, path: `/queryModule/queries/${index}`, sourceRefs: array(query.sourceRefs), roles: array(query.allowedRoles)} : null;
    }
    const action = array(state.model?.actions)[index];
    return action ? {kind: 'action', index, object: action, id: action.id, path: `/actions/${index}`, sourceRefs: array(action.sourceRefs), roles: array(action.allowedRoles)} : null;
  }
  function traceWorldBefore(index) {
    if (!trace) return {};
    for (let position = index - 1; position >= 0; position -= 1) if (plainValue(trace.steps[position]?.world)) return trace.steps[position].world;
    return trace.initialWorld || {};
  }
  function plainValue(value) {return value !== null && typeof value === 'object' && !Array.isArray(value);}
  function resetInteractionState({rebuild = false} = {}) {
    if (rebuild) {
      trace = null; commandObservation = null; queryObservation = null; savedTraceId = ''; savedTraceSummary = null;
      acceptanceExpectedJSON = ''; acceptanceBasis = ''; acceptanceConfirm = false; acceptanceReceipt = null;
    } else if (trace) {
      trace = resetInteractionTrace(trace);
      commandObservation = null; queryObservation = null;
    }
    traceStatus = '';
    traceError = '';
  }
  function prepareInteractionTrace() {
    if (!writable()) return;
    let world;
    try {
      world = JSON.parse(traceWorldJSON);
      if (!plainValue(world)) throw new Error('初态世界必须是 JSON 对象');
    } catch (error) {traceError = `初态世界无效：${error.message}`; render(); return;}
    if (!currentSpecIdentity()) {traceError = '当前候选没有可绑定的规格身份（composed specification）；无法保存观察轨迹。'; render(); return;}
    const created = createInteractionTrace({
      revision: state.revision ?? 0,
      specIdentity: currentSpecIdentity(),
      mode: traceMode,
      initialWorld: world,
      actorId: traceActorId.trim() || null,
      actorRoles: parseActorRoles(traceRoles),
      createdAt: new Date().toISOString(),
    });
    if (!created.valid) {traceError = created.diagnostics.map(item => item.message).join('；'); render(); return;}
    trace = created.trace; commandObservation = null; queryObservation = null;
    savedTraceId = ''; savedTraceSummary = null; acceptanceReceipt = null; traceStatus = '初态已显式准备；后续步骤只记录 actual 观察。'; traceError = '';
    render();
  }
  async function runInteractionCommand() {
    if (!writable() || !trace || interactionStale().stale) return;
    const action = actionById(state.model?.actions, commandActionId);
    if (!action) {traceError = '请选择一个已声明的动作。'; render(); return;}
    let input;
    try {input = JSON.parse(commandInputJSON || '{}'); if (!plainValue(input)) throw new Error('动作输入必须是 JSON 对象');}
    catch (error) {traceError = `动作输入无效：${error.message}`; render(); return;}
    const actorRoles = parseActorRoles(traceRoles);
    const payload = await perform('explore', {entityId: action.entityId, state: trace.world, actionId: action.id, actorRoles, input});
    const observation = payload?.result?.observation;
    if (!observation) return;
    trace = appendCommandStep(trace, {actionId: action.id, actorRoles, input, observation});
    commandObservation = observation; traceStatus = `命令 ${action.id} 实际结果：${STATUS_LABELS[observation.status] || observation.status}`; traceError = '';
    render();
  }
  async function runInteractionQuery() {
    if (!writable() || !trace || interactionStale().stale) return;
    const list = interactionLists().lists.find(item => item.queryId === queryId);
    if (!list) {traceError = '请选择一个已声明的查询。'; render(); return;}
    let input;
    try {input = JSON.parse(queryInputJSON || '{}'); if (!plainValue(input)) throw new Error('查询输入必须是 JSON 对象');}
    catch (error) {traceError = `查询输入无效：${error.message}`; render(); return;}
    const actorRoles = parseActorRoles(traceRoles);
    const actorId = traceActorId.trim() || null;
    const payload = await perform('explore-query', {queryId: list.queryId, world: trace.world, actorRoles, actorId, input});
    const observation = payload?.result?.observation;
    if (!observation) return;
    trace = appendQueryStep(trace, {queryId: list.queryId, actorRoles, actorId, input, observation});
    queryObservation = observation; traceStatus = `查询 ${list.queryId} 实际结果：${STATUS_LABELS[observation.status] || observation.status}`; traceError = '';
    render();
  }
  async function saveInteractionTrace() {
    if (!writable() || !trace || interactionStale().stale) return;
    if (!array(trace.steps).length) {traceError = '空轨迹没有可保存的实际观察。'; render(); return;}
    if (!validateTraceActualOnly(trace).valid) {traceError = '轨迹包含非 actual 字段，拒绝保存。'; render(); return;}
    const payload = await perform('save-trace', {trace: serializeTraceForSave(trace)});
    if (!payload?.result?.trace) return;
    savedTraceId = payload.result.trace.id; savedTraceSummary = payload.result.trace;
    traceStatus = '观察轨迹已保存（仅 actual，不含期望/批准）。验收预期仍需单独输入并确认。'; traceError = '';
    render();
  }
  async function submitAcceptanceSuggestion() {
    if (!writable() || !savedTraceId || interactionStale().stale) return;
    let expected;
    try {expected = JSON.parse(acceptanceExpectedJSON); if (!plainValue(expected)) throw new Error('期望必须是 JSON 对象');}
    catch (error) {traceError = `期望 JSON 无效：${error.message}`; render(); return;}
    const scenarioId = `suggestion.${String(savedTraceId).replace(/[^A-Za-z0-9._-]/g, '_')}`;
    const sourceRefs = [...new Set(array(trace.steps).flatMap(step => step.kind === 'query'
      ? array((array(state.queries).find(query => query.id === step.queryId) || {}).sourceRefs)
      : array((array(state.model?.actions).find(action => action.id === step.actionId) || {}).sourceRefs)).filter(ref => array(state.model?.sources).some(source => source.id === ref)))];
    const payload = await perform('create-acceptance-suggestion', {
      traceId: savedTraceId, scenarioId, name: `交互观察验收建议 ${savedTraceId.slice(-8)}`,
      expected, basis: acceptanceBasis.trim(), confirmed: acceptanceConfirm === true,
      sourceRefs, acceptanceIds: acceptanceScenarioLink ? [acceptanceScenarioLink] : [],
    });
    if (!payload?.result) return;
    acceptanceReceipt = payload.result;
    acceptanceExpectedJSON = ''; acceptanceBasis = ''; acceptanceConfirm = false;
    traceStatus = '验收建议已写为 draft 场景与待审阅记录；批准/validated/run/export 门仍关闭，需另行审查。'; traceError = '';
    render();
  }
  async function submitStructuredFeedback() {
    if (!writable()) return;
    const target = objectByTarget(structuredFeedbackTarget);
    if (!target) {structuredFeedbackStatus = '请选择反馈定位对象。'; render(); return;}
    if (!structuredFeedbackText.trim()) {structuredFeedbackStatus = '请填写用户原话（不能为空）。'; render(); return;}
    const context = {
      specHash: currentSpecHash(),
      objectId: target.id,
      objectHash: traceObjectHash(target.object),
      path: target.path,
      worldHash: trace ? traceObjectHash(trace.world) : null,
      inputHash: null,
      queryId: target.kind === 'query' ? target.id : null,
      actionId: target.kind === 'action' ? target.id : null,
    };
    const payload = await perform('feedback', {text: structuredFeedbackText, context, mode: structuredFeedbackMode}, {
      onError: error => {
        if (Number(error?.status) === 409) {
          structuredFeedbackConflict = error?.payload?.conflict || null;
          if (typeof error?.payload?.preservedRawText === 'string') structuredFeedbackText = error.payload.preservedRawText;
          structuredFeedbackStatus = '反馈已被并发版本/对象变化拒绝（409）：输入框保留你的原话，请刷新到当前版本后重新提交，或显式以 historical 模式保存历史反馈。';
        } else structuredFeedbackStatus = `结构化反馈未保存：${error?.message || '未知错误'}`;
      },
    });
    if (!payload) return;
    structuredFeedbackText = ''; structuredFeedbackConflict = null;
    structuredFeedbackStatus = '用户原话已作为新来源保存（定位信息在 context 中，不拼进原话）；不改规则、不批准。';
    render();
  }
  function renderInteractionTraceCard() {
    const stale = interactionStale();
    const lists = interactionLists();
    const forms = interactionForms();
    const card = section('查询列表、连续交互与独立验收预期（T10）');
    card.setAttribute('data-requirements-interaction', 'workspace');
    card.appendChild(el('p', {class: 'pane-sub', text: '原型是 DSL 的交互投影：命令表单绑定动作输入，查询列表绑定查询与投影；所有操作调用同一执行器。轨迹只保存实际观察（actual）；验收预期必须单独输入并由人工确认，保存轨迹不等于接受。'}));
    if (!state.specification) {
      card.appendChild(el('p', {role: 'status', 'data-requirements-interaction': 'unavailable', text: '当前候选尚未组合（无 state.specification）：请先执行 model/2 迁移与 migrate-specification，才能绑定查询/展示身份并保存观察轨迹。'}));
      return card;
    }
    if (traceError) card.appendChild(el('p', {role: 'alert', class: 'gate-ai-error', 'data-requirements-interaction': 'error', text: traceError}));
    if (traceStatus) card.appendChild(el('p', {role: 'status', 'data-requirements-interaction': 'trace-status', text: traceStatus}));
    if (stale.stale) card.appendChild(el('p', {role: 'alert', class: 'gate-ai-error', 'data-requirements-interaction': 'stale', text: `旧轨迹（只读）：${stale.reasons.join('、')}。刷新后不会自动套用旧观察；请点击“复位并显式重建”按当前候选重新准备初态与步骤。`}));
    if (lists.diagnostics.length) card.appendChild(details(`展示绑定诊断（${lists.diagnostics.length}）`, el('pre', {style: preStyle, text: prettyJson(lists.diagnostics)})));
    // 1) 合成主体/初态准备
    card.appendChild(select('trace-mode', '观察模式（合成/真实请求）', traceMode, INTERACTION_TRACE_MODES.map(mode => [mode, mode === 'synthetic' ? 'synthetic（合成模型世界，非客户验收）' : 'real_request（真实请求标记；不会因此变成验收证据）']), value => {traceMode = value; render();}, () => writable() && !stale.stale));
    card.appendChild(field('trace-roles', '本次合成主体角色 ID（逗号/空格分隔，不自动授权）', traceRoles, value => {traceRoles = value;}, {input: true, enabled: () => writable() && !stale.stale}));
    card.appendChild(field('trace-actor-id', '本次合成主体 ID（可选；只用于查询权限，不读取 input）', traceActorId, value => {traceActorId = value;}, {input: true, enabled: () => writable() && !stale.stale}));
    card.appendChild(field('trace-world', '显式初态世界 JSON（字段 ID → 值；必须自己准备）', traceWorldJSON, value => {traceWorldJSON = value;}, {rows: 4, enabled: () => writable() && !stale.stale}));
    card.appendChild(button('trace-prepare', '显式准备初态并开始轨迹', prepareInteractionTrace, () => writable() && !stale.stale));
    card.appendChild(button('trace-reset', stale.stale ? '复位并显式重建（丢弃旧只读轨迹）' : '复位到该轨迹初态（不污染模型）', () => {resetInteractionState({rebuild: stale.stale}); render();}, () => writable() && (Boolean(trace) || stale.stale)));
    // 2) 查询列表（列序来自 presentation binding；行字段来自查询 projection）
    card.appendChild(el('h4', {text: `查询列表（${lists.lists.length}）：绑定渲染，行字段只来自查询 projection`}));
    const roleText = traceRoles.trim() ? `本次主体角色：${parseActorRoles(traceRoles).join('、')}` : '本次主体角色：未指定（公开查询）';
    card.appendChild(el('p', {class: 'pane-sub', text: roleText}));
    const queryOptions = lists.lists.map(item => [item.queryId, `${item.name} · 列 ${item.columns.map(column => column.fieldId).join('、') || '（未绑定结果字段）'}`]);
    if (!queryOptions.length) card.appendChild(el('p', {class: 'pane-sub', text: '当前候选没有声明查询；查询观察需要 queryModule.queries。'}));
    else {
      const selectedQuery = lists.lists.some(item => item.queryId === queryId) ? queryId : lists.lists[0].queryId;
      queryId = selectedQuery;
      card.appendChild(select('trace-query', '选择模型声明的查询', selectedQuery, queryOptions, value => {queryId = value; render();}, () => writable() && !stale.stale));
      const list = lists.lists.find(item => item.queryId === selectedQuery);
      card.appendChild(el('p', {'data-requirements-query-list': list.queryId, text: `绑定 ${list.bindingId || '（缺少 presentation binding：使用 resultType 默认列）'} · 列序 ${list.columns.map(column => column.fieldId).join('→') || '无'} · 声明允许角色 ${list.allowedRoles.join('、') || '公开'} · ${subjectRoleCompatibility(interactionSubject({actorRoles: parseActorRoles(traceRoles)}), list.allowedRoles).note}`}));
      if (list.columns.some(column => !column.controlId)) card.appendChild(el('p', {class: 'pane-sub', text: '缺少绑定控件 id 的列只读显示字段值；控件 id 由 presentation binding 提供。'}));
      card.appendChild(field('trace-query-input', '查询输入 JSON（查询声明输入字段 → 值）', queryInputJSON, value => {queryInputJSON = value;}, {rows: 3, enabled: () => writable() && !stale.stale}));
      card.appendChild(button('trace-query-run', '执行查询观察（只读，不写模型）', runInteractionQuery, () => writable() && !stale.stale && Boolean(trace)));
      if (queryObservation && queryObservation.queryId === list.queryId) {
        const projection = projectQueryRows(list, queryObservation);
        card.appendChild(el('p', {role: 'status', 'data-requirements-query-status': projection.status || 'unknown', text: `${STATUS_LABELS[projection.status] || projection.status} · ${projection.reasonCodes.join('、') || '无 reasonCodes'} · rows=${projection.allowed ? projection.rows.length : 'null'} · 世界不变=${projection.worldUnchanged ? '是' : '否'} · 世界 hash ${String(queryObservation.worldHashAfter || queryObservation.identity?.worldHash || '').slice(0, 16)}…`}));
        if (projection.allowed) {
          const table = el('table', {class: 'table', 'data-requirements-query-rows': list.queryId});
          const head = el('tr'); for (const column of projection.columns) head.appendChild(el('th', {text: `${column.label}（${column.fieldId}）`}));
          table.appendChild(head);
          for (const row of projection.rows) {const line = el('tr'); for (const cell of row.cells) line.appendChild(el('td', {text: cell.present ? String(cell.value) : '（未返回）'})); table.appendChild(line);}
          card.appendChild(table);
        }
        if (projection.diagnostics.length) card.appendChild(details(`查询结果诊断（${projection.diagnostics.length}）`, el('pre', {style: preStyle, text: prettyJson(projection.diagnostics)})));
        const located = locateSourceObligations({sourceRefs: list.sourceRefs, objectId: list.queryId, ledger: state.sourceObligations});
        card.appendChild(el('p', {'data-requirements-query-obligations': located.located ? 'located' : 'missing', text: located.located ? `来源义务定位：${located.matches.map(item => item.obligationId || item.sourceId).join('、')}` : '来源义务定位：当前查询 sourceRefs 未定位到义务（观察不等于义务已覆盖）。'}));
      }
    }
    // 3) 命令表单（按绑定渲染声明输入）
    card.appendChild(el('h4', {text: '命令执行（同一 explore 执行器；连续步骤使用上一步后态）'}));
    const actionOptions = array(state.model?.actions).map((action, index) => [action.id, `${action.name || action.id} · ${forms.forms.find(form => form.actionId === action.id)?.bound ? '已绑定表单' : '缺少 command-form 绑定'}`]);
    if (!actionOptions.length) card.appendChild(el('p', {class: 'pane-sub', text: '当前候选没有声明动作。'}));
    else {
      const selectedAction = array(state.model?.actions).some(action => action.id === commandActionId) ? commandActionId : state.model.actions[0].id;
      commandActionId = selectedAction;
      card.appendChild(select('trace-command-action', '选择模型声明的动作', selectedAction, actionOptions, value => {commandActionId = value; render();}, () => writable() && !stale.stale));
      const form = forms.forms.find(item => item.actionId === selectedAction);
      card.appendChild(el('p', {'data-requirements-command-form': selectedAction, text: `输入控件：${form?.inputFields.map(item => `${item.name}（${item.inputFieldId}，${item.control}${item.controlId ? `，绑定 ${item.controlId}` : ''}）`).join('；') || '无声明输入'} · 允许角色 ${form?.allowedRoles.join('、') || '公开'} · ${subjectRoleCompatibility(interactionSubject({actorRoles: parseActorRoles(traceRoles)}), form?.allowedRoles || []).note}`}));
      card.appendChild(field('trace-command-input', '动作输入 JSON（声明输入字段 → 值）', commandInputJSON, value => {commandInputJSON = value;}, {rows: 3, enabled: () => writable() && !stale.stale}));
      card.appendChild(button('trace-command-run', '执行命令观察（实际结果只记录，不写期望）', runInteractionCommand, () => writable() && !stale.stale && Boolean(trace)));
    }
    // 4) 连续步骤：三态 + 完整差异 + 来源义务定位
    if (trace) {
      card.appendChild(el('h4', {text: `连续步骤（${array(trace.steps).length}）：实际观察，不自动成为验收预期`}));
      for (const step of array(trace.steps)) {
        const line = el('section', {'data-requirements-trace-step': String(step.index), 'data-requirements-trace-status': step.status});
        line.appendChild(el('p', {text: `步骤 ${step.index + 1} · ${step.kind === 'query' ? `查询 ${step.queryId}` : `命令 ${step.actionId}`} · 主体角色 ${array(step.actorRoles).join('、') || '公开'}${step.actorId ? ` · 主体 ${step.actorId}` : ''} · 输入 ${prettyJson(step.input)}`}));
        line.appendChild(el('p', {class: 'pane-sub', text: `实际结果：${STATUS_LABELS[step.status] || step.status} · reasonCodes ${array(step.reasonCodes).join('、') || '无'} · 世界 hash ${String(step.worldHash || '').slice(0, 16)}…${step.kind === 'query' ? ` · rows=${step.status === 'allowed' ? array(step.rows).length : 'null'} · 世界不变=${step.worldUnchanged ? '是' : '否'}` : ` · 世界不变=${step.worldUnchanged ? '是' : '否'}`}`}));
        if (step.kind === 'command' && !step.worldUnchanged) {
          const changes = diffWorlds(traceWorldBefore(step.index), step.world);
          line.appendChild(el('p', {class: 'pane-sub', text: changes.length ? `完整后态差异：${changes.map(change => `${change.path} ${prettyJson(change.before)} → ${prettyJson(change.after)}`).join('；')}` : '没有字段变化'}));
        }
        const target = step.kind === 'query' ? {sourceRefs: array((array(state.queries).find(query => query.id === step.queryId) || {}).sourceRefs), objectId: step.queryId} : {sourceRefs: array((array(state.model?.actions).find(action => action.id === step.actionId) || {}).sourceRefs), objectId: step.actionId};
        const located = locateSourceObligations({sourceRefs: target.sourceRefs, objectId: target.objectId, ledger: state.sourceObligations});
        line.appendChild(el('p', {class: 'pane-sub', 'data-requirements-trace-obligations': located.located ? 'located' : 'missing', text: located.located ? `来源义务定位：${located.matches.map(item => item.obligationId || item.sourceId).join('、')}` : '来源义务定位：未定位到义务（观察不等于义务已覆盖）。'}));
        card.appendChild(line);
      }
      card.appendChild(el('p', {class: 'pane-sub', text: `当前世界 hash ${String(traceObjectHash(trace.world) || '').slice(0, 16)}… · 复位记录 ${array(trace.resets).length} 次 · 轨迹只含 actual=${validateTraceActualOnly(trace).valid ? '是' : '否'}`}));
      card.appendChild(button('trace-save', '保存观察轨迹（仅 actual）', saveInteractionTrace, () => writable() && !stale.stale && array(trace.steps).length > 0));
      if (savedTraceSummary) card.appendChild(el('p', {role: 'status', 'data-requirements-trace-saved': savedTraceSummary.id, text: `已保存轨迹 ${savedTraceSummary.id} · 步骤 ${savedTraceSummary.stepCount} · 保存修订 ${savedTraceSummary.savedRevision} · 不含期望/批准（approves=false）`}));
      // 5) 独立验收预期：必须单独输入期望+依据并确认；不提供 actual→expect 的一键按钮
      card.appendChild(el('h4', {text: '创建验收建议（独立人工动作，非一键）'}));
      card.appendChild(el('p', {class: 'pane-sub', text: '期望必须由你按原话/已确认政策/独立设计例子单独填写，不能复制上方 actual。期望形状：{"steps":[{"status":"allowed","state":{…}}]}（命令）或 {"steps":[{"status":"allowed","rows":[…],"worldUnchanged":true}]}（查询），顺序与观察步骤一致。确认后只写入 draft 场景与待审阅记录，仍需 validate/approve。'}));
      const acceptanceOptions = array(state.model?.acceptance).map(item => [item.id, `${item.name || item.id}`]);
      acceptanceScenarioLink = acceptanceOptions.some(([id]) => id === acceptanceScenarioLink) ? acceptanceScenarioLink : acceptanceOptions[0]?.[0] || '';
      if (acceptanceOptions.length) card.appendChild(select('acceptance-link', '链接已声明的验收标准', acceptanceScenarioLink, acceptanceOptions, value => {acceptanceScenarioLink = value;}, () => writable() && !stale.stale));
      else card.appendChild(el('p', {role: 'alert', text: '当前候选没有声明验收标准（acceptance）；验收建议需要链接至少一个已声明验收。'}));
      card.appendChild(field('acceptance-expected', '单独输入的期望 JSON（不得由 actual 自动填充）', acceptanceExpectedJSON, value => {acceptanceExpectedJSON = value;}, {rows: 5, enabled: () => writable() && !stale.stale}));
      card.appendChild(field('acceptance-basis', '预期依据（原话/已确认政策/独立设计例子）', acceptanceBasis, value => {acceptanceBasis = value;}, {rows: 2, enabled: () => writable() && !stale.stale}));
      const confirmRow = el('label', {style: {display: 'block', margin: '10px 0'}});
      const confirmNode = el('input', {type: 'checkbox', 'data-requirements-model-field': 'acceptance-confirm'});
      confirmNode.checked = acceptanceConfirm;
      confirmNode.addEventListener('change', () => {acceptanceConfirm = confirmNode.checked === true; updateControls();});
      controls.push({node: confirmNode, enabled: () => writable() && !stale.stale});
      confirmRow.appendChild(confirmNode); confirmRow.appendChild(document.createTextNode(' 我已单独核对期望与依据，确认写入 draft 场景与待审阅记录（不产生批准）'));
      card.appendChild(confirmRow);
      const canSuggest = () => writable() && !stale.stale && Boolean(savedTraceId) && Boolean(acceptanceExpectedJSON.trim()) && Boolean(acceptanceBasis.trim()) && acceptanceConfirm === true && acceptanceOptions.length > 0;
      card.appendChild(button('acceptance-suggest', '确认并创建验收建议（draft + 待审阅）', submitAcceptanceSuggestion, canSuggest));
      card.appendChild(el('p', {class: 'pane-sub', text: savedTraceId ? '保存轨迹本身不写 expect；只有上面的独立填写+确认才会写 draft 场景。' : '请先保存观察轨迹，再单独输入期望与依据。'}));
      if (acceptanceReceipt) card.appendChild(el('p', {role: 'status', 'data-requirements-acceptance-receipt': acceptanceReceipt.scenarioId || 'unknown', text: `验收建议已写入 ${acceptanceReceipt.scenarioId} · stage=${acceptanceReceipt.stage} · 需人工审阅=${acceptanceReceipt.requiresHumanReview ? '是' : '否'} · 自动批准=${acceptanceReceipt.autoApproved ? '是' : '否'}`}));
    }
    // 6) 结构化反馈（T09 context/mode 接线；原话仍以 textContent 显示）
    card.appendChild(el('h4', {text: '结构化反馈（定位信息与用户原话分开保存）'}));
    const feedbackOptions = [
      ...array(state.queries).map((query, index) => [`query:${index}`, `查询 ${query.name || query.id} · /queryModule/queries/${index}`]),
      ...array(state.model?.actions).map((action, index) => [`action:${index}`, `命令 ${action.name || action.id} · /actions/${index}`]),
    ];
    if (!feedbackOptions.length) card.appendChild(el('p', {class: 'pane-sub', text: '当前候选没有可定位的查询或命令。'}));
    else {
      structuredFeedbackTarget = feedbackOptions.some(([value]) => value === structuredFeedbackTarget) ? structuredFeedbackTarget : feedbackOptions[0][0];
      card.appendChild(select('structured-feedback-target', '反馈定位对象（绑定当前修订/对象/路径）', structuredFeedbackTarget, feedbackOptions, value => {structuredFeedbackTarget = value;}, writable));
      card.appendChild(select('structured-feedback-mode', '反馈模式（historical 显式保存历史原话）', structuredFeedbackMode, [['current', 'current（校验当前修订/对象）'], ['historical', 'historical（对象已不存在时降级为历史引用）']], value => {structuredFeedbackMode = value;}, writable));
      card.appendChild(field('structured-feedback-text', '用户原话（按纯文本保存，不拼系统定位前缀）', structuredFeedbackText, value => {structuredFeedbackText = value;}, {rows: 3, enabled: writable}));
      if (structuredFeedbackStatus) card.appendChild(el('p', {role: 'status', 'data-requirements-structured-feedback': 'status', text: structuredFeedbackStatus}));
      if (structuredFeedbackConflict) card.appendChild(details('上一次提交的冲突对象（原话已保留）', el('pre', {style: preStyle, text: prettyJson(structuredFeedbackConflict)})));
      card.appendChild(button('structured-feedback-submit', '保存结构化反馈为来源（不改规则/不批准）', submitStructuredFeedback, () => writable() && Boolean(structuredFeedbackText.trim())));
      if (array(state.feedbackRecords).length) {
        const records = details(`结构化反馈记录（${array(state.feedbackRecords).length}）`);
        for (const record of array(state.feedbackRecords)) {
          records.appendChild(el('section', {'data-requirements-feedback-record': record.id || record.sourceId || 'unknown'},
            el('p', {class: 'pane-sub', text: `${record.id || record.sourceId || '未命名'} · ${record.legacyContextUnparsed ? '旧定位文本（legacy_context_unparsed，不猜结构）' : `context hash ${String(record.contextHash || '').slice(0, 12)}…`} · 修订 ${record.revision ?? '未记录'}`}),
            el('blockquote', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, text: typeof record.rawText === 'string' ? record.rawText : (record.text || '')})));
        }
        card.appendChild(records);
      }
    }
    return card;
  }
  /* ---- T08：结构化语义预览（只读投影 → 类型表单 → 既有人工 explore 提交） ---- */
  function semanticCurrentView() {
    return buildRequirementSemanticView({model: state.model, compilation: state.compilation, obligations: state.sourceObligations, change: state.change, revision: state.revision, templates: state.templates});
  }
  function resetSemanticPreview() {
    semanticDraft = null; semanticAction = ''; semanticWorldJSON = '{}'; semanticInputJSON = '{}';
    semanticJSONDirty = false; semanticJSONStatus = ''; semanticValidation = null; semanticHistory = [];
    semanticCompareIndex = 0; semanticObservation = null; semanticFeedbackTarget = ''; semanticFeedbackText = '';
    semanticFeedbackPreview = null; semanticFeedbackStatus = ''; semanticNodes = null;
  }
  function ensureSemanticDraft(view) {
    const actionIds = array(view.actions).map(item => item.id);
    if (!semanticDraft || !actionIds.includes(semanticDraft.actionId)) {
      semanticAction = actionIds[0] || '';
      semanticDraft = createSemanticDraft(view, {actionId: semanticAction});
      semanticJSONDirty = false; semanticJSONStatus = ''; semanticHistory = []; semanticObservation = null; semanticCompareIndex = 0;
    }
    return semanticDraft;
  }
  function semanticPreviewStale(view) {
    if (!semanticDraft) return false;
    return (semanticDraft.baseRevision ?? null) !== (state.revision ?? 0) || (semanticDraft.baseModelHash ?? null) !== (view?.modelHash ?? null);
  }
  function semanticFormEditable() {return loaded && state.initialized && state.sourceCurrent !== false && !busy && !staleDraft() && !semanticPreviewStale(semanticRenderView);}
  function semanticSetPathValue(container, segments, value, index) {
    const key = segments[index];
    const last = index === segments.length - 1;
    if (Array.isArray(container)) {
      const copy = [...container];
      const position = Number(key);
      if (last) {
        if (value === undefined) copy.splice(position, 1); else copy[position] = semanticClone(value);
      } else {
        const child = copy[position];
        const updated = semanticSetPathValue(child === undefined || child === null ? {} : child, segments, value, index + 1);
        copy[position] = value === undefined && semanticPlain(updated) && Object.keys(updated).length === 0 ? null : updated;
      }
      return copy;
    }
    const copy = {...container};
    if (last) {
      if (value === undefined) delete copy[key]; else copy[key] = semanticClone(value);
    } else {
      const child = copy[key];
      const updated = semanticSetPathValue(child === undefined || child === null ? {} : child, segments, value, index + 1);
      if (value === undefined && semanticPlain(updated) && Object.keys(updated).length === 0 && segments.length > 1) delete copy[key];
      else copy[key] = updated;
    }
    return copy;
  }
  function setSemanticDraftPath(kind, segments, value) {
    if (!semanticDraft || !semanticFormEditable()) return;
    const current = kind === 'world' ? semanticDraft.world : semanticDraft.input;
    const next = semanticSetPathValue(semanticPlain(current) ? current : {}, segments, value, 0);
    if (kind === 'world') semanticDraft = {...semanticDraft, world: semanticPlain(next) ? next : {}};
    else semanticDraft = {...semanticDraft, input: semanticPlain(next) ? next : {}};
    render();
  }
  function semanticJsonStatusLabel(view) {
    if (!semanticJSONDirty) return '一致：高级 JSON 由类型表单草稿生成，二者同源';
    const check = semanticDraftJSONConsistency(view, semanticDraft, {worldJSON: semanticWorldJSON, inputJSON: semanticInputJSON});
    if (!check.ok) return `高级 JSON 尚未应用：${check.diagnostics[0]?.message || '内容不完整'}`;
    return check.consistent ? '一致：高级 JSON 与类型表单当前值相同' : '高级 JSON 与类型表单不一致：请点击“应用高级 JSON 到类型表单”后再执行';
  }
  function showSemanticDiagnostics(diagnostics, title = '本地预检（尚未调用执行器）') {
    if (!semanticNodes?.validation) return;
    clear(semanticNodes.validation);
    semanticNodes.validation.appendChild(el('p', {class: 'pane-sub', text: `${title}：${diagnostics.length} 项`}));
    const items = el('ul');
    for (const diagnostic of diagnostics.slice(0, 32)) items.appendChild(el('li', {text: `${diagnostic.code} · ${diagnostic.path || '/'} · ${diagnostic.message}`}));
    semanticNodes.validation.appendChild(items);
  }
  function semanticControl(view, type, {key, label, value, nullable = false, nonEmpty = false, onChange, guard}) {
    const wrapper = el('div', {style: {margin: '8px 0', paddingLeft: '8px', borderLeft: '2px solid rgba(127,127,127,0.25)'}});
    const addUnset = () => {
      const node = el('button', {type: 'button', class: 'btn ghost small', 'data-requirements-semantic-action': `unset-${key}`, text: '清除显式值'});
      node.addEventListener('click', () => {if (!guard()) return; onChange(undefined);});
      controls.push({node, enabled: guard});
      wrapper.appendChild(node);
    };
    if (!type || type.supported === false && type.kind === 'unsupported') {
      wrapper.appendChild(el('span', {text: `${label}：类型未解析（显式缺口，不使用默认值）`}));
      return wrapper;
    }
    switch (type.kind) {
      case 'bool': {
        wrapper.appendChild(el('span', {text: `${label} · 布尔开关`}));
        const node = el('input', {type: 'checkbox', 'data-requirements-semantic-field': key, 'aria-label': label});
        node.checked = value === true;
        const status = el('span', {class: 'pane-sub', text: value === undefined ? ' 未设置（不默认 false）' : ` 当前：${value === true ? 'true' : 'false'}`});
        node.addEventListener('change', () => {if (!guard()) return; onChange(node.checked);});
        controls.push({node, enabled: guard});
        wrapper.appendChild(node); wrapper.appendChild(status); addUnset();
        return wrapper;
      }
      case 'integer':
      case 'text': {
        wrapper.appendChild(el('span', {text: `${label} · ${semanticTypeLabel(type)}`}));
        const node = el('input', {type: type.kind === 'integer' ? 'number' : 'text', step: type.kind === 'integer' ? '1' : undefined, style: fullWidth, 'data-requirements-semantic-field': key, 'aria-label': label});
        node.value = value === undefined || value === null ? '' : String(value);
        const status = el('span', {class: 'pane-sub', text: value === undefined ? ' 未设置（文本清空视为未设置；显式空文本请用高级 JSON）' : ''});
        node.addEventListener('change', () => {
          if (!guard()) return;
          if (type.kind === 'text') {onChange(node.value === '' ? undefined : node.value); return;}
          const trimmed = node.value.trim();
          if (trimmed === '') {onChange(undefined); return;}
          if (!/^-?\d+$/.test(trimmed) || !Number.isSafeInteger(Number(trimmed))) {status.textContent = ' 必须填写安全整数（不接受小数、-0 或超出安全范围）'; return;}
          onChange(Number(trimmed));
        });
        controls.push({node, enabled: guard});
        wrapper.appendChild(node); wrapper.appendChild(status); addUnset();
        return wrapper;
      }
      case 'enum':
      case 'entityRef': {
        wrapper.appendChild(el('span', {text: `${label} · ${semanticTypeLabel(type)}${nonEmpty ? ' · 不可为空' : ''}`}));
        const options = [['', '未设置（不自动选择）'], ...(type.options || []).map(option => [String(option.value), String(option.label)])];
        if (nullable) options.push(['__null__', '（显式 null）']);
        const node = el('select', {style: fullWidth, 'data-requirements-semantic-field': key, 'aria-label': label}, ...options.map(([optionValue, optionLabel]) => el('option', {value: optionValue, text: optionLabel})));
        node.value = value === undefined ? '' : value === null ? '__null__' : String(value);
        node.addEventListener('change', () => {
          if (!guard()) return;
          if (node.value === '') onChange(undefined);
          else if (node.value === '__null__') onChange(null);
          else onChange(node.value);
        });
        controls.push({node, enabled: guard});
        wrapper.appendChild(node); addUnset();
        return wrapper;
      }
      case 'record': {
        wrapper.appendChild(el('span', {text: `${label} · ${semanticTypeLabel(type)}`}));
        const current = semanticPlain(value) ? value : {};
        for (const field of type.fields) {
          const nextValue = Object.hasOwn(current, field.id) ? current[field.id] : undefined;
          wrapper.appendChild(semanticControl(view, field.type, {
            key: `${key}.${field.id}`, label: `${field.id}${field.nullable ? '（nullable）' : ''}`, value: nextValue, nullable: field.nullable, nonEmpty: field.nonEmpty, guard,
            onChange: next => {
              const copy = semanticPlain(current) ? {...current} : {};
              if (next === undefined) delete copy[field.id]; else copy[field.id] = next;
              onChange(Object.keys(copy).length ? copy : undefined);
            },
          }));
        }
        addUnset();
        return wrapper;
      }
      case 'list': {
        wrapper.appendChild(el('span', {text: `${label} · ${semanticTypeLabel(type)}`}));
        const items = Array.isArray(value) ? value : [];
        items.forEach((item, index) => {
          const row = el('div', {style: {border: '1px dashed rgba(127,127,127,0.35)', padding: '6px', margin: '6px 0'}});
          row.appendChild(el('span', {class: 'pane-sub', text: `第 ${index + 1} 项${item === null ? '（尚未填写；不会代填）' : ''}`}));
          row.appendChild(semanticControl(view, type.elementType, {
            key: `${key}.${index}`, label: `${label} 第 ${index + 1} 项`, value: item === null ? undefined : item, nullable: false, nonEmpty: false, guard,
            onChange: next => {
              const copy = [...items];
              if (next === undefined) copy[index] = null; else copy[index] = next;
              onChange(copy);
            },
          }));
          const remove = el('button', {type: 'button', class: 'btn ghost small', 'data-requirements-semantic-action': `remove-${key}-${index}`, text: `删除第 ${index + 1} 项`});
          remove.addEventListener('click', () => {if (!guard()) return; const copy = items.filter((_, position) => position !== index); onChange(copy);});
          controls.push({node: remove, enabled: guard});
          row.appendChild(remove);
          wrapper.appendChild(row);
        });
        const add = el('button', {type: 'button', class: 'btn ghost small', 'data-requirements-semantic-action': `add-${key}`, text: '添加列表项', disabled: items.length >= (type.maxItems || SEMANTIC_LIMITS.listItems)});
        add.addEventListener('click', () => {if (!guard()) return; if (items.length >= (type.maxItems || SEMANTIC_LIMITS.listItems)) return; onChange([...items, null]);});
        controls.push({node: add, enabled: () => guard() && items.length < (type.maxItems || SEMANTIC_LIMITS.listItems)});
        wrapper.appendChild(add);
        if (value === undefined) {
          const empty = el('button', {type: 'button', class: 'btn ghost small', 'data-requirements-semantic-action': `empty-${key}`, text: '显式初始化为空列表'});
          empty.addEventListener('click', () => {if (!guard()) return; onChange([]);});
          controls.push({node: empty, enabled: guard});
          wrapper.appendChild(empty);
        }
        addUnset();
        return wrapper;
      }
      default:
        wrapper.appendChild(el('span', {text: `${label}：该类型暂不支持类型驱动表单，保留为显式缺口`}));
        return wrapper;
    }
  }
  async function runSemanticPreview(view) {
    if (!semanticDraft || semanticPreviewStale(view)) return;
    const applied = applySemanticDraftJSON(view, semanticDraft, {worldJSON: semanticWorldJSON, inputJSON: semanticInputJSON});
    if (!applied.ok) {
      semanticJSONStatus = `高级 JSON 未应用：${applied.diagnostics[0]?.message || '校验失败'}`;
      if (semanticNodes?.jsonStatus) semanticNodes.jsonStatus.textContent = semanticJSONStatus;
      showSemanticDiagnostics(applied.diagnostics, '高级 JSON 未应用，未调用执行器');
      return;
    }
    semanticDraft = applied.draft;
    semanticJSONDirty = false;
    const validation = validateSemanticDraft(view, semanticDraft);
    semanticValidation = validation;
    if (!validation.valid || !validation.executeOptions) {
      semanticJSONStatus = '本地预检未通过：未调用执行器';
      if (semanticNodes?.jsonStatus) semanticNodes.jsonStatus.textContent = semanticJSONStatus;
      showSemanticDiagnostics(validation.diagnostics, '本地预检未通过，未调用执行器');
      return;
    }
    const requestRevision = state.revision ?? 0;
    const payload = await perform('explore', validation.executeOptions);
    const nextObservation = payload?.result?.observation;
    if (nextObservation) {
      const entry = {
        index: semanticHistory.length + 1, revision: requestRevision, actionId: validation.actionId, entityId: validation.entityId,
        requestState: semanticClone(validation.executeOptions.state), requestInput: semanticClone(validation.executeOptions.input), actorRoles: [...validation.actorRoles],
        status: nextObservation.status, reasonCodes: [...array(nextObservation.reasonCodes)], diagnostics: array(nextObservation.diagnostics).map(item => ({...item})),
        notices: [...array(nextObservation.notices)], before: semanticClone(nextObservation.before ?? {}), after: semanticClone(nextObservation.state ?? {}),
      };
      semanticHistory.push(entry);
      semanticObservation = entry;
      semanticCompareIndex = semanticHistory.length - 1;
      semanticDraft = {...semanticDraft, world: semanticClone(nextObservation.state ?? {})};
      semanticJSONDirty = false;
    }
    render();
  }
  function renderSemanticPreview() {
    semanticRenderView = semanticCurrentView();
    const view = semanticRenderView;
    const card = section('同一 DSL 驱动的结构化语义预览（只读投影 → 类型表单 → 既有人工 explore）');
    card.setAttribute('data-requirements-semantic', 'preview');
    card.appendChild(el('p', {class: 'pane-sub', text: '本卡片只投影当前 DSL 候选，并把类型表单值提交给既有人工 explore API（entityId/state/actionId/actorRoles/input）；不写批准、不产生验收证据、不是已交付业务系统。完整世界和动作输入必须显式填写，未填写时不补默认客户事实。'}));
    const draft = ensureSemanticDraft(view);
    const stale = semanticPreviewStale(view);
    if (!semanticJSONDirty) {
      semanticWorldJSON = semanticDraftJSONText(draft, 'world');
      semanticInputJSON = semanticDraftJSONText(draft, 'input');
    }
    semanticValidation = validateSemanticDraft(view, draft);
    if (!semanticJSONDirty) semanticJSONStatus = '一致：高级 JSON 由类型表单草稿生成，二者同源';
    const previewEpoch = renderEpoch;
    const guard = () => previewEpoch === renderEpoch && semanticFormEditable();
    card.appendChild(el('p', {'data-requirements-semantic': 'identity', text: `修订 ${state.revision ?? 0} · 语言 ${view.modelLanguage || '未声明'} · 语义哈希 ${view.semanticHash || '未编译'} · 模型哈希 ${view.modelHash ? view.modelHash.slice(0, 16) : '不可用'} · 错误缺口 ${view.gaps.filter(gap => gap.severity === 'error').length} 项`}));
    if (view.change) {
      card.appendChild(el('p', {'data-requirements-semantic': 'change', text: `最近变更影响（${view.change.policy}）：语义变化 ${view.change.semanticChanged ? '是' : '否'} · changed ${view.change.changed.length} · removed ${view.change.removed.length} · affected ${view.change.affected.length}`}));
      if (view.change.affected.length) card.appendChild(details('受影响对象 ID（保守引用闭包）', el('p', {class: 'mono', style: {overflowWrap: 'anywhere'}, text: view.change.affected.join(' · ')})));
    }
    if (view.gaps.length) {
      const gapDetails = details(`显式缺口（未解析 / null / 不支持，${view.gaps.length} 项）`);
      const gapList = el('ul');
      for (const gap of view.gaps) gapList.appendChild(el('li', {text: `[${gap.severity}] ${gap.code} · ${gap.path || '/'} · ${gap.message}`}));
      gapDetails.appendChild(gapList);
      card.appendChild(gapDetails);
    }
    const sourceDetails = details(`原话来源 → 对象路径（${view.sources.length} 条），反向可按 sourceRefs 查回`);
    for (const source of view.sources) {
      sourceDetails.appendChild(el('h4', {text: `${source.id} · ${source.kind || 'source'} · ${source.path}`}));
      sourceDetails.appendChild(el('blockquote', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, 'data-requirements-semantic': 'source-text', text: source.text}));
      sourceDetails.appendChild(el('p', {class: 'pane-sub', text: source.objects.length ? `引用对象：${source.objects.map(object => `${object.id}（${object.path}）`).join(' · ')}` : '当前没有对象显式引用此来源（整段 sourceRef 不等于逐条条款已映射）'}));
    }
    card.appendChild(sourceDetails);
    const roleDetails = details(`角色卡（${view.roles.length}）`);
    for (const role of view.roles) {
      roleDetails.appendChild(el('p', {text: `${role.id} · ${role.name} · ${role.path} · 来源 ${role.sourceRefs.join('、') || '（无）'}`}));
      for (const sourceText of role.sourceTexts) roleDetails.appendChild(el('blockquote', {text: sourceText.text ?? `（来源 ${sourceText.id} 未解析）`}));
    }
    card.appendChild(roleDetails);
    const entityDetails = details(`实体与字段卡（${view.entities.length} 个实体）`);
    for (const entity of view.entities) {
      const block = el('div', {'data-requirements-semantic': 'entity-card', 'data-requirements-semantic-entity': entity.id});
      block.appendChild(el('h4', {text: `${entity.name || entity.id} · ${entity.path} · 对象哈希 ${entity.objectHash ? entity.objectHash.slice(0, 16) : '不可用'}`}));
      for (const field of entity.fields) {
        block.appendChild(el('p', {'data-requirements-semantic': 'field-card', text: `${field.id} · ${field.path} · ${semanticTypeLabel(field.type)}${field.nullable ? ' · nullable' : ' · 非 nullable'}${field.nonEmpty ? ' · nonEmpty' : ''} · 来源 ${field.sourceRefs.join('、') || '（无）'} · 对象哈希 ${field.objectHash ? field.objectHash.slice(0, 16) : '不可用'}`}));
        for (const gap of field.gaps) block.appendChild(el('p', {class: 'pane-sub', text: `字段缺口：[${gap.severity}] ${gap.code} · ${gap.path} · ${gap.message}`}));
      }
      for (const gap of entity.gaps.filter(gap => gap.code !== 'ENTITY_UNRESOLVED')) block.appendChild(el('p', {class: 'pane-sub', text: `实体缺口：[${gap.severity}] ${gap.code} · ${gap.path} · ${gap.message}`}));
      entityDetails.appendChild(block);
    }
    card.appendChild(entityDetails);
    const invariantDetails = details(`invariant 卡（${view.invariants.length}；v2 为世界级不变量）`);
    for (const invariant of view.invariants) {
      invariantDetails.appendChild(el('p', {'data-requirements-semantic': 'invariant-card', text: `${invariant.id || '?'} · ${invariant.path} · 作用域 ${invariant.scope === 'world' ? '完整世界' : invariant.entityId} · 条件 ${invariant.conditionSummary}${invariant.conditionSupported ? '' : '（显式缺口）'}`}));
    }
    card.appendChild(invariantDetails);
    const actionDetails = details(`动作卡（${view.actions.length}）`);
    for (const action of view.actions) {
      const block = el('section', {'data-requirements-semantic': 'action-card', 'data-requirements-semantic-action': action.id});
      block.appendChild(el('h4', {text: `${action.name || action.id} · ${action.id} · DSL 路径 ${action.path} · 对象哈希 ${action.objectHash ? action.objectHash.slice(0, 16) : '不可用'}`}));
      block.appendChild(el('p', {'data-requirements-semantic': 'action-entity', text: `实体：${action.entityId || '未解析'}${action.entityPath ? `（${action.entityPath}）` : ''} · 允许角色：${action.allowedRoles.join('、') || '公开（未声明允许角色）'} · 可执行：${action.executable ? '是（静态检查）' : '否（见缺口）'}`}));
      block.appendChild(el('p', {'data-requirements-semantic': 'guard', text: `guard：${action.guard.summary}${action.guard.present ? '' : '（null 显式缺口，需人工确认）'}`}));
      const effectList = el('ul');
      for (const effect of action.effects) effectList.appendChild(el('li', {text: `effect[${effect.index}] ${effect.fieldId || '?'}${effect.fieldPath ? `（${effect.fieldPath}）` : '（目标未解析）'} ← ${effect.valueSummary}`}));
      block.appendChild(el('h5', {text: '原子 effects（全部读取执行前状态）'}));
      block.appendChild(effectList);
      const invariantList = el('ul');
      for (const invariant of view.invariants.filter(item => action.invariantIds.includes(item.id))) invariantList.appendChild(el('li', {text: `${invariant.id} · ${invariant.conditionSummary}`}));
      block.appendChild(el('h5', {text: '适用 invariant'}));
      block.appendChild(invariantList);
      if (action.notices.length) {
        block.appendChild(el('h5', {text: 'notice 投射（allowed/denied 分开显示）'}));
        for (const notice of action.notices) block.appendChild(el('p', {'data-requirements-semantic': 'notice-card', text: `[${notice.status}] ${notice.path} · 条件 ${notice.conditionSummary} · 消息 ${notice.messageSummary}`}));
      }
      block.appendChild(el('p', {class: 'pane-sub', text: `来源：${action.sourceRefs.join('、') || '（无显式来源引用）'}`}));
      for (const sourceText of action.sourceTexts) block.appendChild(el('blockquote', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, text: sourceText.text ?? `（来源 ${sourceText.id} 未解析）`}));
      for (const effect of action.effects) for (const gap of effect.gaps) block.appendChild(el('p', {class: 'pane-sub', text: `effect 缺口：${gap.code} · ${gap.path} · ${gap.message}`}));
      for (const gap of action.gaps.filter(item => !['GUARD_ABSENT'].includes(item.code) && !item.code.startsWith('EFFECT_') && item.code !== 'SOURCE_UNRESOLVED')) block.appendChild(el('p', {class: 'pane-sub', text: `动作缺口：[${gap.severity}] ${gap.code} · ${gap.path} · ${gap.message}`}));
      actionDetails.appendChild(block);
    }
    card.appendChild(actionDetails);
    if (!view.actions.length) card.appendChild(el('p', {class: 'pane-sub', text: '候选没有可预览的动作；此卡片不提供执行入口，也不代表业务行为已交付。'}));
    const formCard = section(`类型驱动表单与既有 explore 提交${stale ? ' · 旧修订（只读）' : ''}`);
    if (stale) {
      formCard.appendChild(el('p', {role: 'alert', class: 'gate-ai-error', 'data-requirements-semantic': 'stale', text: `语义预览基于修订 ${semanticDraft?.baseRevision ?? '未知'}，服务端当前修订 ${state.revision ?? 0}；未保存表单值保留但不会自动套用（旧 revision 提交会被 CAS 拒绝）。请重置语义预览后按当前候选重新显式初始化。`}));
      formCard.appendChild(button('semantic-reset', '重置语义预览并按当前候选重建', () => {resetSemanticPreview(); render();}, () => loaded));
    }
    if (view.actions.length) {
      formCard.appendChild(select('semantic-action', '选择要预览的动作（同一 DSL 动作卡）', draft.actionId, view.actions.map(action => [action.id, `${action.name || action.id} · ${action.path}`]), value => {
        if (!guard()) return;
        semanticAction = value;
        const nextAction = semanticActionById(view, value);
        semanticDraft = {...semanticDraft, actionId: value, entityId: nextAction?.entityId || '', input: {}};
        semanticJSONDirty = false;
        semanticObservation = null;
        semanticFeedbackPreview = null;
        semanticFeedbackStatus = '';
        render();
      }, () => guard()));
      const roleBox = el('div', {style: {margin: '8px 0'}});
      roleBox.appendChild(el('span', {text: '本次模拟角色（不自动授权；未知角色会在本地预检被拒绝）'}));
      for (const role of view.roles) {
        const node = el('input', {type: 'checkbox', 'data-requirements-semantic-role': role.id, 'aria-label': `模拟角色 ${role.id}`});
        node.checked = draft.actorRoles.includes(role.id);
        node.addEventListener('change', () => {
          if (!guard()) return;
          const roles = new Set(array(semanticDraft.actorRoles));
          if (node.checked) roles.add(role.id); else roles.delete(role.id);
          semanticDraft = {...semanticDraft, actorRoles: [...roles]};
          render();
        });
        controls.push({node, enabled: guard});
        roleBox.appendChild(el('label', {style: {display: 'inline-block', marginRight: '12px'}}, node, el('span', {text: ` ${role.id}`})));
      }
      formCard.appendChild(roleBox);
      formCard.appendChild(el('h4', {text: `完整世界显式初始化（${semanticWorldFieldsForAction(view, draft.actionId).length} 个字段；不补默认客户事实）`}));
      for (const field of semanticWorldFieldsForAction(view, draft.actionId)) {
        formCard.appendChild(el('p', {class: 'pane-sub', text: `${field.id} · 实体 ${field.entityId || '未解析'} · ${field.entityPath || '路径未解析'} · 对象哈希 ${field.objectHash ? field.objectHash.slice(0, 16) : '不可用'}`}));
        formCard.appendChild(semanticControl(view, field.type, {
          key: `world:${field.id}`, label: `${field.id}`, value: draft.world[field.id], nullable: field.nullable, nonEmpty: field.nonEmpty, guard,
          onChange: next => setSemanticDraftPath('world', [field.id], next),
        }));
      }
      formCard.appendChild(el('h4', {text: `动作输入（${array(actionCardsForDraft(view, draft.actionId).inputFields).length} 个字段；不补默认值）`}));
      for (const field of array(actionCardsForDraft(view, draft.actionId).inputFields)) {
        formCard.appendChild(el('p', {class: 'pane-sub', text: `${field.id} · ${field.path} · 对象哈希 ${field.objectHash ? field.objectHash.slice(0, 16) : '不可用'}`}));
        formCard.appendChild(semanticControl(view, field.type, {
          key: `input:${field.id}`, label: `${field.id}`, value: draft.input[field.id], nullable: field.nullable, nonEmpty: field.nonEmpty, guard,
          onChange: next => setSemanticDraftPath('input', [field.id], next),
        }));
      }
    }
    const worldJsonLabel = el('h4', {text: '高级 JSON：完整世界状态（与类型表单双向校验，不会静默接受无效形状）'});
    formCard.appendChild(worldJsonLabel);
    const worldNode = el('textarea', {rows: 8, style: preStyle, 'data-requirements-semantic-field': 'json-world', 'aria-label': '高级 JSON：完整世界状态'});
    worldNode.value = semanticWorldJSON;
    worldNode.addEventListener('input', () => {
      if (!guard()) return;
      semanticWorldJSON = worldNode.value;
      semanticJSONDirty = true;
      if (semanticNodes?.jsonStatus) semanticNodes.jsonStatus.textContent = semanticJsonStatusLabel(view);
    });
    controls.push({node: worldNode, enabled: guard});
    formCard.appendChild(worldNode);
    formCard.appendChild(el('h4', {text: '高级 JSON：动作输入'}));
    const inputNode = el('textarea', {rows: 5, style: preStyle, 'data-requirements-semantic-field': 'json-input', 'aria-label': '高级 JSON：动作输入'});
    inputNode.value = semanticInputJSON;
    inputNode.addEventListener('input', () => {
      if (!guard()) return;
      semanticInputJSON = inputNode.value;
      semanticJSONDirty = true;
      if (semanticNodes?.jsonStatus) semanticNodes.jsonStatus.textContent = semanticJsonStatusLabel(view);
    });
    controls.push({node: inputNode, enabled: guard});
    formCard.appendChild(inputNode);
    const jsonStatusNode = el('p', {'data-requirements-semantic': 'json-status', text: semanticJsonStatusLabel(view)});
    formCard.appendChild(jsonStatusNode);
    formCard.appendChild(button('semantic-apply-json', '应用高级 JSON 到类型表单并校验一致', async () => {
      if (!semanticDraft || semanticPreviewStale(semanticCurrentView())) return;
      const currentView = semanticCurrentView();
      const applied = applySemanticDraftJSON(currentView, semanticDraft, {worldJSON: semanticWorldJSON, inputJSON: semanticInputJSON});
      if (!applied.ok) {
        semanticJSONStatus = `高级 JSON 未应用：${applied.diagnostics[0]?.message || '校验失败'}`;
        if (semanticNodes?.jsonStatus) semanticNodes.jsonStatus.textContent = semanticJSONStatus;
        showSemanticDiagnostics(applied.diagnostics, '高级 JSON 未应用');
        return;
      }
      semanticDraft = applied.draft;
      semanticJSONDirty = false;
      render();
    }, () => writable() && !stale && !busy));
    const draftStatusNode = el('p', {role: 'status', 'data-requirements-semantic': 'draft-status', text: `${semanticValidation.worldSet}/${semanticValidation.worldRequired} 世界字段 · ${semanticValidation.inputSet}/${semanticValidation.inputRequired} 输入字段 · ${semanticValidation.valid ? '本地预检通过（可提交既有 explore API）' : '本地预检未通过（显式缺口见下）'}`});
    formCard.appendChild(draftStatusNode);
    formCard.appendChild(button('semantic-execute', '提交给既有人工 explore API（不批准、不写 DSL）', () => runSemanticPreview(semanticCurrentView()), () => writable() && !stale && !busy && semanticValidation?.valid === true));
    formCard.appendChild(button('semantic-reset', '重置合成状态（清空世界、输入与步骤历史）', () => {resetSemanticPreview(); render();}, () => loaded && !busy));
    const validationNode = el('div', {'data-requirements-semantic': 'validation'});
    const diagnostics = semanticValidation.diagnostics;
    validationNode.appendChild(el('p', {class: 'pane-sub', text: diagnostics.length ? `本地预检：${diagnostics.length} 项问题（仅提示；执行仍以服务端验证为准）` : '本地预检：世界与输入完整且类型一致；执行仍以服务端验证为准。'}));
    if (diagnostics.length) {
      const listNode = el('ul');
      for (const diagnostic of diagnostics.slice(0, 32)) listNode.appendChild(el('li', {text: `${diagnostic.code} · ${diagnostic.path || '/'} · ${diagnostic.message}`}));
      validationNode.appendChild(listNode);
    }
    formCard.appendChild(validationNode);
    semanticNodes = {worldJSON: worldNode, inputJSON: inputNode, jsonStatus: jsonStatusNode, draftStatus: draftStatusNode, validation: validationNode};
    card.appendChild(formCard);
    if (semanticObservation) {
      const observationCard = section(`最近一次合成执行（修订 ${semanticObservation.revision}）`);
      observationCard.appendChild(el('p', {'data-requirements-semantic': 'execution-status', 'data-requirements-semantic-status': semanticObservation.status, text: `执行结果：${semanticObservation.status}（${semanticObservation.status === 'allowed' ? '允许' : semanticObservation.status === 'denied' ? '拒绝' : '受阻'}）`}));
      if (semanticObservation.status === 'allowed') observationCard.appendChild(el('p', {class: 'pane-sub', text: 'allowed 只表示本次有限合成世界在当前 DSL 下可通过；不是业务验收或人工批准。'}));
      if (semanticObservation.status === 'denied') observationCard.appendChild(el('p', {class: 'pane-sub', text: `denied reasonCodes：${semanticObservation.reasonCodes.join('、') || '（无原因码）'}；denied 不改写状态。`}));
      const diagnosticDetails = details(`诊断（diagnostics，与 notice 分开；${semanticObservation.diagnostics.length} 项）`);
      if (semanticObservation.diagnostics.length) {
        const listNode = el('ul');
        for (const diagnostic of semanticObservation.diagnostics) listNode.appendChild(el('li', {text: `${diagnostic.code} · ${diagnostic.objectId || ''} · ${diagnostic.message}`}));
        diagnosticDetails.appendChild(listNode);
      } else diagnosticDetails.appendChild(el('p', {class: 'pane-sub', text: '本次执行没有返回诊断。'}));
      observationCard.appendChild(diagnosticDetails);
      const noticeDetails = details(`notice（模型声明的投射消息，与诊断分开；${semanticObservation.notices.length} 条）`);
      if (semanticObservation.notices.length) for (const notice of semanticObservation.notices) noticeDetails.appendChild(el('blockquote', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, text: notice}));
      else noticeDetails.appendChild(el('p', {class: 'pane-sub', text: '本次执行没有 notice。'}));
      observationCard.appendChild(noticeDetails);
      const comparison = semanticHistory[semanticCompareIndex] || semanticObservation;
      const diff = compareSemanticStates(comparison.before, comparison.after);
      const compareDetails = details(`前后对比 · 第 ${comparison.index} 步（changed ${diff.changed.length} / unchanged ${diff.unchanged.length}）`);
      if (diff.changed.length) {
        const listNode = el('ul');
        for (const change of diff.changed) listNode.appendChild(el('li', {'data-requirements-semantic': 'compare-change', text: `${change.fieldId}：${change.hasBefore ? JSON.stringify(change.before) : '（缺失）'} → ${change.hasAfter ? JSON.stringify(change.after) : '（缺失）'}`}));
        compareDetails.appendChild(listNode);
      } else compareDetails.appendChild(el('p', {class: 'pane-sub', text: '没有字段变化（denied/blocked 保留执行前状态）。'}));
      compareDetails.appendChild(el('pre', {style: preStyle, text: prettyJson({before: comparison.before, after: comparison.after})}));
      observationCard.appendChild(compareDetails);
      const historyDetails = details(`步骤历史 · ${semanticHistory.length} 步（旧修订报告只读，不套用到当前候选）`);
      for (const entry of semanticHistory) {
        const historical = entry.revision !== (state.revision ?? 0);
        historyDetails.appendChild(el('p', {'data-requirements-semantic': 'history-step', 'data-requirements-semantic-step': String(entry.index), text: `#${entry.index} · 修订 ${entry.revision}${historical ? ' · 旧修订报告（只读）' : ' · 当前修订'} · ${entry.actionId} · ${entry.status} · reasonCodes ${entry.reasonCodes.join('、') || '（无）'}${historical ? ' · 不重放旧结果' : ''}`}));
        if (!historical) historyDetails.appendChild(button(`semantic-compare-${entry.index}`, `选择第 ${entry.index} 步做前后对比`, () => {semanticCompareIndex = entry.index - 1; render();}, () => !busy));
      }
      observationCard.appendChild(historyDetails);
      card.appendChild(observationCard);
    } else if (semanticHistory.length === 0) {
      card.appendChild(el('p', {class: 'pane-sub', text: '尚未执行合成操作；执行结果将分别显示 allowed/denied/blocked、diagnostics 与 notice，不混同。'}));
    }
    const feedbackTargets = semanticFeedbackTargets(view);
    if (!feedbackTargets.some(target => target.value === semanticFeedbackTarget)) semanticFeedbackTarget = feedbackTargets[0]?.value || '';
    const feedbackCard = section('从选中动作／字段发反馈（带当前修订、对象哈希与来源/条款定位）');
    feedbackCard.appendChild(el('p', {class: 'pane-sub', text: '反馈只通过既有人工 feedback 入口追加原始来源；不直接修改底层 DSL、不自动接受解释、不产生批准。'}));
    if (feedbackTargets.length) feedbackCard.appendChild(select('semantic-feedback-target', '反馈定位目标（动作或字段）', semanticFeedbackTarget, feedbackTargets.map(target => [target.value, target.label]), value => {semanticFeedbackTarget = value; semanticFeedbackPreview = null; render();}, () => writable() && !busy));
    else feedbackCard.appendChild(el('p', {class: 'pane-sub', text: '当前没有可定位的 DSL 对象；不能凭空生成反馈定位。'}));
    feedbackCard.appendChild(field('semantic-feedback-text', '用户原话（原样保留；恶意/HTML 字符按文本显示）', semanticFeedbackText, value => {semanticFeedbackText = value; semanticFeedbackPreview = null; semanticFeedbackStatus = '';}, {rows: 3, enabled: () => writable() && !busy}));
    feedbackCard.appendChild(button('semantic-feedback-preview', '生成反馈定位与请求体（不提交）', () => {
      const currentView = semanticCurrentView();
      const target = semanticFeedbackTarget.startsWith('field:') ? semanticFeedbackTarget.slice('field:'.length) : '';
      semanticFeedbackPreview = buildSemanticFeedback(currentView, {revision: state.revision ?? 0, actionId: semanticDraft?.actionId || '', fieldId: target, text: semanticFeedbackText});
      semanticFeedbackStatus = semanticFeedbackPreview.ok ? '反馈定位已生成；提交仍走既有 feedback 人工入口。' : '反馈定位未生成：见下方诊断。';
      render();
    }, () => writable() && !busy && Boolean(semanticFeedbackText.trim()) && Boolean(semanticDraft)));
    feedbackCard.appendChild(button('semantic-feedback-submit', '提交原始反馈并追加 feedback 来源', async () => {
      const preview = semanticFeedbackPreview;
      if (!preview?.ok || preview.revision !== (state.revision ?? 0)) return;
      const payload = await perform('feedback', {text: preview.request.text});
      if (payload) {
        semanticFeedbackPreview = null;
        semanticFeedbackText = '';
        semanticFeedbackStatus = '已通过既有 feedback 入口追加原始反馈来源；模型修改仍需明确提案与人工批准。';
      } else {
        semanticFeedbackStatus = '反馈未提交成功：原始原话保留在输入框，请核对上方错误与当前修订后重试。';
      }
      render();
    }, () => writable() && !busy && semanticFeedbackPreview?.ok === true && semanticFeedbackPreview.revision === (state.revision ?? 0)));
    if (semanticFeedbackStatus) feedbackCard.appendChild(el('p', {role: 'status', 'data-requirements-semantic': 'feedback-status', text: semanticFeedbackStatus}));
    if (semanticFeedbackPreview && !semanticFeedbackPreview.ok) {
      const listNode = el('ul');
      for (const diagnostic of semanticFeedbackPreview.diagnostics || []) listNode.appendChild(el('li', {text: `${diagnostic.code} · ${diagnostic.path || '/'} · ${diagnostic.message}`}));
      feedbackCard.appendChild(listNode);
    } else if (semanticFeedbackPreview?.ok) {
      feedbackCard.appendChild(el('p', {'data-requirements-semantic': 'feedback-locator', text: `修订 ${semanticFeedbackPreview.revision} · 目标 ${semanticFeedbackPreview.target.objectId} · DSL ${semanticFeedbackPreview.target.path} · 对象哈希 ${semanticFeedbackPreview.target.objectHash || '不可用'} · 来源 ${semanticFeedbackPreview.target.sourceRefs.join('、') || '（无）'} · 条款 ${semanticFeedbackPreview.target.clauses.map(clause => clause.id).join('、') || '（未映射逐条来源义务）'}`}));
      feedbackCard.appendChild(el('pre', {'data-requirements-semantic': 'feedback-request', style: preStyle, text: prettyJson(semanticFeedbackPreview.request)}));
      feedbackCard.appendChild(el('p', {class: 'pane-sub', text: '以上请求体将由既有人工 feedback action 提交；用户原话以纯文本保留在来源末尾。'}));
    }
    card.appendChild(feedbackCard);
    return card;
  }
  function actionCardsForDraft(view, actionId) {return semanticActionById(view, actionId) || {inputFields: []};}

  function renderApproval() {
    const card = section('来源覆盖与人工批准', el('p', {text: '请逐条填写覆盖原话的模型对象 ID 和理由。以下输入不自动预选；保存候选或模型提案不会代替人工批准。'}),
      details('当前可引用对象 ID', el('p', {class: 'mono', style: {overflowWrap: 'anywhere'}, text: objectIds(state.model).join(' · ') || '尚无语义对象'})));
    for (const source of array(state.model?.sources)) {
      const entry = coverage.get(source.id) || {objects: '', rationale: ''}; coverage.set(source.id, entry);
      card.appendChild(el('h4', {text: source.id})); card.appendChild(el('p', {text: source.text || ''}));
      card.appendChild(el('p', {class: 'pane-sub', text: `显式引用此来源的对象：${objects(state.model).filter(item => array(item.sourceRefs).includes(source.id)).map(item => item.id).join(' · ') || '无；请先修订候选的 sourceRefs'}`}));
      card.appendChild(field(`coverage-objects-${source.id}`, '覆盖对象 ID（逗号或空格分隔）', entry.objects, value => {entry.objects = value;}, {input: true, enabled: writable}));
      card.appendChild(field(`coverage-rationale-${source.id}`, '本条覆盖理由', entry.rationale, value => {entry.rationale = value;}, {rows: 2, enabled: writable}));
    }
    const pending = pendingDispositions();
    if (pending.length) {
      card.appendChild(el('h4', {text: `本次待审来源处置 · 修订 ${state.revision ?? 0}`}));
      card.appendChild(el('p', {text: '逐项核对上方原问题、精确来源原文和模型解释。勾选只加入本次最终批准请求；保存或勾选均不会单独采纳处置。'}));
      for (const disposition of pending) {
        const epoch = renderEpoch;
        const node = el('input', {type: 'checkbox', checked: reviewedDispositionHashes.get(disposition.id) === disposition.proposalHash, 'aria-label': `已审查来源处置 ${disposition.id}`, 'data-requirements-model-disposition-review': disposition.id});
        node.addEventListener('change', () => {
          if (busy || epoch !== renderEpoch || !writable()) return;
          if (node.checked) reviewedDispositionHashes.set(disposition.id, disposition.proposalHash);
          else reviewedDispositionHashes.delete(disposition.id);
          updateControls();
        });
        controls.push({node, enabled: writable});
        card.appendChild(el('label', {style: {display: 'block', margin: '10px 0', overflowWrap: 'anywhere'}}, node, el('span', {text: ` 我已审查 ${disposition.questionId} 的来源处置 ${disposition.id} · ${disposition.proposalHash}`})));
      }
    }
    if (state.sourceObligations) {
      const obligationEvaluation = state.sourceObligationEvaluation || {};
      const counts = obligationEvaluation.counts || {};
      card.appendChild(el('h4', {text: `逐条来源义务审查 · 修订 ${state.revision ?? 0} · ${counts.total ?? 0} 条`}));
      card.appendChild(el('p', {text: '请逐条核对下方原话范围、义务类别、对象映射与未映射项。勾选只加入本次最终批准请求；不自动接受，也不能减少已审分母。'}));
      card.appendChild(details('逐条条款与映射（含 missing/partial）', el('pre', {style: preStyle, text: prettyJson(state.sourceObligations.items)})));
      const epoch = renderEpoch;
      const node = el('input', {type: 'checkbox', checked: state.sourceObligationReview?.ledgerHash === obligationEvaluation.ledgerHash || obligationReviewHash === obligationEvaluation.ledgerHash, 'aria-label': `已逐条核对来源义务 ${obligationEvaluation.ledgerHash}`, 'data-requirements-model-obligation-review': 'ledger'});
      node.addEventListener('change', () => {
        if (busy || epoch !== renderEpoch || !writable()) return;
        obligationReviewHash = node.checked ? obligationEvaluation.ledgerHash : null;
        updateControls();
      });
      controls.push({node, enabled: writable});
      card.appendChild(el('label', {style: {display: 'block', margin: '10px 0', overflowWrap: 'anywhere'}}, node, el('span', {text: ` 我已逐条核对 ${counts.total ?? 0} 条来源义务及未映射项 · ledger ${obligationEvaluation.ledgerHash}`})));
      card.appendChild(details('人工纠正来源义务（merge/retire/supersede）',
        el('p', {class: 'pane-sub', text: '仅在人工发现重复/误拆分/源政策替代时使用；保存旧新ID与hash，不删除历史。模型不能执行此操作。'}),
        field('obligation-amend-edits', 'amend edits JSON（1–8项，kind/oldIds/reason/newProposals可选）', obligationAmendEdits, value => {obligationAmendEdits = value;}, {rows: 4}),
        field('obligation-amend-reason', '人工纠正说明', obligationAmendReason, value => {obligationAmendReason = value;}),
        button('amend-obligations', '提交人工纠正', async () => {
          let edits;
          try {edits = JSON.parse(obligationAmendEdits);} catch (error) {errorText = `amend edits JSON 无效：${error.message}`; render(); return;}
          if (!Array.isArray(edits) || !edits.length) {errorText = 'amend edits 必须是非空数组。'; render(); return;}
          await perform('amend-obligations', {expectedLedgerHash: obligationEvaluation.ledgerHash, edits, reviewText: obligationAmendReason.trim()});
        }, () => writable() && Boolean(obligationAmendReason.trim()), false)));
    }
    card.appendChild(field('review', '本次人工审查说明', review, value => {review = value;}, {enabled: writable}));
    card.appendChild(button('approve', '我已逐条审查并批准当前规格', () => perform('approve', {reviewText: review.trim(), coverage: mappedCoverage(), ...(pendingDispositions().length ? {reviewedDispositions: mappedDispositionReviews()} : {}), ...(state.sourceObligations ? {obligationReview: {ledgerHash: state.sourceObligationEvaluation?.ledgerHash, sourceSetHash: state.sourceObligationEvaluation?.sourceSetHash, modelHash: state.sourceObligationEvaluation?.modelHash, reviewText: review.trim()}} : {})}), () => writable() && (pendingDispositions().length ? reviewReady() && dispositionsReviewed() : state.compilation?.readiness?.specification?.ready === true) && ((state.model?.schema !== 'aisep-requirements-model/2' || obligationReviewSubmittable()) && (state.sourceObligations ? (state.sourceObligationEvaluation?.reviewCurrent === true || obligationReviewHash === state.sourceObligationEvaluation?.ledgerHash) : true)) && coverageComplete() && Boolean(review.trim()), true));
    if (state.approval) card.appendChild(details(`已保存人工审查 · ${state.approval.current === true ? '当前有效' : '历史／已过期'}`, el('pre', {style: preStyle, text: prettyJson(state.approval)})));
    if (previousReview) card.appendChild(details('旧模型未提交的审查草稿（仅供参考）', el('pre', {style: preStyle, text: previousReview})));
    return card;
  }
  function renderSimulation() {
    const report = state.run?.report;
    const card = section('独立期望与隔离模拟', el('p', {text: '在候选 scenarios 中独立填写允许／拒绝／受阻及结果状态期望。模拟使用模型内的合成初始数据；失败期望保留供检查。'}),
      button('run', '运行独立模拟', () => perform('run'), () => writable() && (state.model?.schema !== 'aisep-requirements-model/2' || (state.assessment ? state.assessment.ready === true : true)) && state.approval?.current === true && runnableScenarioCount() > 0 && runnableSimulationReady()));
    if (report) {
      card.appendChild(el('p', {'data-requirements-model-run': 'status', text: `独立模拟：${report.passed === true ? '通过' : '未通过'}${state.run?.current === true ? ' · 当前模型' : ' · 历史／已过期'}`}));
      if (array(report.failures).length) card.appendChild(details('失败期望', el('pre', {style: preStyle, text: prettyJson(report.failures)})));
      for (const scenario of array(report.scenarios)) card.appendChild(details(`${scenario.id} · ${scenario.passed === true ? '通过' : '未通过'}`, el('pre', {style: preStyle, text: prettyJson(scenario)})));
      card.appendChild(details('完整独立模拟报告', el('pre', {style: preStyle, text: prettyJson(report)})));
    }
    if (array(state.runHistory).length) {
      const history = details(`历史模拟报告（${state.runHistory.length}，旧政策，未覆盖当前报告）`);
      for (const archived of state.runHistory) history.appendChild(el('section', {'data-requirements-model-run-history': String(archived.archivedRevision ?? 'unknown'), 'data-requirements-model-run-stale': archived.current === false ? 'true' : 'false'}, el('p', {class: 'pane-sub', text: `归档修订 ${archived.archivedRevision ?? '未知'} · 归档时间 ${archived.archivedAt ?? '未记录'} · 状态 ${archived.report?.passed === true ? '通过' : '未通过'} · 已过期=${archived.current === false ? '是' : '否'}`}), el('pre', {style: preStyle, text: prettyJson(archived.report ?? archived)})));
      card.appendChild(history);
    }
    return card;
  }
  function renderFeedback() {
    const relationDetails = array(state.sourceRelations).length ? details(`来源替代/冲突关系（${state.sourceRelations.length}）`, ...state.sourceRelations.map(relation => el('p', {'data-requirements-model-source-relation': relation.sourceId, text: `来源 ${relation.sourceId} · supersedes=${relation.supersedes ?? 'null'} · conflicts=${array(relation.conflictsWith).join('、') || '无'} · 旧回答保留，不改写历史`}))) : null;
    return section('原始反馈 → 下一轮提案',
      ...(relationDetails ? [relationDetails] : []),
      field('feedback', '记录新的原话、场景反馈或未覆盖内容', feedback, value => {feedback = value;}, {enabled: writable}),
      button('feedback', '保留原始反馈为来源', () => perform('feedback', {text: feedback}), () => writable() && Boolean(feedback.trim())),
      el('p', {class: 'pane-sub', text: '反馈先保留为来源。请根据它修订候选、重新核对覆盖并批准；原批准和模拟可能因语义变化而失效。'}));
  }
  function renderExport() {
    const card = section('版本化需求包', el('p', {text: '导出包含原始来源、候选模型、诊断、覆盖、人工批准与独立报告。请查看包内 ready 与待提供证据；未就绪包仍可用于继续审查。'}),
      button('export', '导出当前需求审查包', () => perform('export'), writable));
    if (packageReceipt) {
      card.appendChild(el('p', {text: packageIdentity === packageFingerprint(state) ? '当前导出回执' : '历史导出回执 · 版本、模型或验证证据已变化'}));
      const content = prettyJson(packageReceipt);
      if(packageReceipt.packageV3)card.appendChild(el('p', {'data-requirements-model-package-v3': packageReceipt.packageV3.pins?.revision ?? '', text: `可验证需求包 v3 · ${packageReceipt.packageV3Verification?.status ?? 'unverified'} · currentReady=${packageReceipt.packageV3Verification?.currentReady === true}`}));
      if(packageReceipt.packageFileEvidence)card.appendChild(el('p', {'data-requirements-model-package-file-hash': packageReceipt.packageFileEvidence.fileSha256 ?? '', text: `包外文件 SHA-256：${packageReceipt.packageFileEvidence.fileSha256 ?? '未记录'} · ${packageReceipt.packageFileEvidence.bytes ?? 0} bytes（下载后请重新计算校验）`}));
      card.appendChild(details('查看需求包 JSON', el('pre', {style: preStyle, text: content})));
      // N08: the current-policy package is downloaded as the SERVER's exact bytes, and the
      // browser recomputes SHA-256 over those bytes before offering the file. A client-side
      // re-serialization is never presented as the delivered package.
      const v4State = el('p', {'data-requirements-model-package-v4': 'idle', class: 'pane-sub', text: '当前策略包：尚未下载。'});
      const canVerifyBytes = () => typeof fetch === 'function' && typeof crypto !== 'undefined' && Boolean(crypto?.subtle) && typeof Blob === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
      card.appendChild(button('download-v4', '下载当前策略包（服务端原字节 + 浏览器复算）', async () => {
        const base = '/api/projects/' + encodeURIComponent(projectId) + '/requirements-model';
        try {
          v4State.setAttribute('data-requirements-model-package-v4', 'fetching');
          v4State.textContent = '正在取回服务端原字节并复算 SHA-256…';
          const bytesResponse = await fetch(base + '/package/download');
          if (!bytesResponse.ok) throw new Error('下载失败 HTTP ' + bytesResponse.status);
          const buffer = await bytesResponse.arrayBuffer();
          const sidecarResponse = await fetch(base + '/package/download.sha256');
          if (!sidecarResponse.ok) throw new Error('sidecar 获取失败 HTTP ' + sidecarResponse.status);
          const sidecar = await sidecarResponse.json();
          const digestBytes = await crypto.subtle.digest('SHA-256', buffer);
          const digest = Array.from(new Uint8Array(digestBytes)).map(value => value.toString(16).padStart(2, '0')).join('');
          v4State.setAttribute('data-requirements-model-package-v4-sha256', digest);
          v4State.setAttribute('data-requirements-model-package-v4-bytes', String(buffer.byteLength));
          v4State.setAttribute('data-requirements-model-package-v4-sidecar-sha256', String(sidecar.sha256 ?? ''));
          v4State.setAttribute('data-requirements-model-package-v4-schema', String(sidecar.packageSchema ?? ''));
          v4State.setAttribute('data-requirements-model-package-v4-file', String(sidecar.file ?? ''));
          if (typeof sidecar.sha256 !== 'string' || digest !== sidecar.sha256 || buffer.byteLength !== sidecar.bytes) {
            v4State.setAttribute('data-requirements-model-package-v4', 'mismatch');
            v4State.textContent = '字节校验失败：计算 ' + digest + ' / ' + buffer.byteLength + ' bytes，sidecar ' + String(sidecar.sha256) + ' / ' + String(sidecar.bytes) + ' bytes。未保存文件。';
            return;
          }
          v4State.setAttribute('data-requirements-model-package-v4', 'verified');
          v4State.textContent = '已校验：SHA-256 ' + digest + ' · ' + buffer.byteLength + ' bytes · schema ' + String(sidecar.packageSchema ?? 'unknown') + ' · 与 sidecar 一致（校验不等于业务批准）。';
          const url = URL.createObjectURL(new Blob([buffer], {type: 'application/json'}));
          const anchor = el('a', {href: url, download: String(sidecar.file ?? 'requirements-package.json')});
          anchor.click();
          setTimeout(() => URL.revokeObjectURL(url), 0);
        } catch (error) {
          v4State.setAttribute('data-requirements-model-package-v4', 'error');
          v4State.textContent = '下载或校验失败：' + String(error?.message ?? error);
        }
      }, canVerifyBytes));
      card.appendChild(v4State);
      if (typeof Blob === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        card.appendChild(button('download', '下载需求包 JSON', () => {
          const receipt = packageReceipt.packageV3 || packageReceipt.package || packageReceipt;
          const url = URL.createObjectURL(new Blob([prettyJson(receipt) + '\n'], {type: 'application/json'}));
          const anchor = el('a', {href: url, download: `requirements-${String(receipt.model?.id || projectId).replace(/[^a-zA-Z0-9._-]/g, '_')}-v${receipt.revision ?? 'unknown'}.json`});
          anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 0);
        }));
      }
    }
    return card;
  }
  function renderSourceDrift() {
    const preview = state.sourceDrift;
    if (!preview) return null;
    const card = section('来源同步预览');
    card.setAttribute('data-requirements-model-source-preview', preview.valid ? preview.historyMode : 'invalid');
    if (!preview.valid) {
      card.appendChild(el('p', {role: 'alert', class: 'gate-ai-error', text: preview.error?.message || '历史来源无效，请修复原始反馈记录后刷新。'}));
      return card;
    }
    const descriptions = {
      append: '新增历史事件：只追加以下标记为待追加的原话。',
      'metadata-only': '仅文件格式或元数据变化：原始反馈内容和顺序相同，不新增原话来源。',
      snapshot: '历史内容或顺序变化：保留全部已有来源，并追加当前历史的完整快照。',
      'legacy-snapshot': '旧记录缺少逐条比较信息：保留全部已有来源，并追加当前历史的完整快照。',
    };
    card.appendChild(el('p', {text: descriptions[preview.historyMode] || '请核对当前历史原始反馈。'}));
    card.appendChild(el('p', {text: `保留已有来源 ${preview.preservedSourceCount} 条 · 当前历史反馈 ${preview.currentFeedbackCount} 条 · 新增来源 ${preview.addedSourceCount} 条`}));
    card.appendChild(el('p', {class: 'pane-sub', text: '以下展示当前历史的全部原话；预览不会修改候选、批准规格或运行模拟。请逐条核对后填写同步说明。'}));
    const records = el('div', {style: {maxHeight: '420px', overflow: 'auto'}});
    for (const entry of array(preview.feedbacks)) {
      records.appendChild(el('h4', {text: `历史反馈 ${entry.index} · ${entry.pending ? '待追加' : '已有原话不变'}`}));
      records.appendChild(el('p', {style: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}, 'data-requirements-model-pending-source': String(entry.index), text: entry.text}));
    }
    card.appendChild(records);
    return card;
  }
  function render() {
    renderEpoch += 1; controls = []; draftStatus = null; clear(container);
    const card = el('details', {class: 'gate-card', open: true, 'data-guide': 'requirements-model'},
      el('summary', {text: `通用需求编译 · ${state.initialized ? `DSL v${state.revision ?? 0}` : '从原话开始'}`}),
      el('p', {text: '原话 → 候选需求模型 → 澄清 → 人工覆盖审查 → 独立模拟。适用于当前项目的需求，不依赖销售领域预设。'}));
    if (errorText) card.appendChild(el('p', {role: 'alert', class: 'gate-ai-error', text: errorText}));
    if (statusText) card.appendChild(el('p', {role: 'status', text: statusText}));
    if (state.sourceCurrent === false) {
      card.appendChild(el('p', {role: 'alert', class: 'gate-ai-error', text: '导入来源已变化，当前模型证据已过期。请刷新并审查来源差异后再继续。'}));
      const preview = renderSourceDrift(); if (preview) card.appendChild(preview);
      card.appendChild(field('sync-review', '来源同步审查说明', syncReview, value => {syncReview = value;}, {enabled: () => !dirty()}));
      if (previousSyncReview) card.appendChild(details('旧来源未提交的同步说明（仅供参考）', el('pre', {style: preStyle, text: previousSyncReview})));
      card.appendChild(button('sync-source', state.sourceDrift?.historyMode === 'metadata-only' ? '确认原话未变并同步文件状态' : '保留旧来源并追加当前导入来源', () => perform('sync-source', {reviewText: syncReview.trim(), ...(state.sourceDrift?.contentHash ? {expectedSourceHash: state.sourceDrift.contentHash} : {})}), () => state.sourceDrift?.valid !== false && !dirty() && Boolean(syncReview.trim())));
    }
    card.appendChild(button('refresh', '刷新通用需求状态', refresh));
    if (!loaded) card.appendChild(el('p', {role: 'status', text: '正在读取通用需求模型…'}));
    else if (!state.initialized) {
      card.appendChild(field('title', '需求主题（可选）', title, value => {title = value;}, {input: true}));
      card.appendChild(field('source-text', '直接输入需求原话（无需先有 IR）', sourceText, value => {sourceText = value;}, {rows: 5}));
      card.appendChild(button('initialize-text', '从原话创建通用需求候选', () => perform('initialize', {text: sourceText, ...(title.trim() ? {title: title.trim()} : {})}), () => Boolean(sourceText.trim()), true));
      card.appendChild(button('initialize-history', '从项目历史原始反馈导入', () => perform('import-history', title.trim() ? {title:title.trim()} : {})));
      card.appendChild(button('initialize-ir', '从已有主需求 IR 导入', () => perform('initialize')));
    } else {
      const migration = renderMigration(); if (migration) card.appendChild(migration);
      card.appendChild(renderCompiler()); card.appendChild(renderReadiness()); card.appendChild(renderSources()); card.appendChild(renderCandidate());
      card.appendChild(renderExploration()); card.appendChild(renderInteractionTraceCard()); card.appendChild(renderSemanticPreview()); card.appendChild(renderQuestions()); card.appendChild(renderApproval()); card.appendChild(renderSimulation());
      card.appendChild(renderFeedback()); card.appendChild(renderExport());
    }
    container.appendChild(card); updateControls();
  }
  render();
  const ready = view ? Promise.resolve(view) : refresh();
  return {ready, refresh, update(payload) {if (adopt(payload) && !busy) render();}};
}

/* ============================================================================
 * T08：同一 DSL 驱动的结构化语义预览（纯数据投影 / 类型驱动表单 / 反馈定位）
 *
 * 本段是纯函数：只读取当前 aisep-requirements-model 候选，返回可展示的数据，
 * 不写 DOM、不生成 HTML 字符串、不执行动作、不修改模型、不产生可执行副作用。
 * 执行仍走既有人工 explore API（entityId/state/actionId/actorRoles/input），
 * 由 server/requirements/simulator.mjs 判定 allowed/denied/blocked；本段不实现
 * 第二个执行器。
 *
 * 浏览器只能从 /ui 静态加载 ES 模块，无法 import /server 下的文件；因此共享
 * 投影实现放在本 UI 模块，agent-v1/server/requirements/semantic-view.mjs 作为
 * Node 入口 re-export 同一组函数。规则只有一份，模块测试与真实 UI 消费同一 DSL。
 * ========================================================================== */

export const SEMANTIC_VIEW_SCHEMA = 'aisep-requirements-semantic-view/1';
export const SEMANTIC_DRAFT_SCHEMA = 'aisep-requirements-semantic-draft/1';
export const SEMANTIC_FEEDBACK_SCHEMA = 'aisep-requirements-semantic-feedback/1';
export const SEMANTIC_LIMITS = Object.freeze({listItems: 256, recordFields: 64, typeDepth: 8, feedbackChars: 20000, expressionDepth: 32});
export const SEMANTIC_COLLECTIONS = Object.freeze(['goals', 'terms', 'roles', 'entities', 'actions', 'constraints', 'qualities', 'questions', 'acceptance', 'scenarios']);

const SEMANTIC_V1_OPS = new Set(['literal', 'field', 'hasRole', 'required', 'not', 'all', 'any', 'compare', 'in']);
const SEMANTIC_V2_OPS = new Set([...SEMANTIC_V1_OPS, 'arithmetic', 'if', 'list', 'record', 'get', 'variable', 'map', 'filter', 'every', 'some', 'concat', 'count', 'sum', 'only', 'text']);
const SEMANTIC_COMPARE_SYMBOLS = Object.freeze({eq: '=', ne: '≠', lt: '<', lte: '≤', gt: '>', gte: '≥'});
const SEMANTIC_ARITHMETIC_SYMBOLS = Object.freeze({add: '+', subtract: '−', multiply: '×'});
const semanticArray = value => Array.isArray(value) ? value : [];
const semanticPlain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const semanticString = value => typeof value === 'string' ? value : '';
const semanticClone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const semanticGap = (code, severity, path, objectId, message) => ({code, severity, path, objectId: semanticString(objectId), message});
const semanticSeverityError = gap => gap?.severity === 'error';
function semanticSort(value) {
  if (Array.isArray(value)) return value.map(semanticSort);
  if (semanticPlain(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, semanticSort(value[key])]));
  return value;
}
export function semanticStableStringify(value) {return JSON.stringify(semanticSort(value));}
export function semanticDeepEqual(left, right) {return semanticStableStringify(left) === semanticStableStringify(right);}

const SHA256_K = Object.freeze([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const SHA256_H = Object.freeze([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
const rotateRight = (value, bits) => (value >>> bits) | (value << (32 - bits));
function semanticUTF8(text) {return new TextEncoder().encode(String(text));}

/** 纯 JS SHA-256。用于对象定位 hash；结果与 server hashBytes(JSON.stringify(object)) 一致。 */
export function semanticSha256Hex(text) {
  const bytes = semanticUTF8(text);
  const paddedLength = (((bytes.length + 9) + 63) >>> 6) << 6;
  const buffer = new Uint8Array(paddedLength);
  buffer.set(bytes);
  buffer[bytes.length] = 0x80;
  const view = new DataView(buffer.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bytes.length / 0x20000000));
  view.setUint32(paddedLength - 4, (bytes.length << 3) >>> 0);
  const hash = [...SHA256_H];
  const words = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) words[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotateRight(words[i - 15], 7) ^ rotateRight(words[i - 15], 18) ^ (words[i - 15] >>> 3);
      const s1 = rotateRight(words[i - 2], 17) ^ rotateRight(words[i - 2], 19) ^ (words[i - 2] >>> 10);
      words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
    }
    let a = hash[0]; let b = hash[1]; let c = hash[2]; let d = hash[3]; let e = hash[4]; let f = hash[5]; let g = hash[6]; let h = hash[7];
    for (let i = 0; i < 64; i += 1) {
      const t1 = (h + (rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25)) + ((e & f) ^ ((~e) & g)) + SHA256_K[i] + words[i]) >>> 0;
      const t2 = ((rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    hash[0] = (hash[0] + a) >>> 0; hash[1] = (hash[1] + b) >>> 0; hash[2] = (hash[2] + c) >>> 0; hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0; hash[5] = (hash[5] + f) >>> 0; hash[6] = (hash[6] + g) >>> 0; hash[7] = (hash[7] + h) >>> 0;
  }
  return hash.map(value => value.toString(16).padStart(8, '0')).join('');
}
/** 对象定位 hash；与 server/requirements/local-edit.mjs 的 requirementObjectHash 同一算法。 */
export function semanticObjectHash(value) {
  try {return semanticSha256Hex(JSON.stringify(value));} catch {return null;}
}

/** 类型驱动表单描述。默认空值一律“未设置”，不制造任何业务事实。 */
export function semanticEmptyValue() {return undefined;}
export function describeSemanticType(valueType, model) {
  if (!semanticPlain(valueType)) return {kind: 'unsupported', control: 'unsupported', supported: false, defaultValue: null, gaps: [semanticGap('TYPE_UNRESOLVED', 'error', '/valueType', '', '字段未声明可解析的类型')], emptyLabel: '未设置'};
  switch (valueType.kind) {
    case 'bool':
      return {kind: 'bool', control: 'switch', supported: true, defaultValue: null, emptyLabel: '未设置', options: [{value: true, label: '真'}, {value: false, label: '假'}]};
    case 'text':
      return {kind: 'text', control: 'text', supported: true, defaultValue: null, emptyLabel: '未设置'};
    case 'integer':
      return {kind: 'integer', control: 'number', supported: true, safeInteger: true, unit: semanticString(valueType.unit), defaultValue: null, emptyLabel: '未设置'};
    case 'enum': {
      const enumId = semanticString(valueType.enumId);
      const term = semanticArray(model?.terms).find(item => item?.id === enumId);
      const members = semanticArray(term?.members).filter(member => typeof member === 'string');
      const gaps = [];
      if (!term) gaps.push(semanticGap('ENUM_UNRESOLVED', 'error', `/valueType/enumId`, enumId, `枚举 ${enumId || '?'} 未在 terms 中声明`));
      else if (!members.length) gaps.push(semanticGap('ENUM_EMPTY', 'error', '/valueType/enumId', enumId, '枚举未声明有限的字符串成员'));
      return {kind: 'enum', control: 'select', enumId, members, options: members.map(member => ({value: member, label: member})), supported: members.length > 0, defaultValue: null, emptyLabel: '未设置', ...(gaps.length ? {gaps} : {})};
    }
    case 'entityRef': {
      const entityId = semanticString(valueType.entityId);
      const entity = semanticArray(model?.entities).find(item => item?.id === entityId);
      const options = semanticArray(model?.entities).filter(item => typeof item?.id === 'string').map(item => ({value: item.id, label: item.name || item.id}));
      return {kind: 'entityRef', control: 'entityRef', entityId, options, supported: Boolean(entity) && Boolean(entityId), defaultValue: null, emptyLabel: '未设置', ...(entity ? {} : {gaps: [semanticGap('ENTITY_REF_UNRESOLVED', 'error', '/valueType/entityId', entityId, `实体引用 ${entityId || '?'} 未在 entities 中声明`)]})};
    }
    case 'list': {
      const elementType = describeSemanticType(valueType.elementType, model);
      const gaps = semanticArray(elementType.gaps).map(gap => ({...gap, path: `/valueType/elementType${gap.path || ''}`}));
      return {kind: 'list', control: 'list', elementType, maxItems: SEMANTIC_LIMITS.listItems, supported: elementType.supported !== false, defaultValue: null, emptyLabel: '未设置（空列表也需显式初始化）', ...(gaps.length ? {gaps} : {})};
    }
    case 'record': {
      const fields = semanticArray(valueType.fields).slice(0, SEMANTIC_LIMITS.recordFields).map((field, index) => ({
        id: semanticString(field?.id), name: semanticString(field?.id), nullable: field?.nullable === true, nonEmpty: field?.nonEmpty === true,
        valueType: field?.valueType ?? null, type: describeSemanticType(field?.valueType, model), index,
      }));
      const gaps = fields.flatMap(field => semanticArray(field.type.gaps));
      return {kind: 'record', control: 'record', fields, maxFields: SEMANTIC_LIMITS.recordFields, supported: fields.every(field => field.type.supported !== false), defaultValue: null, emptyLabel: '未设置（不预填 record 子字段）', ...(gaps.length ? {gaps} : {})};
    }
    default:
      return {kind: 'unsupported', control: 'unsupported', supported: false, defaultValue: null, emptyLabel: '未设置', gaps: [semanticGap('VALUE_TYPE_UNSUPPORTED', 'error', '/valueType', '', `未支持的值类型 ${String(valueType.kind)}`)]};
  }
}
export function semanticTypeLabel(type) {
  if (!type) return '类型未解析';
  switch (type.kind) {
    case 'bool': return '布尔';
    case 'text': return '文本';
    case 'integer': return type.unit ? `安全整数（单位：${type.unit}）` : '安全整数（单位未声明）';
    case 'enum': return `枚举（${type.members?.length ? type.members.join(' / ') : (type.enumId || '未解析')}）`;
    case 'entityRef': return `实体引用（${type.entityId || '未解析'}）`;
    case 'list': return `有限列表<${semanticTypeLabel(type.elementType)}>（最多 ${type.maxItems ?? SEMANTIC_LIMITS.listItems} 项）`;
    case 'record': return `记录{${(type.fields || []).map(field => `${field.id}${field.nullable ? '?' : ''}: ${semanticTypeLabel(field.type)}`).join('；')}}`;
    default: return '未支持的类型（显式缺口）';
  }
}
function semanticLiteralLabel(expression) {
  const value = expression?.value;
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  try {return JSON.stringify(value);} catch {return '值';}
}
/** 表达式可读摘要：保留嵌套否定、比较边界与原始值，不执行表达式。 */
export function semanticExpressionSummary(expression) {
  const gaps = [];
  const seen = new Set();
  const fail = (path, message, code = 'EXPRESSION_UNRESOLVED') => {
    gaps.push(semanticGap(code, 'error', path || '', '', message));
    return '未解析';
  };
  const walk = (expr, path, depth) => {
    if (depth > SEMANTIC_LIMITS.expressionDepth) return fail(path, '表达式嵌套超过预览上限');
    if (!semanticPlain(expr)) return fail(path, '表达式不是 JSON 对象');
    if (seen.has(expr)) return fail(path, '表达式存在循环引用');
    seen.add(expr);
    const sub = (value, suffix) => walk(value, `${path}${suffix}`, depth + 1);
    switch (expr.op) {
      case 'literal': return semanticLiteralLabel(expr);
      case 'field': return `字段 ${semanticString(expr.id) || '?'}`;
      case 'hasRole': return `角色 ${semanticString(expr.roleId) || '?'}`;
      case 'required': return `required(${sub(expr.arg, '/arg')})`;
      case 'not': return `非(${sub(expr.arg, '/arg')})`;
      case 'all': return `全部(${semanticArray(expr.args).map((arg, index) => sub(arg, `/args/${index}`)).join('，')})`;
      case 'any': return `任一(${semanticArray(expr.args).map((arg, index) => sub(arg, `/args/${index}`)).join('，')})`;
      case 'compare': return `(${sub(expr.left, '/left')} ${SEMANTIC_COMPARE_SYMBOLS[expr.operator] || String(expr.operator)} ${sub(expr.right, '/right')})`;
      case 'in': return `(${sub(expr.arg, '/arg')} ∈ [${semanticArray(expr.options).map((option, index) => sub(option, `/options/${index}`)).join('，')}])`;
      case 'arithmetic': return `(${sub(expr.left, '/left')} ${SEMANTIC_ARITHMETIC_SYMBOLS[expr.operator] || String(expr.operator)} ${sub(expr.right, '/right')})`;
      case 'if': return `if(${sub(expr.condition, '/condition')} ? ${sub(expr.then, '/then')} : ${sub(expr.else, '/else')})`;
      case 'list': return `[${semanticArray(expr.items).map((item, index) => sub(item, `/items/${index}`)).join('，')}]`;
      case 'record': {const fields = Object.entries(semanticPlain(expr.fields) ? expr.fields : {}); return `记录{${fields.map(([key, value]) => `${key}: ${walk(value, `${path}/fields/${key}`, depth + 1)}`).join('；')}}`;}
      case 'get': return `${sub(expr.record, '/record')}.${semanticString(expr.fieldId) || '?'}`;
      case 'variable': return `变量 ${semanticString(expr.name) || '?'}`;
      case 'map': return `map(${sub(expr.collection, '/collection')} as ${semanticString(expr.as) || '?'} → ${sub(expr.value, '/value')})`;
      case 'filter': return `filter(${sub(expr.collection, '/collection')} as ${semanticString(expr.as) || '?'} → ${sub(expr.predicate, '/predicate')})`;
      case 'every': return `every(${sub(expr.collection, '/collection')} as ${semanticString(expr.as) || '?'} → ${sub(expr.predicate, '/predicate')})`;
      case 'some': return `some(${sub(expr.collection, '/collection')} as ${semanticString(expr.as) || '?'} → ${sub(expr.predicate, '/predicate')})`;
      case 'concat': return `(${sub(expr.left, '/left')} ++ ${sub(expr.right, '/right')})`;
      case 'count': return `count(${sub(expr.collection, '/collection')})`;
      case 'sum': return `sum(${sub(expr.collection, '/collection')})`;
      case 'only': return `only(${sub(expr.collection, '/collection')})`;
      case 'text': return `文本(${semanticArray(expr.parts).map((part, index) => sub(part, `/parts/${index}`)).join(' + ')})`;
      default:
        gaps.push(semanticGap('EXPRESSION_UNSUPPORTED', 'error', path, '', `未支持的表达式算子 ${String(expr.op)}`));
        return `未支持算子(${String(expr.op)})`;
    }
  };
  const summary = walk(expression, '', 0);
  return {summary, supported: gaps.length === 0, gaps};
}

/**
 * 以实体／角色／动作卡输出当前 DSL 的只读语义投影。
 * 兼容两种调用：buildRequirementSemanticView({model, compilation, obligations, change, revision})
 * 与 buildRequirementSemanticView(model, templatesOrOptions)。输出纯 JSON 数据。
 */
export function buildRequirementSemanticView(modelOrInput, templatesOrOptions = {}) {
  const input = semanticPlain(modelOrInput) && Object.hasOwn(modelOrInput, 'model') && semanticPlain(modelOrInput.model)
    ? modelOrInput
    : {model: modelOrInput, templates: templatesOrOptions};
  const model = semanticPlain(input.model) ? input.model : {};
  const language = semanticString(model.schema);
  const supportedLanguage = language === 'aisep-requirements-model/1' || language === 'aisep-requirements-model/2';
  const worldLanguage = language === 'aisep-requirements-model/2';
  const gaps = [];
  const addGap = (code, severity, path, objectId, message) => gaps.push(semanticGap(code, severity, path, objectId, message));
  if (!semanticPlain(input.model)) addGap('MODEL_UNRESOLVED', 'error', '/model', '', '当前没有可投影的需求候选模型');
  if (language && !supportedLanguage) addGap('LANGUAGE_UNSUPPORTED', 'error', '/schema', model.id, `未支持的需求语言 ${language}；语义预览不猜测其他语言`);
  if (!language && semanticPlain(input.model)) addGap('LANGUAGE_UNRESOLVED', 'error', '/schema', model.id, '候选未声明 aisep-requirements-model 语言版本');
  const collection = name => semanticArray(model[name]);
  const sourceList = collection('sources');
  const sourceLookup = new Map();
  sourceList.forEach((source, index) => {if (typeof source?.id === 'string') sourceLookup.set(source.id, {source, index});});
  const sourceText = id => {const entry = sourceLookup.get(id); return typeof entry?.source?.text === 'string' ? entry.source.text : null;};
  const sourcePath = id => {const entry = sourceLookup.get(id); return entry ? `/sources/${entry.index}` : null;};
  const refsOf = value => semanticArray(value).filter(id => typeof id === 'string' && id).slice(0, 256);
  const sourceTextsOf = refs => refs.map(id => ({id, text: sourceText(id), path: sourcePath(id), missing: !sourceLookup.has(id)}));
  const unmatchedRefGaps = (refs, path, objectId) => refs.filter(id => !sourceLookup.has(id)).map(id => semanticGap('SOURCE_UNRESOLVED', 'error', `${path}/sourceRefs`, objectId, `sourceRef ${id} 未在 sources 中声明`));

  const fieldCard = (field, path) => {
    const id = semanticString(field?.id);
    const type = describeSemanticType(field?.valueType, model);
    const fieldGaps = [];
    if (!semanticPlain(field)) fieldGaps.push(semanticGap('FIELD_UNRESOLVED', 'error', path, id, '字段未解析'));
    for (const gap of semanticArray(type.gaps)) fieldGaps.push({...gap, path: gap.path ? `${path}${gap.path}` : `${path}/valueType`, objectId: id || gap.objectId});
    if (semanticPlain(field) && typeof field.nullable !== 'boolean') fieldGaps.push(semanticGap('NULLABLE_UNRESOLVED', 'warning', `${path}/nullable`, id, 'nullable 未显式声明为布尔值'));
    if (field?.nonEmpty === true && field?.valueType?.kind !== 'text') fieldGaps.push(semanticGap('TYPE_MISMATCH', 'error', `${path}/nonEmpty`, id, 'nonEmpty 只适用于文本'));
    const refs = refsOf(field?.sourceRefs);
    fieldGaps.push(...unmatchedRefGaps(refs, path, id));
    return {id, name: semanticString(field?.name) || id, path, objectHash: semanticObjectHash(field ?? null), nullable: field?.nullable === true, nonEmpty: field?.nonEmpty === true, valueType: field?.valueType ?? null, type, sourceRefs: refs, sourceTexts: sourceTextsOf(refs), gaps: fieldGaps};
  };
  const entityCards = collection('entities').map((entity, index) => {
    const path = `/entities/${index}`;
    const id = semanticString(entity?.id);
    const fields = semanticArray(entity?.fields).map((field, fieldIndex) => fieldCard(field, `${path}/fields/${fieldIndex}`));
    const refs = refsOf(entity?.sourceRefs);
    const entityGaps = [];
    if (!semanticPlain(entity)) entityGaps.push(semanticGap('ENTITY_UNRESOLVED', 'error', path, id, '实体未解析'));
    entityGaps.push(...unmatchedRefGaps(refs, path, id));
    if (semanticPlain(entity) && !fields.length) entityGaps.push(semanticGap('ENTITY_FIELDS_EMPTY', 'info', `${path}/fields`, id, '实体未声明字段；世界状态无需该实体字段'));
    for (const field of fields) entityGaps.push(...field.gaps);
    return {id, name: semanticString(entity?.name) || id, path, objectHash: semanticObjectHash(entity ?? null), sourceRefs: refs, sourceTexts: sourceTextsOf(refs), fields, gaps: entityGaps};
  });
  const roleCards = collection('roles').map((role, index) => {
    const path = `/roles/${index}`;
    const id = semanticString(role?.id);
    const refs = refsOf(role?.sourceRefs);
    const roleGaps = [];
    if (!semanticPlain(role)) roleGaps.push(semanticGap('ROLE_UNRESOLVED', 'error', path, id, '角色未解析'));
    roleGaps.push(...unmatchedRefGaps(refs, path, id));
    return {id, name: semanticString(role?.name) || id, path, objectHash: semanticObjectHash(role ?? null), sourceRefs: refs, sourceTexts: sourceTextsOf(refs), gaps: roleGaps};
  });
  const invariantCards = collection('constraints').map((constraint, index) => {
    const path = `/constraints/${index}`;
    const id = semanticString(constraint?.id);
    const refs = refsOf(constraint?.sourceRefs);
    const invariantGaps = [];
    if (!semanticPlain(constraint)) invariantGaps.push(semanticGap('CONSTRAINT_UNRESOLVED', 'error', path, id, '约束未解析'));
    invariantGaps.push(...unmatchedRefGaps(refs, path, id));
    const condition = constraint?.condition ?? null;
    let expression = null;
    if (condition) {
      const summary = semanticExpressionSummary(condition);
      expression = {summary: summary.summary, supported: summary.supported, expression: condition, path: `${path}/condition`, gaps: semanticArray(summary.gaps).map(gap => ({...gap, path: gap.path || `${path}/condition`, objectId: id}))};
      invariantGaps.push(...expression.gaps);
    } else {
      expression = {summary: '未解析（condition: null）', supported: false, expression: null, path: `${path}/condition`, gaps: []};
      invariantGaps.push(semanticGap('CONSTRAINT_UNRESOLVED', 'error', `${path}/condition`, id, 'invariant 未解析为可执行条件；不得当作已保证的约束'));
    }
    if (semanticPlain(constraint) && !collection('entities').some(entity => entity?.id === constraint?.entityId)) invariantGaps.push(semanticGap('CONSTRAINT_ENTITY_UNRESOLVED', 'error', `${path}/entityId`, id, `约束实体 ${semanticString(constraint?.entityId) || '?'} 未解析`));
    return {id, text: semanticString(constraint?.text), entityId: semanticString(constraint?.entityId), path, objectHash: semanticObjectHash(constraint ?? null), condition, conditionSummary: expression.summary, conditionSupported: expression.supported, scope: worldLanguage ? 'world' : 'entity', sourceRefs: refs, sourceTexts: sourceTextsOf(refs), gaps: invariantGaps};
  });
  const worldFieldCards = entityCards.flatMap(entity => entity.fields.map(field => ({...field, entityId: entity.id, entityPath: entity.path, entityName: entity.name})));
  const worldFieldLookup = new Map();
  for (const field of worldFieldCards) if (field.id && !worldFieldLookup.has(field.id)) worldFieldLookup.set(field.id, field);
  const effectTarget = (action, fieldId) => {
    if (worldLanguage) return worldFieldLookup.get(fieldId) || null;
    const entity = entityCards.find(item => item.id === action?.entityId);
    return semanticArray(entity?.fields).find(field => field.id === fieldId) || null;
  };
  const noticeCard = (notice, path, actionId) => {
    const noticeGaps = [];
    const status = notice?.status === 'allowed' || notice?.status === 'denied' ? notice.status : 'unresolved';
    if (status === 'unresolved') noticeGaps.push(semanticGap('NOTICE_STATUS_UNRESOLVED', 'error', `${path}/status`, actionId, 'notice 状态必须是 allowed 或 denied'));
    let condition = null;
    let conditionSummary = '无条件（始终投射）';
    if (notice?.condition) {
      const summary = semanticExpressionSummary(notice.condition);
      condition = notice.condition;
      conditionSummary = summary.summary;
      noticeGaps.push(...semanticArray(summary.gaps).map(gap => ({...gap, path: gap.path || `${path}/condition`, objectId: actionId})));
    }
    let messageSummary = '未声明消息';
    if (notice?.message) {
      const summary = semanticExpressionSummary(notice.message);
      messageSummary = summary.summary;
      noticeGaps.push(...semanticArray(summary.gaps).map(gap => ({...gap, path: gap.path || `${path}/message`, objectId: actionId})));
    } else noticeGaps.push(semanticGap('NOTICE_MESSAGE_UNRESOLVED', 'error', `${path}/message`, actionId, 'notice 未声明消息表达式'));
    return {status, condition, conditionSummary, message: notice?.message ?? null, messageSummary, path, objectHash: semanticObjectHash(notice ?? null), gaps: noticeGaps};
  };
  const actionCards = collection('actions').map((action, index) => {
    const path = `/actions/${index}`;
    const id = semanticString(action?.id);
    const actionGaps = [];
    if (!semanticPlain(action)) actionGaps.push(semanticGap('ACTION_UNRESOLVED', 'error', path, id, '动作未解析'));
    const entity = entityCards.find(item => item.id === action?.entityId) || null;
    if (!entity) actionGaps.push(semanticGap('ACTION_ENTITY_UNRESOLVED', 'error', `${path}/entityId`, id, `动作 ${id || '?'} 引用的实体 ${semanticString(action?.entityId) || '?'} 未解析`));
    const refs = refsOf(action?.sourceRefs);
    actionGaps.push(...unmatchedRefGaps(refs, path, id));
    const inputFields = semanticArray(action?.inputFields).map((field, fieldIndex) => fieldCard(field, `${path}/inputFields/${fieldIndex}`));
    for (const field of inputFields) actionGaps.push(...field.gaps);
    const allowedRoles = semanticArray(action?.allowedRoles).filter(role => typeof role === 'string');
    const resolvedRoles = [];
    for (const role of allowedRoles) {
      if (roleCards.some(card => card.id === role)) resolvedRoles.push(role);
      else actionGaps.push(semanticGap('ROLE_UNRESOLVED', 'error', `${path}/allowedRoles`, id, `允许角色 ${role} 未声明`));
    }
    const effects = semanticArray(action?.effects).map((effect, effectIndex) => {
      const effectPath = `${path}/effects/${effectIndex}`;
      const fieldId = semanticString(effect?.fieldId);
      const target = effectTarget(action, fieldId);
      const effectGaps = [];
      if (!target) effectGaps.push(semanticGap('EFFECT_TARGET_UNRESOLVED', 'error', effectPath, id, `effect 目标字段 ${fieldId || '?'} 未解析`));
      let valueSummary = '未声明赋值表达式';
      let valueSupported = false;
      if (effect?.value) {
        const summary = semanticExpressionSummary(effect.value);
        valueSummary = summary.summary;
        valueSupported = summary.supported;
        effectGaps.push(...semanticArray(summary.gaps).map(gap => ({...gap, path: gap.path || `${effectPath}/value`, objectId: id})));
      } else effectGaps.push(semanticGap('EFFECT_VALUE_UNRESOLVED', 'error', `${effectPath}/value`, id, 'effect 未声明赋值表达式'));
      return {index: effectIndex, fieldId, fieldPath: target?.path || null, entityId: target?.entityId || null, path: effectPath, value: effect?.value ?? null, valueSummary, valueSupported, gaps: effectGaps};
    });
    if (semanticPlain(action) && !effects.length) actionGaps.push(semanticGap('ACTION_EFFECTS_EMPTY', 'error', `${path}/effects`, id, '动作未声明原子效果；不可视为已实现行为'));
    const guard = action?.guard
      ? (() => {
        const summary = semanticExpressionSummary(action.guard);
        return {present: true, expression: action.guard, path: `${path}/guard`, summary: summary.summary, supported: summary.supported, gaps: semanticArray(summary.gaps).map(gap => ({...gap, path: gap.path || `${path}/guard`, objectId: id}))};
      })()
      : {present: false, expression: null, path: `${path}/guard`, summary: '未声明 guard（null）', supported: true, gaps: [semanticGap('GUARD_ABSENT', 'info', `${path}/guard`, id, '动作未声明 guard：除角色外的条件检查为空，需人工确认这不是遗漏')]};
    actionGaps.push(...semanticArray(guard.gaps));
    const notices = semanticArray(action?.notices).map((notice, noticeIndex) => noticeCard(notice, `${path}/notices/${noticeIndex}`, id));
    for (const notice of notices) actionGaps.push(...notice.gaps);
    for (const effect of effects) actionGaps.push(...effect.gaps);
    const executable = Boolean(entity) && Boolean(id) && effects.length > 0 && supportedLanguage && !actionGaps.some(semanticSeverityError)
      && !invariantCards.filter(invariant => worldLanguage || invariant.entityId === action?.entityId).some(invariant => invariant.gaps.some(semanticSeverityError));
    return {id, name: semanticString(action?.name) || id, path, objectHash: semanticObjectHash(action ?? null), entityId: semanticString(action?.entityId), entityPath: entity?.path || null, entityName: entity?.name || '', allowedRoles, resolvedRoles, inputFields, guard, effects, notices, invariantIds: invariantCards.filter(invariant => worldLanguage || invariant.entityId === action?.entityId).map(invariant => invariant.id), sourceRefs: refs, sourceTexts: sourceTextsOf(refs), gaps: actionGaps, executable};
  });
  const notices = actionCards.flatMap(action => action.notices.map(notice => ({...notice, actionId: action.id, actionPath: action.path})));
  const obligationItems = semanticArray(input.obligations?.items ?? input.obligations);
  const obligationsPresent = semanticPlain(input.obligations) || Array.isArray(input.obligations);
  const clausesByObject = new Map();
  for (const item of obligationItems) {
    if (!semanticPlain(item)) continue;
    const sourceSpan = semanticPlain(item.sourceSpan) ? {sourceId: semanticString(item.sourceSpan.sourceId), sourceHash: semanticString(item.sourceSpan.sourceHash), start: item.sourceSpan.start, end: item.sourceSpan.end, text: semanticString(item.sourceSpan.text)} : null;
    const refs = [...semanticArray(item.objectRefs).map(ref => (typeof ref === 'string' ? ref : ref?.id)), ...semanticArray(item.ruleEvidence).map(evidence => evidence?.objectId)];
    for (const id of refs) {
      if (typeof id !== 'string' || !id) continue;
      const list = clausesByObject.get(id) || [];
      list.push({id: semanticString(item.id), kind: semanticString(item.kind), representation: semanticString(item.representation), verification: semanticString(item.verification), sourceSpan, path: `/obligations/items/${obligationItems.indexOf(item)}`});
      clausesByObject.set(id, list);
    }
  }
  const clausesFor = id => clausesByObject.get(id) || [];
  const compilationDiagnostics = semanticArray(input.compilation?.diagnostics);
  const diagnosticsFor = id => compilationDiagnostics.filter(item => item?.objectId === id).slice(0, 16).map(item => ({code: semanticString(item.code), severity: semanticString(item.severity), message: semanticString(item.message), path: semanticString(item.path)}));
  const objects = [];
  for (const collectionName of SEMANTIC_COLLECTIONS) {
    collection(collectionName).forEach((item, index) => {
      const id = semanticString(item?.id);
      objects.push({id, collection: collectionName, path: `/${collectionName}/${index}`, objectHash: semanticObjectHash(item ?? null), sourceRefs: refsOf(item?.sourceRefs), sourceSpans: clausesFor(id).map(clause => clause.sourceSpan).filter(Boolean), clauses: clausesFor(id), executable: collectionName === 'actions' ? Boolean(actionCards[index]?.executable) : false, diagnostics: diagnosticsFor(id)});
    });
  }
  for (const entity of collection('entities')) {
    semanticArray(entity?.fields).forEach((field, fieldIndex) => {
      const id = semanticString(field?.id);
      objects.push({id, collection: 'field', path: `/entities/${collection('entities').indexOf(entity)}/fields/${fieldIndex}`, objectHash: semanticObjectHash(field ?? null), sourceRefs: refsOf(field?.sourceRefs), sourceSpans: clausesFor(id).map(clause => clause.sourceSpan).filter(Boolean), clauses: clausesFor(id), executable: false, diagnostics: diagnosticsFor(id)});
    });
  }
  for (const action of collection('actions')) {
    semanticArray(action?.inputFields).forEach((field, fieldIndex) => {
      const id = semanticString(field?.id);
      objects.push({id, collection: 'inputField', path: `/actions/${collection('actions').indexOf(action)}/inputFields/${fieldIndex}`, objectHash: semanticObjectHash(field ?? null), sourceRefs: refsOf(field?.sourceRefs), sourceSpans: clausesFor(id).map(clause => clause.sourceSpan).filter(Boolean), clauses: clausesFor(id), executable: false, diagnostics: diagnosticsFor(id)});
    });
  }
  const sources = sourceList.map((source, index) => {
    const id = semanticString(source?.id);
    const referenced = [];
    for (const collectionName of SEMANTIC_COLLECTIONS) {
      collection(collectionName).forEach((item, itemIndex) => {
        if (refsOf(item?.sourceRefs).includes(id)) referenced.push({id: semanticString(item?.id), collection: collectionName, path: `/${collectionName}/${itemIndex}`});
        for (const [nestedKey, kind] of [['fields', 'field'], ['inputFields', 'inputField']]) {
          semanticArray(item?.[nestedKey]).forEach((child, childIndex) => {
            if (refsOf(child?.sourceRefs).includes(id)) referenced.push({id: semanticString(child?.id), collection: kind, path: `/${collectionName}/${itemIndex}/${nestedKey}/${childIndex}`});
          });
        }
      });
    }
    return {id, kind: semanticString(source?.kind), text: semanticString(source?.text), path: `/sources/${index}`, objectHash: semanticObjectHash(source ?? null), objects: referenced};
  });
  const allGaps = [...gaps, ...entityCards.flatMap(card => card.gaps), ...actionCards.flatMap(card => card.gaps), ...invariantCards.flatMap(card => card.gaps)];
  for (const field of worldFieldCards) allGaps.push(...field.gaps);
  if (!obligationsPresent) allGaps.push(semanticGap('CLAUSE_LEDGER_ABSENT', 'info', '/obligations', '', '未提供逐条来源义务台账：视图只按对象 sourceRefs 定位；整段来源引用不等于逐条条款已映射'));
  if (supportedLanguage && semanticPlain(input.model) && !actionCards.length) allGaps.push(semanticGap('NO_ACTIONS', 'info', '/actions', semanticString(model.id), '候选没有可预览的动作；这不代表可执行业务行为已交付'));
  const gapKey = gap => `${gap.code}|${gap.path}|${gap.objectId}|${gap.severity}`;
  const uniqueGaps = [...new Map(allGaps.map(gap => [gapKey(gap), gap])).values()];
  const semanticModel = {id: semanticString(model.id), schema: language, sources: sourceList, ...Object.fromEntries(SEMANTIC_COLLECTIONS.map(name => [name, collection(name)]))};
  const change = semanticPlain(input.change) ? semanticClone({semanticChanged: input.change.semanticChanged === true, changed: semanticArray(input.change.changed), removed: semanticArray(input.change.removed), affected: semanticArray(input.change.affected), changedByType: input.change.changedByType ?? {}, removedByType: input.change.removedByType ?? {}, affectedByType: input.change.affectedByType ?? {}, policy: semanticString(input.change.policy) || 'conservative-reference-closure'}) : null;
  const formWorldFields = worldFieldCards;
  return {
    schema: SEMANTIC_VIEW_SCHEMA,
    modelId: semanticString(model.id),
    modelLanguage: language,
    supported: supportedLanguage && semanticPlain(input.model),
    revision: Number.isSafeInteger(input.revision) ? input.revision : null,
    modelHash: semanticObjectHash(semanticModel),
    semanticHash: typeof input.compilation?.semanticHash === 'string' ? input.compilation.semanticHash : null,
    presentationHash: semanticObjectHash({title: model.title ?? '', presentation: model.presentation ?? {}}),
    limitations: [
      '结构化语义预览是当前 DSL 候选的只读投影；执行仍由既有 explore/execute 入口完成，本视图不修改 DSL、不批准需求、不产生验收证据。',
      '类型表单只生成显式初始值与动作输入；未填写完整世界或动作输入时不会补默认客户事实，也不会自动选择枚举成员。',
      '预览不是已交付的销售、图书馆或其他业务系统；外部服务、真实时钟、性能与安全质量未在此验证。',
    ],
    sources,
    roles: roleCards,
    entities: entityCards,
    actions: actionCards,
    invariants: invariantCards,
    notices,
    objects,
    gaps: uniqueGaps,
    obligations: {present: obligationsPresent, ledgerHash: semanticString(input.obligations?.ledgerHash), itemCount: obligationItems.length, clauseObjectCount: clausesByObject.size},
    sourceIndex: Object.fromEntries(sources.map(source => [source.id, source.objects])),
    clauses: {present: obligationsPresent, items: obligationItems.length ? obligationItems.map((item, index) => ({index, id: semanticString(item?.id), kind: semanticString(item?.kind), representation: semanticString(item?.representation), sourceSpan: semanticPlain(item?.sourceSpan) ? semanticClone(item.sourceSpan) : null, objectIds: semanticArray(item?.objectRefs).map(ref => (typeof ref === 'string' ? ref : ref?.id)).filter(id => typeof id === 'string')})) : []},
    change,
    templates: semanticPlain(input.templates) ? semanticClone(input.templates) : null,
    form: {
      world: {fields: formWorldFields, completeRequired: true, fieldCount: formWorldFields.length, note: '完整世界必须显式初始化每个实体字段；空集合与 null 也必须由用户显式给出。'},
      roles: roleCards.map(role => ({id: role.id, name: role.name})),
      entityIds: entityCards.map(entity => entity.id).filter(Boolean),
      actions: actionCards.map(action => ({actionId: action.id, entityId: action.entityId, executable: action.executable, inputFields: action.inputFields})),
      limits: {...SEMANTIC_LIMITS},
    },
  };
}
export function semanticActionById(view, actionId) {return semanticArray(view?.actions).find(action => action.id === actionId) || null;}
export function semanticWorldFieldsForAction(view, actionId) {
  const fields = semanticArray(view?.form?.world?.fields);
  const action = semanticActionById(view, actionId);
  if (view?.modelLanguage === 'aisep-requirements-model/2') return fields;
  return fields.filter(field => field.entityId === action?.entityId);
}
export function semanticFeedbackTargets(view) {
  const targets = [];
  for (const action of semanticArray(view?.actions)) {
    targets.push({value: `action:${action.id}`, kind: 'action', objectId: action.id, path: action.path, objectHash: action.objectHash, label: `动作 ${action.name || action.id} · ${action.path}`});
    for (const field of semanticArray(action.inputFields)) targets.push({value: `field:${field.id}`, kind: 'inputField', objectId: field.id, path: field.path, objectHash: field.objectHash, label: `输入字段 ${field.name || field.id} · ${field.path}`});
  }
  for (const field of semanticArray(view?.form?.world?.fields)) targets.push({value: `field:${field.id}`, kind: 'field', objectId: field.id, path: field.path, objectHash: field.objectHash, label: `世界字段 ${field.name || field.id} · ${field.path}`});
  return targets;
}

/* ---- 类型驱动草稿：显式初始化、表单 JSON 双向一致校验、本地预检（不执行） ---- */

export function createSemanticDraft(view, {actionId} = {}) {
  const action = semanticActionById(view, actionId) || semanticArray(view?.actions)[0] || null;
  return {
    schema: SEMANTIC_DRAFT_SCHEMA,
    actionId: action?.id || '',
    entityId: action?.entityId || '',
    actorRoles: [],
    world: {},
    input: {},
    baseRevision: Number.isSafeInteger(view?.revision) ? view.revision : null,
    baseModelHash: typeof view?.modelHash === 'string' ? view.modelHash : null,
  };
}
export function semanticDraftJSON(draft, kind) {
  const values = kind === 'input' ? draft?.input : draft?.world;
  return semanticPlain(values) ? semanticSort(values) : {};
}
export function semanticDraftJSONText(draft, kind) {return JSON.stringify(semanticDraftJSON(draft, kind), null, 2);}
export function parseSemanticDraftJSON(text) {
  if (typeof text !== 'string' || !text.trim()) return {ok: false, value: null, diagnostics: [semanticGap('DRAFT_JSON_REQUIRED', 'error', '', '', '高级 JSON 不能为空：未填写时请输入 {}')]};
  let value;
  try {value = JSON.parse(text);} catch (error) {return {ok: false, value: null, diagnostics: [semanticGap('DRAFT_JSON_INVALID', 'error', '', '', `高级 JSON 无效：${error.message}`)]};}
  if (!semanticPlain(value)) return {ok: false, value: null, diagnostics: [semanticGap('DRAFT_JSON_OBJECT', 'error', '', '', '高级 JSON 必须是对象（字段 ID → 值）')]};
  return {ok: true, value, diagnostics: []};
}
function semanticDictValueGaps(type, value, path, {nullable = false, nonEmpty = false, view} = {}) {
  const gaps = [];
  if (value === null) {
    if (!nullable) gaps.push(semanticGap('TYPE_MISMATCH', 'error', path, '', '非 nullable 字段不能为 null；未设置请省略该字段'));
    return gaps;
  }
  switch (type?.kind) {
    case 'bool':
      if (typeof value !== 'boolean') gaps.push(semanticGap('TYPE_MISMATCH', 'error', path, '', '布尔字段必须是 true 或 false'));
      break;
    case 'text': {
      if (typeof value !== 'string') {gaps.push(semanticGap('TYPE_MISMATCH', 'error', path, '', '文本字段必须是字符串')); break;}
      if (nonEmpty && value.length === 0) gaps.push(semanticGap('TYPE_MISMATCH', 'error', path, '', 'nonEmpty 文本不能显式为空字符串'));
      break;
    }
    case 'integer':
      if (!Number.isSafeInteger(value) || Object.is(value, -0)) gaps.push(semanticGap('TYPE_MISMATCH', 'error', path, '', '整数必须是安全整数且不含 -0'));
      break;
    case 'enum':
      if (typeof value !== 'string' || !semanticArray(type.members).includes(value)) gaps.push(semanticGap('ENUM_MEMBER_UNKNOWN', 'error', path, '', `值不在枚举 ${type.enumId || '?'} 的有限成员内`));
      break;
    case 'entityRef':
      if (typeof value !== 'string' || !value) gaps.push(semanticGap('TYPE_MISMATCH', 'error', path, '', '实体引用必须是非空字符串'));
      else if (!semanticArray(view?.form?.entityIds).includes(value)) gaps.push(semanticGap('ENTITY_REF_UNKNOWN', 'error', path, '', `实体引用 ${value} 未指向已声明实体`));
      break;
    case 'list': {
      if (!Array.isArray(value)) {gaps.push(semanticGap('TYPE_MISMATCH', 'error', path, '', '列表字段必须是数组')); break;}
      if (value.length > SEMANTIC_LIMITS.listItems) gaps.push(semanticGap('RESOURCE_LIMIT', 'error', path, '', `列表超过 ${SEMANTIC_LIMITS.listItems} 项上限`));
      value.forEach((item, index) => {
        if (item === null) {gaps.push(semanticGap('LIST_ITEM_UNSET', 'error', `${path}/${index}`, '', '列表项尚未填写（显式不完整，不代填）')); return;}
        gaps.push(...semanticDictValueGaps(type.elementType, item, `${path}/${index}`, {view}));
      });
      break;
    }
    case 'record': {
      if (!semanticPlain(value)) {gaps.push(semanticGap('TYPE_MISMATCH', 'error', path, '', 'record 字段必须是对象')); break;}
      const declared = semanticArray(type.fields);
      for (const field of declared) if (!Object.hasOwn(value, field.id)) gaps.push(semanticGap('RECORD_FIELD_MISSING', 'error', `${path}/${field.id}`, '', `record 缺少声明字段 ${field.id}`));
      for (const key of Object.keys(value)) if (!declared.some(field => field.id === key)) gaps.push(semanticGap('RECORD_FIELD_UNKNOWN', 'error', `${path}/${key}`, '', `record 含未声明字段 ${key}`));
      for (const field of declared) if (Object.hasOwn(value, field.id)) gaps.push(...semanticDictValueGaps(field.type, value[field.id], `${path}/${field.id}`, {nullable: field.nullable, nonEmpty: field.nonEmpty, view}));
      break;
    }
    default:
      gaps.push(semanticGap('TYPE_UNSUPPORTED', 'error', path, '', '该字段类型暂不支持类型驱动表单；请保留为显式缺口'));
  }
  return gaps;
}
export function semanticRecordGaps(view, kind, record, actionId, action) {
  const gaps = [];
  const fields = kind === 'world' ? semanticWorldFieldsForAction(view, actionId) : semanticArray(action?.inputFields);
  if (!action) gaps.push(semanticGap('ACTION_UNRESOLVED', 'error', '/actionId', '', '未选择可解析的动作'));
  for (const field of fields) {
    if (!Object.hasOwn(record, field.id)) gaps.push(semanticGap(kind === 'world' ? 'WORLD_FIELD_MISSING' : 'INPUT_FIELD_MISSING', 'error', `/${kind}/${field.id}`, field.id, `${kind === 'world' ? '完整世界缺少字段' : '动作输入缺少字段'} ${field.id}`));
    else gaps.push(...semanticDictValueGaps(field.type, record[field.id], `/${kind}/${field.id}`, {nullable: field.nullable, nonEmpty: field.nonEmpty, view}));
  }
  for (const key of Object.keys(record)) if (!fields.some(field => field.id === key)) gaps.push(semanticGap(kind === 'world' ? 'WORLD_FIELD_UNKNOWN' : 'INPUT_FIELD_UNKNOWN', 'error', `/${kind}/${key}`, key, `未知的${kind === 'world' ? '世界' : '输入'}字段 ${key}`));
  return gaps;
}
/**
 * 把高级 JSON 应用到类型表单；任何键/类型错误都会拒绝整份记录，避免半套事实。
 * 返回 {ok, draft, diagnostics}，不修改传入 draft。
 */
export function applySemanticDraftJSON(view, draft, {worldJSON, inputJSON} = {}) {
  const diagnostics = [];
  const worldParse = parseSemanticDraftJSON(worldJSON);
  const inputParse = parseSemanticDraftJSON(inputJSON);
  diagnostics.push(...worldParse.diagnostics, ...inputParse.diagnostics);
  if (diagnostics.length) return {ok: false, draft, diagnostics};
  const action = semanticActionById(view, draft?.actionId) || null;
  diagnostics.push(...semanticRecordGaps(view, 'world', worldParse.value, draft?.actionId, action));
  diagnostics.push(...semanticRecordGaps(view, 'input', inputParse.value, draft?.actionId, action));
  if (diagnostics.length) return {ok: false, draft, diagnostics};
  return {ok: true, draft: {...draft, world: semanticClone(worldParse.value), input: semanticClone(inputParse.value)}, diagnostics: []};
}
export function semanticDraftJSONConsistency(view, draft, {worldJSON, inputJSON} = {}) {
  const worldParse = parseSemanticDraftJSON(worldJSON);
  const inputParse = parseSemanticDraftJSON(inputJSON);
  const diagnostics = [...worldParse.diagnostics, ...inputParse.diagnostics];
  const serialized = {world: semanticDraftJSON(draft, 'world'), input: semanticDraftJSON(draft, 'input')};
  const consistent = !diagnostics.length && semanticDeepEqual(worldParse.value, serialized.world) && semanticDeepEqual(inputParse.value, serialized.input);
  const action = semanticActionById(view, draft?.actionId) || null;
  if (!diagnostics.length) diagnostics.push(...semanticRecordGaps(view, 'world', worldParse.value, draft?.actionId, action), ...semanticRecordGaps(view, 'input', inputParse.value, draft?.actionId, action));
  return {ok: !diagnostics.length, consistent, diagnostics, parsed: {world: worldParse.value, input: inputParse.value}, serialized};
}
/** 本地预检：显式世界/输入/角色完整性与类型；不做执行、不写批准。 */
export function validateSemanticDraft(view, draft) {
  const diagnostics = [];
  const action = semanticActionById(view, draft?.actionId) || null;
  const worldFields = semanticWorldFieldsForAction(view, draft?.actionId);
  if (!action) diagnostics.push(semanticGap('ACTION_UNRESOLVED', 'error', '/actionId', '', '未选择可解析的动作；无法形成探索请求'));
  const world = semanticPlain(draft?.world) ? draft.world : {};
  const input = semanticPlain(draft?.input) ? draft.input : {};
  for (const gap of semanticRecordGaps(view, 'world', world, draft?.actionId, action)) diagnostics.push(gap);
  if (action) for (const gap of semanticRecordGaps(view, 'input', input, draft?.actionId, action)) diagnostics.push(gap);
  const actorRoles = semanticArray(draft?.actorRoles).filter(role => typeof role === 'string');
  if (actorRoles.length !== semanticArray(draft?.actorRoles).length) diagnostics.push(semanticGap('ROLE_INVALID', 'error', '/actorRoles', '', '本次模拟角色必须是字符串 ID 数组'));
  for (const role of actorRoles) if (!semanticArray(view?.roles).some(item => item.id === role)) diagnostics.push(semanticGap('ROLE_UNRESOLVED', 'error', '/actorRoles', role, `模拟角色 ${role} 未在候选 roles 中声明`));
  if (new Set(actorRoles).size !== actorRoles.length) diagnostics.push(semanticGap('ROLE_DUPLICATE', 'warning', '/actorRoles', '', '模拟角色包含重复项，将以去重后的角色执行'));
  const entity = semanticArray(view?.entities).find(item => item.id === action?.entityId) || null;
  if (action && !entity) diagnostics.push(semanticGap('ENTITY_UNRESOLVED', 'error', '/entityId', action.entityId, '动作实体未解析；探索 API 需要明确的 entityId'));
  const blockingViewGaps = semanticArray(view?.gaps).filter(gap => semanticSeverityError(gap));
  for (const gap of blockingViewGaps.slice(0, 8)) diagnostics.push(semanticGap('SEMANTIC_VIEW_BLOCKED', 'error', gap.path, gap.objectId, `候选存在阻断缺口 ${gap.code}：${gap.message}`));
  const valid = diagnostics.every(gap => !semanticSeverityError(gap));
  const executeOptions = valid && action && entity
    ? {entityId: action.entityId, state: semanticClone(world), actionId: action.id, actorRoles: [...new Set(actorRoles)], input: semanticClone(input)}
    : null;
  const setWorld = worldFields.filter(field => Object.hasOwn(world, field.id)).length;
  const inputFields = semanticArray(action?.inputFields);
  const setInput = inputFields.filter(field => Object.hasOwn(input, field.id)).length;
  return {valid, diagnostics, executeOptions, entityId: action?.entityId || '', actionId: action?.id || '', worldRequired: worldFields.length, worldSet: setWorld, inputRequired: inputFields.length, inputSet: setInput, actorRoles: [...new Set(actorRoles)]};
}
export function compareSemanticStates(before, after) {
  const left = semanticPlain(before) ? before : {};
  const right = semanticPlain(after) ? after : {};
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
  const changes = keys.map(fieldId => {
    const hasBefore = Object.hasOwn(left, fieldId);
    const hasAfter = Object.hasOwn(right, fieldId);
    const changed = !semanticDeepEqual(left[fieldId], right[fieldId]) || hasBefore !== hasAfter;
    return {fieldId, before: hasBefore ? semanticClone(left[fieldId]) : null, after: hasAfter ? semanticClone(right[fieldId]) : null, hasBefore, hasAfter, changed};
  });
  return {changes, changed: changes.filter(change => change.changed), unchanged: changes.filter(change => !change.changed), scope: 'explicit-world-state'};
}

/* ---- 反馈定位：只构造既有 feedback 人工入口的请求体，不改 DSL、不自动接受解释 ---- */
export function buildSemanticFeedback(view, {revision, actionId, fieldId, text} = {}) {
  const raw = typeof text === 'string' ? text : '';
  const diagnostics = [];
  if (!raw.trim()) diagnostics.push(semanticGap('FEEDBACK_TEXT_REQUIRED', 'error', '/text', '', '用户原话不能为空'));
  if (raw.length > SEMANTIC_LIMITS.feedbackChars) diagnostics.push(semanticGap('FEEDBACK_TEXT_LIMIT', 'error', '/text', '', `用户原话超过 ${SEMANTIC_LIMITS.feedbackChars} 字符上限`));
  const action = semanticActionById(view, actionId);
  if (!action) diagnostics.push(semanticGap('ACTION_UNRESOLVED', 'error', '/actionId', '', '反馈定位需要当前可解析的选中动作'));
  let field = null;
  if (fieldId) {
    field = semanticArray(action?.inputFields).find(item => item.id === fieldId) || semanticArray(view?.form?.world?.fields).find(item => item.id === fieldId) || null;
    if (!field) diagnostics.push(semanticGap('FIELD_UNRESOLVED', 'error', '/fieldId', fieldId, `反馈定位字段 ${fieldId} 未在选中动作输入或世界字段中解析`));
  }
  const currentRevision = Number.isSafeInteger(view?.revision) ? view.revision : null;
  const requestedRevision = Number.isSafeInteger(revision) ? revision : currentRevision;
  if (requestedRevision === null) diagnostics.push(semanticGap('REVISION_REQUIRED', 'error', '/revision', '', '反馈必须带当前 revision'));
  else if (currentRevision !== null && requestedRevision !== currentRevision) diagnostics.push(semanticGap('STALE_SEMANTIC_VIEW', 'error', '/revision', '', `反馈修订 ${requestedRevision} 与当前视图修订 ${currentRevision} 不一致；请刷新后按当前版本重新反馈，不能静默套用旧预览`));
  const objectId = field?.id || action?.id || '';
  const objectPath = field?.path || action?.path || '';
  const objectHash = field?.objectHash || action?.objectHash || null;
  const sourceRefs = [...new Set([...semanticArray(field?.sourceRefs), ...semanticArray(action?.sourceRefs)])];
  const clauseList = [];
  const seenClauses = new Set();
  for (const sourceId of [objectId, action?.id]) {
    for (const clause of semanticArray(view?.objects?.find(item => item.id === sourceId)?.clauses)) {
      if (seenClauses.has(clause.id)) continue;
      seenClauses.add(clause.id);
      clauseList.push(clause);
    }
  }
  if (!diagnostics.length) {
    const clauseLabels = clauseList.map(clause => `${clause.id || '?'}@${clause.sourceSpan?.sourceId || '?'}[${clause.sourceSpan?.start ?? '?'},${clause.sourceSpan?.end ?? '?'}) ${clause.representation || ''}`.trim());
    const lines = [
      '[结构化语义反馈]',
      `修订：${requestedRevision}`,
      `动作：${action.id} · DSL ${action.path} · 对象哈希 ${action.objectHash || '不可用'}`,
      field ? `字段：${field.id} · DSL ${field.path} · 对象哈希 ${field.objectHash || '不可用'}` : null,
      `来源引用：${sourceRefs.length ? sourceRefs.join('、') : '（无显式来源引用）'}`,
      `条款定位：${clauseLabels.length ? clauseLabels.join('；') : `（未映射逐条来源义务台账；ledgerHash ${view?.obligations?.ledgerHash || '缺失'}；本反馈不自动解释或接受来源解释）`}`,
      '提交方式：仅通过既有 feedback 人工入口追加原始反馈来源；不直接修改 DSL、不自动接受解释、不产生批准。',
      '用户原话（原样保留）：',
    ].filter(Boolean);
    const builtText = `${lines.join('\n')}\n${raw}`;
    if (builtText.length > SEMANTIC_LIMITS.feedbackChars) diagnostics.push(semanticGap('FEEDBACK_TEXT_LIMIT', 'error', '/text', objectId, `定位信息与用户原话合计超过 ${SEMANTIC_LIMITS.feedbackChars} 字符上限；请缩短原话后重新反馈`));
    else {
      return {
        ok: true,
        schema: SEMANTIC_FEEDBACK_SCHEMA,
        revision: requestedRevision,
        target: {kind: field ? (semanticArray(action.inputFields).some(item => item.id === field.id) ? 'inputField' : 'field') : 'action', objectId, path: objectPath, objectHash, actionId: action.id, actionPath: action.path, sourceRefs, clauses: clauseList, obligationLedgerHash: view?.obligations?.ledgerHash || null},
        rawText: raw,
        text: builtText,
        request: {action: 'feedback', text: builtText},
        authority: 'existing_human_feedback_action_only',
        userTextPreserved: builtText.endsWith(raw),
      };
    }
  }
  return {ok: false, schema: SEMANTIC_FEEDBACK_SCHEMA, revision: requestedRevision, target: {kind: field ? 'field' : 'action', objectId, path: objectPath, objectHash, actionId: action?.id || '', sourceRefs, clauses: clauseList, obligationLedgerHash: view?.obligations?.ledgerHash || null}, rawText: raw, diagnostics};
}



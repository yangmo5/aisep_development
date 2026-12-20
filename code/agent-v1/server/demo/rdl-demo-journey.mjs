// agent-v1/server/demo/rdl-demo-journey.mjs
//
// 从**同一份当前快照**派生业务负责人的任务状态、推荐行动与阻塞原因。
//
// 纪律：
//   * 纯函数：不写状态、不读文件、不调用任何服务；同样的快照永远得到同样的 journey。
//   * 只消费正式事实（approval/run/validation/pins/release 身份）与真实观察记录（prototype 操作）；
//     访问过页面、校验通过、进入下一项都不代表用户已经阅读或完成试用。
//   * “可用 / 已操作 / 已确认 / 工程完成”是四种不同状态，不合并成一个绿色勾。
//   * 不要求先做 3→4 修订才能交接；预览修改是次行动，不是主路径前提。
//   * navigate 只切换内容并聚焦标题，不提交批准；approve 只能由表单 submit 发起。

export const JOURNEY_SCHEMA = 'aisep-rdl-demo-journey/1';

/** 五个用户任务（顺序即导航顺序）。 */
export const DEMO_TASKS = Object.freeze([
  { id: 'source', label: '了解业务与示例边界' },
  { id: 'trial', label: '核对规则并亲自试用' },
  { id: 'confirm', label: '确认当前规则' },
  { id: 'handoff', label: '交给开发' },
  { id: 'delivery', label: '试用交付程序' },
]);

const TASK_LABEL = Object.freeze(Object.fromEntries(DEMO_TASKS.map((task) => [task.id, task.label])));

/** 业务文案：主层不出现 internal code。 */
const ACTION_LABELS = Object.freeze({
  'load-interpretation': '载入示例说明',
  validate: '检查当前规则',
  approve: '确认当前规则',
  'review-expectation': '审阅期望变更',
  'preview-limit-change': '预览“上限改为 4 本”',
  'discard-change-preview': '取消预览',
  'commit-limit-change': '记录并应用修改',
  'run-verification': '运行正式验证',
  export: '导出当前规格',
  adopt: '交给开发',
  build: '生成独立程序',
  'check-and-publish': '检查并发布程序',
  'confirm-delivery': '确认演示交付',
  'open-trial': '去试用业务规则',
  'open-review': '去确认当前规则',
  'open-delivery': '打开独立程序',
  'view-operation': '查看进行中的操作',
});

export function actionLabel(id) {
  return ACTION_LABELS[id] ?? id;
}

const isTrue = (value) => value === true;
const text = (value) => (typeof value === 'string' && value ? value : null);

function action(id, task, kind, enabled, reason = null) {
  return { id, kind, task, enabled: isTrue(enabled), reason: enabled ? null : (reason ?? null), label: actionLabel(id) };
}

/**
 * @typedef {'source'|'trial'|'confirm'|'handoff'|'delivery'} DemoTaskId
 * @typedef {'navigate'|'command'} JourneyActionKind
 * @typedef {{id:string, kind:JourneyActionKind, task:DemoTaskId, enabled:boolean,
 *   reason:string|null, label:string}} JourneyAction
 */

/**
 * 派生任务与推荐行动。
 * @param {{facts?:object, requirements?:object, prototype?:object, development?:object,
 *   operation?:object|null, identity?:object|null}} snapshot
 * @returns {object} DemoJourney
 */
export function deriveDemoJourney(snapshot = {}) {
  const facts = snapshot.facts ?? {};
  const requirements = snapshot.requirements ?? {};
  const prototype = snapshot.prototype ?? {};
  const development = snapshot.development ?? {};
  const operation = snapshot.operation ?? null;

  const revision = Number.isSafeInteger(requirements.revision) ? requirements.revision : (Number.isSafeInteger(facts.revision) ? facts.revision : null);
  const limit = Number.isSafeInteger(requirements.limit) ? requirements.limit : null;

  // ---- 正式事实（没有快照时全部视为“未知/未发生”） ----
  const interpretationLoaded = isTrue(facts.interpretationLoaded) || requirements.initialized === true && Array.isArray(requirements.rules) && requirements.rules.length > 0;
  const validated = isTrue(facts.validated);
  const approvalCurrent = isTrue(facts.approvalCurrent);
  const runCurrent = isTrue(facts.runCurrent);
  const openReviewDebts = Array.isArray(requirements.debts)
    ? requirements.debts.filter((debt) => debt && debt.kind === 'expectation_review' && debt.status === 'open')
    : [];
  const openDebtCount = Number.isSafeInteger(facts.openDebts) ? facts.openDebts : (Array.isArray(requirements.debts) ? requirements.debts.filter((debt) => debt?.status === 'open').length : 0);

  // ---- 包 / 实现 / 发布 / 交付的**当前**身份（不是“曾经发生过”） ----
  const packageExported = development.package?.exported === true;
  const packageCurrent = packageExported && development.package?.current === true;
  const adopted = development.adopted === true;
  const adoptedSameSpec = development.adoptedSameSpec === true;
  const built = development.implementation?.built === true;
  const implementationCurrent = built && development.implementation?.current === true;
  const publishedRevision = text(development.preview?.revision);
  const publishCurrent = publishedRevision !== null && development.preview?.current === true;
  const verifiedDelivery = development.delivered?.verified === true;
  const deliveredCurrent = verifiedDelivery && development.delivered?.current === true;
  const checksOk = development.checks?.ok === true;

  // ---- 真实观察记录（业务试用） ----
  const steps = Number.isSafeInteger(prototype.steps) ? prototype.steps : 0;
  const traceRevision = Number.isSafeInteger(prototype.traceRevision) ? prototype.traceRevision : null;
  const trialObservations = Array.isArray(prototype.observations) ? prototype.observations : null;
  const currentObservations = trialObservations
    ? trialObservations.filter((item) => item && item.currentIdentity === true).length
    : (steps > 0 && (revision === null || traceRevision === null ? true : traceRevision === revision) ? steps : 0);
  const historicalObservations = trialObservations
    ? trialObservations.filter((item) => item && item.currentIdentity !== true).length
    : Math.max(0, steps - currentObservations);
  const trialCurrent = currentObservations > 0;

  // ---- 进行中的操作 ----
  const operationStatus = text(operation?.status);
  const operationRunning = operationStatus === 'running';
  const operationNeedsAttention = operationStatus === 'failed' || operationStatus === 'interrupted'
    || operationStatus === 'partial' || operation?.error != null && operationStatus !== 'done';
  const operationTask = text(operation?.task) ?? (operation?.action === 'check-and-publish' ? 'delivery' : 'handoff');
  const operationPhase = text(operation?.phase);

  // ---- 修订（可选分支） ----
  const revisionApplied = isTrue(facts.revisionApplied) || requirements.change != null;
  const changePreview = requirements.changePreview ?? null;
  const previewStatus = text(changePreview?.status);
  const canPreview = approvalCurrent && runCurrent && !revisionApplied && limit === 3;
  const canCommitPreview = previewStatus === 'draft' || previewStatus === 'stale';
  const canResumeCommit = previewStatus === 'partial';
  /** 该任务上是否正有一个真实操作在跑（用真实操作记录，不用时间猜测）。 */
  const operationOn = (task) => operationRunning && operationTask === task;

  const blockers = [];
  const block = (code, message, task) => blockers.push({ code, message, task });

  // ---------------------------------------------------------------------------------
  // 任务状态
  // ---------------------------------------------------------------------------------
  const tasks = [];

  // 1) 了解业务与示例边界
  tasks.push({
    id: 'source',
    status: interpretationLoaded ? 'completed' : (operationRunning && operationTask === 'source' ? 'in_progress' : 'available'),
    label: TASK_LABEL.source,
    basis: 'system_fact',
    evidence: interpretationLoaded
      ? ['固定解析已载入：来源、规则、查询与验收场景（系统事实，不代表你已经读过）']
      : ['还没载入示例说明；当前页显示的是即将载入的示例文本'],
    hint: '读一遍合成业务说明：这是离线示例，不是客户原文，也不需要懂 DSL。',
  });

  // 2) 核对规则并亲自试用
  const trialEvidence = [];
  if (trialCurrent) trialEvidence.push(`当前版本已记录 ${currentObservations} 次真实操作（你自己做的借还/查询，系统只记录事实）`);
  else trialEvidence.push('当前版本还没有记录任何真实操作；系统校验通过不等于你试过');
  if (historicalObservations > 0) trialEvidence.push(`另有 ${historicalObservations} 次属于旧版本的观察记录，保留为历史，不计为当前已操作`);
  tasks.push({
    id: 'trial',
    status: trialCurrent ? 'completed' : (interpretationLoaded ? 'available' : 'blocked'),
    label: TASK_LABEL.trial,
    basis: 'user_observation',
    evidence: trialEvidence,
    hint: '搜索、借到上限、再借一本看拒绝原因、归还一本；切到另一位读者看额度独立。',
  });
  if (!interpretationLoaded) block('DEMO_NOT_LOADED', '还没有载入示例说明，暂时不能试用业务规则。', 'trial');

  // 3) 确认当前规则
  const confirmStatus = openReviewDebts.length
    ? 'needs_review'
    : approvalCurrent
      ? 'completed'
      : (validated ? (operationRunning ? 'in_progress' : 'available') : 'blocked');
  const confirmEvidence = [];
  if (approvalCurrent) confirmEvidence.push(`当前版本已由演示身份确认（${formatIso(requirements.approval?.recordedAt)}）`);
  else if (requirements.approval) confirmEvidence.push('此前的确认已随版本变化失效，需要重新核对');
  else confirmEvidence.push('当前版本还没有人确认');
  if (openReviewDebts.length) confirmEvidence.push(`${openReviewDebts.length} 项期望变更等你人工审阅（接受或拒绝都要写明依据）`);
  if (!validated && interpretationLoaded) confirmEvidence.push('当前候选还没通过校验，先检查当前规则');
  if (!interpretationLoaded) confirmEvidence.push('先载入示例说明');
  tasks.push({
    id: 'confirm',
    status: confirmStatus,
    label: TASK_LABEL.confirm,
    basis: approvalCurrent || openReviewDebts.length || validated ? 'system_fact' : 'system_fact',
    evidence: confirmEvidence,
    hint: '对照业务原话与当前规则，自己选出依据、写一句说明，再点确认。',
  });
  if (!interpretationLoaded) block('DEMO_NOT_LOADED', '还没有载入示例说明，不能校验或确认规则。', 'confirm');
  else if (openReviewDebts.length) block('DEMO_REVIEW_PENDING', `还有 ${openReviewDebts.length} 项期望变更需要你审阅：接受或拒绝都要写依据。`, 'confirm');
  else if (!validated) block('DEMO_NOT_VALIDATED', '当前候选还没通过检查，先“检查当前规则”。', 'confirm');

  // 4) 交给开发
  const handoffReady = approvalCurrent && runCurrent;
  const handoffStatus = adoptedSameSpec
    ? 'completed'
    : (operationOn('handoff') ? 'in_progress' : (handoffReady ? 'available' : 'blocked'));
  const handoffEvidence = [];
  if (adoptedSameSpec) handoffEvidence.push(`已采纳当前版本（开发输入 ${short(development.developmentInputHash)}）`);
  else if (adopted) handoffEvidence.push('已采纳过规格包，但它不是当前版本，需要重新采纳');
  else handoffEvidence.push('还没把当前规格交给开发');
  if (packageCurrent) handoffEvidence.push(`规格包已导出到当前版本（${short(development.package?.sha256)}）`);
  else if (packageExported) handoffEvidence.push('曾经导出过规格包，但不是当前版本，需要重新导出');
  tasks.push({
    id: 'handoff',
    status: handoffStatus,
    label: TASK_LABEL.handoff,
    basis: 'system_fact',
    evidence: handoffEvidence,
    hint: '规则没问题就直接交接：导出当前规格并采纳；不需要先做 3→4 修改。',
  });
  if (!handoffReady) block('DEMO_HANDOFF_NOT_READY', '当前版本还没有同时具备“已确认”和“正式运行通过”。', 'handoff');

  // 5) 试用交付程序
  const deliveryStatus = deliveredCurrent
    ? 'completed'
    : (operationOn('delivery') || publishCurrent ? 'in_progress' : (implementationCurrent ? 'available' : 'blocked'));
  const deliveryEvidence = [];
  if (deliveredCurrent) deliveryEvidence.push(`当前交付已在不可变版本 ${publishedRevision} 上确认（${formatIso(development.delivered?.confirmedAt)}）`);
  else if (verifiedDelivery) deliveryEvidence.push('曾经的交付确认属于旧版本，不代表当前版本已交付');
  else if (publishCurrent) deliveryEvidence.push(`程序已发布到不可变版本 ${publishedRevision}；打开它复核后再确认交付`);
  else if (publishedRevision) deliveryEvidence.push(`曾发布过 ${publishedRevision}，但它不是当前规格，需要重新构建发布`);
  else deliveryEvidence.push('还没有生成独立程序');
  if (built && !checksOk) deliveryEvidence.push('当前实现还没通过硬检查');
  tasks.push({
    id: 'delivery',
    status: deliveryStatus,
    label: TASK_LABEL.delivery,
    basis: 'system_fact',
    evidence: deliveryEvidence,
    hint: '打开独立程序，自己验一遍上限与借还；它的数据与规格预演是两套，不能混看。',
  });
  if (!implementationCurrent) block('DEMO_NOT_BUILT', '还没有生成当前规格的独立程序。', 'delivery');
  else if (!publishCurrent) block('DEMO_NOT_PUBLISHED', '独立程序还没有发布到当前规格的不可变版本。', 'delivery');
  else if (!deliveredCurrent) block('DEMO_NOT_DELIVERED', '程序已发布，但工程交付还没有在当前版本上确认。', 'delivery');

  // ---------------------------------------------------------------------------------
  // 推荐主行动：优先级 进行中操作 → 待审/中断 → 未载入 → 未校验 → 尚未确认 → 未运行
  //               → 未导出/采纳 → 未构建 → 未发布 → 未交付 → 完成
  // ---------------------------------------------------------------------------------
  let activeTask = 'source';
  let primaryAction = null;
  const secondary = [];

  if (operationRunning || operationNeedsAttention) {
    activeTask = operationTask;
    primaryAction = action('view-operation', operationTask, 'navigate', true);
    if (operationRunning) {
      block('DEMO_OPERATION_RUNNING', `有一个操作正在进行（${operationPhaseLabel(operationPhase)}）；页面停止等待不会取消它。`, operationTask);
    } else {
      block('DEMO_OPERATION_INCOMPLETE', '上一次操作没有正常结束；先看它真实的已完成阶段，再决定继续还是重新检查。', operationTask);
    }
  } else if (openReviewDebts.length) {
    activeTask = 'confirm';
    primaryAction = action('open-review', 'confirm', 'navigate', validated || interpretationLoaded, '先载入示例说明');
  } else if (!interpretationLoaded) {
    activeTask = 'source';
    primaryAction = action('load-interpretation', 'source', 'command', true);
  } else if (!validated) {
    activeTask = 'confirm';
    primaryAction = action('validate', 'confirm', 'command', true);
  } else if (!approvalCurrent) {
    // 主行动只定位表单并聚焦；approve 只能由表单 submit 发起。
    activeTask = 'confirm';
    primaryAction = action('open-review', 'confirm', 'navigate', true);
  } else if (!runCurrent) {
    activeTask = 'confirm';
    primaryAction = action('run-verification', 'confirm', 'command', true);
  } else if (!packageCurrent) {
    activeTask = 'handoff';
    primaryAction = action('export', 'handoff', 'command', true);
  } else if (!adoptedSameSpec) {
    activeTask = 'handoff';
    primaryAction = action('adopt', 'handoff', 'command', true);
  } else if (!implementationCurrent) {
    activeTask = 'delivery';
    primaryAction = action('build', 'delivery', 'command', true);
  } else if (!publishCurrent) {
    activeTask = 'delivery';
    primaryAction = action('check-and-publish', 'delivery', 'command', true);
  } else if (!deliveredCurrent) {
    activeTask = 'delivery';
    primaryAction = action('open-delivery', 'delivery', 'navigate', true);
  } else {
    activeTask = 'delivery';
    primaryAction = action('open-delivery', 'delivery', 'navigate', true);
  }

  // 覆盖“已确认但运行未通过”这类分支：runCurrent 为 false 且运行报告存在失败时仍走 run-verification，
  // 但要在证据里说明失败事实（不把失败涂成完成）。
  if (!operationRunning && !operationNeedsAttention && approvalCurrent && !runCurrent && requirements.run?.passed === false) {
    const confirmTask = tasks.find((task) => task.id === 'confirm');
    confirmTask.status = 'needs_review';
    confirmTask.evidence.push(`正式运行未通过：${(requirements.run?.failures ?? []).length} 条断言失败`);
    block('DEMO_RUN_FAILED', '正式运行没有全部通过，需要先处理失败断言再交接。', 'confirm');
  }

  // ---------------------------------------------------------------------------------
  // 次行动：可回看的目标 + 可选修改分支 + 与当前任务相关的命令
  // ---------------------------------------------------------------------------------
  const push = (candidate) => {
    if (!candidate || !candidate.id) return;
    if (primaryAction && candidate.id === primaryAction.id) return;
    if (secondary.some((item) => item.id === candidate.id)) return;
    secondary.push(candidate);
  };

  if (interpretationLoaded) push(action('open-trial', 'trial', 'navigate', true));
  if (validated) push(action('open-review', 'confirm', 'navigate', true));
  if (canPreview) push(action('preview-limit-change', 'confirm', 'command', true));
  if (canCommitPreview) push(action('commit-limit-change', 'confirm', 'command', true));
  if (canResumeCommit) push(action('view-operation', 'confirm', 'navigate', true));
  if (handoffReady && packageCurrent && !adoptedSameSpec) push(action('adopt', 'handoff', 'command', true));
  if (implementationCurrent && publishCurrent && !deliveredCurrent) push(action('confirm-delivery', 'delivery', 'command', true));
  if (implementationCurrent && publishCurrent) push(action('open-delivery', 'delivery', 'navigate', true));

  const completion = {
    engineeringDelivered: deliveredCurrent,
    humanAccepted: false,
  };

  return {
    schema: JOURNEY_SCHEMA,
    activeTask,
    tasks,
    primaryAction,
    secondaryActions: secondary.slice(0, 6),
    blockers,
    completion,
    // 便于 UI 直接显示“建议下一步”和“已完成到哪”，全部是派生值。
    summary: {
      revision,
      limit,
      operation: operation ? { status: operationStatus, phase: operationPhase } : null,
      trialObservations: currentObservations,
      historicalObservations,
      openReviewDebts: openReviewDebts.length,
      openDebts: openDebtCount,
      hasDraftPreview: Boolean(changePreview),
      previewStatus,
      changePreviewId: text(changePreview?.previewId),
    },
  };
}

function formatIso(value) {
  const iso = text(value);
  if (!iso) return '时间未记录';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('zh-CN', { hour12: false });
}

function short(value) {
  const hash = text(value);
  return hash && hash.length > 12 ? `${hash.slice(0, 12)}…` : (hash ?? '—');
}

function operationPhaseLabel(phase) {
  switch (phase) {
    case 'queued': return '排队中';
    case 'hard-checks': return '正在做硬检查';
    case 'publish': return '正在发布';
    case 'post-checks': return '发布后复核';
    case 'finished': return '收尾';
    case 'reconcile': return '核对事实';
    default: return '处理中';
  }
}

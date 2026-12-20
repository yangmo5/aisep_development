// T08：同一 DSL 驱动的结构化语义预览 —— Node 入口。
//
// 纯投影 / 类型驱动草稿 / 反馈定位的实现与浏览器需求面板共用同一份代码：
// 需求工作台只能从 /ui 静态加载 ES 模块，server 目录不在静态托管白名单内，
// 因此实现位于 ui/requirements-model.js 的 T08 段落（无 node 内建依赖、无副作用、
// 不输出 HTML 字符串），本文件是 Node/模块级测试与未来服务端消费者的统一入口，
// 只做 re-export，不复制第二套投影规则。
//
// 约定：
// - buildRequirementSemanticView 输出纯数据，不执行动作、不修改 DSL；
// - 执行仍走既有 server/requirements/simulator.mjs 的 executeRequirementAction；
// - 反馈仍走既有 requirements-model 的 feedback action（只追加来源）。
export {
  SEMANTIC_VIEW_SCHEMA,
  SEMANTIC_DRAFT_SCHEMA,
  SEMANTIC_FEEDBACK_SCHEMA,
  SEMANTIC_LIMITS,
  SEMANTIC_COLLECTIONS,
  buildRequirementSemanticView,
  describeSemanticType,
  semanticTypeLabel,
  semanticExpressionSummary,
  semanticObjectHash,
  semanticSha256Hex,
  semanticStableStringify,
  semanticDeepEqual,
  semanticEmptyValue,
  semanticActionById,
  semanticWorldFieldsForAction,
  semanticFeedbackTargets,
  createSemanticDraft,
  semanticDraftJSON,
  semanticDraftJSONText,
  parseSemanticDraftJSON,
  semanticRecordGaps,
  applySemanticDraftJSON,
  semanticDraftJSONConsistency,
  validateSemanticDraft,
  compareSemanticStates,
  buildSemanticFeedback,
} from '../../ui/requirements-model.js';

// T10：查询列表/命令表单投影与交互观察轨迹。与 T08 相同，浏览器面板只能加载 /ui
// 静态 ES 模块，因此规则只存在于 ui/requirements-query.js 与 ui/requirements-trace.js；
// 本文件作为 Node 测试/服务端消费者的统一入口 re-export，不复制第二套规则。
export {
  QUERY_LIST_VIEW_SCHEMA,
  COMMAND_FORM_VIEW_SCHEMA,
  QUERY_RESULT_VIEW_SCHEMA,
  INTERACTION_DIAGNOSTIC_CODES,
  CONTROL_TYPE_BY_VALUE_KIND,
  STATUS_LABELS,
  controlForValueType,
  queryById,
  actionById,
  queryResultFields,
  queryResultFieldIds,
  queryProjectionFieldIds,
  buildCommandForm,
  buildQueryList,
  projectQueryRows,
  describeInteractionObservation,
  locateSourceObligations,
  interactionSubject,
  parseActorRoles,
  subjectRoleCompatibility,
  queryRowsHash,
} from '../../ui/requirements-query.js';
export {
  INTERACTION_TRACE_SCHEMA,
  INTERACTION_TRACE_STEP_SCHEMA,
  ACCEPTANCE_SUGGESTION_SCHEMA,
  SCENARIO_V2_SCHEMA as TRACE_SCENARIO_V2_SCHEMA,
  INTERACTION_TRACE_MODES,
  INTERACTION_TRACE_STATUSES,
  INTERACTION_TRACE_LIMITS,
  TRACE_FORBIDDEN_ACTUAL_KEYS,
  traceSha256Hex,
  traceObjectHash,
  traceWorldHash,
  traceInputHash,
  traceStableStringify,
  traceDeepEqual,
  createInteractionTrace,
  appendCommandStep,
  appendQueryStep,
  resetInteractionTrace,
  validateTraceActualOnly,
  serializeTraceForSave,
  traceStale,
  diffWorlds,
  buildAcceptanceSuggestion,
  summarizeTrace,
} from '../../ui/requirements-trace.js';

// space/drafting/draft-config.mjs — DSL-P0（task-58）：配置轴（config）结构化词汇与规范化。
//
// 背景：P5 gap plan P0-2——13 条 config 断言 0 match，D2=M7=0.333 是 G 第二大损失；根因是
// 配置只以 notes/policyFacts token 形式出现，不可结构化判定（axis→构造映射表无法命中）。
//
// 本模块只负责**词表与确定性规范化**（数据源：templates/odoo-profiles.mjs#CONFIG_AXES，
// 不硬编码轴；轴的 evidence/baseline 状态由 registry 承载，不在本文件重复）：
//   - draft.configConditions[]：profile.configAxes → 结构化 {id, axisId, enabled, sourceIds?,
//     invariantIds?, actionIds?, entityIds?, fieldIds?, note?}；
//   - policyFacts[].axisId / invariant.axisId 复用同一轴词汇；
//   - 规范化（固定字段顺序、按 axisId/id 排序）保证同输入逐字节稳定。
//
// 边界：结构化 config 不伪造 Odoo 事实（轴只是需求配置维度，不是 Odoo 字段/组/菜单事实；
// 关联对象必须已声明）；本模块不做断言判定、不改 M7/M8 口径（判定属实验侧）。
import {CONFIG_AXES} from '../templates/odoo-profiles.mjs';

export const CONFIG_AXIS_IDS = Object.freeze(CONFIG_AXES.map(axis => axis.axisId));
export const CONFIG_CONDITION_SCHEMA = 'aisep-draft-config-condition/1';

/** 结构化 invariant 的可选分类（缺省不写 = legacy 业务不变量）。 */
export const INVARIANT_KINDS = Object.freeze(['business-policy', 'conservation', 'config-conditional', 'compliance']);
/** 违反不变量时的声明式处置（仅声明，不声称已执行）。 */
export const INVARIANT_VIOLATION_POLICIES = Object.freeze(['reject', 'warn', 'report']);

const asArray = value => (Array.isArray(value) ? value : []);
const text = value => (typeof value === 'string' ? value : '');
const compareIds = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

/** 轴是否为 registry 已声明（fail-closed：未知轴不得当作配置事实）。 */
export function isConfigAxisId(axisId) {
  return typeof axisId === 'string' && CONFIG_AXIS_IDS.includes(axisId);
}

/**
 * 规范化 configConditions：固定字段顺序 + 按 (axisId, id) 排序，只保留声明过的键。
 * 输入应已通过 draft-schema 校验；本函数不修改入参。
 */
export function normalizeConfigConditions(conditions) {
  return asArray(conditions).map(condition => ({
    id: condition.id,
    axisId: condition.axisId,
    enabled: condition.enabled === true,
    ...(asArray(condition.sourceIds).length ? {sourceIds: [...new Set(condition.sourceIds)]} : {}),
    ...(asArray(condition.invariantIds).length ? {invariantIds: [...new Set(condition.invariantIds)].sort(compareIds)} : {}),
    ...(asArray(condition.actionIds).length ? {actionIds: [...new Set(condition.actionIds)].sort(compareIds)} : {}),
    ...(asArray(condition.entityIds).length ? {entityIds: [...new Set(condition.entityIds)].sort(compareIds)} : {}),
    ...(asArray(condition.fieldIds).length ? {fieldIds: [...new Set(condition.fieldIds)].sort(compareIds)} : {}),
    ...(typeof condition.note === 'string' && condition.note.length ? {note: condition.note} : {}),
  })).sort((left, right) => compareIds(left.axisId, right.axisId) || compareIds(String(left.id), String(right.id)));
}

/** 配置轴覆盖率（供生成侧/报告统计；不参与安装门禁）。 */
export function summarizeConfigCoverage(draft) {
  const declared = asArray(draft?.configConditions).map(condition => condition?.axisId).filter(isConfigAxisId);
  const unique = [...new Set(declared)].sort(compareIds);
  return {
    schema: CONFIG_CONDITION_SCHEMA,
    axisIds: unique,
    count: unique.length,
    knownAxes: [...CONFIG_AXIS_IDS],
    unknown: [...new Set(asArray(draft?.configConditions).map(condition => condition?.axisId).filter(axisId => typeof axisId === 'string' && !isConfigAxisId(axisId)))],
  };
}

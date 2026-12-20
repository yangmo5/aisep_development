// server/core/contracts.mjs：可验证流水线的模块元数据、状态与产物契约。
// 纯函数，不读写文件；pipeline 编排与 HTTP 适配层依赖本文件。

import { createHash } from 'node:crypto';

export const CONTRACT_VERSION = 1;
export const PIPELINE_SCHEMA = 'aisep-pipeline/1';

/**
 * 模块边界：LLM 只出现在 required/assist 的模块；判定模块必须是 none。
 * 这里的元数据同时给 manifest 和 UI 使用，避免前后端各写一套模块名。
 */
export const MODULES = Object.freeze([
  Object.freeze({
    id: 'M1',
    key: 'intake',
    name: 'Intake / Session',
    role: '入口守门：项目、附件、并发锁、输入格式',
    llm: 'none',
    output: 'RequestEnvelope',
    mandatory: true,
  }),
  Object.freeze({
    id: 'M2',
    key: 'clarify',
    name: 'Clarifier',
    role: '问题生成：只产出澄清问题，不写需求/原型',
    llm: 'required',
    output: 'ClarificationPlan',
    mandatory: false,
  }),
  Object.freeze({
    id: 'M3',
    key: 'requirements',
    name: 'Requirements',
    role: '需求作者：REQ、角色、状态机、验收标准',
    llm: 'required',
    output: 'RequirementsArtifact',
    mandatory: true,
  }),
  Object.freeze({
    id: 'M4',
    key: 'gate',
    name: 'Requirements Gate',
    role: '唯一裁判：确定性规则 + 独立 AI Review',
    llm: 'assist',
    output: 'GateResult',
    mandatory: true,
  }),
  Object.freeze({
    id: 'M5',
    key: 'prototype',
    name: 'Prototype Generator',
    role: '原型候选作者：只写 RIL spec / module',
    llm: 'required',
    output: 'SpecArtifact',
    mandatory: true,
  }),
  Object.freeze({
    id: 'M6',
    key: 'compile',
    name: 'Compiler / Verifier',
    role: '编译与覆盖检查：RIL 诊断、refs、coverage、buildHash',
    llm: 'none',
    output: 'BuildResult',
    mandatory: true,
  }),
  Object.freeze({
    id: 'M7',
    key: 'verification',
    name: 'Runtime / UseCase',
    role: '行为验收：功能用例、操作指引、浏览器执行',
    llm: 'assist',
    output: 'RuntimeReport',
    mandatory: true,
  }),
  Object.freeze({
    id: 'M8',
    key: 'release',
    name: 'Release / Revision',
    role: '发布门：manifest、hash、stale、不可变版本',
    llm: 'none',
    output: 'ReleaseManifest',
    mandatory: true,
  }),
  Object.freeze({
    id: 'M9',
    key: 'feedback',
    name: 'Feedback / Change',
    role: '反馈翻译：把用户反馈变成 ChangeRequest，并限定作用域',
    llm: 'required',
    output: 'ChangeRequest',
    mandatory: false,
  }),
]);

export const MODULE_BY_KEY = Object.freeze(
  Object.fromEntries(MODULES.map((module) => [module.key, module])),
);

export const STAGE_KEYS = Object.freeze([
  'intake',
  'clarify',
  'requirements',
  'gate',
  'prototype',
  'compile',
  'verification',
  'release',
  'feedback',
]);

export const STAGE_META = Object.freeze({
  intake: { title: '输入 / 会话', llm: 'none' },
  clarify: { title: '澄清问题', llm: 'required' },
  requirements: { title: '需求产出', llm: 'required' },
  gate: { title: '需求门禁', llm: 'assist' },
  prototype: { title: '原型生成', llm: 'required' },
  compile: { title: '编译 / 覆盖', llm: 'none' },
  verification: { title: '行为验收', llm: 'assist' },
  release: { title: '发布 / 版本', llm: 'none' },
  feedback: { title: '反馈 / 变更', llm: 'required' },
});

export const STAGE_STATUSES = Object.freeze(['pending', 'stale', 'pass', 'warn', 'fail']);
export const OVERALL_STATUSES = Object.freeze(['pending', 'draft', 'blocked', 'verified']);

export function stableStringify(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

/** 对任意 JSON 值做稳定 hash；用于 artifact 的输入/输出校验。 */
export function stableHash(value) {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

export function makeCheck({
  id,
  level = 'warn',
  message = '',
  evidence = '',
  suggestion = '',
} = {}) {
  return {
    id: String(id || 'check'),
    level: level === 'fail' ? 'fail' : level === 'warn' ? 'warn' : 'info',
    message: String(message || ''),
    evidence: String(evidence || ''),
    suggestion: String(suggestion || ''),
  };
}

/** fail > warn > pass；没有 check 视为 pass。 */
export function statusFromChecks(checks) {
  const list = Array.isArray(checks) ? checks : [];
  if (list.some((check) => check.level === 'fail')) return 'fail';
  if (list.some((check) => check.level === 'warn')) return 'warn';
  return 'pass';
}

export function stageFor(key, { status = null, checks = [], artifacts = {}, evidence = null } = {}) {
  const module = MODULE_BY_KEY[key] || null;
  const meta = STAGE_META[key] || {};
  const list = Array.isArray(checks) ? checks : [];
  const derived = statusFromChecks(list);
  return {
    key,
    module: module ? module.id : '',
    name: module ? module.name : key,
    title: meta.title || key,
    role: module ? module.role : '',
    llm: meta.llm || (module ? module.llm : 'none'),
    status: status || derived,
    checks: list,
    artifacts,
    evidence: evidence || null,
  };
}

export function countChecks(stages) {
  const list = Array.isArray(stages) ? stages : [];
  const checks = list.flatMap((stage) => (Array.isArray(stage.checks) ? stage.checks : []));
  return {
    stages: list.length,
    pass: list.filter((stage) => stage.status === 'pass').length,
    warn: list.filter((stage) => stage.status === 'warn').length,
    fail: list.filter((stage) => stage.status === 'fail').length,
    pending: list.filter((stage) => stage.status === 'pending').length,
    stale: list.filter((stage) => stage.status === 'stale').length,
    checks: checks.length,
    failChecks: checks.filter((check) => check.level === 'fail').length,
    warnChecks: checks.filter((check) => check.level === 'warn').length,
  };
}

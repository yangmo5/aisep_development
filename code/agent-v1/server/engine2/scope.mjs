// server/engine2/scope.mjs：破坏性变更的「范围合同」。
//
// 背景（S84 电商复盘）：模块锁定只能保证「锁定模块文件未动」，但 agent 仍可能在
// 未锁定的地方「加戏」（购物车徽章/汇总条/按钮文案、订单列表徽章等），违背用户
// 「其他需求必须保持不变」。范围合同把变更前约定固化成可机器校验的契约：
//   1) targetReqIds：本次允许改变的 REQ；
//   2) frozenReqIds：必须保持不变的 REQ（声明时记录语义哈希）；
//   3) allowedFiles：允许改动的代码文件（声明时记录其余代码文件哈希作为基线）；
//   4) allowedNewUi：允许新增的 UI 标记（data-guide 等），用于检测 UI 加戏。
// 校验：frozen REQ 语义变化 / 基线外代码文件改动 → fail；白名单外新增 UI → warn。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { parseRequirementsMarkdown } from './requirements.mjs';
import { requirementFingerprints } from './modules.mjs';

export const SCOPE_SCHEMA = 'aisep-change-scope/1';
const CODE_RE = /\.(js|mjs|html|css)$/;

function hash(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}

function listCodeFiles(workspaceDir) {
  const files = [];
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else if (entry.isFile()) {
        const rel = path.relative(workspaceDir, absolute).replace(/\\/g, '/');
        if (CODE_RE.test(rel)) files.push(rel);
      }
    }
  };
  walk(workspaceDir);
  return files.sort();
}

/** 抓取当前代码文件哈希 + data-guide 标记。 */
export function captureScopeBaseline(projectDir) {
  const workspaceDir = path.join(projectDir, 'workspace');
  const files = {};
  const uiGuides = new Set();
  for (const rel of listCodeFiles(workspaceDir)) {
    try {
      const content = fs.readFileSync(path.join(workspaceDir, rel), 'utf8');
      files[rel] = hash(content);
      const matches = content.matchAll(/data-guide=["']([^"']+)["']/g);
      for (const match of matches) uiGuides.add(match[1]);
    } catch { files[rel] = null; }
  }
  return { files, uiGuides: [...uiGuides] };
}

function normalizeIds(list) {
  return [...new Set((Array.isArray(list) ? list : []).map((item) => String(item).trim().toUpperCase()).filter((item) => /^REQ-\d+$/.test(item)))];
}

/** 创建范围合同；requirementsMarkdown 用于冻结 REQ 语义 + 校验 REQ 存在。 */
export function createChangeScope(projectDir, requirementsMarkdown, input = {}) {
  const reqs = parseRequirementsMarkdown(requirementsMarkdown || '');
  const known = new Set(reqs.map((item) => item.id));
  const targetReqIds = normalizeIds(input.targetReqIds);
  const explicitFrozen = normalizeIds(input.frozenReqIds);
  const allReqIds = reqs.map((item) => item.id);
  const frozenReqIds = explicitFrozen.length ? explicitFrozen : allReqIds.filter((id) => !targetReqIds.includes(id));
  const unknown = [...targetReqIds, ...frozenReqIds].filter((id) => !known.has(id));
  if (unknown.length) throw new Error(`范围合同引用了不存在的 REQ：${unknown.join('、')}`);
  const overlap = targetReqIds.filter((id) => frozenReqIds.includes(id));
  if (overlap.length) throw new Error(`同一 REQ 不能同时是目标与冻结：${overlap.join('、')}`);
  const allowedFiles = [...new Set((Array.isArray(input.allowedFiles) ? input.allowedFiles : [])
    .map((item) => String(item).replace(/\\/g, '/').replace(/^\.?\//, '').trim())
    .filter((item) => item && !item.includes('..')))];
  if (!allowedFiles.length) throw new Error('allowedFiles 不能为空：请列出本次允许改动的代码文件');
  const allowedNewUi = [...new Set((Array.isArray(input.allowedNewUi) ? input.allowedNewUi : [])
    .map((item) => String(item).trim()).filter(Boolean))];
  const fingerprints = requirementFingerprints(requirementsMarkdown || '');
  const frozen = {};
  for (const id of frozenReqIds) {
    if (!fingerprints[id]) throw new Error(`冻结 REQ 没有可解析的验收文本：${id}`);
    frozen[id] = { reqHash: fingerprints[id] };
  }
  const baseline = captureScopeBaseline(projectDir);
  const scope = {
    schema: SCOPE_SCHEMA,
    reason: typeof input.reason === 'string' ? input.reason.slice(0, 500) : '',
    createdAt: new Date().toISOString(),
    declaredBy: typeof input.declaredBy === 'string' ? input.declaredBy : 'agent',
    targetReqIds,
    frozenReqIds,
    allowedFiles,
    allowedNewUi,
    frozen,
    baselineFiles: baseline.files,
    baselineUiGuides: baseline.uiGuides,
    nonce: typeof input.nonce === 'string' ? input.nonce : null,
  };
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'scope.json'), JSON.stringify(scope, null, 2), 'utf8');
  return scope;
}

export function readScopeFile(projectDir) {
  try { return JSON.parse(fs.readFileSync(path.join(projectDir, 'scope.json'), 'utf8')); } catch { return null; }
}

function fileAllowed(file, allowedFiles) {
  return allowedFiles.some((pattern) => {
    if (pattern === file) return true;
    if (!pattern.includes('*')) return false;
    const regex = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*')}$`);
    return regex.test(file);
  });
}

/** 校验范围合同：REQ 冻结、文件白名单、UI 新增。 */
export function verifyChangeScope(projectDir, requirementsMarkdown, expectedNonce = null) {
  const scope = readScopeFile(projectDir);
  if (!scope) return { declared: false, ok: true, violations: [], warnings: [] };
  if (!scope.nonce || !expectedNonce || scope.nonce !== expectedNonce) {
    return {
      declared: true, ok: false, warnings: [], violations: [{ type: 'scope-not-signed', detail: 'scope.json 不是由工具签名写入（疑似手写/fallback）' }],
      targetReqIds: scope.targetReqIds || [], frozenReqIds: scope.frozenReqIds || [], allowedFiles: scope.allowedFiles || [], changedFiles: [], createdAt: scope.createdAt,
    };
  }
  const reqs = parseRequirementsMarkdown(requirementsMarkdown || '');
  const fingerprints = requirementFingerprints(requirementsMarkdown || '');
  const known = new Set(reqs.map((item) => item.id));
  const violations = [];
  for (const id of scope.frozenReqIds || []) {
    if (!known.has(id)) { violations.push({ type: 'frozen-req-missing', reqId: id }); continue; }
    const expected = scope.frozen && scope.frozen[id] && scope.frozen[id].reqHash;
    if (expected && fingerprints[id] !== expected) violations.push({ type: 'frozen-req-changed', reqId: id });
  }
  // 允许改动的目标 REQ 必须在当前需求中仍存在
  for (const id of scope.targetReqIds || []) {
    if (!known.has(id)) violations.push({ type: 'target-req-missing', reqId: id });
  }
  const workspaceDir = path.join(projectDir, 'workspace');
  const current = captureScopeBaseline(projectDir);
  const baselineFiles = scope.baselineFiles || {};
  const allowedFiles = scope.allowedFiles || [];
  const changedOutside = [];
  for (const [file, hashValue] of Object.entries(current.files)) {
    const before = file in baselineFiles ? baselineFiles[file] : undefined;
    if (before === hashValue) continue;
    if (!fileAllowed(file, allowedFiles)) changedOutside.push(file);
  }
  if (changedOutside.length) violations.push({ type: 'file-outside-scope', files: changedOutside });
  const baselineGuides = new Set(scope.baselineUiGuides || []);
  const allowedUi = scope.allowedNewUi || [];
  const newUi = current.uiGuides.filter((guide) => !baselineGuides.has(guide) && !allowedUi.some((allowed) => guide === allowed || guide.includes(allowed)));
  if (newUi.length) violations.push({ type: 'new-ui-outside-allowlist', guides: newUi.slice(0, 20) });
  const warnings = [];
  return {
    declared: true,
    ok: violations.length === 0,
    violations,
    warnings,
    targetReqIds: scope.targetReqIds || [],
    frozenReqIds: scope.frozenReqIds || [],
    allowedFiles,
    changedFiles: Object.keys(current.files).filter((file) => baselineFiles[file] !== current.files[file]),
    createdAt: scope.createdAt,
  };
}

export function scopePromptView(scope) {
  if (!scope) return '';
  const lines = [
    '# 变更范围合同（机器校验）',
    '',
    `- 目标 REQ：${(scope.targetReqIds || []).join('、') || '—'}`,
    `- 冻结 REQ：${(scope.frozenReqIds || []).join('、') || '—'}（语义哈希已固定，改动即失败）`,
    `- 允许改动的代码文件：${(scope.allowedFiles || []).join('、') || '—'}（基线外文件改动 → 失败）`,
    `- 允许新增的 UI 标记：${(scope.allowedNewUi || []).join('、') || '无'}（白名单外新增 → warn）`,
    '',
    '变更完成前会校验收敛；不要修改冻结 REQ、不要在允许文件之外改动、不要新增未授权的 UI 元素。',
  ];
  return lines.join('\n');
}

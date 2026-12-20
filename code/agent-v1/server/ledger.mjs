// ledger.mjs：结构化需求台账（从 requirements.md 同步，记录每次需求/原型变更）。
// 纯函数：不读文件、不依赖 server store；server 负责读写 requirements.json。
import crypto from 'node:crypto';

export const LEDGER_VERSION = 1;

export function hashMarkdown(markdown) {
  return crypto.createHash('sha256').update(String(markdown || ''), 'utf8').digest('hex');
}

function normalizeRequirement(requirement) {
  return {
    id: String(requirement.id || ''),
    text: String(requirement.text || '').trim(),
    status: String(requirement.status || 'active'),
    line: Number.isInteger(requirement.line) ? requirement.line : null,
  };
}

function diffRequirements(previous, next) {
  const prevMap = new Map((previous || []).map((item) => [item.id, item]));
  const nextMap = new Map((next || []).map((item) => [item.id, item]));
  const added = [];
  const removed = [];
  const modified = [];
  for (const [id, item] of nextMap) {
    const before = prevMap.get(id);
    if (!before) added.push(id);
    else if (before.text !== item.text || before.status !== item.status) modified.push(id);
  }
  for (const id of prevMap.keys()) {
    if (!nextMap.has(id)) removed.push(id);
  }
  return { added, removed, modified };
}

function changeId(version, index) {
  return `chg_${String(version).padStart(3, '0')}_${String(index + 1).padStart(2, '0')}`;
}

/**
 * 计算新台账。
 * @returns {{ledger: object, changed: boolean}}
 */
export function computeLedger({
  projectId,
  markdown = '',
  requirements = [],
  latestRun = null,
  revision = null,
  prior = null,
  now = new Date().toISOString(),
} = {}) {
  const sourceHash = hashMarkdown(markdown);
  const nextRequirements = requirements.map(normalizeRequirement);
  const runId = latestRun && latestRun.id ? latestRun.id : null;
  const feedback = latestRun && latestRun.prompt ? String(latestRun.prompt).slice(0, 600) : '';
  const priorLedger = prior && typeof prior === 'object' ? prior : null;

  if (!priorLedger) {
    const version = 1;
    const change = {
      id: changeId(version, 0),
      at: now,
      kind: 'baseline',
      summary: `初始化需求台账：${nextRequirements.length} 条需求`,
      added: nextRequirements.map((item) => item.id),
      modified: [],
      removed: [],
      runId,
      revision,
      feedback,
    };
    return {
      changed: true,
      ledger: {
        projectId: projectId || null,
        version,
        updatedAt: now,
        sourceHash,
        runId,
        revision,
        requirements: nextRequirements,
        changes: [change],
      },
    };
  }

  const requirementsChanged = sourceHash !== priorLedger.sourceHash;
  const runChanged = runId !== (priorLedger.runId || null);
  const revisionChanged = revision !== (priorLedger.revision || null);

  if (!requirementsChanged && !runChanged && !revisionChanged) {
    return { ledger: priorLedger, changed: false };
  }

  let summary = '';
  let kind = 'prototype';
  let added = [];
  let modified = [];
  let removed = [];
  if (requirementsChanged) {
    const diff = diffRequirements(priorLedger.requirements || [], nextRequirements);
    added = diff.added;
    modified = diff.modified;
    removed = diff.removed;
    const parts = [];
    if (added.length) parts.push(`新增 ${added.length}`);
    if (modified.length) parts.push(`修改 ${modified.length}`);
    if (removed.length) parts.push(`删除 ${removed.length}`);
    kind = parts.length ? 'requirements' : 'requirements-note';
    summary = parts.length
      ? `需求变更：${parts.join('、')}`
      : '需求说明/假设变更（REQ 条目本身未变）';
  } else {
    summary = '原型迭代（需求文本未变）';
  }

  const version = Number(priorLedger.version || 0) + 1;
  const change = {
    id: changeId(version, (priorLedger.changes || []).length),
    at: now,
    kind,
    summary,
    added,
    modified,
    removed,
    runId,
    revision,
    feedback,
  };
  const changes = [...(priorLedger.changes || []), change].slice(-100);
  return {
    changed: true,
    ledger: {
      projectId: projectId || priorLedger.projectId || null,
      version,
      updatedAt: now,
      sourceHash,
      runId,
      revision,
      requirements: nextRequirements,
      changes,
    },
  };
}

/** 给 UI 用的精简视图。 */
export function ledgerView(ledger) {
  if (!ledger) return null;
  return {
    version: ledger.version || 0,
    updatedAt: ledger.updatedAt || null,
    runId: ledger.runId || null,
    revision: ledger.revision || null,
    requirementCount: Array.isArray(ledger.requirements) ? ledger.requirements.length : 0,
    changes: Array.isArray(ledger.changes) ? ledger.changes.slice(-20) : [],
  };
}

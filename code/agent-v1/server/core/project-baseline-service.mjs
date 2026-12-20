// server/core/project-baseline-service.mjs
// 4A-lite：项目迭代、需求基线版本、人工确认记录。
// 文件存储，不引入工作流引擎；所有写操作都落在项目目录，可审计。

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { nowIso, readJsonFile, writeJsonAtomic } from '../store.mjs';
import { nfrProblems } from './nfr-checklist.mjs';

const BASELINE_SCHEMA = 'aisep-requirement-baseline/1';
const ITERATION_SCHEMA = 'aisep-iterations/1';
const CONFIRMATION_SCHEMA = 'aisep-confirmations/1';

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const key of Object.keys(value).sort()) out[key] = stableValue(value[key]);
  return out;
}

export function stableHash(value) {
  return crypto.createHash('sha256').update(JSON.stringify(stableValue(value))).digest('hex');
}

function requirementMap(ir) {
  const map = new Map();
  for (const requirement of (ir && Array.isArray(ir.requirements) ? ir.requirements : [])) {
    if (requirement && requirement.id) map.set(requirement.id, requirement);
  }
  return map;
}

export function irDelta(previousIR, currentIR) {
  const before = requirementMap(previousIR);
  const after = requirementMap(currentIR);
  const added = [...after.keys()].filter((id) => !before.has(id));
  const removed = [...before.keys()].filter((id) => !after.has(id));
  const changed = [...after.keys()].filter((id) => before.has(id) && JSON.stringify(stableValue(before.get(id))) !== JSON.stringify(stableValue(after.get(id))));
  const count = (value) => Array.isArray(value) ? value.length : 0;
  const brief = (requirement, source) => ({
    id: requirement.id,
    title: requirement.title || source && source.statement || '',
    statement: source && source.statement || '',
    acceptance: Array.isArray(source && source.acceptance) ? source.acceptance.length : 0,
  });
  const items = {
    added: added.map((id) => brief(after.get(id), after.get(id))),
    removed: removed.map((id) => brief(before.get(id), before.get(id))),
    changed: changed.map((id) => {
      const previous = before.get(id);
      const current = after.get(id);
      return {
        id,
        title: current.title || previous.title || '',
        previousStatement: previous.statement || '',
        statement: current.statement || '',
        previousAcceptance: Array.isArray(previous.acceptance) ? previous.acceptance.length : 0,
        acceptance: Array.isArray(current.acceptance) ? current.acceptance.length : 0,
      };
    }),
  };
  return {
    requirements: {
      added,
      removed,
      changed,
      items,
    },
    roles: count(currentIR && currentIR.roles) - count(previousIR && previousIR.roles),
    entities: count(currentIR && currentIR.entities) - count(previousIR && previousIR.entities),
    rules: count(currentIR && currentIR.rules) - count(previousIR && previousIR.rules),
    transitions: count(currentIR && currentIR.transitions) - count(previousIR && previousIR.transitions),
  };
}

export function strictQualityProblems(ir) {
  const problems = [];
  for (const requirement of (ir && Array.isArray(ir.requirements) ? ir.requirements : [])) {
    if (requirement.status !== 'active') continue;
    const source = requirement.source;
    if (!source || !source.kind) problems.push(`${requirement.id} 缺少 source`);
    const acceptance = Array.isArray(requirement.acceptance) ? requirement.acceptance : [];
    if (!acceptance.length) problems.push(`${requirement.id} 没有 acceptance`);
    for (const item of acceptance) {
      if (!item.assertion || !item.assertion.kind) problems.push(`${requirement.id}/${item.id || 'AC'} 缺少可执行 assertion`);
    }
  }
  const nfr = nfrProblems(ir);
  problems.push(...nfr.problems);
  return problems;
}

export class BaselineError extends Error {
  constructor(message, code = 'baseline-error') {
    super(message);
    this.name = 'BaselineError';
    this.code = code;
  }
}

export class ProjectBaselineService {
  constructor({ store, requirementsService, events = null, coverageService = null }) {
    if (!store) throw new Error('ProjectBaselineService 需要 store');
    if (!requirementsService) throw new Error('ProjectBaselineService 需要 requirementsService');
    this.store = store;
    this.requirementsService = requirementsService;
    this.events = events;
    this.coverageService = coverageService;
  }

  dir(pid) {
    return path.join(this.store.projectDir(pid), 'baselines');
  }

  indexPath(pid) {
    return path.join(this.dir(pid), 'index.json');
  }

  iterationPath(pid) {
    return path.join(this.store.projectDir(pid), 'iterations.json');
  }

  confirmationPath(pid) {
    return path.join(this.store.projectDir(pid), 'confirmations.json');
  }

  ensureIterations(pid) {
    const project = this.store.readProject(pid);
    if (!project) throw new BaselineError('项目不存在', 'not-found');
    const saved = readJsonFile(this.iterationPath(pid), null);
    if (saved && saved.schema === ITERATION_SCHEMA) return saved;
    const iteration = Number.isInteger(project.iteration) && project.iteration > 0 ? project.iteration : 1;
    const record = {
      schema: ITERATION_SCHEMA,
      current: iteration,
      items: [{
        iteration,
        startedAt: project.createdAt || nowIso(),
        status: 'in_progress',
        stage: project.stage || 'P1.1',
        stageName: project.stageName || 'Requirements intake',
        feedback: '',
      }],
    };
    writeJsonAtomic(this.iterationPath(pid), record);
    return record;
  }

  listIterations(pid) {
    return this.ensureIterations(pid);
  }

  startIteration(pid, { feedback = '', note = '' } = {}) {
    const project = this.store.readProject(pid);
    if (!project) throw new BaselineError('项目不存在', 'not-found');
    const index = this.ensureIterations(pid);
    const current = index.items.find((item) => item.iteration === index.current);
    if (current) {
      current.status = 'closed';
      current.closedAt = nowIso();
    }
    const next = Math.max(0, ...index.items.map((item) => item.iteration)) + 1;
    const text = String(feedback || '').trim().slice(0, 4000);
    index.items.push({
      iteration: next,
      startedAt: nowIso(),
      status: 'in_progress',
      stage: 'P1.1',
      stageName: 'Requirements intake',
      feedback: text,
      note: String(note || '').trim().slice(0, 1000),
    });
    index.current = next;
    writeJsonAtomic(this.iterationPath(pid), index);
    const updated = this.store.updateProject(pid, (item) => ({
      ...item,
      iteration: next,
      stage: 'P1.1',
      stageName: 'Requirements intake',
      stageStatus: 'in_progress',
      iterationFeedback: text,
      updatedAt: nowIso(),
    }));
    this.appendEvent(pid, 'iteration_started', { iteration: next, feedback: text });
    return { project: updated, iterations: index };
  }

  listBaselines(pid) {
    const saved = readJsonFile(this.indexPath(pid), null);
    if (!saved || saved.schema !== 'aisep-baseline-index/1') return { schema: 'aisep-baseline-index/1', items: [] };
    return saved;
  }

  readBaseline(pid, version) {
    const safe = String(version || '').replace(/[^A-Za-z0-9_.-]/g, '');
    if (!safe) return null;
    return readJsonFile(path.join(this.dir(pid), `${safe}.json`), null);
  }

  saveBaseline(pid, { note = '', createdBy = 'system' } = {}) {
    const project = this.store.readProject(pid);
    if (!project) throw new BaselineError('项目不存在', 'not-found');
    const ir = this.requirementsService.readIR(pid);
    if (!ir) throw new BaselineError('当前项目没有 Requirement IR，不能保存需求基线', 'no-ir');
    if (project.qualityMode === 'strict') {
      const problems = strictQualityProblems(ir);
      if (problems.length) throw new BaselineError(`需求质量未达标，不能保存基线：${problems.slice(0, 6).join('；')}`, 'quality-incomplete');
      if (this.coverageService) {
        const coverage = this.coverageService.build(pid);
        if (coverage && !coverage.summary.coreCovered) {
          throw new BaselineError(`澄清覆盖未完成，不能保存基线：缺少 ${coverage.summary.requiredMissing.join('、')}`, 'coverage-incomplete');
        }
      }
    }
    const index = this.listBaselines(pid);
    const previousItem = index.items[index.items.length - 1] || null;
    const previous = previousItem ? this.readBaseline(pid, previousItem.version) : null;
    const version = `req-v${index.items.length + 1}`;
    const hash = stableHash(ir);
    const baseline = {
      schema: BASELINE_SCHEMA,
      version,
      iteration: project.iteration || 1,
      hash,
      createdAt: nowIso(),
      createdBy,
      note: String(note || '').slice(0, 1000),
      previous: previousItem ? previousItem.version : null,
      delta: previous ? irDelta(previous.ir, ir) : { requirements: { added: [...requirementMap(ir).keys()], removed: [], changed: [] }, roles: (ir.roles || []).length, entities: (ir.entities || []).length, rules: (ir.rules || []).length, transitions: (ir.transitions || []).length },
      confirmedAt: null,
      confirmedBy: null,
      ir,
    };
    fs.mkdirSync(this.dir(pid), { recursive: true });
    writeJsonAtomic(path.join(this.dir(pid), `${version}.json`), baseline);
    index.items.push({
      version,
      iteration: baseline.iteration,
      hash,
      createdAt: baseline.createdAt,
      createdBy,
      note: baseline.note,
      previous: baseline.previous,
      delta: baseline.delta,
      confirmedAt: null,
      confirmedBy: null,
    });
    writeJsonAtomic(this.indexPath(pid), index);
    const updated = this.store.updateProject(pid, (item) => ({
      ...item,
      currentBaseline: version,
      stage: 'P1.3',
      stageName: 'Requirements clarification and baseline',
      stageStatus: 'draft',
      updatedAt: nowIso(),
    }));
    this.appendEvent(pid, 'baseline_saved', { version, iteration: baseline.iteration, hash });
    return { baseline, index, project: updated };
  }

  ensureBaseline(pid, options = {}) {
    const project = this.store.readProject(pid);
    if (!project) throw new BaselineError('项目不存在', 'not-found');
    const ir = this.requirementsService.readIR(pid);
    if (!ir) return null;
    const hash = stableHash(ir);
    const current = project.currentBaseline ? this.readBaseline(pid, project.currentBaseline) : null;
    if (current && current.hash === hash) return { baseline: current, created: false };
    const result = this.saveBaseline(pid, { ...options, createdBy: options.createdBy || 'system' });
    return { ...result, created: true };
  }

  diff(pid, fromVersion, toVersion) {
    const from = this.readBaseline(pid, fromVersion);
    const to = this.readBaseline(pid, toVersion);
    if (!from || !to) throw new BaselineError('基线版本不存在', 'not-found');
    const delta = irDelta(from.ir, to.ir);
    return {
      schema: 'aisep-baseline-diff/1',
      projectId: pid,
      from: { version: from.version, iteration: from.iteration, hash: from.hash },
      to: { version: to.version, iteration: to.iteration, hash: to.hash },
      delta,
      generatedAt: nowIso(),
    };
  }

  ensureConfirmations(pid) {
    const saved = readJsonFile(this.confirmationPath(pid), null);
    if (saved && saved.schema === CONFIRMATION_SCHEMA) return saved;
    return { schema: CONFIRMATION_SCHEMA, items: [] };
  }

  listConfirmations(pid) {
    return this.ensureConfirmations(pid);
  }

  stale(pid) {
    const project = this.store.readProject(pid);
    if (!project || !project.currentBaseline) return null;
    const baseline = this.readBaseline(pid, project.currentBaseline);
    if (!baseline) return null;
    const ir = this.requirementsService.readIR(pid);
    if (!ir) return { version: baseline.version, stale: true, reason: 'no-ir' };
    const currentHash = stableHash(ir);
    return {
      version: baseline.version,
      hash: baseline.hash,
      currentHash,
      stale: baseline.hash !== currentHash,
      confirmed: Boolean(baseline.confirmedAt),
    };
  }

  confirm(pid, { type, targetVersion, note = '', confirmedBy = '产品经理', reqId = null } = {}) {
    const project = this.store.readProject(pid);
    if (!project) throw new BaselineError('项目不存在', 'not-found');
    const kind = type === 'prototype' ? 'prototype' : type === 'baseline' ? 'baseline' : type === 'requirement' ? 'requirement' : '';
    if (!kind) throw new BaselineError('确认类型必须是 baseline / prototype / requirement', 'invalid-type');
    const target = String(targetVersion || '').trim();
    if (!target) throw new BaselineError('缺少确认目标版本', 'invalid-target');
    if (kind === 'baseline' || kind === 'requirement') {
      const baseline = this.readBaseline(pid, target);
      if (!baseline) throw new BaselineError('需求基线不存在', 'not-found');
      if (kind === 'requirement') {
        const requirementId = String(reqId || '').trim();
        const found = baseline.ir && Array.isArray(baseline.ir.requirements)
          && baseline.ir.requirements.some((item) => item.id === requirementId);
        if (!requirementId || !found) throw new BaselineError('需求条目不存在', 'not-found');
        baseline.requirementConfirmations = baseline.requirementConfirmations || {};
        baseline.requirementConfirmations[requirementId] = {
          confirmedAt: nowIso(),
          confirmedBy: String(confirmedBy || '产品经理').slice(0, 120),
          note: String(note || '').slice(0, 1000),
        };
        writeJsonAtomic(path.join(this.dir(pid), `${target}.json`), baseline);
      }
      if (kind === 'baseline') {
        baseline.confirmedAt = nowIso();
        baseline.confirmedBy = String(confirmedBy || '产品经理').slice(0, 120);
      }
      writeJsonAtomic(path.join(this.dir(pid), `${target}.json`), baseline);
      const index = this.listBaselines(pid);
      const item = index.items.find((row) => row.version === target);
      if (item) {
        item.confirmedAt = baseline.confirmedAt;
        item.confirmedBy = baseline.confirmedBy;
        writeJsonAtomic(this.indexPath(pid), index);
      }
    } else if (!this.store.readRevisionHtml(pid, target)) {
      throw new BaselineError('原型版本不存在', 'not-found');
    }

    const records = this.ensureConfirmations(pid);
    const record = {
      id: `conf-${records.items.length + 1}`,
      type: kind,
      targetVersion: target,
      reqId: kind === 'requirement' ? String(reqId || '') : null,
      iteration: project.iteration || 1,
      confirmedAt: nowIso(),
      confirmedBy: String(confirmedBy || '产品经理').slice(0, 120),
      note: String(note || '').slice(0, 1000),
    };
    records.items.push(record);
    writeJsonAtomic(this.confirmationPath(pid), records);
    this.store.updateProject(pid, (item) => ({
      ...item,
      stageStatus: kind === 'baseline' ? 'baseline-confirmed' : item.stageStatus,
      updatedAt: nowIso(),
    }));
    this.appendEvent(pid, 'confirmation_recorded', record);
    return record;
  }

  summary(pid) {
    const project = this.store.readProject(pid);
    if (!project) throw new BaselineError('项目不存在', 'not-found');
    const iterations = this.ensureIterations(pid);
    const baselines = this.listBaselines(pid);
    const confirmations = this.ensureConfirmations(pid);
    return {
      project,
      currentIteration: iterations.current,
      iterations: iterations.items,
      baselines: baselines.items,
      currentBaseline: baselines.items.find((item) => item.version === project.currentBaseline) || null,
      confirmations: confirmations.items,
    };
  }

  appendEvent(pid, type, payload) {
    if (!this.events) return;
    try {
      const project = this.store.readProject(pid);
      const runId = project && project.activeRunId;
      if (runId) this.events.append(pid, runId, type, payload);
    } catch {
      /* 审计事件失败不影响主流程 */
    }
  }
}

export const BASELINE_INDEX_SCHEMA = 'aisep-baseline-index/1';

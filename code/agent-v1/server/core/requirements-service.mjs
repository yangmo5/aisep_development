// server/core/requirements-service.mjs：需求资产的单一读/写边界。
// 统一负责：requirements.md 解析、结构（角色/逐条验收）、质量检查、门禁 review 缓存与 stale 判断。
// 文件读写通过注入的 store；纯语义由 requirements-* 模块完成。

import fs from 'node:fs';
import path from 'node:path';

import {
  parseRequirementsView,
  readJsonFile,
  writeJsonAtomic,
} from '../store.mjs';
import {
  acceptanceMap,
  buildRequirementsStructure,
  normalizeRequirementsStructure,
} from '../requirements-structure.mjs';
import { checkRequirementsQuality } from '../requirements-quality.mjs';
import { hashMarkdown } from '../ledger.mjs';
import {
  normalizeRequirementIR,
  validateRequirementIR,
} from './requirement-ir.mjs';
import { irToStructure, renderRequirementIR } from './requirement-render.mjs';

function structurePath(store, pid) {
  return path.join(store.projectDir(pid), 'requirements-structure.json');
}

function reviewPath(store, pid) {
  return path.join(store.projectDir(pid), 'requirements-review.json');
}

function irPath(store, pid) {
  return path.join(store.projectDir(pid), 'requirements-ir.json');
}

// 计算 review 输入 hash 时排除 updatedAt 等时间戳，避免每次读取都 pseudo-stale。
function stableStructure(structure) {
  const source = structure && typeof structure === 'object' ? structure : {};
  const roles = Array.isArray(source.roles) ? source.roles : [];
  const items = source.items && typeof source.items === 'object' ? source.items : {};
  return {
    roles: roles.map((role) => ({
      name: String(role.name || ''),
      description: String(role.description || ''),
      permissions: Array.isArray(role.permissions) ? role.permissions : [],
    })),
    items: Object.fromEntries(Object.entries(items).map(([id, item]) => [id, {
      criteria: String(item.criteria || ''),
      status: String(item.status || ''),
      note: String(item.note || ''),
    }])),
  };
}

/**
 * RequirementsService
 * 只通过 store 读写“文件”；不调用 HTTP、不调用模型。
 */
export class RequirementsService {
  constructor({ store }) {
    if (!store) throw new Error('RequirementsService 需要 store');
    this.store = store;
  }

  readProject(pid) {
    const project = this.store.readProject(pid);
    if (!project) return null;
    return project;
  }

  /** 读取 Requirement IR（不存在或不可解析返回 null）。 */
  readIR(pid) {
    const saved = readJsonFile(irPath(this.store, pid), null);
    if (!saved || saved.schema !== 'aisep-requirement-ir/1') return null;
    return normalizeRequirementIR(saved);
  }

  irValidation(pid) {
    const ir = this.readIR(pid);
    return ir ? validateRequirementIR(ir) : null;
  }

  /**
   * IR 是需求事实源：保存时同时渲染 requirements.md + requirements-structure.json。
   * 无 IR 的项目继续使用旧的 markdown 路径（兼容）。
   */
  saveIR(pid, input) {
    const ir = normalizeRequirementIR(input);
    const validation = validateRequirementIR(ir);
    if (!validation.ok) {
      const error = new Error('Requirement IR 校验失败');
      error.code = 'invalid-requirement-ir';
      error.validation = validation;
      throw error;
    }
    fs.mkdirSync(this.store.projectDir(pid), { recursive: true });
    writeJsonAtomic(irPath(this.store, pid), ir);
    this.store.writeProjectFile(pid, 'requirements.md', renderRequirementIR(ir));
    writeJsonAtomic(structurePath(this.store, pid), irToStructure(ir));
    return { ir, validation };
  }

  /** 人类确认/拒绝一条 assumptions 条目。 */
  confirmAssumption(pid, { id, decision = 'confirmed', note = '', confirmedBy = 'user' } = {}) {
    const assumptionId = String(id || '').trim();
    if (!assumptionId) {
      const error = new Error('缺少 assumption id');
      error.code = 'invalid-assumption';
      throw error;
    }
    if (!['confirmed', 'rejected'].includes(decision)) {
      const error = new Error('decision 必须是 confirmed 或 rejected');
      error.code = 'invalid-assumption';
      throw error;
    }
    const ir = this.readIR(pid);
    const assumption = ir && Array.isArray(ir.assumptions) ? ir.assumptions.find((item) => item.id === assumptionId) : null;
    if (!assumption) {
      const error = new Error(`assumption 不存在：${assumptionId}`);
      error.code = 'not-found';
      throw error;
    }
    assumption.status = decision;
    assumption.decision = decision;
    assumption.confirmedBy = String(confirmedBy || 'user').slice(0, 100);
    assumption.confirmedAt = new Date().toISOString();
    assumption.note = String(note || '').slice(0, 1000);
    const saved = this.saveIR(pid, ir);
    return { assumption: saved.ir.assumptions.find((item) => item.id === assumptionId), ir: saved.ir };
  }

  /** 读取需求资产快照：IR 存在时以 IR 为准，否则回退 markdown。 */
  readView(pid) {
    const project = this.readProject(pid);
    if (!project) return null;
    const ir = this.readIR(pid);
    const markdown = ir ? renderRequirementIR(ir) : (this.store.readRequirements(pid) || '');
    const requirements = parseRequirementsView(markdown);
    const structure = ir ? irToStructure(ir) : this.readStructure(pid, requirements, markdown);
    const quality = checkRequirementsQuality({
      markdown,
      requirements,
      acceptance: acceptanceMap(structure),
    });
    return {
      project,
      ir,
      markdown,
      requirements,
      structure,
      acceptance: acceptanceMap(structure),
      quality,
    };
  }

  /** 读取（或重新派生）结构化需求，保留已有的人工 criteria/状态。 */
  readStructure(pid, requirements = null, markdown = null) {
    const ir = this.readIR(pid);
    if (ir) return irToStructure(ir);
    const reqs = Array.isArray(requirements)
      ? requirements
      : parseRequirementsView(markdown === null ? this.store.readRequirements(pid) || '' : markdown);
    const text = markdown === null ? this.store.readRequirements(pid) || '' : markdown;
    const existing = readJsonFile(structurePath(this.store, pid), null);
    return buildRequirementsStructure({ requirements: reqs, markdown: text, existing });
  }

  normalizeAndSaveStructure(pid, input) {
    const view = this.readView(pid);
    if (!view) throw new Error('项目不存在');
    const structure = normalizeRequirementsStructure(input, view.requirements);
    writeJsonAtomic(structurePath(this.store, pid), structure);
    return structure;
  }

  saveStructure(pid, structure) {
    writeJsonAtomic(structurePath(this.store, pid), structure);
    return structure;
  }

  /** 当前需求输入的 hash：requirements.md + structure；用于 review stale。 */
  inputsHash(pid, view = null) {
    const current = view || this.readView(pid);
    if (!current) return '';
    return hashMarkdown(`${current.markdown}\n${JSON.stringify(stableStructure(current.structure))}`);
  }

  /** 读取门禁缓存，并判断是否过期。 */
  reviewState(pid) {
    const view = this.readView(pid);
    if (!view) return null;
    const saved = readJsonFile(reviewPath(this.store, pid), null);
    const inputsHash = this.inputsHash(pid, view);
    return {
      review: saved,
      stale: Boolean(saved && saved.inputsHash && saved.inputsHash !== inputsHash),
      inputsHash,
      view,
    };
  }

  saveReview(pid, review) {
    writeJsonAtomic(reviewPath(this.store, pid), review);
    return review;
  }

  reviewFile(pid) {
    return reviewPath(this.store, pid);
  }
}

// server/core/requirement-migration-service.mjs
// legacy IR 迁移：只提出证据建议，不自动编造来源；用户确认后才写回 IR。
import path from 'node:path';

import { nowIso, readJsonFile, writeJsonAtomic } from '../store.mjs';

const MIGRATION_SCHEMA = 'aisep-requirements-migration/1';
const SOURCE_KINDS = new Set(['user-stated', 'question-answer', 'ai-assumed', 'template', 'derived', 'unspecified']);

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalize(value) {
  return text(value)
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[^\p{Script=Han}a-z0-9]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokens(value) {
  const normalized = normalize(value);
  const result = new Set();
  for (const word of normalized.split(' ')) {
    if (word.length >= 2) result.add(word);
  }
  const chars = [...normalized.replace(/\s/g, '')];
  for (let i = 0; i < chars.length - 1; i += 1) result.add(`${chars[i]}${chars[i + 1]}`);
  return result;
}

function overlapStats(query, candidate) {
  const q = tokens(query);
  if (q.size === 0) return { score: 0, hits: 0 };
  const c = tokens(candidate);
  let hit = 0;
  for (const token of q) if (c.has(token)) hit += 1;
  return { score: Math.min(1, hit / q.size), hits: hit };
}

function eventQuote(event) {
  const payload = event && event.payload ? event.payload : {};
  if (event.type === 'user_message') return text(payload.text);
  if (event.type === 'question_answered') return text(payload.answer || payload.text || payload.answerText);
  return '';
}

function eventLabel(event) {
  if (event.type === 'user_message') return '用户消息';
  if (event.type === 'question_answered') return '澄清回答';
  return event.type;
}

export class RequirementMigrationError extends Error {
  constructor(message, code = 'migration-error') {
    super(message);
    this.name = 'RequirementMigrationError';
    this.code = code;
  }
}

export class RequirementMigrationService {
  constructor({ store, requirementsService, events = null }) {
    if (!store) throw new Error('RequirementMigrationService 需要 store');
    if (!requirementsService) throw new Error('RequirementMigrationService 需要 requirementsService');
    this.store = store;
    this.requirementsService = requirementsService;
    this.events = events;
  }

  path(pid) {
    return path.join(this.store.projectDir(pid), 'requirements-migration.json');
  }

  readState(pid) {
    return readJsonFile(this.path(pid), null);
  }

  evidence(pid) {
    if (!this.events) return [];
    return this.events.read(pid, { limit: 5000 })
      .filter((event) => event && (event.type === 'user_message' || event.type === 'question_answered'))
      .map((event) => ({
        seq: event.seq,
        type: event.type,
        label: eventLabel(event),
        quote: eventQuote(event),
      }))
      .filter((item) => item.quote);
  }

  proposals(pid) {
    const project = this.store.readProject(pid);
    if (!project) throw new RequirementMigrationError('项目不存在', 'not-found');
    const ir = this.requirementsService.readIR(pid);
    if (!ir) throw new RequirementMigrationError('没有 Requirement IR', 'no-ir');
    const evidence = this.evidence(pid);
    const requirements = (Array.isArray(ir.requirements) ? ir.requirements : []).map((requirement) => {
      const query = `${requirement.title || ''} ${requirement.statement || ''}`;
      const candidates = evidence
        .map((item) => {
          const stats = overlapStats(query, item.quote);
          return {
            ...item,
            score: Math.round(stats.score * 100) / 100,
            hits: stats.hits,
            kind: item.type === 'question_answered' ? 'question-answer' : 'user-stated',
          };
        })
        .sort((a, b) => (b.hits - a.hits) || (b.score - a.score))
        .slice(0, 5);
      const best = candidates[0] && candidates[0].hits >= 2 ? candidates[0] : null;
      return {
        id: requirement.id,
        title: requirement.title || '',
        statement: requirement.statement || '',
        hasSource: Boolean(requirement.source),
        candidates,
        suggested: best
          ? { kind: best.kind, ref: String(best.seq), quote: best.quote, confidence: best.score }
          : { kind: 'ai-assumed', ref: null, quote: '', confidence: null },
        confidence: best ? best.score : 0,
      };
    });
    return {
      schema: MIGRATION_SCHEMA,
      projectId: pid,
      iteration: project.iteration || 1,
      evidence,
      requirements,
      summary: {
        requirements: requirements.length,
        withSource: requirements.filter((item) => item.hasSource).length,
        suggested: requirements.filter((item) => item.suggested.kind !== 'ai-assumed').length,
        evidence: evidence.length,
      },
      state: this.readState(pid),
      generatedAt: nowIso(),
    };
  }

  apply(pid, mappings = []) {
    const project = this.store.readProject(pid);
    if (!project) throw new RequirementMigrationError('项目不存在', 'not-found');
    const ir = this.requirementsService.readIR(pid);
    if (!ir) throw new RequirementMigrationError('没有 Requirement IR', 'no-ir');
    const evidence = new Map(this.evidence(pid).map((item) => [String(item.seq), item]));
    const list = Array.isArray(mappings) ? mappings : [];
    const applied = [];
    for (const mapping of list) {
      const reqId = text(mapping && (mapping.reqId || mapping.id));
      const requirement = (ir.requirements || []).find((item) => item.id === reqId);
      if (!requirement) throw new RequirementMigrationError(`需求条目不存在：${reqId}`, 'not-found');
      const kind = text(mapping.kind) || 'ai-assumed';
      if (!SOURCE_KINDS.has(kind)) throw new RequirementMigrationError(`非法 source.kind：${kind}`, 'invalid-source');
      if (kind === 'user-stated' || kind === 'question-answer') {
        const ref = text(mapping.ref);
        const hit = evidence.get(ref);
        if (!hit) throw new RequirementMigrationError(`${reqId} 的来源 ref 不存在：${ref}`, 'invalid-ref');
        requirement.source = {
          kind,
          ref,
          quote: text(mapping.quote) || hit.quote,
          confidence: Number.isFinite(Number(mapping.confidence)) ? Number(mapping.confidence) : null,
        };
      } else {
        requirement.source = {
          kind,
          ref: null,
          quote: text(mapping.quote),
          confidence: null,
        };
      }
      for (const acceptance of requirement.acceptance || []) {
        if (!acceptance.source) acceptance.source = { kind: 'derived', ref: requirement.id, quote: '', confidence: null };
      }
      applied.push({ reqId, source: requirement.source });
    }
    const result = this.requirementsService.saveIR(pid, ir);
    const state = {
      schema: MIGRATION_SCHEMA,
      projectId: pid,
      appliedAt: nowIso(),
      applied,
      note: 'legacy 迁移只补来源，不自动补 assertion；验收可执行性仍由质量页评估。',
    };
    writeJsonAtomic(this.path(pid), state);
    return { state, ir: result.ir, validation: result.validation };
  }
}

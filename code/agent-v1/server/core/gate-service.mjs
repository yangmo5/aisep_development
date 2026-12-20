// server/core/gate-service.mjs：需求门禁的单一生成入口。
// 确定性规则在 requirements-gate；本服务只负责把模型评审合并、保存、计算 stale hash。
// AI 只能补充带 evidence 的 issue，不能修改确定性结果。

import { checkRequirementsGate, buildRequirementsReviewPrompt, mergeGate, parseAiReview } from '../requirements-gate.mjs';
import { checkDestructiveRequirements } from './destructive-requirements-guard.mjs';
import { checkTemplateProvenance } from './template-provenance-guard.mjs';

function withIRValidation(gate, validation) {
  if (!validation) return gate;
  const extra = (validation.issues || []).map((item, index) => ({
    id: `ir-${item.id || index + 1}`,
    level: item.level === 'fail' ? 'fail' : 'warn',
    scope: 'package',
    reqId: null,
    message: item.message || '',
    evidence: item.evidence || '',
    suggestion: item.suggestion || '',
    source: 'requirement-ir',
  }));
  if (!extra.length) {
    return { ...gate, irValidation: { ok: validation.ok, summary: validation.summary } };
  }
  const checks = [...(gate.checks || []), ...extra];
  const failCount = checks.filter((item) => item.level === 'fail').length;
  const warnCount = checks.filter((item) => item.level === 'warn').length;
  return {
    ...gate,
    checks,
    gate: failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass',
    summary: { ...(gate.summary || {}), issues: checks.length, failCount, warnCount },
    irValidation: { ok: validation.ok, summary: validation.summary },
  };
}

export class GateService {
  constructor({ store, modelClient = null, modelName = 'unknown', requirementsService, qualityService = null, coverageService = null, acceptanceCoverageService = null, now = () => new Date().toISOString() }) {
    if (!store) throw new Error('GateService 需要 store');
    if (!requirementsService) throw new Error('GateService 需要 requirementsService');
    this.store = store;
    this.modelClient = modelClient;
    this.modelName = modelName;
    this.requirementsService = requirementsService;
    this.qualityService = qualityService;
    this.coverageService = coverageService;
    this.acceptanceCoverageService = acceptanceCoverageService;
    this.now = now;
  }

  /** 确定性门禁（不调用模型）。 */
  deterministic(pid, view = null) {
    const current = view || this.requirementsService.readView(pid);
    if (!current) throw new Error('项目不存在');
    const latest = this.store.findLatestCompile(pid);
    const deterministic = checkRequirementsGate({
      projectId: pid,
      requirements: current.requirements,
      markdown: current.markdown,
      structure: current.structure,
      coverage: latest && latest.record ? latest.record.coverage : null,
      now: this.now(),
    });
    const validation = typeof this.requirementsService.irValidation === 'function'
      ? this.requirementsService.irValidation(pid)
      : null;
    return this.withAcceptanceChecks(pid, this.withCoverageChecks(pid, this.withTemplateProvenanceChecks(pid, this.withDestructiveChecks(pid, this.withQualityChecks(pid, withIRValidation(deterministic, validation))))));
  }


  withDestructiveChecks(pid, result) {
    let ir = null;
    try { ir = this.requirementsService.readIR(pid); } catch { return result; }
    if (!ir) return result;
    const checks = checkDestructiveRequirements(ir);
    if (!checks.length) return result;
    const merged = { ...result, checks: [...(result.checks || []), ...checks], destructiveRequirements: checks };
    const failCount = merged.checks.filter((item) => item.level === 'fail').length;
    const warnCount = merged.checks.filter((item) => item.level === 'warn').length;
    merged.gate = failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass';
    merged.summary = { ...(merged.summary || {}), issues: merged.checks.length, failCount, warnCount };
    return merged;
  }

  withTemplateProvenanceChecks(pid, result) {
    let ir = null;
    try { ir = this.requirementsService.readIR(pid); } catch { return result; }
    if (!ir) return result;
    const checks = checkTemplateProvenance(ir);
    if (!checks.length) return result;
    const merged = { ...result, checks: [...(result.checks || []), ...checks], templateProvenance: checks };
    const failCount = merged.checks.filter((item) => item.level === 'fail').length;
    const warnCount = merged.checks.filter((item) => item.level === 'warn').length;
    merged.gate = failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass';
    merged.summary = { ...(merged.summary || {}), issues: merged.checks.length, failCount, warnCount };
    return merged;
  }

  withQualityChecks(pid, result) {
    if (!this.qualityService) return result;
    let quality;
    try {
      quality = this.qualityService.build(pid);
    } catch {
      return result;
    }
    if (!quality || quality.legacy) return result;
    const checks = (quality.gaps || []).map((gap) => ({
      id: `quality-${gap.id}`,
      level: gap.level === 'fail' ? 'fail' : 'warn',
      scope: 'quality',
      message: gap.message || '',
      evidence: gap.evidence || '',
      source: 'quality',
    }));
    if (!checks.length) return result;
    const merged = {
      ...result,
      checks: [...(result.checks || []), ...checks],
      requirementsQuality: quality,
    };
    const failCount = merged.checks.filter((item) => item.level === 'fail').length;
    const warnCount = merged.checks.filter((item) => item.level === 'warn').length;
    merged.gate = failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass';
    merged.summary = { ...merged.summary, issues: merged.checks.length, failCount, warnCount };
    return merged;
  }

  /**
   * 运行确定性 + 可选 AI 评审，合并后保存 requirements-review.json。
   * @returns {Promise<object>} 合并后的 review
   */
  withCoverageChecks(pid, result) {
    if (!this.coverageService) return result;
    let coverage;
    try {
      coverage = this.coverageService.build(pid);
    } catch {
      return result;
    }
    if (!coverage || coverage.qualityMode !== 'strict') return result;
    const checks = [];
    for (const item of coverage.dimensions || []) {
      if (item.status === 'covered') continue;
      const core = ['scope', 'roles', 'entities', 'states', 'rules', 'requirements', 'acceptance'].includes(item.key);
      if (item.status === 'missing' || item.status === 'partial') {
        checks.push({
          id: `coverage-${item.key}`,
          level: core ? 'fail' : 'warn',
          scope: 'clarification',
          message: `澄清覆盖缺口：${item.label} ${item.status === 'missing' ? '未覆盖' : '不完整'}${item.detail ? `（${item.detail}）` : ''}`,
          suggestion: item.question || '',
          source: 'coverage',
        });
      }
    }
    for (const decision of coverage.openDecisions || []) {
      checks.push({
        id: `coverage-decision-${decision.kind}-${decision.id}`,
        level: 'warn',
        scope: 'clarification',
        message: `未决需求决策：${decision.statement || decision.id}`,
        suggestion: '向用户确认后再写入基线。',
        source: 'coverage',
      });
    }
    if (!checks.length) return result;
    const merged = {
      ...result,
      checks: [...(result.checks || []), ...checks],
      requirementsCoverage: coverage,
    };
    const failCount = merged.checks.filter((item) => item.level === 'fail').length;
    const warnCount = merged.checks.filter((item) => item.level === 'warn').length;
    merged.gate = failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass';
    merged.summary = { ...merged.summary, issues: merged.checks.length, failCount, warnCount };
    return merged;
  }

  withAcceptanceChecks(pid, result) {
    if (!this.acceptanceCoverageService) return result;
    const project = this.store.readProject(pid);
    if (!project || project.qualityMode !== 'strict') return result;
    let coverage;
    try {
      coverage = this.acceptanceCoverageService.build(pid);
    } catch {
      return result;
    }
    if (!coverage || !coverage.usecases) return result;
    const checks = [];
    for (const gap of coverage.gaps || []) {
      checks.push({
        id: `acceptance-${gap.acceptanceId || gap.id}`,
        level: gap.status === 'missing' || gap.status === 'no-assertion' ? 'fail' : 'warn',
        scope: 'acceptance',
        message: gap.message || '',
        suggestion: '让 UseCase 步骤 assert 与 acceptance assertion 对齐。',
        source: 'acceptance-coverage',
      });
    }
    if (!checks.length) return result;
    const merged = {
      ...result,
      checks: [...(result.checks || []), ...checks],
      acceptanceCoverage: coverage,
    };
    const failCount = merged.checks.filter((item) => item.level === 'fail').length;
    const warnCount = merged.checks.filter((item) => item.level === 'warn').length;
    merged.gate = failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass';
    merged.summary = { ...merged.summary, issues: merged.checks.length, failCount, warnCount };
    return merged;
  }

  async review(pid, { useAi = true } = {}) {
    const view = this.requirementsService.readView(pid);
    if (!view) throw new Error('项目不存在');
    const deterministic = this.deterministic(pid, view);
    let aiReview = null;
    let aiError = null;
    let usage = null;
    let promptHash = null;
    let aiModel = null;

    if (useAi) {
      if (!this.modelClient) {
        aiError = '模型未配置，未运行 AI 评审';
      } else {
        const prompt = buildRequirementsReviewPrompt({
          project: view.project,
          requirements: view.requirements,
          markdown: view.markdown,
          structure: view.structure,
          deterministic,
        });
        promptHash = prompt.promptHash;
        try {
          const response = await this.modelClient.chat(
            [
              { role: 'system', content: prompt.system },
              { role: 'user', content: prompt.user },
            ],
            [],
            { temperature: 0.15 },
          );
          usage = response && response.usage ? response.usage : null;
          aiModel = this.modelName;
          const parsed = parseAiReview(response && response.content, view.requirements);
          if (!parsed.ok) aiError = parsed.error;
          else aiReview = parsed.review;
        } catch (err) {
          aiError = `AI 评审调用失败：${err && err.message ? err.message : err}`;
        }
      }
    }

    const merged = mergeGate(deterministic, aiReview, {
      model: aiModel,
      usage,
      promptHash,
      generatedAt: this.now(),
    });
    merged.useAi = useAi;
    merged.aiError = aiError;
    merged.irValidation = merged.irValidation || (typeof this.requirementsService.irValidation === 'function' ? this.requirementsService.irValidation(pid) : null);
    merged.inputsHash = this.requirementsService.inputsHash(pid, view);
    this.requirementsService.saveReview(pid, merged);
    return merged;
  }

  readState(pid) {
    return this.requirementsService.reviewState(pid);
  }
}

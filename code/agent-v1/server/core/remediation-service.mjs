// server/core/remediation-service.mjs
// 把需求质量/覆盖/验收/证据一致性/runtime 失败聚合成可执行整改任务。
import path from 'node:path';

import { readJsonFile } from '../store.mjs';
export class RemediationService {
  constructor({
    store,
    requirementsService,
    qualityService = null,
    coverageService = null,
    acceptanceCoverageService = null,
    consistencyService = null,
    reviewChecklistService = null,
  }) {
    if (!store) throw new Error('RemediationService 需要 store');
    if (!requirementsService) throw new Error('RemediationService 需要 requirementsService');
    this.store = store;
    this.requirementsService = requirementsService;
    this.qualityService = qualityService;
    this.coverageService = coverageService;
    this.acceptanceCoverageService = acceptanceCoverageService;
    this.consistencyService = consistencyService;
    this.reviewChecklistService = reviewChecklistService;
  }

  build(pid) {
    const project = this.store.readProject(pid);
    if (!project) throw new Error('项目不存在');
    const tasks = [];
    const add = (task) => {
      if (!task || !task.message) return;
      const key = `${task.source || ''}:${task.message}`;
      if (tasks.some((item) => item.key === key)) return;
      tasks.push({ key, ...task });
    };

    const reviewState = this.requirementsService.reviewState(pid);
    if (reviewState && reviewState.review && !reviewState.stale) {
      for (const check of Array.isArray(reviewState.review.checks) ? reviewState.review.checks : []) {
        add({
          source: 'gate',
          level: check.level === 'fail' ? 'fail' : 'warn',
          title: check.id || 'gate-check',
          message: check.message || '',
          suggestion: check.suggestion || '',
          evidence: check.evidence || '',
        });
      }
    }

    let quality = null;
    try { quality = this.qualityService ? this.qualityService.build(pid) : null; } catch { quality = null; }
    if (quality && !quality.legacy) {
      for (const gap of Array.isArray(quality.gaps) ? quality.gaps : []) {
        add({
          source: 'quality',
          level: gap.level === 'fail' ? 'fail' : 'warn',
          title: gap.id,
          message: gap.message || '',
          suggestion: '',
          evidence: gap.evidence || '',
        });
      }
    }

    let coverage = null;
    try { coverage = this.coverageService ? this.coverageService.build(pid) : null; } catch { coverage = null; }
    if (coverage && coverage.qualityMode === 'strict') {
      for (const item of Array.isArray(coverage.dimensions) ? coverage.dimensions : []) {
        if (item.status === 'covered') continue;
        add({
          source: 'coverage',
          level: item.status === 'missing' ? 'fail' : 'warn',
          title: `coverage-${item.key}`,
          message: `澄清覆盖：${item.label} ${item.status === 'missing' ? '未覆盖' : '不完整'}${item.detail ? `（${item.detail}）` : ''}`,
          suggestion: item.question || '',
          evidence: '',
        });
      }
      for (const decision of Array.isArray(coverage.openDecisions) ? coverage.openDecisions : []) {
        add({
          source: 'coverage',
          level: 'warn',
          title: `decision-${decision.kind}-${decision.id}`,
          message: `未决决策：${decision.statement || decision.id}`,
          suggestion: '向用户确认后再写入基线。',
          evidence: '',
        });
      }
    }

    let acceptance = null;
    try { acceptance = this.acceptanceCoverageService ? this.acceptanceCoverageService.build(pid) : null; } catch { acceptance = null; }
    if (acceptance && acceptance.usecases) {
      for (const gap of Array.isArray(acceptance.gaps) ? acceptance.gaps : []) {
        add({
          source: 'acceptance',
          level: gap.level === 'fail' ? 'fail' : 'warn',
          title: gap.id,
          message: gap.message || '',
          suggestion: '让 UseCase 步骤 assert 与 acceptance assertion 对齐。',
          evidence: '',
        });
      }
    }

    const runtime = readJsonFile(path.join(this.store.projectDir(pid), 'runtime-verification.json'), null);
    if (runtime && Array.isArray(runtime.usecases)) {
      for (const usecase of runtime.usecases) {
        for (const step of Array.isArray(usecase.results) ? usecase.results : []) {
          if (step && step.ok === false) {
            add({
              source: 'runtime',
              level: 'fail',
              title: `${usecase.usecaseId || usecase.id || 'usecase'}/step-${step.n || '?'}`,
              message: `runtime 失败：${step.action || '操作'} 未满足「${step.expected || '期望结果'}」`,
              suggestion: '修复原型交互、提示或数据状态后重新运行行为验收。',
              evidence: step.note || '',
            });
          }
        }
      }
      for (const check of Array.isArray(runtime.checks) ? runtime.checks : []) {
        if (check && check.level === 'fail') {
          add({
            source: 'runtime',
            level: 'fail',
            title: check.id,
            message: `runtime 检查失败：${check.message || check.id}`,
            suggestion: check.suggestion || '修复后重新运行验证。',
            evidence: check.evidence || '',
          });
        }
      }
    }

    let checklist = null;
    try { checklist = this.reviewChecklistService ? this.reviewChecklistService.build(pid) : null; } catch { checklist = null; }
    if (checklist) {
      for (const item of checklist.gaps || []) {
        add({
          source: 'review-checklist',
          level: item.status === 'missing' ? 'fail' : 'warn',
          title: item.key,
          message: `需求评审缺口：${item.label}（${item.status}）${item.evidence ? `：${item.evidence}` : ''}`,
          suggestion: item.question || item.suggested || '',
          evidence: item.evidence || '',
        });
      }
    }

    let consistency = null;
    try { consistency = this.consistencyService ? this.consistencyService.build(pid) : null; } catch { consistency = null; }
    if (consistency) {
      for (const item of [...(consistency.blockers || []), ...(consistency.warnings || [])]) {
        add({
          source: 'consistency',
          level: item.level === 'warn' ? 'warn' : 'fail',
          title: item.id,
          message: item.message || '',
          suggestion: '重新生成对应证据并确保 revision/hash 一致。',
          evidence: item.evidence || '',
        });
      }
    }

    tasks.sort((a, b) => (a.level === 'fail' ? 0 : 1) - (b.level === 'fail' ? 0 : 1));
    for (const task of tasks) {
      task.prompt = [
        `【整改任务 ${task.title}】`,
        task.message,
        task.evidence ? `证据：${task.evidence}` : '',
        task.suggestion ? `要求：${task.suggestion}` : '',
        '修完后请重新运行对应检查，不要只改措辞。',
      ].filter(Boolean).join('\n');
    }
    return {
      schema: 'aisep-remediation/1',
      projectId: pid,
      iteration: project.iteration || 1,
      tasks: tasks.map(({ key, ...task }) => task),
      summary: {
        total: tasks.length,
        blockers: tasks.filter((item) => item.level === 'fail').length,
        warnings: tasks.filter((item) => item.level === 'warn').length,
      },
      generatedAt: new Date().toISOString(),
    };
  }
}

// server/core/verification-consistency-service.mjs
// 证据版本一致性：gate / runtime / nfr evidence / baseline / compile 必须指向同一 revision。
import path from 'node:path';

import { readJsonFile } from '../store.mjs';

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function check(id, ok, level, message, evidence = '') {
  return { id, ok: Boolean(ok), level: ok ? 'info' : level, message, evidence };
}

export class VerificationConsistencyService {
  constructor({ store, requirementsService, baselineService = null, acceptanceCoverageService = null }) {
    if (!store) throw new Error('VerificationConsistencyService 需要 store');
    if (!requirementsService) throw new Error('VerificationConsistencyService 需要 requirementsService');
    this.store = store;
    this.requirementsService = requirementsService;
    this.baselineService = baselineService;
    this.acceptanceCoverageService = acceptanceCoverageService;
  }

  build(pid) {
    const project = this.store.readProject(pid);
    if (!project) throw new Error('项目不存在');
    const strict = project.qualityMode === 'strict';
    const revision = project.previewRevision;
    const revisionMeta = revision ? this.store.readRevisionMeta(pid, revision) : null;
    const latestCompile = this.store.findLatestCompile(pid);
    const compile = latestCompile && latestCompile.record ? latestCompile.record : null;
    const reviewState = this.requirementsService.reviewState(pid);
    const runtime = readJsonFile(path.join(this.store.projectDir(pid), 'runtime-verification.json'), null);
    const nfr = readJsonFile(path.join(this.store.projectDir(pid), 'nfr-evidence.json'), null);
    const baselineState = this.baselineService ? this.baselineService.stale(pid) : null;
    const checks = [];

    checks.push(check(
      'preview-revision',
      Boolean(revision),
      'fail',
      revision ? `当前预览 revision 为 ${revision}` : '还没有预览 revision',
      revision || '',
    ));
    if (revision && revisionMeta && compile) {
      checks.push(check(
        'revision-build-current',
        !revisionMeta.buildHash || !compile.buildHash || revisionMeta.buildHash === compile.buildHash,
        'fail',
        '最近编译产物与当前预览 revision 不一致；需要重新发布/验证。',
        `revision=${revisionMeta.buildHash || 'unknown'} compile=${compile.buildHash || 'unknown'}`,
      ));
    }
    checks.push(check(
      'gate-current',
      Boolean(reviewState && reviewState.review) && reviewState.stale !== true,
      strict ? 'fail' : 'warn',
      reviewState && reviewState.review
        ? (reviewState.stale ? '需求门禁已过期' : '存在当前需求门禁结果')
        : '还没有需求门禁结果',
      reviewState && reviewState.inputsHash ? `inputsHash=${reviewState.inputsHash}` : '',
    ));
    if (runtime) {
      checks.push(check(
        'runtime-revision',
        !runtime.revision || runtime.revision === revision,
        'fail',
        'runtime 验收报告与当前预览 revision 不一致。',
        `runtime=${runtime.revision || 'unknown'} preview=${revision || 'unknown'}`,
      ));
    } else {
      checks.push(check('runtime-present', false, strict ? 'fail' : 'warn', '还没有 runtime 验收报告'));
    }
    if (nfr) {
      checks.push(check(
        'nfr-revision',
        !nfr.revision || nfr.revision === revision,
        'fail',
        'NFR evidence 与当前预览 revision 不一致。',
        `nfr=${nfr.revision || 'unknown'} preview=${revision || 'unknown'}`,
      ));
    } else {
      checks.push(check('nfr-present', false, 'warn', '还没有 NFR runtime evidence'));
    }
    if (nfr && nfr.summary && Number(nfr.summary.targetFailed) > 0) {
      checks.push(check(
        'nfr-target',
        false,
        'fail',
        `NFR target 未达成：${nfr.summary.targetFailed} 个维度`,
        (nfr.evidence || []).filter((item) => item.targetResult && item.targetResult.met === false).map((item) => `${item.label}=${item.targetResult.actual} (target ${item.targetResult.target})`).join('；'),
      ));
    }
    if (nfr && nfr.summary && Number(nfr.summary.targetUnknown) > 0) {
      checks.push(check(
        'nfr-target-unknown',
        false,
        'fail',
        `NFR target 未测量：${nfr.summary.targetUnknown} 个维度，不能当作通过`,
        (nfr.evidence || []).filter((item) => item.targetResult && item.targetResult.met === null).map((item) => `${item.label}=${item.targetResult.actual || 'unknown'}（${item.targetResult.note || '未测量'}）`).join('；'),
      ));
    }
    if (strict && this.acceptanceCoverageService) {
      try {
        const acceptance = this.acceptanceCoverageService.build(pid);
        if (acceptance && acceptance.usecases) {
          const failed = (acceptance.gaps || []).filter((item) => item.level === 'fail').length;
          const warned = (acceptance.gaps || []).filter((item) => item.level === 'warn').length;
          checks.push(check(
            'acceptance-mapping',
            failed === 0 && warned === 0,
            failed ? 'fail' : 'warn',
            `验收映射：${acceptance.summary.mapped}/${acceptance.summary.acceptanceTotal} 精确映射，${failed} blockers，${warned} warnings`,
            (acceptance.gaps || []).slice(0, 3).map((item) => item.message).join('；'),
          ));
          const heuristic = Number(acceptance.summary.heuristic || 0);
          checks.push(check(
            'acceptance-heuristic',
            heuristic === 0,
            'fail',
            `验收映射：${heuristic} 条为启发式映射，不能当作精确验收`,
            (acceptance.requirements || []).flatMap((item) => item.acceptance || []).filter((item) => item.status === 'heuristic').slice(0, 3).map((item) => `${item.id}=${item.why || 'heuristic'}`).join('；'),
          ));
        }
      } catch { /* 忽略 */ }
    }
    if (baselineState) {
      checks.push(check(
        'baseline-current',
        baselineState.stale !== true,
        'fail',
        baselineState.stale ? `需求基线 ${baselineState.version} 已过期` : `需求基线 ${baselineState.version} 与当前 IR 一致`,
        `baseline=${baselineState.hash || ''} current=${baselineState.currentHash || ''}`,
      ));
      if (strict) {
        checks.push(check(
          'baseline-confirmed',
          Boolean(baselineState.confirmed),
          'warn',
          baselineState.confirmed ? '需求基线已确认' : '需求基线尚未整包确认',
        ));
      }
    } else if (strict) {
      checks.push(check('baseline-present', false, 'warn', '还没有需求基线记录'));
    }

    const blockers = checks.filter((item) => !item.ok && item.level === 'fail');
    const warnings = checks.filter((item) => !item.ok && item.level === 'warn');
    return {
      schema: 'aisep-verification-consistency/1',
      projectId: pid,
      strict,
      ok: blockers.length === 0,
      revision,
      revisionBuildHash: revisionMeta ? revisionMeta.buildHash || null : null,
      compileBuildHash: compile ? compile.buildHash || null : null,
      baseline: baselineState,
      gateStale: reviewState ? reviewState.stale === true : null,
      runtimeRevision: runtime ? runtime.revision || null : null,
      nfrRevision: nfr ? nfr.revision || null : null,
      checks,
      blockers,
      warnings,
      generatedAt: new Date().toISOString(),
    };
  }
}

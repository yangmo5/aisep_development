// server/core/nfr-evidence-service.mjs
// NFR runtime 证据：把 runtime 报告/产物映射到性能、安全、兼容性、可用性。
// 只记录实际测到的值；没有报告就明确标 not-run。
import path from 'node:path';

import { nowIso, readJsonFile } from '../store.mjs';
import { buildNfrChecklist } from './nfr-checklist.mjs';

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function externalUrls(html) {
  const matches = String(html || '').match(/https?:\/\/[^\s"'<>)]+/g) || [];
  return [...new Set(matches)].filter((url) => !/127\.0\.0\.1|localhost|file:\/\//.test(url));
}

function evaluateTarget(key, value, nfrItems) {
  if (!value) return null;
  const targets = (nfrItems || []).map((item) => text(item.target)).filter(Boolean);
  if (!targets.length) return null;
  if (key === 'performance') {
    const target = targets[0];
    let ms = null;
    let match = target.match(/<\s*(\d+(?:\.\d+)?)\s*(ms|毫秒)/i);
    if (match) ms = Number(match[1]);
    else {
      match = target.match(/<\s*(\d+(?:\.\d+)?)\s*(s|秒)/i);
      if (match) ms = Number(match[1]) * 1000;
    }
    if (ms === null) return null;
    if (!/首屏|加载|load|打开/i.test(target)) {
      if (value.operationMaxMs !== null && value.operationMaxMs !== undefined && Number.isFinite(Number(value.operationMaxMs))) {
        const maxMs = Number(value.operationMaxMs);
        return { target, actual: `${maxMs}ms max operation`, met: maxMs <= ms, count: value.operationCount || 0, avgMs: value.operationAvgMs };
      }
      return { target, actual: null, met: null, note: 'runtime 未测到可用的操作渲染耗时' };
    }
    const actualMs = value.loadMs !== null && value.loadMs !== undefined ? Number(value.loadMs) : Number(value.durationMs);
    if (!Number.isFinite(actualMs)) return null;
    return { target, actual: `${actualMs}ms`, met: actualMs <= ms };
  }
  if (key === 'security') {
    const zero = targets.some((target) => /0|无|零/.test(target));
    if (!zero) return null;
    return { target: targets[0], actual: `${value.externalUrls} external urls`, met: value.externalUrls === 0 };
  }
  if (key === 'compatibility') {
    const target = targets.find((item) => /chrome/i.test(item)) || targets[0];
    const versionMatch = target.match(/(\d+)/);
    const actualVersion = value.product && value.product.match(/(\d+)/);
    if (!versionMatch || !actualVersion) return null;
    return { target, actual: value.product, met: Number(actualVersion[1]) >= Number(versionMatch[1]) };
  }
  if (key === 'availability') {
    return { target: targets[0], actual: value.ok ? 'ok' : 'failed', met: value.ok === true };
  }
  return null;
}

export class NfrEvidenceService {
  constructor({ store, requirementsService }) {
    if (!store) throw new Error('NfrEvidenceService 需要 store');
    if (!requirementsService) throw new Error('NfrEvidenceService 需要 requirementsService');
    this.store = store;
    this.requirementsService = requirementsService;
  }

  path(pid) {
    return path.join(this.store.projectDir(pid), 'nfr-evidence.json');
  }

  read(pid) {
    return readJsonFile(this.path(pid), null);
  }

  write(pid, evidence) {
    this.store.writeProjectFile(pid, 'nfr-evidence.json', JSON.stringify(evidence, null, 2));
    return evidence;
  }

  build(pid, { report = null, html = null } = {}) {
    const project = this.store.readProject(pid);
    if (!project) throw new Error('项目不存在');
    const ir = this.requirementsService.readIR(pid);
    const checklist = buildNfrChecklist(ir);
    const runtime = report || readJsonFile(path.join(this.store.projectDir(pid), 'runtime-verification.json'), null);
    const revision = project.previewRevision;
    const pageHtml = html !== null ? html : (revision && typeof this.store.readRevisionHtml === 'function'
      ? this.store.readRevisionHtml(pid, revision) || ''
      : '');
    const browser = runtime && runtime.browser ? runtime.browser : null;
    const metrics = runtime && runtime.metrics ? runtime.metrics : null;
    const urls = externalUrls(pageHtml);
    const pageLoaded = Boolean(runtime && Array.isArray(runtime.checks)
      && runtime.checks.some((item) => item.id === 'page-loaded' && item.level === 'info'));
    const noErrors = Boolean(runtime && Array.isArray(runtime.checks)
      && runtime.checks.some((item) => item.id === 'no-page-errors' && item.level === 'info'));

    const measured = {
      performance: Boolean(runtime && Number.isFinite(Number(runtime.durationMs))),
      security: Boolean(pageHtml),
      compatibility: Boolean(browser && (browser.product || browser.Browser)),
      availability: Boolean(runtime),
    };
    const values = {
      performance: measured.performance ? { durationMs: Number(runtime.durationMs), loadMs: metrics && Number.isFinite(Number(metrics.loadMs)) ? Number(metrics.loadMs) : null, operationCount: metrics && Number.isFinite(Number(metrics.operationCount)) ? Number(metrics.operationCount) : 0, operationAvgMs: metrics && Number.isFinite(Number(metrics.operationAvgMs)) ? Number(metrics.operationAvgMs) : null, operationMaxMs: metrics && Number.isFinite(Number(metrics.operationMaxMs)) ? Number(metrics.operationMaxMs) : null, operationP95Ms: metrics && Number.isFinite(Number(metrics.operationP95Ms)) ? Number(metrics.operationP95Ms) : null, nodeCount: metrics && metrics.nodeCount || 0 } : null,
      security: measured.security ? { externalUrls: urls.length, urls: urls.slice(0, 10), fetchCalls: (String(pageHtml).match(/\bfetch\s*\(/g) || []).length, xhrCalls: (String(pageHtml).match(/XMLHttpRequest/g) || []).length } : null,
      compatibility: measured.compatibility ? { product: browser.product || browser.Browser, protocolVersion: browser['Protocol-Version'] || null, userAgent: browser['User-Agent'] || null } : null,
      availability: measured.availability ? { ok: runtime.ok === true, pageLoaded, noErrors, revision } : null,
    };
    const evidence = checklist.map((item) => {
      const isMeasured = measured[item.key];
      return {
        key: item.key,
        label: item.label,
        declared: item.present,
        verificationDeclared: item.verified,
        targetDeclared: item.target,
        measured: isMeasured,
        status: !item.present ? 'missing' : !isMeasured ? 'not-run' : 'measured',
        value: values[item.key],
        targetResult: evaluateTarget(item.key, values[item.key], item.items),
        nfrItems: item.items,
      };
    });
    const measuredCount = evidence.filter((item) => item.measured).length;
    const result = {
      schema: 'aisep-nfr-evidence/1',
      projectId: pid,
      revision,
      generatedAt: nowIso(),
      runtimeGeneratedAt: runtime ? runtime.generatedAt || null : null,
      runtimeOk: runtime ? runtime.ok === true : null,
      evidence,
      summary: {
        declared: evidence.filter((item) => item.declared).length,
        measured: measuredCount,
        notRun: evidence.filter((item) => item.status === 'not-run').length,
        missing: evidence.filter((item) => item.status === 'missing').length,
        targetMet: evidence.filter((item) => item.targetResult && item.targetResult.met === true).length,
        targetFailed: evidence.filter((item) => item.targetResult && item.targetResult.met === false).length,
        targetUnknown: evidence.filter((item) => item.targetResult && item.targetResult.met === null).length,
      },
    };
    return result;
  }

  refresh(pid, options = {}) {
    const evidence = this.build(pid, options);
    this.write(pid, evidence);
    return evidence;
  }
}

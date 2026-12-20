/* AISEP 2.0（v2 引擎）右侧面板：预览（live / revision）/ 状态（硬检查 + 需求覆盖 + 截图）/ 版本 / 交付确认。
   仅在 health.engine === 'v2' 时由 app.js 动态 import 并 mount；所有接口失败都降级展示，不白屏。
   动态文本一律通过 textContent 或 DOM 节点写入；预览 iframe 固定 sandbox="allow-scripts"。 */

import { el, clear, icon, timeText, shortHash, oneLine, prettyJson, openModal } from './dom.js';
import { api } from './api.js';
import { emptyState, stat, statusBadge } from './components.js';
import { renderRequirementInteraction } from './requirement-interaction.js';
import { renderRequirementsModelPanel } from './requirements-model.js';
import { renderProjectSpecification } from './project-specification.js';
import {displayCheckDiagnostic} from './shared/check-diagnostics.js';

const CHECK_LABELS = {
  'page-loaded': '页面加载',
  'console-errors': 'Console 错误',
  'no-horizontal-overflow': '无横向溢出',
  'responsive-screenshots': '响应式截图',
  'no-external-resources': '无外部资源',
  'min-font-size': '最小字号',
  coverage: '需求覆盖',
  'requirement-coverage': '需求覆盖',
};

const TAB_DEFS = [
  ['preview', '原型'],
  ['specification', '规格'],
  ['requirements', '需求探索'],
  ['status', '状态'],
  ['versions', '版本'],
  ['trajectory', '轨迹'],
];

function checkTone(check) {
  if (!check) return 'warn';
  if (check.level === 'fail' || check.level === 'error' || check.ok === false) return 'bad';
  if (check.level === 'warn') return 'warn';
  return 'ok';
}

function checkLevelLabel(check) {
  const tone = checkTone(check);
  return tone === 'ok' ? '通过' : tone === 'bad' ? '失败' : '警告';
}

function checkLabel(check) {
  if (!check) return '';
  const id = String(check.id || check.checkId || '');
  return CHECK_LABELS[id] || check.title || check.label || id || '检查项';
}

function countOf(value) {
  if (Array.isArray(value)) return value.length;
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function normalizeRevision(item, index) {
  if (typeof item === 'string') return { revision: item, buildHash: '', createdAt: '', files: null };
  if (!item || typeof item !== 'object') return { revision: `rev_${index + 1}`, buildHash: '', createdAt: '', files: null };
  return {
    revision: String(item.revision || item.rev || item.id || `rev_${index + 1}`),
    buildHash: item.buildHash || item.hash || '',
    createdAt: item.createdAt || item.time || item.created_at || '',
    files: Array.isArray(item.files) ? item.files : null,
  };
}

/** 合并 delivery.revisions 与 project details.revisions，去重并保持新到旧顺序。 */
export function collectRevisions(deliveryRevisions, details) {
  const source = [];
  if (Array.isArray(deliveryRevisions)) source.push(...deliveryRevisions);
  else if (details && Array.isArray(details.revisions)) source.push(...details.revisions);
  const seen = new Set();
  const list = [];
  for (const item of source) {
    const normalized = normalizeRevision(item, list.length);
    if (!normalized.revision || seen.has(normalized.revision)) continue;
    seen.add(normalized.revision);
    list.push(normalized);
  }
  return list;
}

export function normalizeShots(value) {
  if (!Array.isArray(value)) return [];
  const list = [];
  const seen = new Set();
  for (const item of value) {
    let shot = null;
    if (typeof item === 'string') shot = { path: item, width: null, height: null, label: '' };
    else if (item && typeof item === 'object') {
      shot = {
        path: item.path || item.url || item.file || '',
        width: Number(item.width) || null,
        height: Number(item.height) || null,
        label: item.label || item.name || '',
      };
    }
    if (!shot || !shot.path || seen.has(shot.path)) continue;
    seen.add(shot.path);
    list.push(shot);
  }
  return list;
}

/**
 * 截图 HTTP 地址推导（接口未在 S78 明确定义静态路由，做多候选兜底）。
 * - 已是 http(s)、协议相对或站内绝对路径 → 原样使用；
 * - 否则按 checks 目录推断，提供 /api/projects/:id/checks/<file> 与 /p/:id/checks/<file> 两个候选。
 */
export function screenshotCandidates(projectId, rawPath) {
  const raw = String(rawPath || '').trim();
  if (!raw) return [];
  if (/^(https?:)?\/\//i.test(raw)) return [raw];
  if (raw.startsWith('/')) return [raw];
  if (!projectId) return [];
  const normalized = raw.replace(/\\/g, '/');
  const checksIndex = normalized.lastIndexOf('checks/');
  const relative = checksIndex >= 0 ? normalized.slice(checksIndex + 'checks/'.length) : normalized.split('/').pop();
  const safeRelative = relative.split('/').filter(Boolean).map((part) => encodeURIComponent(part)).join('/');
  if (!safeRelative) return [];
  return [
    `/api/projects/${encodeURIComponent(projectId)}/checks/${safeRelative}`,
    `/p/${encodeURIComponent(projectId)}/checks/${safeRelative}`,
  ];
}

export function resolveScreenshotUrl(projectId, rawPath) {
  const candidates = screenshotCandidates(projectId, rawPath);
  return candidates[0] || '';
}

/** 截图缩略图：候选 URL 依次尝试，全部失败显示路径占位；点击放大。 */
export function screenshotThumb(projectId, shot, { className = '', alt = '' } = {}) {
  const normalized = typeof shot === 'string' ? { path: shot, width: null, height: null, label: '' } : (shot || {});
  const candidates = screenshotCandidates(projectId, normalized.path);
  const caption = normalized.label
    || (normalized.width && normalized.height ? `${normalized.width}×${normalized.height}` : '')
    || 'Screenshot';
  const wrap = el('figure', { class: `e2-shot ${className}`.trim() });
  const fallback = el('div', { class: 'e2-shot-missing', hidden: true },
    icon('image'),
    el('span', { text: normalized.path ? oneLine(String(normalized.path), 80) : 'No screenshot' }),
  );
  const img = el('img', {
    class: 'e2-shot-img',
    alt: alt || caption,
    loading: 'lazy',
    src: candidates[0] || '',
  });
  let index = 0;
  img.addEventListener('error', () => {
    index += 1;
    if (index < candidates.length) {
      img.src = candidates[index];
      return;
    }
    img.hidden = true;
    fallback.hidden = false;
  });
  img.addEventListener('load', () => {
    img.hidden = false;
    fallback.hidden = true;
  });
  const open = () => {
    const src = img.currentSrc || img.src;
    if (!src) return;
    openModal({
      title: alt || caption,
      wide: true,
      body: el('div', { class: 'e2-shot-modal' },
        el('img', { class: 'e2-shot-full', src, alt: alt || caption }),
        el('div', { class: 'e2-shot-modal-meta mono', text: [normalized.path, normalized.width && normalized.height ? `${normalized.width}×${normalized.height}` : ''].filter(Boolean).join(' · ') }),
      ),
    });
  };
  img.addEventListener('click', open);
  wrap.addEventListener('click', (event) => {
    if (event.target === img) return;
    open();
  });
  wrap.append(img, fallback, el('figcaption', { class: 'e2-shot-caption' },
    el('span', { text: caption }),
    normalized.width && normalized.height ? el('span', { class: 'e2-shot-size', text: `${normalized.width}×${normalized.height}` }) : null,
  ));
  return wrap;
}

function revisionSignature(list) {
  return (Array.isArray(list) ? list : []).map((item) => item.revision).join('|');
}

function deliveryVerified(delivery) {
  if (!delivery) return false;
  return delivery.verified === true || delivery.status === 'verified' || Boolean(delivery.confirmedAt);
}

function deliveryLabel(delivery) {
  if (!delivery) return '未交付';
  if (deliveryVerified(delivery)) return '已确认交付 verified';
  if (delivery.status === 'draft') return '草稿（待确认）';
  return String(delivery.status || '待确认');
}

function normalizeReport(response) {
  if (!response || typeof response !== 'object') return null;
  if (response.report && typeof response.report === 'object') return response.report;
  if (response.schema || Array.isArray(response.checks)) return response;
  return null;
}

export class Engine2Panel {
  constructor({ root, toast, getProjectId, getDetails }) {
    this.root = root;
    this.toast = typeof toast === 'function' ? toast : () => {};
    this.getProjectId = typeof getProjectId === 'function' ? getProjectId : () => '';
    this.getDetails = typeof getDetails === 'function' ? getDetails : () => null;
    this.projectId = null;
    this.details = null;
    this.delivery = null;
    this.deliveryRevisions = null;
    this.report = null;
    this.errors = [];
    this.revisions = [];
    this.loading = false;
    this.loadedAt = 0;
    this.loadToken = 0;
    this.activeTab = 'preview';
    this.selectedRevision = 'live';
    this.frameUrl = '';
    this.frameLoaded = false;
    this.previewTimer = null;
    this.refreshTimer = null;
    this.recentShots = [];
    this.revisionSignature = '';
    this.busy = '';
    this.requirementInteractionPane = null;
    this.requirementInteractionController = null;
    this.requirementInteractionLoad = null;
    this.build();
  }

  build() {
    this.tabButtons = new Map();
    const tabs = el('nav', { class: 'e2-tabs', role: 'tablist', 'aria-label': '项目预览视图' });
    for (const [id, label] of TAB_DEFS) {
      const badge = el('span', { class: 'e2-tab-badge', hidden: true });
      const button = el('button', {
        class: 'e2-tab',
        type: 'button',
        role: 'tab',
        'aria-selected': 'false',
        dataset: { tab: id },
      }, el('span', { text: label }), badge);
      button.addEventListener('click', () => this.setActiveTab(id));
      this.tabButtons.set(id, { button, badge });
      tabs.appendChild(button);
    }
    this.deliveryChip = el('span', { class: 'chip e2-delivery-chip', hidden: true });
    this.tabsBar = el('div', { class: 'e2-tabbar' },
      tabs,
      el('span', { class: 'spacer' }),
      this.deliveryChip,
    );

    /* 预览 */
    this.previewSelect = el('select', { class: 'e2-select', title: '选择预览版本' });
    this.previewSelect.addEventListener('change', () => {
      this.selectedRevision = this.previewSelect.value || 'live';
      this.applyPreview({ force: true });
    });
    this.previewChip = el('span', { class: 'chip mono e2-preview-chip', text: 'live' });
    this.previewOverlay = el('div', { class: 'e2-frame-overlay' },
      el('div', { class: 'e2-frame-card' }, el('b', { text: '选择项目后显示预览' })),
    );
    this.frame = el('iframe', { class: 'e2-frame', sandbox: 'allow-scripts', title: 'v2 原型预览' });
    this.frame.addEventListener('load', () => {
      this.frameLoaded = true;
      this.hideFrameOverlay();
    });
    this.frame.addEventListener('error', () => {
      this.frameLoaded = false;
      this.showFrameOverlay('预览加载失败', '请确认 /p/ 预览路由可用，或点击刷新重试。');
    });
    this.frameWrap = el('div', { class: 'e2-frame-wrap' }, this.frame, this.previewOverlay);
    this.previewPane = el('section', { class: 'e2-pane e2-preview-pane', 'aria-label': 'v2 预览' },
      el('div', { class: 'e2-preview-toolbar' },
        this.previewChip,
        this.previewSelect,
        el('span', { class: 'spacer' }),
        el('button', {
          class: 'btn ghost small',
          type: 'button',
          title: '刷新预览',
          on: { click: () => this.applyPreview({ force: true }) },
        }, icon('refresh')),
        el('button', {
          class: 'btn ghost small',
          type: 'button',
          title: '在新窗口打开',
          on: { click: () => this.openPreviewWindow() },
        }, icon('external')),
      ),
      this.frameWrap,
    );

    /* 数据页 */
    this.dataPane = el('section', { class: 'e2-pane e2-data-pane is-hidden' });
    this.body = el('div', { class: 'e2-body' }, this.previewPane, this.dataPane);
    this.el = el('div', { class: 'e2-root', id: 'engine2-panel' }, this.tabsBar, this.body);
    this.root.appendChild(this.el);
    this.setActiveTab('preview');
  }

  /* ---------------- 生命周期 ---------------- */

  reset() {
    this.loadToken += 1;
    this.projectId = null;
    this.details = null;
    this.delivery = null;
    this.deliveryRevisions = null;
    this.report = null;
    this.errors = [];
    this.revisions = [];
    this.recentShots = [];
    this.selectedRevision = 'live';
    this.frameUrl = '';
    this.frameLoaded = false;
    this.revisionSignature = '';
    this.loading = false;
    this.busy = '';
    this.requirementInteractionPane = null;
    this.requirementInteractionController = null;
    this.requirementInteractionLoad = null;
    if (this.previewTimer) { window.clearTimeout(this.previewTimer); this.previewTimer = null; }
    if (this.refreshTimer) { window.clearTimeout(this.refreshTimer); this.refreshTimer = null; }
    this.frame.removeAttribute('src');
    this.showFrameOverlay('选择项目后显示预览', '');
    clear(this.dataPane);
    this.deliveryChip.hidden = true;
    this.updateTabBadges();
    this.setActiveTab('preview');
  }

  setProject(details) {
    const pid = details && details.project ? details.project.id : '';
    if (!pid) {
      if (this.projectId) this.reset();
      return;
    }
    if (pid !== this.projectId) {
      this.loadToken += 1;
      this.projectId = pid;
      this.details = details;
      this.delivery = null;
      this.deliveryRevisions = null;
      this.report = null;
      this.errors = [];
      this.requirementInteractionPane = null;
      this.requirementInteractionController = null;
      this.requirementInteractionLoad = null;
      this.recentShots = [];
      this.selectedRevision = 'live';
      this.frameUrl = '';
      this.frameLoaded = false;
      this.frame.removeAttribute('src');
      this.revisions = collectRevisions(null, details);
      this.revisionSignature = revisionSignature(this.revisions);
      clear(this.dataPane);
      this.updatePreviewToolbar();
      this.applyPreview({ force: true });
      void this.loadData({ force: true });
      return;
    }
    const previousUrl = this.previewUrl();
    this.details = details;
    const revisions = collectRevisions(this.deliveryRevisions, details);
    const nextSignature = revisionSignature(revisions);
    if (nextSignature !== this.revisionSignature) {
      this.revisions = revisions;
      this.revisionSignature = nextSignature;
      this.updatePreviewToolbar();
    }
    if (previousUrl !== this.previewUrl()) this.applyPreview();
    if (this.activeTab !== 'preview') this.renderDataPane();
  }

  /* ---------------- 数据 ---------------- */

  async loadData({ force = false } = {}) {
    const pid = this.projectId;
    if (!pid) {
      this.reset();
      return;
    }
    if (this.loading && !force) return;
    const token = ++this.loadToken;
    this.loading = true;
    const results = await Promise.allSettled([
      api.getJson(`/api/projects/${encodeURIComponent(pid)}/delivery`),
      api.getJson(`/api/projects/${encodeURIComponent(pid)}/runtime-verification`),
    ]);
    if (token !== this.loadToken || this.projectId !== pid) return;
    const errors = [];
    const deliveryResult = results[0];
    if (deliveryResult.status === 'fulfilled' && deliveryResult.value && typeof deliveryResult.value === 'object') {
      const payload = deliveryResult.value;
      this.delivery = payload.delivery && typeof payload.delivery === 'object' ? payload.delivery : (payload.status ? payload : null);
      this.deliveryRevisions = Array.isArray(payload.revisions)
        ? payload.revisions
        : (this.delivery && Array.isArray(this.delivery.revisions) ? this.delivery.revisions : null);
    } else {
      this.delivery = null;
      this.deliveryRevisions = null;
      errors.push({ source: 'delivery', error: deliveryResult.reason });
    }
    const reportResult = results[1];
    if (reportResult.status === 'fulfilled') {
      this.report = normalizeReport(reportResult.value);
    } else {
      this.report = null;
      errors.push({ source: 'runtime-verification', error: reportResult.reason });
    }
    this.errors = errors;
    const revisions = collectRevisions(this.deliveryRevisions, this.details);
    const nextSignature = revisionSignature(revisions);
    if (nextSignature !== this.revisionSignature) {
      this.revisions = revisions;
      this.revisionSignature = nextSignature;
      if (this.selectedRevision !== 'live' && !revisions.some((item) => item.revision === this.selectedRevision)) {
        this.selectedRevision = 'live';
      }
      this.updatePreviewToolbar();
      this.applyPreview({ force: true });
    }
    this.loading = false;
    this.loadedAt = Date.now();
    this.updateTabBadges();
    if (this.activeTab === 'preview') this.updatePreviewToolbar();
    else this.renderDataPane();
  }

  /* ---------------- 标签 ---------------- */

  setActiveTab(tab) {
    if (!TAB_DEFS.some(([id]) => id === tab)) return;
    this.activeTab = tab;
    for (const [id, ref] of this.tabButtons) {
      const active = id === tab;
      ref.button.classList.toggle('is-active', active);
      ref.button.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    const isPreview = tab === 'preview';
    this.previewPane.classList.toggle('is-hidden', !isPreview);
    this.dataPane.classList.toggle('is-hidden', isPreview);
    if (isPreview) {
      this.updatePreviewToolbar();
    } else {
      this.renderDataPane();
      if (tab === 'specification') void this.loadData();
    }
  }

  showTab(tab) {
    this.setActiveTab(tab);
  }

  updateTabBadges() {
    const statusRef = this.tabButtons.get('status');
    if (!statusRef) return;
    const checks = this.currentChecks();
    const failed = checks.filter((check) => checkTone(check) === 'bad').length;
    if (failed > 0) {
      statusRef.badge.hidden = false;
      statusRef.badge.textContent = String(failed);
      statusRef.badge.className = 'e2-tab-badge is-bad';
    } else if (!checks.length && this.hasProject()) {
      statusRef.badge.hidden = false;
      statusRef.badge.textContent = '!';
      statusRef.badge.className = 'e2-tab-badge is-warn';
      statusRef.badge.title = '还没有硬检查结果';
    } else {
      statusRef.badge.hidden = true;
    }
    const versionsRef = this.tabButtons.get('versions');
    if (versionsRef) {
      const count = this.revisions.length;
      versionsRef.badge.hidden = count === 0;
      versionsRef.badge.textContent = String(count);
      versionsRef.badge.className = 'e2-tab-badge';
    }
    this.updateDeliveryChip();
  }

  updateDeliveryChip() {
    if (!this.deliveryChip) return;
    if (!this.hasProject()) {
      this.deliveryChip.hidden = true;
      return;
    }
    const delivery = this.delivery;
    const checks = this.currentChecks();
    const tone = deliveryVerified(delivery) ? 'ok' : checks.some((check) => checkTone(check) === 'bad') ? 'bad' : 'warn';
    this.deliveryChip.hidden = false;
    this.deliveryChip.className = `chip e2-delivery-chip is-${tone}`;
    this.deliveryChip.textContent = deliveryLabel(delivery);
    const revision = this.currentRevision();
    this.deliveryChip.title = [
      revision ? `revision ${revision}` : '',
      delivery && delivery.confirmedAt ? `确认于 ${timeText(delivery.confirmedAt)}` : '',
    ].filter(Boolean).join(' · ');
  }

  hasProject() {
    return Boolean(this.projectId);
  }

  currentRevision() {
    if (this.delivery && this.delivery.revision) return String(this.delivery.revision);
    if (this.report && this.report.revision) return String(this.report.revision);
    const project = this.details && this.details.project ? this.details.project : null;
    return project && project.previewRevision ? String(project.previewRevision) : '';
  }

  currentChecks() {
    const delivery = this.delivery;
    if (delivery && Array.isArray(delivery.checks) && delivery.checks.length) return delivery.checks;
    const report = this.report;
    if (report && Array.isArray(report.checks)) return report.checks;
    if (report && Array.isArray(report.failedChecks)) return report.failedChecks;
    return [];
  }

  currentCoverage() {
    if (this.delivery && this.delivery.coverage && typeof this.delivery.coverage === 'object') return this.delivery.coverage;
    if (this.report && this.report.coverage && typeof this.report.coverage === 'object') return this.report.coverage;
    return null;
  }

  currentScreenshots() {
    const shots = [];
    const report = this.report;
    if (report && Array.isArray(report.screenshots)) shots.push(...normalizeShots(report.screenshots));
    if (report && report.metrics && Array.isArray(report.metrics.screenshots)) shots.push(...normalizeShots(report.metrics.screenshots));
    if (this.delivery && Array.isArray(this.delivery.screenshots)) shots.push(...normalizeShots(this.delivery.screenshots));
    shots.push(...this.recentShots);
    const seen = new Set();
    return shots.filter((shot) => {
      if (!shot.path || seen.has(shot.path)) return false;
      seen.add(shot.path);
      return true;
    });
  }

  /* ---------------- 预览 ---------------- */

  previewUrl() {
    if (!this.projectId) return '';
    if (this.selectedRevision && this.selectedRevision !== 'live') {
      return `/p/${encodeURIComponent(this.projectId)}/${encodeURIComponent(this.selectedRevision)}/index.html`;
    }
    const published = this.details?.project?.previewRevision || this.revisions[0]?.revision;
    const revision = this.details?.livePreviewAvailable === false ? published : 'live';
    return revision ? `/p/${encodeURIComponent(this.projectId)}/${encodeURIComponent(revision)}/index.html` : '';
  }

  updatePreviewToolbar() {
    const desired = this.revisionSignature;
    const select = this.previewSelect;
    if (select && (select.dataset.signature !== desired || select.options.length === 0)) {
      clear(select);
      select.appendChild(el('option', { value: 'live', text: '当前原型' }));
      for (const item of this.revisions) {
        select.appendChild(el('option', {
          value: item.revision,
          text: `${item.revision}${item.buildHash ? ` · ${shortHash(item.buildHash, 8)}` : ''}${item.createdAt ? ` · ${timeText(item.createdAt)}` : ''}`,
        }));
      }
      select.dataset.signature = desired;
    }
    if (!this.revisions.some((item) => item.revision === this.selectedRevision)) this.selectedRevision = 'live';
    if (select) select.value = this.selectedRevision;
    const revision = this.selectedRevision === 'live' ? '' : this.selectedRevision;
    this.previewChip.textContent = revision ? `版本 ${revision}` : '当前原型';
    this.previewChip.className = `chip mono e2-preview-chip${revision ? ' is-ok' : ''}`;
    this.updateDeliveryChip();
    if (!this.frameUrl && this.projectId) this.applyPreview({ force: true });
  }

  applyPreview({ force = false, cacheBust = false } = {}) {
    if (!this.projectId) return;
    const rawUrl = this.previewUrl();
    if (!rawUrl) return;
    const url = cacheBust ? `${rawUrl}${rawUrl.includes('?') ? '&' : '?'}_draft=${Date.now()}` : rawUrl;
    if (!force && url === this.frameUrl) return;
    this.frameUrl = url;
    this.frameLoaded = false;
    this.showFrameOverlay('正在加载预览…', '');
    this.frame.setAttribute('src', url);
    if (this.previewTimer) window.clearTimeout(this.previewTimer);
    this.previewTimer = window.setTimeout(() => {
      if (this.frameLoaded || this.frameUrl !== url) return;
      this.showFrameOverlay('预览加载较慢…', '如果长时间空白，请确认 server 已实现 /p/<pid>/live/ 与 /p/<pid>/<rev>/ 路由。');
    }, 8000);
  }

  scheduleDraftPreviewRefresh(delay = 450) {
    if (!this.projectId) return;
    if (this.selectedRevision !== 'live') return;
    if (this.draftPreviewTimer) window.clearTimeout(this.draftPreviewTimer);
    this.draftPreviewTimer = window.setTimeout(() => {
      this.draftPreviewTimer = null;
      if (!this.projectId || this.selectedRevision !== 'live') return;
      this.applyPreview({ force: true, cacheBust: true });
    }, delay);
  }

  showFrameOverlay(title, detail) {
    clear(this.previewOverlay);
    this.previewOverlay.appendChild(el('div', { class: 'e2-frame-card' },
      el('h3', { text: title || '' }),
      detail ? el('p', { text: detail }) : null,
    ));
    this.previewOverlay.hidden = false;
  }

  hideFrameOverlay() {
    this.previewOverlay.hidden = true;
  }

  async openPreviewWindow() {
    const url = this.frameUrl || this.previewUrl();
    if (!url) {
      this.toast('还没有可预览的页面', 'warn');
      return;
    }
    const absolute = new URL(url, window.location.href).href;
    if (window.__TAURI_INTERNALS__ && typeof window.__TAURI_INTERNALS__.invoke === 'function') {
      try {
        await window.__TAURI_INTERNALS__.invoke('open_external', { url: absolute });
        return;
      } catch (error) {
        console.warn('open_external failed', error);
      }
    }
    const anchor = document.createElement('a');
    anchor.href = absolute;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  /* ---------------- 数据页 ---------------- */

  renderDataPane() {
    if (!this.hasProject()) {
      clear(this.dataPane);
      this.dataPane.appendChild(el('div', { class: 'e2-pane-inner' },
        emptyState('先选择或新建一个项目', 'v2 面板会显示预览、硬检查与交付状态。'),
      ));
      return;
    }
    clear(this.dataPane);
    if (this.activeTab === 'specification') this.dataPane.appendChild(this.renderSpecification());
    else if (this.activeTab === 'requirements') this.dataPane.appendChild(this.renderRequirementInteractionPane());
    else if (this.activeTab === 'status') this.dataPane.appendChild(this.renderStatus());
    else if (this.activeTab === 'versions') this.dataPane.appendChild(this.renderVersions());
    else if (this.activeTab === 'trajectory') {
      this.renderTrajectoryPane();
    } else this.previewPane.classList.remove('is-hidden');
  }

  renderSpecification() {
    if (!this.delivery && this.loading) return el('p', {class: 'pane-loading', text: '正在读取项目规格…'});
    if (!this.delivery && this.errors.some(item => item.source === 'delivery')) {
      return el('div', {class: 'pane-inner'}, el('p', {role: 'alert', text: '项目规格读取失败。'}),
        el('button', {class: 'btn small', type: 'button', on: {click: () => void this.loadData({force: true})}}, '重新读取'));
    }
    return renderProjectSpecification(this.delivery?.requirements?.markdown, this.delivery?.acceptance);
  }

  renderRequirementInteractionPane() {
    // Keep this mount across routine delivery/status updates so human drafts survive.
    if (this.requirementInteractionPane) return this.requirementInteractionPane;
    const pid = this.projectId;
    const wrap = el('div', {class: 'e2-pane-inner e2-requirements-pane', 'data-requirement-interaction': 'v2'});
    this.requirementInteractionPane = wrap;
    wrap.appendChild(this.paneHead('需求探索', '先理解与澄清，再明确反馈提案'));
    const genericMount = el('div', {'data-generic-requirements': 'mount'});
    wrap.appendChild(genericMount);
    const genericController = renderRequirementsModelPanel(genericMount, {projectId:pid,api,toast:(text,tone)=>this.toast(text,tone)});
    const mount = el('div', {role: 'status', text: '正在读取交互式需求…'});
    wrap.appendChild(mount);
    const loadStatus = el('div', {'data-interaction-load-status': 'v2'});
    wrap.appendChild(loadStatus);
    let requestToken = 0;
    const load = async () => {
      void genericController.refresh();
      const token = ++requestToken;
      const current = () => this.projectId === pid && this.requirementInteractionPane === wrap && token === requestToken;
      try {
        const payload = await api.getRequirementInteraction(pid);
        if (!current()) return null;
        clear(loadStatus);
        if (this.requirementInteractionController) this.requirementInteractionController.update(payload);
        else this.requirementInteractionController = renderRequirementInteraction(mount, {projectId: pid, ...payload,
          refresh: load, toast: (text, tone) => this.toast(text, tone)});
        return payload;
      } catch (error) {
        if (!current()) return null;
        if (!this.requirementInteractionController) clear(mount);
        clear(loadStatus);
        loadStatus.appendChild(el('p', {role: 'alert', class: 'gate-ai-error', text: `交互式需求探索暂不可用：${error?.message || '读取失败'}`}));
        loadStatus.appendChild(el('button', {type: 'button', class: 'btn small ghost', 'data-interaction-action': 'retry-load', text: '重试读取需求探索', on: {click: load}}));
        return null;
      }
    };
    this.requirementInteractionLoad = load;
    void load();
    return wrap;
  }

  async loadTrajectoryEvents() {
    const pid = this.projectId;
    const events = [];
    let after = 0;
    for (let page = 0; page < 8; page += 1) {
      const data = await api.getJson(`/api/projects/${encodeURIComponent(pid)}/trajectory?after=${encodeURIComponent(after)}&limit=500`);
      const batch = Array.isArray(data.events) ? data.events : [];
      events.push(...batch);
      if (batch.length < 500) break;
      const lastSeq = batch[batch.length - 1] && batch[batch.length - 1].seq;
      if (lastSeq === undefined || lastSeq === null) break;
      after = lastSeq;
    }
    return events;
  }

  phaseStatsFor(events) {
    const PHASES = [
      { id: 'clarify', label: '澄清', tools: ['question_asked', 'question_answered', 'ask_user'] },
      { id: 'requirements', label: '需求 IR', tools: ['write_requirements_ir', 'write_requirements', 'freeze_requirements_ir'] },
      { id: 'modules', label: '模块/合同', tools: ['declare_modules', 'declare_change_scope'] },
      { id: 'implement', label: '实现', tools: ['write_file', 'edit_file', 'delete_file', 'publish_preview'] },
      { id: 'checks', label: '硬检查', tools: ['hard-checks', 'run_hard_checks', 'auto_verification'] },
      { id: 'acceptance', label: '验收', tools: ['record_acceptance'] },
      { id: 'delivery', label: '交付', tools: ['deliver-confirm', 'delivery_presented', 'present'] },
    ];
    const phaseOf = (name) => {
      const key = String(name || '');
      if (!key) return null;
      const matched = PHASES.find((phase) => phase.tools.includes(key));
      if (matched) return matched.id;
      if (/^browser_/.test(key)) return 'implement';
      return null;
    };
    const stats = new Map(PHASES.map((phase) => [phase.id, { count: 0, first: null, last: null }]));
    for (const event of events) {
      const payload = event.payload || {};
      let name = '';
      if (event.type === 'tool_call' || event.type === 'tool_result') name = payload.name || '';
      else if (event.type === 'question_asked') name = 'question_asked';
      else if (event.type === 'question_answered') name = 'question_answered';
      else if (event.type === 'delivery_presented') name = 'delivery_presented';
      else if (event.type === 'hard_checks') name = 'hard-checks';
      else if (event.type === 'preview_published') name = 'publish_preview';
      else if (event.type === 'delivery_confirmed') name = 'deliver-confirm';
      const found = phaseOf(name);
      if (!found) continue;
      const phase = stats.get(found);
      if (!phase) continue;
      phase.count += 1;
      const time = event.time ? Date.parse(event.time) : NaN;
      if (Number.isFinite(time)) {
        if (phase.first === null) phase.first = time;
        phase.last = time;
      }
    }
    return { PHASES, stats };
  }

  async renderTrajectoryPane() {
    const pid = this.projectId;
    if (!pid) return;
    const token = ++this.loadToken;
    clear(this.dataPane);
    const wrap = el('div', { class: 'e2-pane-inner' });
    wrap.appendChild(this.paneHead('轨迹', '加载阶段时间轴…', () => this.renderTrajectoryPane()));
    this.dataPane.appendChild(wrap);
    try {
      const events = await this.loadTrajectoryEvents();
      if (token !== this.loadToken || this.projectId !== pid) return;
      const { PHASES, stats } = this.phaseStatsFor(events);
      const timeline = el('div', { class: 'phase-timeline' });
      timeline.appendChild(el('div', { class: 'phase-timeline-head' },
        el('strong', { text: '阶段时间轴' }),
        el('span', { class: 'hint', text: '澄清 → 需求 IR → 模块/合同 → 实现 → 检查 → 验收 → 交付' }),
      ));
      const row = el('div', { class: 'phase-timeline-row' });
      PHASES.forEach((phase, index) => {
        const info = stats.get(phase.id) || { count: 0, first: null, last: null };
        const duration = info.first !== null && info.last !== null && info.last > info.first ? Math.max(1, Math.round((info.last - info.first) / 1000)) : 0;
        const title = info.count ? `${info.count} 个事件 · 约 ${duration}s` : '无事件';
        row.appendChild(el('div', { class: `phase-chip${info.count ? ' has-events' : ''}`, title },
          el('span', { class: 'phase-index', text: String(index + 1) }),
          el('span', { class: 'phase-label', text: phase.label }),
          el('span', { class: 'phase-count', text: String(info.count) }),
        ));
        if (index < PHASES.length - 1) row.appendChild(el('span', { class: 'phase-arrow', text: '→' }));
      });
      timeline.appendChild(row);
      wrap.appendChild(timeline);
      // 最近 run 摘要
      const groups = new Map();
      for (const event of events) {
        const runId = event.runId || event.run_id || '—';
        if (!groups.has(runId)) groups.set(runId, []);
        groups.get(runId).push(event);
      }
      wrap.appendChild(el('div', { class: 'e2-subtitle', text: `最近运行（${groups.size} 次）` }));
      const list = el('div', { class: 'e2-missing' });
      const runEntries = [...groups.entries()].slice(-8).reverse();
      for (const [runId, runEvents] of runEntries) {
        const toolCalls = runEvents.filter((event) => event.type === 'tool_call').length;
        const last = runEvents[runEvents.length - 1] || {};
        const status = runEvents.some((event) => event.type === 'run_finished') ? '已完成' : '进行中/中断';
        list.appendChild(el('span', { class: 'chip mono', text: `${String(runId).slice(-8)} · ${status} · 工具 ${toolCalls} · 事件 ${runEvents.length}`, title: last.time || '' }));
      }
      wrap.appendChild(list);
      try {
        const stepData = await api.getJson(`/api/projects/${encodeURIComponent(pid)}/steps`);
        const steps = Array.isArray(stepData.steps) ? stepData.steps : [];
        if (steps.length) {
          wrap.appendChild(el('div', { class: 'e2-subtitle', text: `步骤明细（最近 ${Math.min(steps.length, 40)} 条 / 共 ${steps.length} 条）` }));
          const stepList = el('div', { class: 'step-list' });
          for (const step of steps.slice(-40).reverse()) {
            const tone = step.status === 'fail' ? 'is-bad' : step.status === 'warn' ? 'is-warn' : 'is-ok';
            stepList.appendChild(el('div', { class: 'step-row' },
              el('span', { class: `chip ${tone}`, text: step.status || 'ok' }),
              el('span', { class: 'step-phase', text: step.phase || 'run' }),
              el('span', { class: 'step-title', text: step.title || step.tool || step.kind || '' }),
              el('span', { class: 'step-duration', text: step.durationMs ? `${(step.durationMs / 1000).toFixed(1)}s` : '' }),
              step.artifacts && step.artifacts.length ? el('span', { class: 'step-artifacts', text: step.artifacts.slice(0, 2).join(' · ') }) : null,
            ));
          }
          wrap.appendChild(stepList);
        }
      } catch { /* step API 不可用时保留事件投影 */ }
      wrap.appendChild(el('div', { class: 'e2-empty', text: `共 ${events.length} 条事件；时间轴按工具事件类型映射，步骤明细来自 /steps API。` }));
    } catch (error) {
      if (token !== this.loadToken || this.projectId !== pid) return;
      wrap.appendChild(el('div', { class: 'e2-empty', text: `轨迹加载失败：${(error && error.message) || 'unknown'}` }));
    }
  }

  paneHead(title, meta, onRefresh) {
    return el('div', { class: 'pane-head e2-pane-head' },
      el('h2', { text: title }),
      meta ? el('span', { class: 'pane-sub', text: meta }) : null,
      el('span', { class: 'spacer' }),
      onRefresh ? el('button', {
        class: 'btn ghost small',
        type: 'button',
        title: '刷新',
        on: { click: onRefresh },
      }, icon('refresh')) : null,
    );
  }

  renderStatus() {
    const wrap = el('div', { class: 'e2-pane-inner e2-status-pane' });
    const delivery = this.delivery;
    const verified = deliveryVerified(delivery);
    const checks = this.currentChecks();
    const failedChecks = checks.filter((check) => checkTone(check) === 'bad');
    const revision = this.currentRevision();
    const deliveryMissing = this.errors.some((item) => item.source === 'delivery');
    const reportMissing = !this.report && this.errors.some((item) => item.source === 'runtime-verification');

    wrap.appendChild(this.paneHead('状态与交付',
      revision ? `${revision} · ${deliveryLabel(delivery)}` : deliveryLabel(delivery),
      () => void this.loadData({ force: true })));

    if (deliveryMissing) {
      wrap.appendChild(el('div', { class: 'e2-banner is-warn' },
        el('b', { text: '交付接口尚未就绪（GET /delivery 失败）。' }),
        el('span', { text: ` ${oneLine(this.errorText('delivery'), 160)} 预览与版本列表仍可用，硬检查结果以本地报告为准。` }),
        el('button', {
          class: 'btn small',
          type: 'button',
          on: { click: () => void this.loadData({ force: true }) },
        }, '重试'),
      ));
    }
    if (delivery && delivery.staled) {
      wrap.appendChild(el('div', { class: 'e2-banner is-warn' },
        el('b', { text: '硬检查报告基于旧 revision。' }),
        el('span', { text: ` 报告 revision ${delivery.checkRevision || '未知'} ≠ 当前 previewRevision ${revision || '未知'}；请重跑检查后再确认交付。` }),
      ));
    }
    if (!delivery && !this.report) {
      wrap.appendChild(el('div', { class: 'e2-banner is-warn' },
        el('b', { text: '还没有可用的交付/检查数据。' }),
        el('span', { text: ' 点击「重跑检查」运行一次硬检查，或等待 agent 发布预览。' }),
      ));
    }

    /* 结论头 */
    const tone = verified ? 'ok' : failedChecks.length ? 'bad' : 'warn';
    wrap.appendChild(el('div', { class: `e2-verdict is-${tone}` },
      el('div', { class: 'e2-verdict-main' },
        el('b', { text: verified ? '已确认交付' : failedChecks.length ? '硬检查未通过' : checks.length ? '硬检查通过，待确认交付' : '等待硬检查' }),
        el('span', {
          text: verified
            ? `用户已确认交付${delivery && delivery.confirmedAt ? ` · ${timeText(delivery.confirmedAt)}` : ''}。`
            : failedChecks.length
              ? `${failedChecks.length} 项硬检查失败，需要修复后重跑；修复前不能确认交付。`
              : checks.length
                ? '全部硬检查通过。确认交付后会写入 release.json（verified）。'
                : '发布预览后系统会自动跑硬检查，也可以手动重跑。',
        }),
      ),
      el('div', { class: 'e2-verdict-meta' },
        revision ? el('span', { class: 'chip mono', text: revision }) : el('span', { class: 'chip', text: '无 revision' }),
        delivery && delivery.confirmedBy ? el('span', { class: 'chip', text: `确认人 ${delivery.confirmedBy}` }) : null,
        reportMissing ? el('span', { class: 'chip is-warn', text: '无检查报告' }) : null,
      ),
    ));

    /* 操作 */
    wrap.appendChild(this.renderActions({ checks, failedChecks, verified, revision }));

    /* 硬检查项 */
    wrap.appendChild(this.renderChecks(checks, reportMissing));

    /* 需求覆盖 */
    wrap.appendChild(this.renderCoverage());

    /* 需求验收（requirements.md 验收断言 → acceptance.json pass 记录） */
    wrap.appendChild(this.renderAcceptance());

    /* 功能模块与锁定（modules.json；锁定模块改动会阻断交付） */
    wrap.appendChild(this.renderModules());

    /* 截图 */
    wrap.appendChild(this.renderShots());
    return wrap;
  }

  errorText(source) {
    const item = this.errors.find((entry) => entry.source === source);
    if (!item || !item.error) return '';
    return (item.error && item.error.message) || String(item.error);
  }

  renderActions({ checks, failedChecks, verified, revision }) {
    const busy = this.busy;
    const rerunButton = el('button', {
      class: 'btn small',
      type: 'button',
      title: '重新运行 v2 硬检查（页面/console/溢出/响应式截图/外部资源）',
      disabled: Boolean(busy),
    }, busy === 'checks' ? '检查中…' : '重跑检查');
    rerunButton.addEventListener('click', () => void this.runHardChecks(rerunButton));
    const canConfirm = Boolean(!verified && checks.length && failedChecks.length === 0 && revision && !busy);
    const confirmTitle = verified
      ? '已经确认交付'
      : !revision
        ? '还没有可交付的 revision'
        : !checks.length
          ? '还没有硬检查结果，先重跑检查'
          : failedChecks.length
            ? '仍有硬检查失败项，修复后才能确认交付'
            : '确认交付写 release.json（verified）';
    const confirmButton = el('button', {
      class: 'btn small primary',
      type: 'button',
      title: confirmTitle,
      disabled: !canConfirm,
    }, verified ? '已确认交付' : busy === 'confirm' ? '确认中…' : '确认交付');
    confirmButton.addEventListener('click', () => void this.confirmDelivery(confirmButton));
    return el('div', { class: 'e2-actions' }, rerunButton, confirmButton,
      el('span', { class: 'e2-actions-hint', text: busy ? '操作进行中…' : '' }));
  }

  renderChecks(checks, reportMissing) {
    const section = el('section', { class: 'e2-section' });
    const failed = checks.filter((check) => checkTone(check) === 'bad');
    section.appendChild(el('div', { class: 'e2-section-head' },
      el('div', { class: 'e2-section-title', text: `硬检查项（${checks.length}）` }),
      el('span', {
        class: 'e2-section-sub',
        text: checks.length ? `${failed.length} 项失败` : reportMissing ? '没有检查报告' : '还没有运行检查',
      }),
    ));
    if (!checks.length) {
      section.appendChild(el('div', { class: 'e2-empty', text: '还没有硬检查结果。点击「重跑检查」生成 1440×900 和 1280×800 截图与检查项。' }));
      return section;
    }
    const list = el('div', { class: 'e2-check-list' });
    for (const check of checks) {
      const tone = checkTone(check);
      const evidence = check.evidence || check.detail || '';
      const hint = check.fixHint || check.suggestion || '';
      list.appendChild(el('div', { class: `e2-check is-${tone}` },
        el('span', { class: `chip is-${tone}`, text: checkLevelLabel(check) }),
        el('div', { class: 'e2-check-main' },
          el('div', { class: 'e2-check-title' },
            el('span', { class: 'e2-check-name', text: checkLabel(check) }),
            check.id ? el('span', { class: 'e2-check-id mono', text: String(check.id) }) : null,
          ),
          check.message ? el('div', { class: 'e2-check-msg', text: displayCheckDiagnostic(check.message) }) : null,
          evidence ? el('div', { class: 'e2-check-evidence', text: `证据：${oneLine(evidence, 300)}` }) : null,
          hint ? el('div', { class: 'e2-check-hint', text: `修复：${hint}` }) : null,
        ),
      ));
    }
    section.appendChild(list);
    return section;
  }

  renderCoverage() {
    const coverage = this.currentCoverage();
    const section = el('section', { class: 'e2-section' });
    section.appendChild(el('div', { class: 'e2-section-head' },
      el('div', { class: 'e2-section-title', text: '需求覆盖' }),
      el('span', { class: 'e2-section-sub', text: coverage ? 'requirements.md → data-req 标注' : '暂无覆盖数据' }),
    ));
    if (!coverage) {
      section.appendChild(el('div', { class: 'e2-empty', text: '硬检查报告里还没有需求覆盖数据（requirements.md + data-req）。' }));
      return section;
    }
    const required = countOf(coverage.required);
    const tagged = countOf(coverage.tagged);
    const missing = coverage.missing;
    const missingList = Array.isArray(missing) ? missing.map((item) => (typeof item === 'string' ? item : item && (item.id || item.reqId || item.message))).filter(Boolean) : [];
    const rawRate = Number(coverage.coverageRate);
    const rate = Number.isFinite(rawRate)
      ? (rawRate > 0 && rawRate <= 1 ? Math.round(rawRate * 100) : Math.round(rawRate))
      : (required ? Math.round((tagged / required) * 100) : 0);
    section.appendChild(el('div', { class: 'e2-coverage-stats' },
      stat(required, '需求条数', { tone: required ? '' : 'warn' }),
      stat(tagged, '已标注', { tone: tagged >= required && required ? 'ok' : '' }),
      stat(Array.isArray(missing) ? missing.length : countOf(missing), '未覆盖', { tone: missingList.length || countOf(missing) ? 'bad' : 'ok' }),
      stat(`${rate}%`, '覆盖率', { tone: rate >= 100 ? 'ok' : rate > 0 ? 'warn' : 'bad' }),
    ));
    if (missingList.length) {
      section.appendChild(el('div', { class: 'e2-missing' },
        ...missingList.slice(0, 30).map((item) => el('span', { class: 'chip is-warn mono', text: String(item) })),
      ));
    } else if (required && tagged >= required) {
      section.appendChild(el('div', { class: 'e2-empty is-ok', text: '全部需求都有 data-req 标注。' }));
    }
    return section;
  }

  renderAcceptance() {
    const acceptance = this.delivery && this.delivery.acceptance && typeof this.delivery.acceptance === 'object'
      ? this.delivery.acceptance
      : null;
    const section = el('section', { class: 'e2-section' });
    section.appendChild(el('div', { class: 'e2-section-head' },
      el('div', { class: 'e2-section-title', text: '需求验收' }),
      el('span', { class: 'e2-section-sub', text: acceptance ? '验收断言 → 真实验证记录' : '暂无验收数据' }),
    ));
    if (!acceptance) {
      section.appendChild(el('div', { class: 'e2-empty', text: '交付接口还没有返回需求验收数据。' }));
      return section;
    }
    const total = Number(acceptance.total) || 0;
    if (!total) {
      section.appendChild(el('div', { class: 'e2-empty', text: 'requirements.md 里还没有 active REQ；写 `- REQ-1 描述` + 一行「验收：操作→预期」。' }));
      return section;
    }
    const verified = Number(acceptance.verifiedCount) || 0;
    const missingCriteria = Array.isArray(acceptance.missingCriteria) ? acceptance.missingCriteria : [];
    const missingEvidence = Array.isArray(acceptance.missingEvidence) ? acceptance.missingEvidence : [];
    const failed = Array.isArray(acceptance.failed) ? acceptance.failed : [];
    const missingArtifacts = Array.isArray(acceptance.missingArtifacts) ? acceptance.missingArtifacts : [];
    const missingAtomic = Array.isArray(acceptance.missingAtomic) ? acceptance.missingAtomic : [];
    const staleRecords = Array.isArray(acceptance.staleRecords) ? acceptance.staleRecords : [];
    const missingAssertions = Array.isArray(acceptance.missingAssertions) ? acceptance.missingAssertions : [];
    const pending = missingCriteria.length + missingEvidence.length + missingArtifacts.length + missingAtomic.length + missingAssertions.length + failed.length;
    const rawRate = Number(acceptance.coverageRate);
    const rate = Number.isFinite(rawRate) ? Math.round(rawRate * 100) : (total ? Math.round((verified / total) * 100) : 0);
    section.appendChild(el('div', { class: 'e2-coverage-stats' },
      stat(total, '需求条数', { tone: '' }),
      stat(verified, '已验证', { tone: verified >= total ? 'ok' : '' }),
      stat(pending, '待补/失败', { tone: pending ? 'bad' : 'ok' }),
      stat(`${rate}%`, '验收率', { tone: rate >= 100 ? 'ok' : rate > 0 ? 'warn' : 'bad' }),
    ));
    const records = acceptance.records && typeof acceptance.records === 'object' ? acceptance.records : {};
    const items = Array.isArray(acceptance.requirements) ? acceptance.requirements : [];
    if (items.length) {
      const list = el('div', { class: 'e2-missing' });
      for (const item of items.slice(0, 30)) {
        const record = records[item.id];
        const hasArtifacts = Boolean(record && Array.isArray(record.artifacts) && record.artifacts.length);
        const hasAtomic = Boolean(record && record.startState && record.expected && Array.isArray(record.steps) && record.steps.length >= 2);
        const hasAssertions = Boolean(record && Array.isArray(record.assertions) && record.assertions.length && record.assertions.every((item) => item.pass === true));
        const status = record && record.status === 'pass' ? (hasArtifacts ? (hasAtomic ? (hasAssertions ? '通过' : '缺断言') : '缺原子字段') : '缺证据') : record && record.status === 'fail' ? '失败' : item.acceptance ? '待验证' : '缺验收标准';
        const tone = status === '通过' ? 'is-ok' : status === '失败' || status === '缺验收标准' ? 'is-bad' : 'is-warn';
        list.appendChild(el('span', {
          class: `chip ${tone} mono`,
          text: `${item.id} ${status}`,
          title: [item.text, item.acceptance ? `验收：${item.acceptance}` : '（缺验收断言）', record && record.observed ? `证据：${record.observed}` : ''].filter(Boolean).join('\n'),
        }));
      }
      section.appendChild(list);
    }
    if (staleRecords.length) {
      section.appendChild(el('div', {
        class: 'e2-empty is-warn',
        text: `验收记录版本落后 ${staleRecords.length} 条：证据绑定的是旧 revision，建议最终发布后对受影响 REQ 重新 record_acceptance。`,
      }));
    }
    if (pending) {
      const reasons = [];
      if (missingCriteria.length) reasons.push(`缺验收标准 ${missingCriteria.length}`);
      if (missingEvidence.length) reasons.push(`缺验证记录 ${missingEvidence.length}`);
      if (missingArtifacts.length) reasons.push(`缺证据文件 ${missingArtifacts.length}`);
      if (missingAtomic.length) reasons.push(`缺原子用例字段 ${missingAtomic.length}`);
      if (missingAssertions.length) reasons.push(`缺可校验断言 ${missingAssertions.length}`);
      if (failed.length) reasons.push(`验收失败 ${failed.length}`);
      section.appendChild(el('div', { class: 'e2-empty is-warn', text: `交付确认前必须补齐：${reasons.join('，')}。agent 用 browser_* 走查后调用 record_acceptance。` }));
    } else if (!staleRecords.length) {
      section.appendChild(el('div', { class: 'e2-empty is-ok', text: '全部 active REQ 都有验收标准、来源、原子用例与 pass 记录。' }));
    }
    return section;
  }

  renderShots() {
    const section = el('section', { class: 'e2-section e2-shots-section' });
    const shots = this.currentScreenshots();
    section.appendChild(el('div', { class: 'e2-section-head' },
      el('div', { class: 'e2-section-title', text: `截图（${shots.length}）` }),
      el('span', { class: 'e2-section-sub', text: '浏览器窗口' }),
    ));
    if (!shots.length) {
      section.appendChild(el('div', { class: 'e2-empty', text: '还没有截图。硬检查会生成三种宽度的响应式截图；agent 的 browser_screenshot 也会出现在这里。' }));
      return section;
    }
    const grid = el('div', { class: 'e2-shots' });
    for (const shot of shots.slice(0, 12)) {
      grid.appendChild(screenshotThumb(this.projectId, shot, { alt: shot.label || 'v2 截图' }));
    }
    section.appendChild(grid);
    return section;
  }

  renderVersions() {
    const wrap = el('div', { class: 'e2-pane-inner e2-versions-pane' });
    wrap.appendChild(this.paneHead('版本', `${this.revisions.length} 个不可变版本`, () => void this.loadData({ force: true })));
    if (!this.revisions.length) {
      wrap.appendChild(el('div', { class: 'e2-empty', text: '还没有发布过 revision。agent 调用 publish_preview 后会出现在这里。' }));
      return wrap;
    }
    const current = this.currentRevision();
    const list = el('div', { class: 'e2-version-list' });
    for (const item of this.revisions) {
      const isCurrent = item.revision === current;
      const row = el('div', { class: `e2-version-row${isCurrent ? ' is-current' : ''}` },
        el('span', { class: `chip mono${isCurrent ? ' is-ok' : ''}`, text: item.revision }),
        el('div', { class: 'e2-version-main' },
          el('div', { class: 'e2-version-meta mono', text: item.buildHash ? shortHash(item.buildHash, 20) : '无 buildHash' }),
          el('div', { class: 'e2-version-time', text: [item.createdAt ? timeText(item.createdAt) : '', item.files ? `${item.files.length} 个文件` : ''].filter(Boolean).join(' · ') }),
        ),
        el('button', {
          class: 'btn small',
          type: 'button',
          on: {
            click: () => {
              this.selectedRevision = item.revision;
              this.setActiveTab('preview');
              this.applyPreview({ force: true });
            },
          },
        }, '预览此版本'),
      );
      list.appendChild(row);
    }
    wrap.appendChild(list);
    return wrap;
  }

  /* ---------------- 动作 ---------------- */

  async runHardChecks(button) {
    if (!this.projectId || this.busy) return;
    this.busy = 'checks';
    const original = button ? button.textContent : '';
    if (button) { button.disabled = true; button.textContent = '检查中…'; }
    try {
      const response = await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/hard-checks`, {});
      const report = normalizeReport(response);
      if (report) this.report = report;
      const failed = (this.currentChecks()).filter((check) => checkTone(check) === 'bad').length;
      this.toast(report && report.ok === true ? '硬检查通过' : `硬检查完成：${failed} 项失败`, report && report.ok === true ? 'success' : 'danger', 4800);
      await this.loadData({ force: true });
      this.setActiveTab('status');
    } catch (error) {
      if (error && error.status === 404) this.toast('硬检查接口尚未就绪（POST /hard-checks）', 'danger', 5200);
      else this.toast((error && error.message) || '运行硬检查失败', 'danger');
    } finally {
      this.busy = '';
      if (button) { button.disabled = false; button.textContent = original || '重跑检查'; }
      if (this.activeTab === 'status') this.renderDataPane();
      this.updateTabBadges();
    }
  }

  async confirmDelivery(button) {
    if (!this.projectId || this.busy) return;
    const checks = this.currentChecks();
    const failed = checks.filter((check) => checkTone(check) === 'bad');
    const revision = this.currentRevision();
    if (!revision || !checks.length || failed.length) {
      this.toast(!revision ? '还没有可交付的 revision' : failed.length ? '仍有硬检查失败项，不能确认交付' : '先运行硬检查', 'warn');
      return;
    }
    const modal = openModal({
      title: '确认交付',
      body: el('div', {},
        el('p', { class: 'e2-modal-hint', text: '确认交付表示你已知情硬检查结果并接受该版本；服务端会写入 release.json（verified）。' }),
        el('ul', { class: 'e2-modal-list' },
          el('li', { text: `revision：${revision}` }),
          el('li', { text: `硬检查：${checks.length} 项通过（0 失败）` }),
        ),
      ),
      actions: [
        { label: '取消', onClick: () => modal.close() },
        {
          label: '确认交付',
          primary: true,
          onClick: async () => {
            try {
              await api.postJson(`/api/projects/${encodeURIComponent(this.projectId)}/deliver-confirm`, { confirmedBy: 'user' });
              modal.close();
              this.toast('已确认交付（verified）', 'success', 5000);
              await this.loadData({ force: true });
              this.setActiveTab('status');
            } catch (error) {
              if (error && error.status === 404) this.toast('交付确认接口尚未就绪（POST /deliver-confirm）', 'danger', 5200);
              else this.toast((error && error.message) || '确认交付失败', 'danger');
            }
          },
        },
      ],
    });
    void button;
  }

  /* ---------------- SSE / 刷新 ---------------- */

  addRecentShot(shot) {
    if (!shot || !shot.path) return;
    if (this.recentShots.some((item) => item.path === shot.path)) return;
    this.recentShots.unshift({
      path: shot.path,
      width: Number(shot.width) || null,
      height: Number(shot.height) || null,
      label: shot.label || `browser_screenshot ${new Date().toLocaleTimeString()}`,
    });
    this.recentShots = this.recentShots.slice(0, 12);
    if (this.activeTab === 'status') this.renderDataPane();
  }

  handleEvent(event) {
    if (!event || typeof event !== 'object') return;
    const type = event.type || event.eventType;
    const payload = event.payload || {};
    const name = payload.name || '';
    const interactionChanged = type === 'requirement_interaction' || type === 'requirements_model' || (type === 'question_answered' && payload.interaction)
      || (type === 'tool_result' && payload.ok === true && ['write_requirements_ir', 'freeze_requirements_ir'].includes(name));
    const eventProjectId = event.projectId || event.project_id || payload.projectId;
    if (eventProjectId && eventProjectId !== this.projectId) return;
    if (interactionChanged && this.requirementInteractionLoad) {
      void this.requirementInteractionLoad();
    }
    if (type === 'tool_result' && name === 'browser_screenshot') {
      const shot = payload.result && typeof payload.result === 'object' ? payload.result : null;
      if (shot) this.addRecentShot(shot);
    }
    const relevant = type === 'preview_published'
      || type === 'run_finished'
      || type === 'delivery_confirmed'
      || type === 'delivery_presented'
      || type === 'hard_checks'
      || type === 'hard_checks_result'
      || type === 'auto_hard_checks'
      || type === 'auto_checks'
      || type === 'auto_verification'
      || (type === 'tool_result' && ['publish_preview', 'browser_screenshot', 'present'].includes(name));
    const specificationChanged = this.activeTab === 'specification' && type === 'tool_result' && payload.ok === true
      && ['write_requirements', 'write_requirements_ir', 'freeze_requirements_ir'].includes(name);
    const draftWrite = type === 'tool_result' && ['write_file', 'write_files', 'edit_file', 'delete_file', 'ingest_reference_assets', 'extract_reference_palette'].includes(name);
    if (draftWrite) this.scheduleDraftPreviewRefresh(450);
    if (!relevant && !specificationChanged) return;
    this.scheduleRefresh(700);
  }

  scheduleRefresh(delay = 700) {
    if (!this.projectId) return;
    if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      if (!this.projectId) return;
      void this.loadData({ force: true });
    }, delay);
  }
}

/** app.js 在 health.engine === 'v2' 时调用；返回面板实例供后续 setProject/handleEvent。 */
export function mountEngine2(options = {}) {
  const panel = new Engine2Panel(options);
  document.addEventListener('aisep:engine2-refresh', () => panel.scheduleRefresh(300));
  return panel;
}

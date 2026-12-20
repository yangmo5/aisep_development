// server/engine2/hard-checks.mjs：AISEP 2.0 v2 硬检查（确定性、真实浏览器）。
//
// 契约：S78 §2.3。返回 schema 'aisep-hard-checks/1'：
// { schema, generatedAt, revision, url, ok, checks, screenshots, metrics, coverage }
// - 7 项基础硬检查（§2.3）+ 8 项加严视觉/可访问性检查：
//   accessible-names / image-alt / heading-structure / contrast / tap-targets /
//   focus-visible / duplicate-ids / no-broken-inline-links（fail 只放明确错误，风格类为 warn）。
// - live 检查 URL 为 <previewBaseUrl>/p/<pid>/live/；revision 检查为 <previewBaseUrl>/p/<pid>/rev_N/。
// - 截图写入 <projectDir>/checks/<label>.png（label=视口宽度，如 1440/1280），报告里是相对 projectDir 的路径。
// - 本模块只返回报告对象，不负责落盘 runtime-verification.json（由调用方决定）。
// - 检查失败不抛异常（返回 ok:false + checks 证据）；参数/环境错误才抛。
//
// 测试注入约定：
// - 传入 browser（实现了 open/setViewport/screenshot/eval/consoleErrors/drainConsole 的对象）时直接使用，
//   不启动真实 Chrome，也不会被本模块关闭；不传则内部用 browser.openBrowser / withBrowser 启动。
// - 页面探测表达式集中导出在 PROBES（每个表达式带 /* aisep-probe:<name> */ 标记），fake browser 可按标记返回结果。

import {observeStep, observationSummary} from '../requirements/space/hci/expectation-evidence.mjs';
import fs from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { withBrowser } from './browser.mjs';
import { computeRequirementAcceptance, readAcceptanceFile } from './requirements.mjs';
import { readModulesFile, verifyEvidenceScope, verifyLockedModules } from './modules.mjs';
import { verifyPlanGate } from './plan.mjs';
import { isReviewSnapshotFile, prototypeReviewHash, verifyPrototypeReview } from './prototype-review.mjs';
import { readScopeFile, verifyChangeScope } from './scope.mjs';
import { normalizeRequirementIR, renderRequirementsMarkdown, requirementIRHash } from './requirement-ir.mjs';
import { projectWorkspaceView, projectionCoverageView } from '../dsl/project/bridge.mjs';
import { DELIVERY_CHECKER_ID, collectRdlDeliveryBinding } from './rdl-delivery-evidence.mjs';
import { createProjectWorkspace } from '../dsl/project/workspace.mjs';
import {
  GENERATED_SERVICE_RELATIVE_PATH,
  RDL_CHECKS_RELATIVE_PATH,
  RDL_CHECKS_SCHEMA,
  RDL_PROJECT_MODE,
  projectModeOf,
  projectReleaseDevelopmentSpecification,
  readDevelopmentInput,
  readGeneratedContract,
  resolveWorkspaceArtifact,
  sha256Hex,
  validateDevelopmentInput,
  verifyGeneratedFiles,
} from './requirements-package-adapter.mjs';
import { getCurrentRequirementsPins, readRequirementsPackageDownload } from '../requirements/package-consumer-service.mjs';
import { consumeRequirementsPackageV4, verifyRequirementsPackageV4 } from '../requirements/package-v4.mjs';
import {readAdoptedSpaceDevelopmentSource} from '../requirements/space/development-handoff.mjs';
import {readCurrentDevelopmentInput} from '../core/project-lifecycle.mjs';

export const HARD_CHECKS_SCHEMA = 'aisep-hard-checks/1';

// 电脑浏览器的常规窗口与笔记本窗口。
export const VIEWPORTS = Object.freeze([
  Object.freeze({ width: 1440, height: 900 }),
  Object.freeze({ width: 1280, height: 800 }),
]);

const REQUIREMENT_ID_RE = /REQ-\d{1,}/g;
const REQUIREMENT_ID_FULL_RE = /^REQ-\d{1,}$/;
const BULLET_LINE_RE = /^\s*[-*]\s+(.*)$/;
const REQ_LINE_ANY_RE = /^\s*(?:[-*]\s+|#{2,6}\s+|\|\s*)(?:\[[ xX]\]\s*)?(REQ-\d{1,})\b/;
const OUT_OF_SCOPE_RE = /\[\s*(?:不做|暂缓)\s*\]|【\s*(?:不做|暂缓)\s*】/;

// 可交互元素选择器（可访问名称 / 点击目标 / 焦点可见性共用同一口径）。
export const INTERACTIVE_SELECTOR = 'button, a, input:not([type="hidden"]), select, textarea, [role="button"], [tabindex]';
export const MIN_TAP_TARGET_PX = 32;
export const INLINE_LINK_PLACEHOLDER_THRESHOLD = 0;
const CONTRAST_SAMPLE_LIMIT = 200;

// ---------- 页面探测表达式（真实浏览器执行；fake browser 按注释标记返回） ----------
// 新增的可访问性/视觉探测用「真实函数 toString 注入」构造，避免模板字符串里正则转义的坑：
// 这些函数只在浏览器里执行，Node 侧仅做源码拼接（不在 Node 调用）。

function __aisepText(node) {
  return String((node && node.textContent) || '').replace(/\s+/g, ' ').trim();
}

function __aisepVisible(el) {
  if (!el || typeof el.getBoundingClientRect !== 'function') return false;
  if (el.hasAttribute && el.hasAttribute('hidden')) return false;
  const style = window.getComputedStyle(el);
  if (!style) return false;
  if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  if (Number(style.opacity) === 0) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function __aisepDescribe(el) {
  const tag = String((el && el.tagName) || '').toLowerCase();
  const id = String((el && el.id) || '');
  const rawClass = el && typeof el.className === 'string' ? el.className : '';
  const firstClass = rawClass.trim().split(/\s+/)[0] || '';
  return tag + (id ? '#' + id : '') + (firstClass ? '.' + firstClass : '');
}

const PAGE_BROWSER_HELPERS = [__aisepText, __aisepVisible, __aisepDescribe];

function pageProbe(name, main) {
  const helperSource = PAGE_BROWSER_HELPERS
    .map((fn) => `const ${fn.name} = ${fn.toString()};`)
    .join('\n');
  return `/* aisep-probe:${name} */ (() => {\n${helperSource}\nreturn (${main.toString()})();\n})()`;
}

// 可访问名称（fail）
const accessibleNamesProbe = () => {
  const elements = Array.from(document.querySelectorAll('button, a, input:not([type="hidden"]), select, textarea, [role="button"], [tabindex]'));
  const nameFor = (el) => {
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const parts = labelledBy.split(/\s+/).map((id) => __aisepText(document.getElementById(id))).filter(Boolean);
      if (parts.length > 0) return parts.join(' ');
    }
    const ariaLabel = String(el.getAttribute('aria-label') || '').trim();
    if (ariaLabel) return ariaLabel;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'INPUT') {
      const type = String(el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'submit' || type === 'button' || type === 'reset') {
        const value = String(el.value || '').trim();
        if (value) return value;
      }
      if (type === 'image') {
        const alt = String(el.getAttribute('alt') || '').trim();
        if (alt) return alt;
      }
    }
    if (el.id) {
      const escaped = window.CSS && window.CSS.escape ? window.CSS.escape(el.id) : String(el.id);
      const label = document.querySelector('label[for="' + escaped + '"]');
      if (label) {
        const text = __aisepText(label);
        if (text) return text;
      }
    }
    const wrappingLabel = el.closest ? el.closest('label') : null;
    if (wrappingLabel) {
      const text = __aisepText(wrappingLabel);
      if (text) return text;
    }
    const placeholder = String(el.getAttribute('placeholder') || '').trim();
    if (placeholder) return placeholder;
    const title = String(el.getAttribute('title') || '').trim();
    if (title) return title;
    const text = __aisepText(el);
    if (text) return text;
    const innerImage = el.querySelector ? el.querySelector('img[alt]') : null;
    if (innerImage) {
      const alt = String(innerImage.getAttribute('alt') || '').trim();
      if (alt) return alt;
    }
    return '';
  };
  const violations = [];
  let checked = 0;
  for (const el of elements) {
    if (!__aisepVisible(el)) continue;
    checked += 1;
    if (!nameFor(el)) violations.push({ element: __aisepDescribe(el), reason: 'missing-accessible-name' });
  }
  return { checked, total: elements.length, violations };
};

// 图片 alt（fail）
const imageAltProbe = () => {
  const images = Array.from(document.querySelectorAll('img'));
  const violations = [];
  let checked = 0;
  for (const img of images) {
    if (!__aisepVisible(img)) continue;
    const role = String(img.getAttribute('role') || '').toLowerCase();
    if (role === 'presentation' || role === 'none') continue;
    checked += 1;
    const alt = img.getAttribute('alt');
    if (alt === null || String(alt).trim() === '') {
      violations.push({
        element: __aisepDescribe(img),
        src: String(img.getAttribute('src') || '').slice(0, 120),
      });
    }
  }
  return { checked, total: images.length, violations };
};

// 标题结构（warn）
const headingsProbe = () => {
  const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6')).filter(__aisepVisible);
  const levels = headings.map((heading) => Number(String(heading.tagName || '').slice(1)));
  const h1Count = levels.filter((level) => level === 1).length;
  const issues = [];
  if (h1Count === 0) issues.push("Missing h1");
  if (h1Count > 1) issues.push("Found " + h1Count + " h1 elements");
  let previous = null;
  for (const level of levels) {
    if (previous !== null && level > previous + 1) issues.push('h' + previous + " skips directly to h" + level);
    previous = level;
  }
  return { count: headings.length, h1Count, levels: levels.slice(0, 40), issues: issues.slice(0, 10) };
};

// id 唯一性（fail）
const duplicateIdsProbe = () => {
  const counts = new Map();
  for (const el of document.querySelectorAll('[id]')) {
    const id = String(el.id || '');
    if (!id) continue;
    const current = counts.get(id);
    if (current) current.count += 1;
    else counts.set(id, { id, count: 1, tag: String(el.tagName || '').toLowerCase() });
  }
  const duplicates = [];
  for (const entry of counts.values()) {
    if (entry.count > 1) duplicates.push(entry);
  }
  return { totalIds: counts.size, duplicateCount: duplicates.length, duplicates: duplicates.slice(0, 10) };
};

// 占位/空链接（warn）
const inlineLinksProbe = () => {
  const links = Array.from(document.querySelectorAll('a[href]')).filter(__aisepVisible);
  const placeholders = [];
  for (const link of links) {
    const href = String(link.getAttribute('href') || '').trim();
    if (href === '#' || /^javascript:/i.test(href)) {
      placeholders.push({ href: href.slice(0, 60), text: __aisepText(link).slice(0, 80) });
    }
  }
  return { totalLinks: links.length, placeholderCount: placeholders.length, placeholders: placeholders.slice(0, 10) };
};

// WCAG AA 对比度粗检（warn）
const contrastProbe = () => {
  const parseColor = (input) => {
    const text = String(input || '').trim();
    if (!text) return null;
    const rgbaMatch = text.match(/^rgba?\(([^)]+)\)$/i);
    if (rgbaMatch) {
      const parts = rgbaMatch[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
        const alpha = parts.length >= 4 && Number.isFinite(parts[3]) ? parts[3] : 1;
        return { r: parts[0], g: parts[1], b: parts[2], a: Math.min(1, Math.max(0, alpha)) };
      }
      return null;
    }
    const hexMatch = text.match(/^#([0-9a-f]{3,8})$/i);
    if (hexMatch) {
      let value = hexMatch[1];
      if (value.length === 3 || value.length === 4) {
        value = value.split('').map((char) => char + char).join('');
      }
      const r = parseInt(value.slice(0, 2), 16);
      const g = parseInt(value.slice(2, 4), 16);
      const b = parseInt(value.slice(4, 6), 16);
      const a = value.length >= 8 ? parseInt(value.slice(6, 8), 16) / 255 : 1;
      if ([r, g, b, a].every(Number.isFinite)) return { r, g, b, a };
    }
    return null;
  };
  const blend = (foreground, background) => ({
    r: foreground.r * foreground.a + background.r * (1 - foreground.a),
    g: foreground.g * foreground.a + background.g * (1 - foreground.a),
    b: foreground.b * foreground.a + background.b * (1 - foreground.a),
    a: 1,
  });
  const channel = (value) => {
    const scaled = value / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : Math.pow((scaled + 0.055) / 1.055, 2.4);
  };
  const luminance = (color) => 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
  const contrastRatio = (first, second) => {
    const firstLuminance = luminance(first);
    const secondLuminance = luminance(second);
    const lighter = Math.max(firstLuminance, secondLuminance);
    const darker = Math.min(firstLuminance, secondLuminance);
    return (lighter + 0.05) / (darker + 0.05);
  };
  // 向上找不透明背景（半透明色先与上层底色混合；有背景图/渐变时标记无法近似）
  const backgroundFor = (el) => {
    let node = el;
    while (node && node.nodeType === 1) {
      const style = window.getComputedStyle(node);
      if (!style) break;
      const backgroundImage = String(style.backgroundImage || 'none');
      const background = parseColor(style.backgroundColor);
      if (background && background.a >= 0.999) {
        return { color: background, hasImage: backgroundImage !== 'none' };
      }
      if (background && background.a > 0.05) {
        const parent = node.parentElement;
        if (!parent) return { color: background, hasImage: false };
        const above = backgroundFor(parent);
        if (above.hasImage) return { color: above.color, hasImage: true };
        return { color: blend(background, above.color), hasImage: false };
      }
      if (backgroundImage !== 'none') {
        const parent = node.parentElement;
        if (!parent) return { color: { r: 255, g: 255, b: 255, a: 1 }, hasImage: true };
        const above = backgroundFor(parent);
        return { color: above.color, hasImage: true };
      }
      node = node.parentElement;
    }
    return { color: { r: 255, g: 255, b: 255, a: 1 }, hasImage: false };
  };
  const candidates = [];
  for (const el of document.querySelectorAll('body *')) {
    const hasDirectText = Array.from(el.childNodes).some(
      (node) => node.nodeType === 3 && String(node.textContent || '').trim().length > 0,
    );
    if (!hasDirectText) continue;
    if (!__aisepVisible(el)) continue;
    candidates.push(el);
    if (candidates.length >= 200) break;
  }
  const failures = [];
  let checked = 0;
  for (const el of candidates) {
    const style = window.getComputedStyle(el);
    const foreground = parseColor(style.color);
    if (!foreground) continue;
    const backgroundInfo = backgroundFor(el);
    if (backgroundInfo.hasImage) continue;
    const background = backgroundInfo.color;
    const blendedForeground = foreground.a >= 0.999 ? foreground : blend(foreground, background);
    const fontSize = parseFloat(style.fontSize || '0') || 0;
    const requiredRatio = fontSize >= 18 ? 3.0 : 4.5;
    const measuredRatio = Math.round(contrastRatio(blendedForeground, background) * 100) / 100;
    checked += 1;
    if (measuredRatio < requiredRatio) {
      failures.push({
        element: __aisepDescribe(el),
        text: __aisepText(el).slice(0, 60),
        fontSize,
        color: String(style.color || ''),
        background: 'rgb(' + Math.round(background.r) + ', ' + Math.round(background.g) + ', ' + Math.round(background.b) + ')',
        ratio: measuredRatio,
        required: requiredRatio,
      });
    }
  }
  return { sampled: candidates.length, checked, failureCount: failures.length, failures: failures.slice(0, 10) };
};

// 1280px 断点点击目标尺寸（warn）
const tapTargetsProbe = () => {
  const elements = Array.from(document.querySelectorAll('button, a, input:not([type="hidden"]), select, textarea, [role="button"], [tabindex]'));
  const visible = elements.filter(__aisepVisible);
  const tooSmall = [];
  for (const el of visible) {
    const rect = el.getBoundingClientRect();
    const width = Math.round(rect.width * 10) / 10;
    const height = Math.round(rect.height * 10) / 10;
    if (width >= 32 && height >= 32) continue;
    tooSmall.push({ element: __aisepDescribe(el), width, height, text: __aisepText(el).slice(0, 40) });
  }
  return { checked: visible.length, minSize: 32, tooSmallCount: tooSmall.length, tooSmall: tooSmall.slice(0, 10) };
};

// 焦点可见性（warn）：focus 前后 computed style 变化 + 样式表扫描
const focusStylesProbe = () => {
  const interactive = Array.from(document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [tabindex]'))
    .filter(__aisepVisible);
  const snapshot = (el) => {
    const style = window.getComputedStyle(el);
    return {
      outlineStyle: String(style.outlineStyle || ''),
      outlineWidth: String(style.outlineWidth || ''),
      outlineColor: String(style.outlineColor || ''),
      boxShadow: String(style.boxShadow || ''),
      backgroundColor: String(style.backgroundColor || ''),
      borderTopColor: String(style.borderTopColor || ''),
      borderBottomColor: String(style.borderBottomColor || ''),
      textDecorationLine: String(style.textDecorationLine || ''),
      transform: String(style.transform || ''),
    };
  };
  const sample = interactive.slice(0, 8);
  const samples = [];
  let changedCount = 0;
  for (const el of sample) {
    try {
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    } catch (error) { /* 忽略 */ }
    const before = snapshot(el);
    try {
      el.focus({ preventScroll: true });
    } catch (error) {
      try { el.focus(); } catch (innerError) { /* 忽略 */ }
    }
    const after = snapshot(el);
    const changedKeys = Object.keys(before).filter((key) => before[key] !== after[key]);
    if (changedKeys.length > 0) changedCount += 1;
    let matchesFocusVisible = false;
    try { matchesFocusVisible = el.matches(':focus-visible'); } catch (error) { /* 忽略 */ }
    samples.push({
      element: __aisepDescribe(el),
      changed: changedKeys.length > 0,
      changedKeys,
      matchesFocusVisible,
      outlineBefore: before.outlineStyle + ' ' + before.outlineWidth,
      outlineAfter: after.outlineStyle + ' ' + after.outlineWidth,
      boxShadowAfter: after.boxShadow,
    });
    try { el.blur(); } catch (error) { /* 忽略 */ }
  }
  let outlineDisabledRules = 0;
  let focusReplacementRules = 0;
  const focusSelectors = [];
  const registerReplacement = (selector) => {
    focusReplacementRules += 1;
    if (focusSelectors.length < 5) focusSelectors.push(String(selector || '').slice(0, 100));
  };
  const walkRules = (rules) => {
    for (const rule of Array.from(rules || [])) {
      if (!rule) continue;
      if (rule.selectorText && rule.style) {
        const selector = String(rule.selectorText || '');
        const outlineValue = String(rule.style.getPropertyValue('outline') || '').trim().toLowerCase();
        const outlineStyleValue = String(rule.style.getPropertyValue('outline-style') || '').trim().toLowerCase();
        const outlineWidthValue = String(rule.style.getPropertyValue('outline-width') || '').trim().toLowerCase();
        const setsOutline = Boolean(outlineValue || outlineStyleValue || outlineWidthValue);
        const outlineNone = outlineStyleValue === 'none'
          || outlineWidthValue === '0'
          || outlineWidthValue === '0px'
          || /(^|\s)none(\s|$)/.test(outlineValue)
          || /(^|\s)0(px)?(\s|$)/.test(outlineValue);
        if (setsOutline && outlineNone) outlineDisabledRules += 1;
        if (/:focus(-visible|-within)?/.test(selector)) {
          if (setsOutline && !outlineNone) registerReplacement(selector);
          const replacementProperties = ['box-shadow', 'background-color', 'border-color', 'border-top-color', 'border-bottom-color', 'transform', 'filter', 'text-decoration'];
          const hasReplacement = replacementProperties.some(
            (property) => String(rule.style.getPropertyValue(property) || '').trim(),
          );
          if (hasReplacement) registerReplacement(selector);
        }
      }
      if (rule.cssRules) {
        try { walkRules(rule.cssRules); } catch (error) { /* 忽略嵌套规则异常 */ }
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try { walkRules(sheet.cssRules); } catch (error) { /* 跨域样式表跳过 */ }
  }
  return {
    interactiveCount: interactive.length,
    sampled: sample.length,
    changedCount,
    samples,
    outlineDisabledRules,
    focusReplacementRules,
    focusSelectors,
  };
};

function probeObject(probe) {
  return probe && probe.ok && probe.value && typeof probe.value === 'object' ? probe.value : null;
}


export const PROBES = Object.freeze({
  settle: `/* aisep-probe:settle */ (async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return true;
  })()`,
  page: `/* aisep-probe:page */ (() => {
    const body = document.body;
    const text = String((body && (body.innerText || body.textContent)) || '');
    return {
      readyState: document.readyState,
      title: document.title || '',
      bodyTextLength: text.trim().length,
      contentHeight: document.documentElement ? document.documentElement.scrollHeight : 0,
    };
  })()`,
  overflow: `/* aisep-probe:overflow */ (() => {
    const innerWidth = window.innerWidth;
    const documentWidth = document.documentElement ? document.documentElement.scrollWidth : 0;
    const bodyWidth = document.body ? document.body.scrollWidth : 0;
    const scrollWidth = Math.max(documentWidth, bodyWidth);
    const offenders = [];
    for (const el of document.querySelectorAll('body *')) {
      const rect = el.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) continue;
      if (rect.right <= innerWidth + 1) continue;
      offenders.push({
        tag: String(el.tagName || '').toLowerCase(),
        id: String(el.id || ''),
        className: String(el.className || '').slice(0, 80),
        right: Math.round(rect.right),
        width: Math.round(rect.width),
      });
      if (offenders.length >= 5) break;
    }
    return { innerWidth, scrollWidth, overflow: scrollWidth > innerWidth + 1, offenders };
  })()`,
  tinyText: `/* aisep-probe:tinyText */ (() => {
    let count = 0;
    let smallCount = 0;
    const samples = [];
    const smallSamples = [];
    for (const el of document.querySelectorAll('body *')) {
      const hasDirectText = Array.from(el.childNodes).some(
        (node) => node.nodeType === 3 && String(node.textContent || '').trim().length > 0,
      );
      if (!hasDirectText) continue;
      const style = window.getComputedStyle(el);
      if (!style || style.display === 'none' || style.visibility === 'hidden') continue;
      if (Number(style.opacity) === 0) continue;
      const rect = el.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) continue;
      const fontSize = parseFloat(style.fontSize || '0');
      if (!(fontSize > 0)) continue;
      const sample = {
        tag: String(el.tagName || '').toLowerCase(),
        text: String(el.textContent || '').trim().slice(0, 60),
        fontSize: Math.round(fontSize * 100) / 100,
      };
      if (fontSize < 10) {
        count += 1;
        if (samples.length < 5) samples.push(sample);
      } else if (fontSize < 12) {
        smallCount += 1;
        if (smallSamples.length < 5) smallSamples.push(sample);
      }
    }
    return { count, samples, smallCount, smallSamples };
  })()`,
  resources: `/* aisep-probe:resources */ (() => {
    const entries = performance.getEntriesByType('resource')
      .map((entry) => String(entry.name || ''))
      .filter(Boolean);
    const attributes = [];
    for (const el of document.querySelectorAll('[src], [href]')) {
      for (const attr of ['src', 'href']) {
        const value = el.getAttribute(attr);
        if (value) attributes.push({ tag: String(el.tagName || '').toLowerCase(), attr, value: String(value) });
      }
    }
    return { entries, attributes, origin: String(location.origin || ''), href: String(location.href || '') };
  })()`,
  accessibleNames: pageProbe('accessibleNames', accessibleNamesProbe),
  imageAlt: pageProbe('imageAlt', imageAltProbe),
  headings: pageProbe('headings', headingsProbe),
  contrast: pageProbe('contrast', contrastProbe),
  tapTargets: pageProbe('tapTargets', tapTargetsProbe),
  focusStyles: pageProbe('focusStyles', focusStylesProbe),
  duplicateIds: pageProbe('duplicateIds', duplicateIdsProbe),
  inlineLinks: pageProbe('inlineLinks', inlineLinksProbe),
});

// ---------- 纯函数：资源 / 需求覆盖 ----------

/**
 * 判断一个资源 URL 是否允许（用于 no-external-resources）。
 * 允许：相对路径、data/blob/about/mailto/tel/javascript、同源且路径以 /p/ 开头的 http(s) URL；
 *       同源 /favicon.ico（Chrome 自动请求，不是页面作者引入的外部资源）。
 * 不允许：异源 http(s)、同源但不在 /p/ 下的 http(s)（离线单文件约束）。
 */
export function isAllowedResourceUrl(value, pageUrl) {
  const raw = String(value || '').trim();
  if (!raw) return true;
  if (/^(?:data|blob|about|mailto|tel|javascript):/i.test(raw)) return true;
  if (raw.startsWith('#')) return true;
  let resolved;
  try {
    resolved = pageUrl ? new URL(raw, pageUrl) : new URL(raw);
  } catch {
    return true; // 无法解析的相对引用（如模板占位）不算外部资源
  }
  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return true;
  let page;
  try {
    page = new URL(pageUrl);
  } catch {
    return false; // 没有页面 URL 时无法证明同源，按外部处理（严格）
  }
  if (resolved.origin !== page.origin) return false;
  // Chrome 会为每个页面自动请求同源 /favicon.ico；它出现在 resource timing 里但不是页面作者引入的资源。
  if (resolved.pathname === '/favicon.ico') return true;
  return resolved.pathname.startsWith('/p/');
}

const HTML_ATTR_RE = /<[a-zA-Z][^>]*?\b(?:src|href)\s*=\s*(["'])([^"']*)\1[^>]*>/g;

/** 从 HTML 源码里找外部 src/href（先去掉 HTML 注释）。返回 [{source:'html', value}] */
export function findExternalHtmlResources(html, pageUrl) {
  const text = String(html || '').replace(/<!--[\s\S]*?-->/g, '');
  const external = [];
  const seen = new Set();
  let match;
  HTML_ATTR_RE.lastIndex = 0;
  while ((match = HTML_ATTR_RE.exec(text)) !== null) {
    const value = String(match[2] || '').trim();
    if (!value || seen.has(value)) continue;
    if (isAllowedResourceUrl(value, pageUrl)) continue;
    seen.add(value);
    external.push({ source: 'html', value });
    if (external.length >= 20) break;
  }
  return external;
}

/** 解析 requirements.md 中 active 的需求 ID（`- REQ-xxx`，排除 [不做]/[暂缓]）。 */
export function parseRequirementsMarkdown(markdown) {
  const ids = [];
  const text = String(markdown || '').replace(/\r\n?/g, '\n');
  for (const line of text.split('\n')) {
    const marker = REQ_LINE_ANY_RE.exec(line);
    if (!marker) continue;
    if (OUT_OF_SCOPE_RE.test(line)) continue;
    ids.push(marker[1]);
  }
  return ids;
}

/** 解析 requirements-ir.json 中 status=active（缺省视为 active）的需求 ID。 */
export function parseIrActiveRequirements(ir) {
  const ids = [];
  const requirements = ir && Array.isArray(ir.requirements) ? ir.requirements : [];
  for (const requirement of requirements) {
    if (!requirement || typeof requirement !== 'object') continue;
    const status = typeof requirement.status === 'string' && requirement.status.trim()
      ? requirement.status.trim()
      : 'active';
    if (status !== 'active') continue;
    const id = typeof requirement.id === 'string' ? requirement.id.trim() : '';
    if (REQUIREMENT_ID_FULL_RE.test(id)) ids.push(id);
  }
  return ids;
}

/** 解析 index.html 里的 data-req="REQ-xxx"（允许空格/逗号分隔多个）。 */
export function parseTaggedRequirements(html) {
  const ids = [];
  const text = String(html || '');
  const attrRe = /data-req\s*=\s*(["'])([^"']*)\1/g;
  let match;
  while ((match = attrRe.exec(text)) !== null) {
    const tokens = String(match[2] || '').split(/[\s,;]+/);
    for (const token of tokens) {
      if (REQUIREMENT_ID_FULL_RE.test(token)) ids.push(token);
    }
  }
  return ids;
}

function uniqueSorted(values) {
  return [...new Set(values)].sort((a, b) => String(a).localeCompare(String(b)));
}

/**
 * 计算需求覆盖：required = requirements.md 的 `- REQ-xxx`（非不做/暂缓）∪ IR active REQ；
 * tagged = index.html 的 data-req；missing = required - tagged；coverageRate ∈ [0,1]。
 */
export function computeCoverage({ requirementsMarkdown = '', indexHtml = '', ir = null } = {}) {
  const required = uniqueSorted([
    ...parseRequirementsMarkdown(requirementsMarkdown),
    ...parseIrActiveRequirements(ir),
  ]);
  const tagged = uniqueSorted(parseTaggedRequirements(indexHtml));
  const taggedSet = new Set(tagged);
  const missing = required.filter((id) => !taggedSet.has(id));
  const coverageRate = required.length === 0
    ? 1
    : Math.round(((required.length - missing.length) / required.length) * 100) / 100;
  return { required, tagged, missing, coverageRate };
}

// ---------- 小工具 ----------

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorMessage(error) {
  if (!error) return "Unknown error";
  if (typeof error === 'string') return error;
  return String((error && error.message) || error);
}

function textOf(value) {
  if (typeof value === 'string') return value;
  if (Buffer.isBuffer(value)) return value.toString('utf8');
  return null;
}

function readTextIfExists(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  }
}

function readJsonIfExists(filePath) {
  const text = readTextIfExists(filePath);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function fileSize(filePath) {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

function relativeToProjectDir(projectDir, filePath) {
  const relative = path.relative(projectDir, filePath).split(path.sep).join('/');
  return relative.startsWith('..') ? filePath.split(path.sep).join('/') : relative;
}

// ---------- DSL 投影候选（domain-candidate 硬检查） ----------

const CANDIDATE_REVISION_RE = /^candidate-[a-f0-9-]{36}$/;
export const normalizeEvidenceArtifactRef = value => String(value).replaceAll('\\', '/');

function dslSha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function candidateStoreDir(projectDir) {
  return path.join(projectDir, 'dsl', 'candidates');
}

/** Reads one preserved candidate record; corrupt bytes are reported, never trusted. */
function readProjectionCandidate(projectDir, revision) {
  const dir = path.join(candidateStoreDir(projectDir), revision);
  const record = readJsonIfExists(path.join(dir, 'record.json'));
  const rawText = readTextIfExists(path.join(dir, 'raw.json'));
  if (!record || rawText === null) return null;
  const rawHash = dslSha256(Buffer.from(rawText, 'utf8'));
  if (typeof record.rawHash !== 'string' || record.rawHash !== rawHash) return {corrupt: true, revision};
  return {revision, record, rawText, rawHash};
}

function listCandidateRevisions(projectDir) {
  try {
    return fs.readdirSync(candidateStoreDir(projectDir), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && CANDIDATE_REVISION_RE.test(entry.name))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * Finds the candidate carrying requirement-projection provenance. Prefers latest.json,
 * then falls back to a stale-provenance candidate so the caller can report a precise error.
 */
function findProjectedCandidate(projectDir, frozenHash) {
  const revisions = listCandidateRevisions(projectDir);
  if (!revisions.length) return null;
  const latest = readJsonIfExists(path.join(candidateStoreDir(projectDir), 'latest.json'));
  const ordered = [];
  if (latest && typeof latest.revision === 'string') ordered.push(latest.revision);
  for (const revision of revisions) if (!ordered.includes(revision)) ordered.push(revision);
  let fallback = null;
  for (const revision of ordered) {
    const loaded = readProjectionCandidate(projectDir, revision);
    if (!loaded) continue;
    if (loaded.corrupt) return { corrupt: true, revision };
    const provenance = loaded.record.provenance;
    if (!provenance || typeof provenance !== 'object' || typeof provenance.requirementIrHash !== 'string') continue;
    const entry = { revision, record: loaded.record, rawHash: loaded.rawHash, rawText: loaded.rawText, provenance };
    if (provenance.requirementIrHash === frozenHash) return entry;
    if (!fallback) fallback = entry;
  }
  return fallback;
}

/**
 * domain-candidate 硬检查（确定性、只读）：dslRequired=true 时要求冻结 IR、与当前 frozenHash
 * 一致的投影候选；已初始化 workspace 还要求 current ready compilation 与覆盖全部 active REQ
 * 的显式 coverage。gap/missing 不静默丢弃但也不计 pass；dslRequired=false 时只返回 info。
 */
export function checkDomainCandidate({ projectDir, projectMeta = null } = {}) {
  const result = (level, message, evidence = '', suggestion = '') => ({
    id: 'domain-candidate',
    level,
    message: String(message),
    evidence: toEvidence(evidence),
    suggestion: String(suggestion || ''),
  });
  if (!projectDir) return result('info', "No project directory supplied; skipped DSL candidate checks.");
  const meta = projectMeta || readJsonIfExists(path.join(projectDir, 'project.json'));
  if (!meta || meta.dslRequired !== true) {
    return result('info', "DSL projection is disabled (project.dslRequired=false); existing delivery behavior is unchanged.", `dslRequired=${Boolean(meta && meta.dslRequired)}`);
  }
  const ir = readJsonIfExists(path.join(projectDir, 'requirements-ir.json'));
  if (!ir) {
    return result('fail', "DSL projection is enabled, but requirements-ir.json is missing.", 'dslRequired=true', "Call write_requirements_ir to write the IR, then freeze_requirements_ir to trigger deterministic projection.");
  }
  const frozenHash = typeof ir.frozenHash === 'string' ? ir.frozenHash : '';
  if (!/^[a-f0-9]{64}$/.test(frozenHash)) {
    return result('fail', "DSL projection is enabled, but the requirements IR is not frozen (frozenHash is missing).", `dslRequired=true; frozenHash=${frozenHash || "missing"}`, "Call freeze_requirements_ir to freeze and project the IR.");
  }
  const activeReqs = (Array.isArray(ir.requirements) ? ir.requirements : [])
    .filter((item) => item && item.status !== 'obsolete')
    .map((item) => String(item.id));
  const candidate = findProjectedCandidate(projectDir, frozenHash);
  if (!candidate) {
    return result('fail', "DSL projection is enabled, but no projection candidate exists (DSL_CANDIDATE_MISSING).", `frozenHash=${frozenHash.slice(0, 16)}…; candidateStore=empty`, "Call project_requirement_domain (or let freeze_requirements_ir project automatically) to save a shadow candidate.");
  }
  if (candidate.corrupt) {
    return result('fail', "The original projection candidate does not match record.rawHash (DSL_CANDIDATE_CORRUPT).", `candidate=${candidate.revision}`, "Project a new candidate; do not edit raw.json manually.");
  }
  if (candidate.provenance.requirementIrHash !== frozenHash) {
    return result('fail', "The projection candidate provenance is not the current frozen IR (DSL_CANDIDATE_PROVENANCE_STALE).", `candidate=${candidate.revision}; pinned=${String(candidate.provenance.requirementIrHash || '').slice(0, 16)}…; current=${frozenHash.slice(0, 16)}…`, "The requirements IR has changed: project again with project_requirement_domain before review/adopt/compile.");
  }
  let projectedCandidate = null;
  try { projectedCandidate = JSON.parse(candidate.rawText); } catch { return result('fail', "The projection candidate JSON cannot be parsed (DSL_CANDIDATE_INVALID).", `candidate=${candidate.revision}`, "Project again to generate a valid candidate."); }
  const commitment = projectedCandidate.domain?.annotations?.projection?.commitment;
  let view = null;
  let fullWorkspace = null;
  try { view = projectWorkspaceView(projectDir); fullWorkspace = createProjectWorkspace({projectDir}).view(); } catch { view = null; }
  if (!view || !view.initialized) {
    if (commitment) return result('fail', "The committed DSL slice lacks a valid workspace or adoption state (DSL_COMMITMENT_WORKSPACE_INVALID).", `candidate=${candidate.revision}`, "Restore verifiable workspace, adoption, and compilation records.");
    return result('warn', `Projection candidate ${candidate.revision} is saved, awaiting initProjection → review → adopt → compile.`, `frozenHash=${frozenHash.slice(0, 16)}…; activeReq=${activeReqs.length}`, "Execution requires adoption first; run init-projection → review → adopt-fixture → compile in the workbench.");
  }
  const current = (Array.isArray(view.compilations) ? view.compilations : []).find((item) => item.id === view.currentCompilationId);
  if (!current) {
    return result('fail', "The DSL workspace is initialized, but no current compilation exists (DSL_COMPILATION_MISSING).", `workspaceRevision=${view.revision}`, "review → adopt-fixture → compile.");
  }
  if (current.current !== true || current.readiness !== 'ready') {
    return result('fail', `The current DSL compilation is not ready (DSL_COMPILATION_NOT_READY: readiness=${current.readiness}, current=${current.current}).`, `compilation=${current.id}; candidate=${current.candidateRevision}`, "Fix compilation diagnostics, then compile again; a clean review cannot override compilation errors.");
  }
  const coverageView = projectionCoverageView(projectDir);
  if (!coverageView.available) {
    return result('fail', "DSL compilation is ready, but the requirement coverage artifact is missing (DSL_COVERAGE_MISSING).", `candidate=${current.candidateRevision}`, "Compile again in the projection workspace (success writes dsl/coverage/<candidateRevision>.json and the latest pointer).");
  }
  const rows = Array.isArray(coverageView.report?.reqs) ? coverageView.report.reqs : Array.isArray(coverageView.report?.rows) ? coverageView.report.rows : null;
  if (!rows) return result('fail', "The DSL coverage artifact has an invalid format (DSL_COVERAGE_INVALID).", `path=dsl/coverage/${current.candidateRevision}.json`, "Compile again to generate the standard coverage artifact.");
  if (rows.length !== activeReqs.length) {
    return result('fail', `DSL coverage row count ${rows.length} differs from active REQ count ${activeReqs.length} (DSL_COVERAGE_MISMATCH).`, `active=${activeReqs.join(',') || "none"}`, "Project/compile again and ensure every active REQ has an explicit coverage row.");
  }
  if (!rows.every((row) => Array.isArray(row.gaps))) {
    return result('fail', "DSL coverage rows lack an explicit gaps field (DSL_COVERAGE_GAPS_MISSING); silent omission cannot be ruled out.", '', "Compile again to generate the standard coverage artifact.");
  }
  if (commitment && (current.candidateRevision !== candidate.revision || coverageView.candidateRevision !== candidate.revision)) {
    return result('fail', "The committed DSL slice has inconsistent candidate, compilation, and coverage versions (DSL_COMMITMENT_STALE).", `candidate=${candidate.revision}; compilation=${current.candidateRevision}; coverage=${coverageView.candidateRevision}`, "Compile the currently adopted candidate again.");
  }
  const missingRows = rows.filter((row) => row.state === 'missing').length;
  if (missingRows > 0 && !commitment) {
    return result('warn', `DSL coverage contains ${missingRows} REQs without candidate-node mappings (explicit missing entries, with no silent omission).`, `total=${rows.length}; missing=${missingRows}`, "Add projection mappings or explicit out-of-scope decisions for these REQs; missing entries do not count as passes.");
  }
  if (commitment) {
    const requirementIds = Array.isArray(commitment.requirementIds) ? commitment.requirementIds : [];
    const requiredSpecIds = Array.isArray(commitment.requiredSpecIds) ? commitment.requiredSpecIds : [];
    const requiredLayers = Array.isArray(commitment.requiredLayers) ? commitment.requiredLayers : [];
    const mountedRuleIds = new Set((projectedCandidate.domain?.symbols ?? []).filter(item => item.kind === 'command').flatMap(item => item.ruleIds ?? []));
    const requiredRules = (projectedCandidate.domain?.annotations?.projection?.assembly?.guardMounts ?? []).map(item => item.ruleId).filter(Boolean);
    if (!requirementIds.length || !requiredSpecIds.length || requiredLayers.length === 0 || !requiredRules.length || requiredRules.some(id => !mountedRuleIds.has(id))) {
      return result('fail', "The committed DSL slice has invalid rule assembly or required acceptance scope (DSL_COMMITMENT_INVALID).", `candidate=${candidate.revision}`, "Reassemble and compile the committed slice.");
    }
    const unresolvedRows = rows.filter(row => requirementIds.includes(row.reqId) && (row.gaps?.length || row.state === 'missing'));
    if (unresolvedRows.length || requirementIds.some(id => !rows.some(row => row.reqId === id))) {
      return result('fail', `The committed DSL slice still has unresolved requirement gaps (DSL_COMMITMENT_GAPS): ${unresolvedRows.map(row => row.reqId).join(', ')}.`, `candidate=${current.candidateRevision}; gaps=${unresolvedRows.reduce((n, row) => n + row.gaps.length, 0)}`, "Complete the semantic mappings and acceptance checks, then compile again.");
    }
    const specs = projectedCandidate.acceptance?.specs ?? [];
    if (requiredSpecIds.some(id => !specs.some(spec => spec.id === id && spec.automation === 'automatic' && requiredLayers.includes(spec.layer))) || requiredLayers.some(layer => !requiredSpecIds.some(id => specs.some(spec => spec.id === id && spec.layer === layer)))) {
      return result('fail', "The committed DSL slice lacks required automated acceptance specifications (DSL_COMMITMENT_SPECS_MISSING).", `required=${requiredSpecIds.join(',')}`, "Restore every required spec and compile again.");
    }
    const run = [...(view.runs ?? [])].reverse().find(item => item.candidateRevision === current.candidateRevision && item.compilationId === current.id && item.execution === 'completed' && item.current === true && item.artifactIntegrity === 'current' && item.implementationIntegrity === 'current' && (item.evidenceIntegrity ?? []).every(evidence => evidence.integrity === 'current'));
    if (!run?.artifactRef) return result('fail', "The committed DSL slice lacks run evidence for the current candidate (DSL_COMMITMENT_EVIDENCE_MISSING).", `candidate=${current.candidateRevision}; compilation=${current.id}`, "Run the currently adopted candidate and save the original acceptance evidence.");
    try {
      const receiptPath = path.resolve(projectDir, run.artifactRef);
      if (!receiptPath.startsWith(path.resolve(projectDir) + path.sep)) throw new Error('run artifact outside project');
      const receipt = readJsonIfExists(receiptPath);
      const processPath = receipt?.processReportRef ? path.resolve(projectDir, receipt.processReportRef) : null;
      if (!receipt || !processPath?.startsWith(path.resolve(projectDir) + path.sep)) throw new Error('run receipt is invalid');
      const receiptBytes = fs.readFileSync(receiptPath);
      if (dslSha256(receiptBytes) !== run.artifactHash || dslSha256(receiptBytes) !== dslSha256(Buffer.from(JSON.stringify(receipt, null, 2) + '\n'))) throw new Error('run receipt hash differs');
      const manifest = new Map((receipt.evidenceManifest ?? []).map(item => [normalizeEvidenceArtifactRef(item.artifactRef), item.contentHash]));
      const relativeProcess = path.relative(projectDir, processPath).split(path.sep).join('/');
      if (!manifest.has(relativeProcess) || dslSha256(fs.readFileSync(processPath)) !== manifest.get(relativeProcess) || dslSha256(fs.readFileSync(processPath)) !== receipt.processReportHash) throw new Error('process report is not pinned by current evidence manifest');
      const process = readJsonIfExists(processPath);
      const verified = process?.tasks?.find(task => task.taskId === 'task.quotation.execute-verify')?.outputArtifacts?.find(output => output.id === 'verified')?.content;
      const reportPath = verified?.candidateReportPath ? path.resolve(verified.candidateReportPath) : null;
      if (!reportPath?.startsWith(path.resolve(projectDir) + path.sep)) throw new Error('candidate report is outside project');
      const reportRelative = path.relative(projectDir, reportPath).split(path.sep).join('/');
      if (!manifest.has(reportRelative) || dslSha256(fs.readFileSync(reportPath)) !== manifest.get(reportRelative) || dslSha256(fs.readFileSync(reportPath)) !== verified.candidateReportHash) throw new Error('candidate report is not pinned by current evidence manifest');
      const candidateReport = readJsonIfExists(reportPath);
      const evidenceBySpec = new Map((candidateReport?.evidence ?? []).map(item => [item.specRef?.id, item]));
      const compiled = fullWorkspace?.compilations?.find(item => item.id === current.id);
      const contractRules = new Set((compiled?.commandContracts ?? []).flatMap(contract => contract.guardRuleIds ?? []));
      const missingMounted = requiredRules.filter(id => !contractRules.has(id));
      const incomplete = requiredSpecIds.filter(id => {
        const evidence = evidenceBySpec.get(id);
        const rawRef = evidence?.observationRef?.rawRef;
        const rawPath = rawRef?.path ? path.resolve(path.dirname(reportPath), rawRef.path) : null;
        const rawRelative = rawPath && rawPath.startsWith(path.resolve(projectDir) + path.sep) ? path.relative(projectDir, rawPath).split(path.sep).join('/') : null;
        const spec = specs.find(spec => spec.id === id);
        return !evidence || evidence.execution !== 'completed' || evidence.outcome !== 'passed' || evidence.freshness !== 'current' || evidence.specRef?.expectedHash !== spec?.oracle?.expectedHash || evidence.observationRef?.stepId !== spec?.stepId || (spec?.actorId && evidence.observationRef?.actorId !== spec.actorId) || evidence.versionSet?.candidateHash !== current.candidateHash || evidence.versionSet?.contextHash !== current.contextHash || !rawRelative || !manifest.has(rawRelative) || dslSha256(fs.readFileSync(rawPath)) !== manifest.get(rawRelative) || dslSha256(fs.readFileSync(rawPath)) !== rawRef.contentHash;
      });
      if (candidateReport?.candidateRevision !== current.candidateRevision || candidateReport?.compilationId !== current.id || incomplete.length || missingMounted.length) throw new Error(`required evidence incomplete: specs=${incomplete.join(',')}; mountedRules=${missingMounted.join(',')}`);
    } catch (error) {
      return result('fail', "The committed DSL slice has missing, stale, or failing acceptance evidence (DSL_COMMITMENT_EVIDENCE_INCOMPLETE).", String(error.message || error), "Run the current candidate again and produce current, passed evidence for every required spec.");
    }
  }
  const gapRows = rows.filter((row) => Array.isArray(row.gaps) && row.gaps.length > 0).length;
  if (commitment) return result('info', `The committed DSL slice's rules, acceptance checks, and current evidence are verified (${commitment.requirementIds.length} requirements, ${commitment.requiredSpecIds.length} required specs).`, `candidate=${current.candidateRevision}; compilation=${current.id}; run=current`);
  return result('info', `The DSL candidate is projected and compiled ready: ${rows.length} REQs have explicit coverage (${gapRows} contain uncompiled gaps; nonblocking).`, `candidate=${current.candidateRevision}; frozenHash=${frozenHash.slice(0, 16)}…; compilation=${current.id}; gaps=${coverageView.summary?.gaps ?? '?'}`);
}

function toEvidence(value, limit = 1500) {
  if (value === null || value === undefined) return '';
  let text;
  if (typeof value === 'string') text = value;
  else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function normalizeConsoleErrors(errors) {
  const list = Array.isArray(errors) ? errors : [];
  const normalized = [];
  for (const item of list) {
    if (typeof item === 'string') {
      if (item.trim()) normalized.push({ type: 'console-error', text: item.trim().slice(0, 800), url: '', lineNumber: null });
      continue;
    }
    if (!item || typeof item !== 'object') {
      const text = String(item || '').trim();
      if (text) normalized.push({ type: 'console-error', text: text.slice(0, 800), url: '', lineNumber: null });
      continue;
    }
    const text = String(item.text || item.message || '').trim();
    if (!text) continue;
    normalized.push({
      type: String(item.type || 'console-error'),
      text: text.slice(0, 800),
      url: String(item.url || ''),
      lineNumber: Number.isFinite(Number(item.lineNumber)) ? Number(item.lineNumber) : null,
    });
  }
  return normalized;
}

function buildPreviewUrl(previewBaseUrl, pid, revision) {
  const base = String(previewBaseUrl || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error("previewBaseUrl is missing");
  if (!/^https?:\/\//i.test(base)) throw new Error(`previewBaseUrl requires an http(s):// prefix: ${base}`);
  const safePid = encodeURIComponent(String(pid));
  if (revision !== null && revision !== undefined) {
    const safeRevision = String(revision).trim();
    if (!/^[A-Za-z0-9_-]+$/.test(safeRevision)) throw new Error(`Invalid revision: ${revision}`);
    return `${base}/p/${safePid}/${safeRevision}/`;
  }
  return `${base}/p/${safePid}/live/`;
}

/** 构造读取 workspace / revision 文本的读取器（优先用注入的 workspace 服务，否则直接读文件）。 */
function makeSourceReader({ store, workspace, pid, revision }) {
  const projectDir = store.projectDir(pid);
  return function readSource(relPath) {
    const segments = String(relPath || '').split('/').filter(Boolean);
    if (revision) {
      if (workspace && typeof workspace.readRevisionFile === 'function') {
        try {
          const text = textOf(workspace.readRevisionFile(pid, revision, relPath));
          if (typeof text === 'string') return text;
        } catch {
          /* 回退直接读文件 */
        }
      }
      const revisionText = readTextIfExists(path.join(projectDir, 'revisions', revision, ...segments));
      if (revisionText !== null) return revisionText;
      // revision 快照里没有该文件时回退 live（requirements.md 通常随 workspace 全量快照）。
    }
    if (workspace && typeof workspace.readFile === 'function') {
      try {
        const text = textOf(workspace.readFile(pid, relPath));
        if (typeof text === 'string') return text;
      } catch {
        /* 回退直接读文件 */
      }
    }
    const candidates = [path.join(projectDir, 'workspace', ...segments)];
    if (relPath === 'requirements.md') candidates.push(path.join(projectDir, 'requirements.md'));
    for (const candidate of candidates) {
      const text = readTextIfExists(candidate);
      if (text !== null) return text;
    }
    return null;
  };
}

async function evalProbe(session, expression) {
  try {
    return { ok: true, value: await session.eval(expression) };
  } catch (error) {
    return { ok: false, error };
  }
}

// ---------- 主入口 ----------

/**
 * 跑 7 项硬检查并返回报告（不写报告文件；截图会落盘）。
 *
 * @param {object} input
 * @param {object} input.store Store（用 projectDir 定位 checks 目录 / requirements-ir.json）
 * @param {object|null} [input.workspace] WorkspaceService（可选；缺省直接读 <projectDir>/workspace）
 * @param {string} input.pid 项目 id
 * @param {string|null} [input.revision] null=检查 live workspace；否则检查 /p/<pid>/<revision>/
 * @param {string} input.previewBaseUrl 例如 http://127.0.0.1:5185
 * @param {object} [input.browserOptions] 传给 withBrowser() 的选项（chromePath/port/userDataDir/timeoutMs）
 * @param {string|null} [input.checksDir] 截图目录（默认 <projectDir>/checks）
 * @param {object|null} [input.browser] 注入 fake/持久 BrowserSession（传入时不启动 Chrome、也不关闭它）
 * @returns {Promise<object>} schema 'aisep-hard-checks/1'
 */
// ---------------------------------------------------------------------------
// T14：RDL 生成物合同硬检查（只在显式 rdl 项目模式出现；legacy 项目完全不执行）
//
// 目的：验证“模型/生成器真的实现了当前已验证规格包”，而不是只交 PLAN、只打 data-req 标签
// 或再跑一遍 DSL 模拟器：
//   1. 开发输入必须来自当前可信 pins 的已验证包（旧包/旧输入 → fail，旧生成物/旧证据失效）。
//   2. 生成物合同必须逐绑定声明真实文件/入口/哈希；文件哈希与入口必须可复核。
//   3. 期望来自**本次独立重验的包字节**（不信任开发输入里的复述，也不运行 DSL 模拟器）；
//      检查器驱动生成物的真实 CLI 入口逐步执行场景，逐字段比较完整状态/通知/查询行/投影。
//   4. 未实现能力（合同里的 unimplemented 或未执行到的 checkId）留 gap 并 fail，不允许用
//      写死 actual/fixture 冒充新用户义务。
// ---------------------------------------------------------------------------
const RDL_ENTRY_TIMEOUT_MS = 20000;
const RDL_STATE_COMPARE_LIMIT = 48;

function rdlSplitEntry(entryPoint) {
  const text = String(entryPoint || '');
  const index = text.indexOf(':');
  if (index <= 0) return { kind: '', id: '' };
  return { kind: text.slice(0, index), id: text.slice(index + 1) };
}

function rdlClone(value) {
  return value === undefined ? null : JSON.parse(JSON.stringify(value));
}

// The execution protocol carries JSON. Field order is not business data,
// while ordered rows, notices, missing keys and value types are significant.
export const rdlDeepEqual = isDeepStrictEqual;

/**
 * 启动生成物的真实入口：node <workspace>/<artifactPath> <kind> --id <requirementObjectId>
 * --input <file> --output <file>。
 *
 * 用**文件**传输入/取输出，而不是管道 capture：受限沙箱里 `spawn(..., stdio:'pipe')`
 * 会 EPERM，文件协议在该环境下同样可复核（输入/输出都留档）。生成物若支持 stdin/stdout
 * 也可手工调用，但检查器一律走文件协议。
 */
function invokeGeneratedEntry({ workspaceDir, artifactPath, entryPoint, world, input = {}, actorRoles = [], actorId = null, invocationDir, seq }) {
  const { kind, id } = rdlSplitEntry(entryPoint);
  if (!['command', 'query'].includes(kind) || !id) {
    return { ok: false, error: 'GENERATED_ENTRY_INVALID', message: `Unrecognized generated-artifact entry point: ${String(entryPoint)}` };
  }
  let absolute;
  try {
    absolute = resolveWorkspaceArtifact(workspaceDir, artifactPath);
  } catch (error) {
    return { ok: false, error: error.code || 'GENERATED_ARTIFACT_PATH_INVALID', message: String(error.message || error) };
  }
  if (!fs.existsSync(absolute)) {
    return { ok: false, error: 'GENERATED_ARTIFACT_MISSING', message: `Generated-artifact entry-point file is missing: ${artifactPath}`, absolute };
  }
  const directory = invocationDir || path.join(path.dirname(absolute), '.invocations');
  fs.mkdirSync(directory, { recursive: true });
  const stem = `${String(seq || 0).padStart(3, '0')}-${kind}-${String(id).replace(/[^A-Za-z0-9_.-]/g, '_')}`;
  const inputPath = path.join(directory, `${stem}.input.json`);
  const outputPath = path.join(directory, `${stem}.output.json`);
  const payload = {
    schema: 'aisep-rdl-generated-invocation/1',
    kind,
    id,
    world: rdlClone(world),
    input: rdlClone(input),
    actorRoles: [...actorRoles],
    actorId,
  };
  fs.writeFileSync(inputPath, JSON.stringify(payload), 'utf8');
  try { fs.rmSync(outputPath, { force: true }); } catch { /* ignore */ }
  const startedAt = process.hrtime.bigint();
  const nativeEnvironment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !['AISEP_APP_MODEL_DESCRIPTOR', 'AISEP_APP_MODEL_API_KEY'].includes(process.platform === 'win32' ? key.toUpperCase() : key)));
  const result = spawnSync(process.execPath, [absolute, kind, '--id', id, '--input', inputPath, '--output', outputPath], {
    cwd: path.dirname(absolute),
    stdio: 'ignore',
    timeout: RDL_ENTRY_TIMEOUT_MS,
    windowsHide: true,
    env: { ...nativeEnvironment, AISEP_RDL_GENERATED_ENTRY: '1' },
  });
  const durationMs = Number((process.hrtime.bigint() - startedAt) / 1000000n);
  if (result.error) {
    return { ok: false, error: 'GENERATED_ENTRY_FAILED', message: String(result.error.message || result.error).slice(0, 400), artifactPath, inputPath, durationMs };
  }
  let rawOutput = null;
  try { rawOutput = fs.readFileSync(outputPath, 'utf8'); } catch { rawOutput = null; }
  if (rawOutput === null) {
    return {
      ok: false,
      error: 'GENERATED_ENTRY_NO_OUTPUT',
      message: `The generated-artifact entry point did not write an output file (exit ${result.status})：${path.basename(outputPath)}`,
      exitCode: result.status,
      artifactPath,
      inputPath,
      durationMs,
    };
  }
  let observation;
  try {
    observation = JSON.parse(String(rawOutput || '').trim() || 'null');
  } catch {
    return { ok: false, error: 'GENERATED_ENTRY_OUTPUT_INVALID', message: "The generated-artifact entry-point output file is not JSON", stdout: String(rawOutput || '').slice(0, 800), artifactPath, durationMs };
  }
  if (observation && typeof observation === 'object' && typeof observation.__entryError === 'string') {
    return { ok: false, error: 'GENERATED_ENTRY_ERROR', message: observation.__entryError.slice(0, 800), exitCode: result.status, artifactPath, durationMs };
  }
  if (result.status !== 0) {
    return { ok: false, error: 'GENERATED_ENTRY_EXIT', message: `Generated-artifact entry-point exit code ${result.status}`, exitCode: result.status, artifactPath, durationMs };
  }
  if (!observation || typeof observation !== 'object' || Array.isArray(observation)) {
    return { ok: false, error: 'GENERATED_ENTRY_OUTPUT_INVALID', message: "The generated-artifact entry point must return a JSON object", artifactPath, durationMs };
  }
  return { ok: true, observation, artifactPath, inputPath, outputPath, durationMs };
}

function rdlCompareCommandStep({ expect, observation, scenarioId, stepId }) {
  const failures = [];
  const comparedStateFields = [];
  const fail = (pathName, expected, actual) => failures.push({ scenarioId, stepId, path: pathName, expected: rdlClone(expected), actual: rdlClone(actual) });
  if (observation.status !== expect.status) fail('/status', expect.status, observation.status);
  const state = observation.state && typeof observation.state === 'object' ? observation.state : {};
  const expectedState = expect.state && typeof expect.state === 'object' ? expect.state : {};
  for (const [fieldId, value] of Object.entries(expectedState).slice(0, RDL_STATE_COMPARE_LIMIT)) {
    comparedStateFields.push(fieldId);
    if (!Object.hasOwn(state, fieldId)) fail(`/state/${fieldId}`, value, undefined);
    else if (!rdlDeepEqual(value, state[fieldId])) fail(`/state/${fieldId}`, value, state[fieldId]);
  }
  if (Array.isArray(expect.reasonCodes)) {
    const expected = [...expect.reasonCodes].sort();
    const actual = [...(Array.isArray(observation.reasonCodes) ? observation.reasonCodes : [])].sort();
    if (!rdlDeepEqual(expected, actual)) fail('/reasonCodes', expected, actual);
  }
  if (Array.isArray(expect.notices)) {
    if (!rdlDeepEqual(expect.notices, observation.notices)) fail('/notices', expect.notices, observation.notices);
  }
  return { failures, comparedStateFields };
}

function rdlProjectionFieldIds(query) {
  const resultType = query && query.resultType ? query.resultType : null;
  if (!resultType || resultType.kind !== 'list' || !resultType.elementType || resultType.elementType.kind !== 'record') return null;
  return (resultType.elementType.fields ?? []).map((field) => field.id);
}

function rdlCompareQueryStep({ expect, observation, query, scenarioId, stepId }) {
  const failures = [];
  const fail = (pathName, expected, actual) => failures.push({ scenarioId, stepId, path: pathName, expected: rdlClone(expected), actual: rdlClone(actual) });
  if (observation.status !== expect.status) fail('/status', expect.status, observation.status);
  if (!rdlDeepEqual(expect.rows === undefined ? null : expect.rows, observation.rows === undefined ? null : observation.rows)) {
    fail('/rows', expect.rows === undefined ? null : expect.rows, observation.rows === undefined ? null : observation.rows);
  }
  if (Array.isArray(expect.reasonCodes)) {
    const expected = [...expect.reasonCodes].sort();
    const actual = [...(Array.isArray(observation.reasonCodes) ? observation.reasonCodes : [])].sort();
    if (!rdlDeepEqual(expected, actual)) fail('/reasonCodes', expected, actual);
  }
  // 投影：返回行必须与声明的 resultType 字段集合完全一致（不能多传内部字段/少字段）。
  const projectedFields = rdlProjectionFieldIds(query);
  if (Array.isArray(observation.rows) && projectedFields) {
    const expectedKeys = [...projectedFields].sort();
    for (const [index, row] of observation.rows.entries()) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        fail(`/rows/${index}`, 'record', row);
        continue;
      }
      const keys = Object.keys(row).sort();
      if (!rdlDeepEqual(expectedKeys, keys)) fail(`/rows/${index}/keys`, expectedKeys, keys);
    }
  }
  // 纯查询：生成物入口以显式 world 作为输入、返回结果中不得回写状态。
  if (Object.hasOwn(observation, 'state')) fail('/state', 'absent', observation.state);
  if (expect.worldUnchanged === true) {
    // 独立子进程只读调用：实现无法从本入口持久化修改 world；状态不回写是这一声明的可验证证据。
    if (!Array.isArray(observation.rows) && observation.status === 'allowed') fail('/worldUnchanged', true, 'rows missing');
  }
  return { failures };
}

function rdlEvidenceJson(value, maxChars = 1600) {
  try {
    const text = JSON.stringify(value);
    return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
  } catch {
    return String(value).slice(0, maxChars);
  }
}

/**
 * 执行 RDL 生成物合同硬检查。纯读 + 子进程执行生成物入口 + 写一份证据报告
 * （<projectDir>/rdl/checks/rdl-checks.json）。返回 {schema,ok,checks,metrics,artifacts,gaps,evidencePath}。
 * 期望值只来自独立重验的包字节；绝不以运行 actual 回写 expect，也不调用 DSL 模拟器。
 */
export function runRdlDevelopmentChecks({ projectDir, workspaceDir = null, projectMeta = null, writeEvidence = true } = {}) {
  if (!projectDir) throw new Error("runRdlDevelopmentChecks requires projectDir");
  const meta = projectMeta ?? readJsonIfExists(path.join(projectDir, 'project.json'));
  const mode = projectModeOf(meta);
  const workspace = workspaceDir || path.join(projectDir, 'workspace');
  const checks = [];
  const stepObservations = [];
  const artifacts = [];
  const gaps = [];
  const metrics = {
    mode: mode.mode,
    bindings: { total: 0, verified: 0, stale: 0, missing: 0, unimplemented: 0 },
    scenarios: { total: 0, executed: 0, passed: 0, failed: 0, steps: 0, invocations: 0 },
    queries: { total: 0, compared: 0 },
    data: { compared: 0, missing: 0 },
    checks: { total: 0, fail: 0, warn: 0 },
  };
  const push = (id, level, message, evidence = '', suggestion = '') => {
    checks.push({ id, level, message: String(message), evidence: typeof evidence === 'string' ? evidence : rdlEvidenceJson(evidence), suggestion: String(suggestion || '') });
  };
  const report = () => {
    const final = {
      schema: RDL_CHECKS_SCHEMA,
      generatedAt: new Date().toISOString(),
      mode: mode.mode,
      ok: checks.every((check) => check.level !== 'fail'),
      checks, stepObservations,
      metrics: {
        ...metrics,
        checks: { total: checks.length, fail: checks.filter((check) => check.level === 'fail').length, warn: checks.filter((check) => check.level === 'warn').length },
        durationMs: Date.now() - startedAt,
      },
      artifacts,
      gaps,
      evidencePath: null,
      // N04: the checker identity and the exact binding this report certifies. A delivery
      // gate re-derives the binding from disk and refuses a report that no longer matches.
      checker: { id: DELIVERY_CHECKER_ID, checksSchema: RDL_CHECKS_SCHEMA },
      deliveryBinding: collectRdlDeliveryBinding({ projectDir, project: meta, workspaceDir: workspace, artifacts }),
      claims: {
        implementationVerification: 'generated_contract_checked',
        scope: 'Only the declared scenarios/contract bindings of the consumed package were executed; this is not external verification, business acceptance, deployment or natural-language correctness.',
        externalVerification: 'pending',
        businessAcceptance: false,
      },
    };
    if (writeEvidence) {
      try {
        const filePath = path.join(projectDir, ...RDL_CHECKS_RELATIVE_PATH.split('/'));
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        const text = `${JSON.stringify(final, null, 2)}\n`;
        fs.writeFileSync(filePath, text, 'utf8');
        final.evidencePath = RDL_CHECKS_RELATIVE_PATH;
        final.evidenceSha256 = sha256Hex(text);
        final.evidenceBytes = Buffer.byteLength(text, 'utf8');
        artifacts.push({ path: RDL_CHECKS_RELATIVE_PATH, sha256: final.evidenceSha256, bytes: final.evidenceBytes, role: 'rdl-checks-evidence' });
      } catch (error) {
        final.evidenceWriteError = String((error && error.message) || error).slice(0, 300);
      }
    }
    return final;
  };
  const startedAt = Date.now();
  // 生成物入口的输入/输出文件留档，工作台可定位；每次检查独立目录。
  const invocationDir = path.join(projectDir, 'rdl', 'invocations');
  let invocationSeq = 0;
  const nextInvocationSeq = () => { invocationSeq += 1; return invocationSeq; };

  if (mode.mode !== RDL_PROJECT_MODE) {
    push('rdl-project-mode', 'info', "This is not an rdl project; generated-artifact contract checks are skipped (legacy behavior is unchanged).");
    return { ...report(), skipped: true };
  }
  if (!mode.valid) push('rdl-project-mode', 'fail', `Invalid rdl project mode marker: ${mode.issue}`);
  else push('rdl-project-mode', 'info', `rdl project mode is enabled (developmentInputHash=${String(mode.marker.developmentInputHash).slice(0, 12)}…).`);

  // 1) 开发输入：必须存在、自检通过、与项目模式标记一致。
  const development = readDevelopmentInput(projectDir);
  if (!development.input) {
    push('rdl-development-input', 'fail', `The rdl project lacks development input (${development.relativePath}, ${development.error}): consume the current verified package first.`, '', "Call consume_requirements_package to generate development input before implementing or checking.");
    return report();
  }
  const inputValidation = validateDevelopmentInput(development.input);
  metrics.developmentInput = {
    path: development.relativePath,
    sha256: development.sha256,
    inputHash: development.input?.inputHash ?? null,
    specHash: development.input?.packageIdentity?.specHash ?? null,
    packageId: development.input?.packageIdentity?.packageId ?? null,
    revision: development.input?.packageIdentity?.revision ?? null,
  };
  if (!inputValidation.valid) {
    push('rdl-development-input', 'fail', `Development input failed its self-check: ${inputValidation.issues.map((issue) => issue.code).join(',')}`, inputValidation.issues, "Consume the current verified package again to generate development input; do not edit development-input.json manually.");
    return report();
  }
  push('rdl-development-input', 'info', `Development input passed its self-check (packageId=${metrics.developmentInput.packageId}, specHash=${String(metrics.developmentInput.specHash).slice(0, 12)}…).`, '');
  if (development.sha256 !== mode.marker.developmentInputHash) {
    push('rdl-development-input-file-hash', 'fail', "Development-input file bytes do not match the SHA-256 recorded in the rdl mode marker (the file was rewritten or the marker is stale).", `recorded=${mode.marker.developmentInputHash}; actual=${development.sha256}`, "Consume the current package again; do not edit development input manually.");
  }
  if (development.input.packageIdentity.specHash !== mode.marker.packageIdentity.specHash) {
    push('rdl-development-input-package-stale', 'fail', "The development-input package identity does not match the project rdl mode marker (stale development input).", '', "Consume the current package again and regenerate affected artifacts.");
  }
  const devInput = development.input;

  let pkg = null;
  let adoptedSpecification;
  if (mode.marker.packageIdentity?.source === 'confirmed-space-release') {
    try {
      const source = readAdoptedSpaceDevelopmentSource(projectDir, mode.marker.packageIdentity);
      if (source.developmentInput.inputHash !== devInput.inputHash) throw new Error("Development input differs from the content derived from the confirmed release");
      pkg = source.package;
      adoptedSpecification = projectReleaseDevelopmentSpecification(pkg.specification, source.bundle.scope);
      metrics.package = {packageId:source.bundle.confirmation.id, revision:source.bundle.working.revision,
        stage:'confirmed', specHash:pkg.pins.specHash, releaseHash:source.bundle.hash,
        authority:'confirmed-space-release', embeddedPackageStage:pkg.stage, verified:true, consumed:true};
      push('rdl-current-package', 'info', `The confirmed requirements release still matches the current working version (${source.bundle.confirmation.id}).`);
      push('rdl-package-verification', 'info', "The server-pinned release was independently revalidated; embedded V4 remains draft, with implementation and external acceptance still awaiting verification.");
    } catch (error) {
      push('rdl-current-package', 'fail', `The adopted requirements release is invalid: ${error.code ?? ''} ${error.message}`, '', "Complete acceptance review, confirmation, and explicit adoption of the current working version again.");
      return report();
    }
  } else {
  // 2) 当前可信 pins：引擎2 只对“当前批准且可放行”的包做开发消费。
  let current = null;
  try {
    current = getCurrentRequirementsPins(projectDir);
  } catch (error) {
    push('rdl-current-package', 'fail', `Cannot compute current trusted pins: ${String((error && error.message) || error).slice(0, 300)}`, '', "Fix the requirements composition/approval/run state first.");
    return report();
  }
  if (!current || !current.composed) {
    push('rdl-current-package', 'fail', `The current project has no consumable composed specification (${current?.stage || 'legacy'}).`, current?.developmentRelease?.blockers || '', "Migrate to a composed specification and complete validated→approved→run first.");
    return report();
  }
  if (!current.developmentRelease || current.developmentRelease.allowed !== true) {
    push('rdl-current-package', 'fail', "The current composed-specification package is not released for development (stage/approval/run/gates are not all satisfied).", current.developmentRelease?.blockers || '', "Resolve the blockers: consume only a package with stage=approved and matching current approval/run.");
    return report();
  }
  if (current.specHash !== devInput.packageIdentity.specHash) {
    push('rdl-development-input-stale', 'fail', "The current trusted package specHash has changed: development input, artifacts, and evidence are all stale (specification-package identity drift).", `current=${current.specHash}; developmentInput=${devInput.packageIdentity.specHash}`, "Consume the current package again → regenerate affected tasks → rerun RDL hard checks.");
    return report();
  }
  push('rdl-current-package', 'info', `The current package is released for development (revision=${current.revision}, specHash=${String(current.specHash).slice(0, 12)}…).`);

  // 3) 独立重验下载字节：期望值只来自这里（不运行 DSL 模拟器）。
  try {
    const download = readRequirementsPackageDownload(projectDir);
    const filePath = download.bundle.fileEvidence.filePath;
    const bytes = fs.readFileSync(filePath);
    const bytesSha256 = sha256Hex(bytes);
    if (bytesSha256 !== download.bundle.fileEvidence.sha256) throw new Error("Package file bytes do not match the sidecar SHA-256");
    const parsed = JSON.parse(bytes.toString('utf8'));
    const verification = verifyRequirementsPackageV4(parsed, { expectedPins: current.pins });
    const consumer = consumeRequirementsPackageV4(parsed, { expectedPins: current.pins });
    metrics.package = {
      packageId: parsed.packageId ?? null,
      revision: parsed.revision ?? null,
      stage: parsed.stage ?? null,
      specHash: parsed.pins?.specHash ?? null,
      sha256: bytesSha256,
      bytes: bytes.length,
      verified: verification.valid === true && verification.snapshotReady === true && verification.currentReady === true && verification.requirementsReady === true,
      consumed: consumer.ok === true,
    };
    if (metrics.package.verified !== true) {
      push('rdl-package-verification', 'fail', `Package bytes failed independent verification: ${verification.status} (${verification.blockers.map((blocker) => blocker.code).slice(0, 5).join(',')})`, verification.diagnostics.filter((item) => item.severity === 'error').map((item) => item.code).slice(0, 12), "Export/consume the current package again; an internally consistent old package is still stale.");
      return report();
    }
    if (consumer.ok !== true) {
      push('rdl-package-consumption', 'fail', `The package consumer rejected the package: ${consumer.code}`, consumer.blockers || '', "Resolve the consumer blockers in the package/state; do not bypass consumption to generate business tasks directly.");
      return report();
    }
    if (consumer.package.packageId !== devInput.packageIdentity.packageId || consumer.package.revision !== devInput.packageIdentity.revision || consumer.package.specHash !== devInput.packageIdentity.specHash) {
      push('rdl-development-input-stale', 'fail', "The development-input package identity differs from the independently revalidated download bytes (stale package/input).", '', "Consume the current package again.");
      return report();
    }
    pkg = parsed;
    push('rdl-package-verification', 'info', `Package bytes passed independent revalidation (${bytesSha256.slice(0, 12)}…, ${bytes.length} bytes, independent scenario replay.passed=${consumer.execution?.replay?.passed === true}).`);
  } catch (error) {
    push('rdl-package-verification', 'fail', `Cannot independently revalidate package bytes: ${String((error && error.message) || error).slice(0, 400)}`, '', "Export the package again and ensure all file sidecars are present.");
    return report();
  }
  }

  // 4) 生成物合同：逐绑定真实文件/入口 + 部署哈希。
  const generated = readGeneratedContract(workspace);
  const contract = generated.contract;
  if (!contract) {
    push('rdl-generated-contract', 'fail', `Generated-artifact contract is missing ${GENERATED_SERVICE_RELATIVE_PATH.replace('business-service.mjs', 'generated-contract.json')} (${generated.error}): no real files/entry points are declared.`, '', "Implement the artifacts and write aisep-rdl-generated-contract/1 (real file paths/SHA-256/entry points/bound hashes).");
  } else {
    metrics.generatedContract = { path: generated.relativePath, sha256: generated.sha256 };
    push('rdl-generated-contract', 'info', `Generated-artifact contract loaded (${generated.relativePath}, sha256=${String(generated.sha256).slice(0, 12)}…).`);
    if (contract.packageIdentity?.specHash !== devInput.packageIdentity.specHash) {
      push('rdl-generated-contract-stale', 'fail', "The generated-artifact contract package specHash is not the current package (stale artifacts).", `generated=${contract.packageIdentity?.specHash ?? '—'}; current=${devInput.packageIdentity.specHash}`, "Regenerate affected tasks/artifacts from the current development input.");
    }
    const fileCheck = verifyGeneratedFiles(workspace, contract.files ?? contract.artifacts ?? []);
    if (!fileCheck.valid) {
      push('rdl-generated-files', 'fail', `Generated-artifact file evidence has ${fileCheck.issues.length} mismatches: ${fileCheck.issues.map((issue) => issue.code).slice(0, 4).join("; ")}`, fileCheck.issues, "Regenerate and update the contract's real file SHA-256/byte counts; do not reuse an old contract after changing artifacts.");
    } else {
      push('rdl-generated-files', 'info', `Generated-artifact file evidence passed (${fileCheck.files.length} files, all SHA-256 hashes match).`, fileCheck.files.map((file) => `${file.path}:${file.sha256.slice(0, 12)}`).join('; '));
      for (const file of fileCheck.files) artifacts.push({ path: file.path, sha256: file.sha256, bytes: file.bytes, role: 'generated-implementation' });
    }
    const manifestBindings = new Map();
    for (const binding of Array.isArray(contract.bindings) ? contract.bindings : []) {
      const bindingId = String(binding?.bindingId ?? binding?.id ?? '');
      if (bindingId) manifestBindings.set(bindingId, binding);
    }
    const unimplemented = Array.isArray(contract.unimplemented) ? contract.unimplemented : [];
    const declaredContractBindings = Array.isArray(devInput.contractBindings) ? devInput.contractBindings : [];
    metrics.bindings.total = declaredContractBindings.length;
    for (const binding of declaredContractBindings) {
      const manifest = manifestBindings.get(binding.id);
      const checkIds = [`rdl-binding:${binding.requirementObjectId}`];
      const unimplementedEntry = unimplemented.find((entry) => entry && (entry.bindingId === binding.id || entry.requirementObjectId === binding.requirementObjectId));
      if (unimplementedEntry) {
        metrics.bindings.unimplemented += 1;
        gaps.push({ code: 'GENERATED_BINDING_UNIMPLEMENTED', bindingId: binding.id, requirementObjectId: binding.requirementObjectId, message: String(unimplementedEntry.reason || 'implementation not provided') });
        push('rdl-binding-unimplemented', 'fail', `Unimplemented capability: ${binding.requirementObjectId} (gap: ${String(unimplementedEntry.reason || 'implementation not provided').slice(0, 200)})`, '', "Implement this binding or block its declaration with a gap; copying a fixture cannot satisfy new user obligations.");
        continue;
      }
      if (!manifest) {
        metrics.bindings.missing += 1;
        push(checkIds[0], 'fail', `The generated-artifact contract lacks binding ${binding.id} (requirementObjectId=${binding.requirementObjectId}).`, '', "Regenerate and write the binding's real entry point/file hashes into the generated-artifact contract.");
        continue;
      }
      const mismatches = [];
      if (manifest.requirementObjectId !== binding.requirementObjectId) mismatches.push('requirementObjectId');
      if (manifest.specHash !== binding.specHash) mismatches.push('specHash');
      if (manifest.artifactPath !== binding.artifactPath) mismatches.push('artifactPath');
      if (manifest.entryPoint !== binding.entryPoint) mismatches.push('entryPoint');
      if (manifest.bindingHash !== binding.bindingHash) mismatches.push('bindingHash');
      if (!rdlDeepEqual(Array.isArray(manifest.checkIds) ? manifest.checkIds : [], binding.checkIds)) mismatches.push('checkIds');
      if (mismatches.length) {
        metrics.bindings.stale += 1;
        push(checkIds[0], 'fail', `Binding ${binding.requirementObjectId} differs from the current development input: ${mismatches.join(", ")} (stale artifact/binding hash).`, { expected: { bindingHash: binding.bindingHash, entryPoint: binding.entryPoint }, actual: { bindingHash: manifest.bindingHash ?? null, entryPoint: manifest.entryPoint ?? null } }, "Regenerate this binding from the current development input; unrelated binding hashes should remain unchanged.");
      } else {
        metrics.bindings.verified += 1;
        push(checkIds[0], 'info', `Binding ${binding.requirementObjectId} points to real entry point ${binding.artifactPath}#${binding.entryPoint} (bindingHash=${String(binding.bindingHash).slice(0, 12)}…).`, '');
      }
    }
  }

  // 5) 独立场景执行：检查器驱动生成物真实 CLI 入口，逐字段比较包内声明预期。
  const specification = adoptedSpecification ?? pkg.specification;
  const scenarioDeclarations = Array.isArray(specification?.scenarios) ? specification.scenarios : [];
  const queriesById = new Map((specification?.queryModule?.queries ?? []).map((query) => [query.id, query]));
  const acceptanceBindings = Array.isArray(devInput.acceptanceBindings) ? devInput.acceptanceBindings : [];
  metrics.scenarios.total = acceptanceBindings.length;
  metrics.queries.total = queriesById.size;
  const executedCheckIds = new Set();
  const comparedStateFields = new Set();
  const comparedQueryIds = new Set();
  for (const binding of acceptanceBindings) {
    const declaration = scenarioDeclarations.find((item) => item?.id === binding.scenarioId);
    if (!declaration) {
      push(`rdl-scenario:${binding.scenarioId}`, 'fail', `The package lacks declared scenario ${binding.scenarioId} (stale development input/scenario).`, '', "Consume the current package again; do not reuse stale scenario declarations.");
      continue;
    }
    let world = rdlClone(declaration.initialWorld ?? {});
    const failures = [];
    const invokedSteps = [];
    let stepCount = 0;
    for (const step of Array.isArray(declaration.steps) ? declaration.steps : []) {
      stepCount += 1;
      metrics.scenarios.invocations += 1;
      const observe = (result, comparison) => {
        const o = result.observation;
        const observation = observationSummary(observeStep({...step, actorRoles:step.actorRoles ?? [],
          before:world, after:result.ok ? (step.kind === 'query' ? world : o.state) : null, status:o?.status}));
        const reasons = result.ok ? comparison.failures.map(item => item.path) : [result.error];
        if (result.ok && step.kind === 'command' && !observation.afterHash) reasons.push('STATE_MISSING');
        const complete = step.kind !== 'command' || comparison?.comparedStateFields.length === Object.keys(step.expect?.state ?? {}).length;
        stepObservations.push({scenarioId:binding.scenarioId, stepId:step.id, checkId:`rdl-scenario:${binding.scenarioId}`,
          ...observation, compared:result.ok && complete, reasons});
      };
      if (step.kind === 'command') {
        const result = invokeGeneratedEntry({
          workspaceDir: workspace,
          artifactPath: binding.artifactPath,
          entryPoint: `command:${step.actionId}`,
          world,
          input: step.input ?? {},
          actorRoles: step.actorRoles ?? [],
          actorId: step.actorId ?? null,
          invocationDir,
          seq: nextInvocationSeq(),
        });
        if (!result.ok) {
          observe(result);
          failures.push({ scenarioId: binding.scenarioId, stepId: step.id, path: '/entry', code: result.error, message: result.message, stderr: result.stderr ?? null });
          break;
        }
        const comparison = rdlCompareCommandStep({ expect: step.expect ?? {}, observation: result.observation, scenarioId: binding.scenarioId, stepId: step.id });
        observe(result, comparison);
        failures.push(...comparison.failures);
        for (const fieldId of comparison.comparedStateFields) comparedStateFields.add(fieldId);
        if (!result.observation.state || typeof result.observation.state !== 'object') {
          failures.push({ scenarioId: binding.scenarioId, stepId: step.id, path: '/state', code: 'STATE_MISSING', message: "Command entry points must return the complete post-state in state" });
        } else {
          world = rdlClone(result.observation.state);
        }
        invokedSteps.push({ stepId: step.id, kind: 'command', actionId: step.actionId, status: result.observation.status, durationMs: result.durationMs });
        executedCheckIds.add(`command:${step.actionId}`);
      } else if (step.kind === 'query') {
        const query = queriesById.get(step.queryId) || null;
        const result = invokeGeneratedEntry({
          workspaceDir: workspace,
          artifactPath: binding.artifactPath,
          entryPoint: `query:${step.queryId}`,
          world,
          input: step.input ?? {},
          actorRoles: step.actorRoles ?? [],
          actorId: step.actorId ?? null,
          invocationDir,
          seq: nextInvocationSeq(),
        });
        if (!result.ok) {
          observe(result);
          failures.push({ scenarioId: binding.scenarioId, stepId: step.id, path: '/entry', code: result.error, message: result.message, stderr: result.stderr ?? null });
          break;
        }
        const comparison = rdlCompareQueryStep({ expect: step.expect ?? {}, observation: result.observation, query, scenarioId: binding.scenarioId, stepId: step.id });
        observe(result, comparison);
        failures.push(...comparison.failures);
        comparedQueryIds.add(step.queryId);
        invokedSteps.push({ stepId: step.id, kind: 'query', queryId: step.queryId, status: result.observation.status, rows: Array.isArray(result.observation.rows) ? result.observation.rows.length : 0, actorRoles: [...(step.actorRoles ?? [])], durationMs: result.durationMs });
        executedCheckIds.add(`query:${step.queryId}`);
      }
      executedCheckIds.add(`step:${binding.scenarioId}:${step.id}`);
    }
    executedCheckIds.add(`scenario:${binding.scenarioId}`);
    metrics.scenarios.steps += stepCount;
    metrics.scenarios.executed += 1;
    if (failures.length) {
      metrics.scenarios.failed += 1;
      push(`rdl-scenario:${binding.scenarioId}`, 'fail', `Specification replay ${binding.scenarioId} failed to execute: ${failures.length} values differ from the package's declared expectations.`, rdlEvidenceJson(failures.slice(0, 6)), "Fix the artifacts until complete results match the current package; do not change expectations, hardcode actual results, or substitute another DSL simulator run for implementation.");
    } else {
      metrics.scenarios.passed += 1;
      push(`rdl-scenario:${binding.scenarioId}`, 'info', `Specification replay ${binding.scenarioId} passed (${stepCount} steps executed real artifact entry points; complete state/notifications/query rows match field by field).`, rdlEvidenceJson(invokedSteps));
    }
  }
  metrics.queries.compared = comparedQueryIds.size;
  if (acceptanceBindings.length === 0) {
    push('rdl-independent-acceptance', 'fail', "The current development input has no independent acceptance scenarios; implementation cannot be claimed as verified.", '', "Declare independent scenarios in the specification package and consume it again; do not present fixtures as acceptance evidence.");
  }

  // 6) checkId 覆盖与数据绑定：声明的检查必须真的被执行到，数据字段必须真的被比较过。
  const declaredCheckIds = new Set();
  for (const binding of Array.isArray(devInput.contractBindings) ? devInput.contractBindings : []) {
    // data:* 检查由下面的“数据字段被场景比较覆盖”单独证明，不在执行覆盖集合里。
    for (const checkId of Array.isArray(binding.checkIds) ? binding.checkIds : []) if (!String(checkId).startsWith('data:')) declaredCheckIds.add(checkId);
  }
  for (const binding of acceptanceBindings) for (const checkId of Array.isArray(binding.checkIds) ? binding.checkIds : []) declaredCheckIds.add(checkId);
  const unexecuted = [...declaredCheckIds].filter((checkId) => !executedCheckIds.has(checkId));
  if (unexecuted.length) {
    push('rdl-check-coverage', 'fail', `Declared ${unexecuted.length} checks were not covered by artifact execution: ${unexecuted.slice(0, 8).join(", ")}`, '', "Complete artifact entry points/scenario execution, or remove unimplemented declarations from the binding's checkIds; labels alone are insufficient.");
  } else {
    push('rdl-check-coverage', 'info', `All ${declaredCheckIds.size} declared checkIds are covered by real execution.`, '');
  }
  for (const binding of Array.isArray(devInput.contractBindings) ? devInput.contractBindings : []) {
    if (binding.kind !== 'data') continue;
    const entity = (specification?.model?.entities ?? []).find((item) => item.id === binding.requirementObjectId);
    const fieldIds = (entity?.fields ?? []).map((field) => field.id);
    const missingFields = fieldIds.filter((fieldId) => !comparedStateFields.has(fieldId));
    metrics.data.compared += fieldIds.length - missingFields.length;
    metrics.data.missing += missingFields.length;
    if (fieldIds.length && missingFields.length) {
      gaps.push({ code: 'GENERATED_DATA_NOT_EXERCISED', requirementObjectId: binding.requirementObjectId, missingFields });
      push('rdl-data-coverage', 'fail', `Data binding ${binding.requirementObjectId} has fields not covered by independent scenario comparisons: ${missingFields.slice(0, 6).join(", ")}`, '', "Compare these state fields in the scenarios; do not claim unverified data persistence.");
    } else if (fieldIds.length) {
      push('rdl-data-coverage', 'info', `Data binding ${binding.requirementObjectId} has all ${fieldIds.length} fields compared individually in scenario post-states.`, '');
    }
  }

  return report();
}

/**
 * 把 RDL 生成物合同检查并入 runHardChecks 的报告（独立函数便于单测；legacy 项目不生效）。
 * @returns {{applied:boolean, report?:object}}
 */
export function applyRdlDevelopmentChecks({ projectDir, workspaceDir = null, projectMeta = null, pushCheck, metrics } = {}) {
  let meta = projectMeta;
  if (!meta) {
    try { meta = JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8')); } catch { meta = null; }
  }
  const mode = projectModeOf(meta);
  if (mode.mode !== RDL_PROJECT_MODE) return { applied: false };
  let rdlReport;
  try {
    rdlReport = runRdlDevelopmentChecks({
      projectDir,
      workspaceDir: workspaceDir || path.join(projectDir, 'workspace'),
      projectMeta: meta,
    });
  } catch (error) {
    rdlReport = {
      schema: RDL_CHECKS_SCHEMA,
      ok: false,
      checks: [{ id: 'rdl-checks', level: 'fail', message: `RDL generated-artifact checks failed to execute: ${String((error && error.message) || error).slice(0, 400)}`, evidence: '', suggestion: "Fix the development input/artifacts, then rerun hard checks." }],
      metrics: { mode: mode.mode, error: String((error && error.message) || error).slice(0, 300) },
      artifacts: [],
      gaps: [],
      evidencePath: null,
    };
  }
  for (const check of rdlReport.checks) pushCheck(check.id, check.level, check.message, check.evidence || '', check.suggestion || '');
  metrics.rdl = {
    schema: rdlReport.schema,
    ok: rdlReport.ok === true,
    evidencePath: rdlReport.evidencePath ?? null,
    evidenceSha256: rdlReport.evidenceSha256 ?? null,
    ...(rdlReport.metrics && typeof rdlReport.metrics === 'object' ? { metrics: rdlReport.metrics } : {}),
    claims: rdlReport.claims || null,
    gaps: Array.isArray(rdlReport.gaps) ? rdlReport.gaps : [],
  };
  if (rdlReport.artifacts?.length) metrics.rdl.artifacts = rdlReport.artifacts;
  return { applied: true, report: rdlReport };
}

/**
 * 运行 v2 硬检查（浏览器视觉/可访问性 + 需求/计划/原型评审 + RDL 生成物合同检查）。
 * @param {object} input
 * @param {object} input.store Store（用 projectDir 定位 checks 目录 / requirements-ir.json）
 * @param {object|null} [input.workspace] WorkspaceService（可选；缺省直接读 <projectDir>/workspace）
 * @param {string} input.pid 项目 id
 * @param {string|null} [input.revision] null=检查 live workspace；否则检查 /p/<pid>/<revision>/
 * @param {string} input.previewBaseUrl 例如 http://127.0.0.1:5185
 * @param {object} [input.browserOptions] 传给 withBrowser() 的选项（chromePath/port/userDataDir/timeoutMs）
 * @param {string|null} [input.checksDir] 截图目录（默认 <projectDir>/checks）
 * @param {object|null} [input.browser] 注入 fake/持久 BrowserSession（传入时不启动 Chrome、也不关闭它）
 * @returns {Promise<object>} schema 'aisep-hard-checks/1'
 */
export async function runHardChecks({
  store,
  workspace = null,
  pid,
  revision = null,
  previewBaseUrl = '',
  browserOptions = {},
  checksDir = null,
  browser = null,
} = {}) {
  if (!store || typeof store.projectDir !== 'function') throw new Error("runHardChecks requires store (providing projectDir)");
  if (!pid) throw new Error("runHardChecks requires pid");

  const startedAt = Date.now();
  const projectDir = store.projectDir(pid);
  const sourceProject = readJsonIfExists(path.join(projectDir, 'project.json'));
  const confirmedSourceRequested = sourceProject?.rdlMode?.packageIdentity?.source === 'confirmed-space-release';
  let confirmedSource = null;
  let confirmedSourceError = null;
  if (confirmedSourceRequested) {
    try { confirmedSource = readCurrentDevelopmentInput(projectDir, sourceProject); }
    catch (error) { confirmedSourceError = error; }
  }
  const readSource = makeSourceReader({ store, workspace, pid, revision });
  const coverage = computeCoverage({
    requirementsMarkdown: readSource('requirements.md') || '',
    indexHtml: readSource('index.html') || '',
    ir: readJsonIfExists(path.join(projectDir, 'requirements-ir.json')),
  });
  const requirementAcceptance = computeRequirementAcceptance({
    requirementsMarkdown: readSource('requirements.md') || '',
    acceptance: readAcceptanceFile(projectDir),
    currentRevision: revision || null,
    evidenceVerifier: (reqId, record) => verifyEvidenceScope({
      projectDir,
      scope: record && record.evidenceScope,
      requirementsMarkdown: readSource('requirements.md') || '',
    }),
  });

  const reportChecks = [];
  const screenshots = [];
  const metrics = { revision: revision || null };
  metrics.requirementAcceptance = {
    total: requirementAcceptance.total,
    verified: requirementAcceptance.verifiedCount,
    missingCriteria: requirementAcceptance.missingCriteria.length,
    missingEvidence: requirementAcceptance.missingEvidence.length,
    failed: requirementAcceptance.failed.length,
    complete: requirementAcceptance.complete,
  };
  if (confirmedSource) {
    metrics.requirementsSource = {authority: 'confirmed-space-release',
      packageIdentity: confirmedSource.record.input.packageIdentity,
      inputHash: confirmedSource.record.input.inputHash, sha256: confirmedSource.record.sha256,
      releaseHash: confirmedSource.source.bundle.hash};
    metrics.requirementAcceptance = {authority: 'rdl-generated-contracts', legacyRequired: false,
      status: 'pending-rdl-checks'};
  }
  let url = '';
  let browserPath = null;

  const pushCheck = (id, level, message, evidence = '', suggestion = '') => {
    reportChecks.push({
      id,
      level,
      message: String(message),
      evidence: toEvidence(evidence),
      suggestion: String(suggestion || ''),
    });
  };

  // A marker alone never replaces requirements gates. Verify the persisted
  // human-adopted release and exact input bytes independently first.
  if (confirmedSourceRequested) {
    pushCheck('adopted-requirements-source', confirmedSource ? 'info' : 'fail', confirmedSource
      ? 'The current adopted requirements source and exact development input have been independently verified.'
      : 'The adopted requirements source could not be independently verified; legacy gates remain active.',
    confirmedSource ? metrics.requirementsSource : {code: confirmedSourceError?.code || 'DEVELOPMENT_SOURCE_UNVERIFIED'},
    confirmedSource ? '' : 'Restore a current confirmed and explicitly adopted release and its exact development input before generation.');
  }
  const adoptedSourceReplacement = id => confirmedSource ? {id, level: 'info',
    message: `The current adopted requirements source replaces legacy ${id}; actual RDL execution and browser gates remain required.`,
    evidence: toEvidence(metrics.requirementsSource), suggestion: ''} : null;

  const coverageCheck = () => {
    if (confirmedSource) return adoptedSourceReplacement('coverage');
    const total = coverage.required.length;
    const covered = total - coverage.missing.length;
    if (total === 0) {
      return {
        id: 'coverage',
        level: 'info',
        message: "No active requirements are available for coverage statistics.",
        evidence: `tagged=${coverage.tagged.length}`,
        suggestion: "Write `- REQ-xxx` entries in requirements.md and add data-req=\"REQ-xxx\" to the corresponding controls in index.html.",
      };
    }
    const level = coverage.missing.length === 0 ? 'info' : 'warn';
    return {
      id: 'coverage',
      level,
      message: coverage.missing.length === 0
        ? `Requirement coverage is complete (${covered}/${total}).`
        : `Requirement coverage ${covered}/${total} (${coverage.missing.length} missing; reported without blocking).`,
      evidence: `coverageRate=${coverage.coverageRate}; missing=${coverage.missing.join(',') || "none"}`,
      suggestion: "Add data-req=\"REQ-xxx\" to the corresponding controls in index.html (reported without blocking delivery).",
    };
  };

  const buildReport = () => {
    metrics.durationMs = Date.now() - startedAt;
    metrics.screenshotCount = screenshots.length;
    if (browserPath) metrics.browserPath = browserPath;
    return {
      schema: HARD_CHECKS_SCHEMA,
      generatedAt: new Date().toISOString(),
      revision: revision || null,
      url,
      ok: reportChecks.every((check) => check.level !== 'fail'),
      checks: reportChecks,
      screenshots,
      metrics,
      coverage,
    };
  };

  // 1) 先确认预览 URL 可构建；构建失败时无法跑浏览器检查（coverage 仍照常返回）。
  try {
    url = buildPreviewUrl(previewBaseUrl, pid, revision);
    metrics.url = url;
  } catch (error) {
    pushCheck(
      'preview-url',
      'fail',
      `Cannot build the preview URL: ${errorMessage(error)}`,
      '',
      "Supply previewBaseUrl (for example, http://127.0.0.1:<port>); revision must have a form such as rev_001.",
    );
    reportChecks.push(coverageCheck());
    return buildReport();
  }

  // 2) 浏览器检查
  const runInBrowser = async (session) => {
    browserPath = session && session.browserPath ? String(session.browserPath) : null;
    // 复用持久会话时，先清空上一次导航残留的 console 收集，保证本次报告只统计本页。
    if (typeof session.drainConsole === 'function') {
      try {
        await session.drainConsole();
      } catch {
        /* 忽略清理失败 */
      }
    }

    let opened = null;
    try {
      opened = await session.open(url);
    } catch (error) {
      pushCheck(
        'page-loaded',
        'fail',
        `Failed to open the page: ${errorMessage(error)}`,
        '',
        (error && error.fixHint) || "Ensure the preview service is running and the URL is reachable, then retry.",
      );
      throw error;
    }
    metrics.loaded = Boolean(opened && opened.loaded);

    // 检查 1：page-loaded
    const pageProbe = await evalProbe(session, PROBES.page);
    const page = pageProbe.ok && pageProbe.value && typeof pageProbe.value === 'object' ? pageProbe.value : {};
    const readyState = typeof page.readyState === 'string' ? page.readyState : 'unknown';
    const bodyTextLength = Number(page.bodyTextLength) || 0;
    const pageTitle = typeof page.title === 'string' ? page.title : '';
    metrics.readyState = readyState;
    metrics.pageTitle = pageTitle;
    metrics.bodyTextLength = bodyTextLength;
    metrics.contentHeight = Number(page.contentHeight) || 0;
    const pageLoadedOk = pageProbe.ok && readyState === 'complete' && bodyTextLength > 0;
    pushCheck(
      'page-loaded',
      pageLoadedOk ? 'info' : 'fail',
      pageLoadedOk ? `Page loaded (visible text: ${bodyTextLength} characters).` : "The page did not load correctly or has no visible text.",
      `readyState=${readyState}; bodyTextLength=${bodyTextLength}; title=${pageTitle}; loaded=${Boolean(opened && opened.loaded)}`,
      "Ensure the preview URL is reachable, index.html has visible content, and no blocking script errors occur.",
    );

    // 检查 2：console-errors
    const consoleErrors = normalizeConsoleErrors(
      typeof session.consoleErrors === 'function' ? session.consoleErrors() : [],
    );
    metrics.consoleErrorCount = consoleErrors.length;
    pushCheck(
      'console-errors',
      consoleErrors.length === 0 ? 'info' : 'fail',
      consoleErrors.length === 0
        ? "No console errors or uncaught exceptions."
        : `Detected ${consoleErrors.length} console errors or uncaught exceptions.`,
      consoleErrors.slice(0, 5).map((item) => `[${item.type}] ${item.text}`).join("; "),
      "Fix page script errors, then rerun the checks.",
    );

    // 静态 DOM 探测（可访问性/结构，视口无关）：页面加载后立即取样。
    const [accessibleNamesResult, imageAltResult, headingsResult, duplicateIdsResult, inlineLinksResult] = await Promise.all([
      evalProbe(session, PROBES.accessibleNames),
      evalProbe(session, PROBES.imageAlt),
      evalProbe(session, PROBES.headings),
      evalProbe(session, PROBES.duplicateIds),
      evalProbe(session, PROBES.inlineLinks),
    ]);
    const staticProbes = {
      accessibleNames: accessibleNamesResult,
      imageAlt: imageAltResult,
      headings: headingsResult,
      duplicateIds: duplicateIdsResult,
      inlineLinks: inlineLinksResult,
    };

    // 检查 3/4/6 数据采集：两个电脑窗口依次测溢出、小字号、截图
    const screenshotsDir = checksDir
      ? path.resolve(String(checksDir))
      : path.join(projectDir, 'checks');
    fs.mkdirSync(screenshotsDir, { recursive: true });
    const viewports = [];
    const viewportA11y = { contrast: null, tapTargets: null, focusStyles: null };
    for (const viewport of VIEWPORTS) {
      const label = String(viewport.width);
      const absoluteShotPath = path.join(screenshotsDir, `${label}.png`);
      const entry = {
        label,
        width: viewport.width,
        height: viewport.height,
        innerWidth: null,
        scrollWidth: null,
        overflow: null,
        tinyTextCount: null,
        tinyTextSamples: [],
        helperTextCount: null,
        helperTextSamples: [],
        screenshot: null,
        bytes: 0,
        error: null,
      };
      try {
        await session.setViewport({ width: viewport.width, height: viewport.height });
        const settled = await evalProbe(session, PROBES.settle);
        if (!settled.ok) throw settled.error;
      } catch (error) {
        entry.error = `Failed to set the viewport: ${errorMessage(error)}`;
        viewports.push(entry);
        continue;
      }
      const overflowProbe = await evalProbe(session, PROBES.overflow);
      if (overflowProbe.ok && overflowProbe.value && typeof overflowProbe.value === 'object') {
        entry.innerWidth = Number(overflowProbe.value.innerWidth) || 0;
        entry.scrollWidth = Number(overflowProbe.value.scrollWidth) || 0;
        entry.overflow = overflowProbe.value.overflow === true
          || entry.scrollWidth > entry.innerWidth + 1;
        entry.offenders = Array.isArray(overflowProbe.value.offenders)
          ? overflowProbe.value.offenders.slice(0, 5)
          : [];
      } else {
        entry.error = `Overflow probe failed: ${errorMessage(overflowProbe.error)}`;
      }
      const tinyProbe = await evalProbe(session, PROBES.tinyText);
      if (tinyProbe.ok && tinyProbe.value && typeof tinyProbe.value === 'object') {
        entry.tinyTextCount = Number(tinyProbe.value.count) || 0;
        entry.tinyTextSamples = Array.isArray(tinyProbe.value.samples)
          ? tinyProbe.value.samples.slice(0, 5)
          : [];
        entry.helperTextCount = Number(tinyProbe.value.smallCount) || 0;
        entry.helperTextSamples = Array.isArray(tinyProbe.value.smallSamples)
          ? tinyProbe.value.smallSamples.slice(0, 5)
          : [];
      }
      try {
        const shot = await session.screenshot({ path: absoluteShotPath, fullPage: false });
        entry.screenshot = relativeToProjectDir(projectDir, absoluteShotPath);
        entry.bytes = Number(shot && shot.bytes) || fileSize(absoluteShotPath);
        screenshots.push({
          path: entry.screenshot,
          width: viewport.width,
          height: viewport.height,
          label,
        });
      } catch (error) {
        entry.error = `${entry.error ? `${entry.error}; ` : ''}Screenshot failed: ${errorMessage(error)}`;
      }
      // 断点相关的可访问性数据：1440 测 WCAG 对比度，1280 测点击目标尺寸。
      if (viewport.width === VIEWPORTS[0].width) {
        viewportA11y.contrast = await evalProbe(session, PROBES.contrast);
      }
      if (viewport.width === VIEWPORTS[VIEWPORTS.length - 1].width) {
        viewportA11y.tapTargets = await evalProbe(session, PROBES.tapTargets);
      }
      viewports.push(entry);
    }
    // focus-visible 探测会 focus/blur 元素并可能滚动页面，放在全部断点截图之后，避免污染截图。
    viewportA11y.focusStyles = await evalProbe(session, PROBES.focusStyles);
    metrics.viewports = viewports.map((entry) => ({
      label: entry.label,
      width: entry.width,
      height: entry.height,
      innerWidth: entry.innerWidth,
      scrollWidth: entry.scrollWidth,
      overflow: entry.overflow,
      tinyTextCount: entry.tinyTextCount,
      screenshot: entry.screenshot,
      error: entry.error,
    }));

    // 检查 3：no-horizontal-overflow（1440/1280）
    const measuredViewports = viewports.filter((entry) => typeof entry.overflow === 'boolean');
    const overflowViewports = measuredViewports.filter((entry) => entry.overflow === true);
    const overflowOk = measuredViewports.length === VIEWPORTS.length && overflowViewports.length === 0;
    const overflowEvidence = [
      viewports.map((entry) => (entry.innerWidth === null
        ? `${entry.width}px: not measured`
        : `${entry.width}px: scrollWidth=${entry.scrollWidth} innerWidth=${entry.innerWidth}${entry.overflow ? ' OVERFLOW' : ''}`)).join("; "),
      overflowViewports.flatMap((entry) => (entry.offenders || [])
        .map((offender) => `${entry.width}px ${offender.tag}${offender.id ? `#${offender.id}` : ''}${offender.className ? `.${String(offender.className).split(/\s+/)[0]}` : ''} right=${offender.right}`)).slice(0, 8).join("; "),
    ].filter(Boolean).join("; ");
    pushCheck(
      'no-horizontal-overflow',
      overflowOk ? 'info' : 'fail',
      overflowOk
        ? "No horizontal overflow at the 1440/1280 breakpoints."
        : (overflowViewports.length > 0
          ? `${overflowViewports.map((entry) => `${entry.width}px`).join('/')} breakpoints have horizontal overflow.`
          : "Horizontal overflow probing is incomplete (some breakpoints were not measured)."),
      overflowEvidence,
      "Check fixed-width elements, tables, and long text; use max-width:100%, min-width:0, overflow-wrap, and similar rules.",
    );

    // 检查 4：responsive-screenshots（2 张落盘）
    const expectedCount = VIEWPORTS.length;
    // 用采集时记录的 bytes 判断，兼容 checksDir 被指到 projectDir 之外（此时 path 是绝对路径）。
    const savedShots = viewports.filter((entry) => entry.screenshot && Number(entry.bytes) > 0);
    const screenshotsOk = screenshots.length === expectedCount && savedShots.length === expectedCount;
    const screenshotEvidence = screenshots.length === 0
      ? viewports.map((entry) => entry.error).filter(Boolean).join("; ")
      : viewports.filter((entry) => entry.screenshot)
        .map((entry) => `${entry.screenshot}(${entry.bytes}B)`)
        .join("; ");
    pushCheck(
      'responsive-screenshots',
      screenshotsOk ? 'info' : 'fail',
      screenshotsOk ? `Produced ${expectedCount} breakpoint screenshots.` : "Not all breakpoint screenshots were produced.",
      screenshotEvidence,
      "Ensure browser screenshots are available (Page.captureScreenshot) and the checks directory is writable.",
    );

    // 检查 5：no-external-resources（Performance entries + DOM src/href + HTML 源码）
    const resourcesProbe = await evalProbe(session, PROBES.resources);
    const external = [];
    const runtimeProbeOk = resourcesProbe.ok
      && resourcesProbe.value
      && typeof resourcesProbe.value === 'object';
    const entries = runtimeProbeOk && Array.isArray(resourcesProbe.value.entries)
      ? resourcesProbe.value.entries
      : [];
    if (runtimeProbeOk && Array.isArray(resourcesProbe.value.attributes)) {
      for (const attribute of resourcesProbe.value.attributes) {
        if (!attribute || typeof attribute !== 'object') continue;
        if (isAllowedResourceUrl(attribute.value, url)) continue;
        external.push({ source: `dom:${attribute.tag}[${attribute.attr}]`, value: String(attribute.value) });
      }
    }
    for (const entry of entries) {
      if (isAllowedResourceUrl(entry, url)) continue;
      external.push({ source: 'performance', value: String(entry) });
    }
    const htmlSource = readSource('index.html');
    if (typeof htmlSource === 'string') {
      external.push(...findExternalHtmlResources(htmlSource, url));
    }
    const seenExternal = new Set();
    const uniqueExternal = [];
    for (const item of external) {
      if (seenExternal.has(item.value)) continue;
      seenExternal.add(item.value);
      uniqueExternal.push(item);
      if (uniqueExternal.length >= 20) break;
    }
    metrics.resourceCount = entries.length;
    metrics.externalResourceCount = uniqueExternal.length;
    const externalOk = runtimeProbeOk && uniqueExternal.length === 0;
    pushCheck(
      'no-external-resources',
      externalOk ? 'info' : 'fail',
      runtimeProbeOk
        ? (uniqueExternal.length === 0
          ? "No external http(s) resources were loaded (the offline constraint is satisfied)."
          : `Detected ${uniqueExternal.length} external resource references (the offline constraint requires 0).`)
        : "Cannot read page network resources (resource probe failed).",
      runtimeProbeOk
        ? uniqueExternal.map((item) => `${item.source}: ${item.value}`).join("; ")
        : errorMessage(resourcesProbe.error),
      "Use relative paths or inline CSS/JS/icons; remove CDN references and external fonts/images.",
    );

    // 检查 6.5：helper-font-size（10-12px 的辅助文字，warn 不阻断；质量优先要求辅助字号 >=12px）
    const helperTotal = viewports.reduce((sum, entry) => sum + (Number(entry.helperTextCount) || 0), 0);
    const helperSamples = viewports.flatMap((entry) => (entry.helperTextSamples || [])
      .map((sample) => `${entry.width}px ${sample.fontSize}px «${sample.text}»`)).slice(0, 8);
    metrics.helperTextCount = helperTotal;
    pushCheck(
      'helper-font-size',
      helperTotal === 0 ? 'info' : 'warn',
      helperTotal === 0
        ? "All helper/explanatory text is at least 12px."
        : `Found ${helperTotal} instances of 10–12px helper text (warning, nonblocking; >=12px is recommended).`,
      helperSamples.join("; "),
      "Helper text, captions, and labels should be >=12px; when a smaller font is necessary, use a darker color for readability.",
    );
    // 检查 6：min-font-size（<10px 的可见文字，warn 不阻断）
    const tinyMeasured = viewports.every((entry) => typeof entry.tinyTextCount === 'number');
    const tinyTotal = viewports.reduce((sum, entry) => sum + (Number(entry.tinyTextCount) || 0), 0);
    const tinySamples = viewports.flatMap((entry) => (entry.tinyTextSamples || [])
      .map((sample) => `${entry.width}px ${sample.fontSize}px «${sample.text}»`)).slice(0, 8);
    metrics.tinyTextCount = tinyTotal;
    pushCheck(
      'min-font-size',
      tinyTotal === 0 && tinyMeasured ? 'info' : 'warn',
      tinyTotal === 0 && tinyMeasured
        ? "No visible text is smaller than 10px."
        : `Found ${tinyTotal} instances of visible text smaller than 10px (warning, nonblocking).`,
      tinySamples.join("; ") || (tinyMeasured ? '' : "Some breakpoints were not measured"),
      "Body/secondary text should be >=12px; labels and explanatory text should be at least 10px.",
    );

    // ---------- 加严检查（视觉与可访问性客观项）：fail 只放明确错误，风格类放 warn ----------

    // 检查 8：accessible-names（fail）
    const accessibleNames = probeObject(staticProbes.accessibleNames);
    if (!accessibleNames) {
      pushCheck(
        'accessible-names',
        'fail',
        `Cannot complete accessible-name checks: ${errorMessage(staticProbes.accessibleNames.error)}`,
        '',
        "Ensure page scripts can execute and the DOM is readable, then retry.",
      );
    } else {
      const violations = Array.isArray(accessibleNames.violations) ? accessibleNames.violations : [];
      const checked = Number(accessibleNames.checked) || 0;
      const pass = violations.length === 0;
      metrics.accessibleNameViolations = violations.length;
      pushCheck(
        'accessible-names',
        pass ? 'info' : 'fail',
        pass ? `All ${checked} interactive elements have accessible names.` : `${violations.length} interactive elements lack accessible names.`,
        violations.slice(0, 5).map((item) => `${item.element || 'element'} (${item.reason || 'missing-accessible-name'})`).join("; "),
        "Give buttons, links, and inputs visible text, aria-label, aria-labelledby, or an associated <label>; icon-only buttons require aria-label.",
      );
    }

    // 检查 9：image-alt（fail）
    const imageAlt = probeObject(staticProbes.imageAlt);
    if (!imageAlt) {
      pushCheck(
        'image-alt',
        'fail',
        `Cannot complete image-alt checks: ${errorMessage(staticProbes.imageAlt.error)}`,
        '',
        "Ensure page scripts can execute and the DOM is readable, then retry.",
      );
    } else {
      const violations = Array.isArray(imageAlt.violations) ? imageAlt.violations : [];
      const checked = Number(imageAlt.checked) || 0;
      const pass = violations.length === 0;
      metrics.imageAltViolations = violations.length;
      pushCheck(
        'image-alt',
        pass ? 'info' : 'fail',
        pass ? `All ${checked} images have nonempty alt text or role=presentation.` : `${violations.length} images lack nonempty alt text.`,
        violations.slice(0, 5).map((item) => `${item.element || 'img'}${item.src ? ` src=${item.src}` : ''}`).join("; "),
        "Give content images descriptive alt text; mark purely decorative images with role=\"presentation\" (or alt=\"\" after confirming they are decorative).",
      );
    }

    // 检查 10：heading-structure（warn）
    const headings = probeObject(staticProbes.headings);
    if (!headings) {
      pushCheck(
        'heading-structure',
        'warn',
        `Cannot complete heading-structure checks: ${errorMessage(staticProbes.headings.error)}`,
        '',
        "Ensure page scripts can execute and the DOM is readable, then retry.",
      );
    } else {
      const issues = Array.isArray(headings.issues) ? headings.issues : [];
      const levels = Array.isArray(headings.levels) ? headings.levels : [];
      const pass = issues.length === 0;
      metrics.headingIssues = issues.length;
      pushCheck(
        'heading-structure',
        pass ? 'info' : 'warn',
        pass
          ? `Heading structure is valid (${Number(headings.count) || 0} headings, h1 count: ${Number(headings.h1Count) || 0}).`
          : `Heading structure has ${issues.length} issues (warning, nonblocking).`,
        [`levels=${levels.slice(0, 20).join('>') || "No headings"}`, issues.slice(0, 5).join("; ")].filter(Boolean).join("; "),
        "Keep one h1 on the page and progress through heading levels sequentially (h1→h2→h3), without skipping levels.",
      );
    }

    // 检查 11：contrast（warn）
    const contrast = probeObject(viewportA11y.contrast);
    if (!contrast) {
      pushCheck(
        'contrast',
        'warn',
        "Contrast checks are incomplete (no data from the 1440px breakpoint).",
        errorMessage(viewportA11y.contrast && viewportA11y.contrast.error),
        "Ensure page scripts can execute; contrast is approximated from computed color/backgroundColor.",
      );
    } else {
      const failures = Array.isArray(contrast.failures) ? contrast.failures : [];
      const failureCount = Number(contrast.failureCount) || failures.length;
      const checked = Number(contrast.checked) || 0;
      const sampled = Number(contrast.sampled) || 0;
      const pass = failureCount === 0;
      metrics.contrastFailures = failureCount;
      pushCheck(
        'contrast',
        pass ? 'info' : 'warn',
        pass
          ? `Sampled ${sampled} text nodes (${checked} measurable); contrast meets WCAG AA.`
          : `${failureCount}/${checked} body-text instances fall below the WCAG AA contrast threshold (warning, nonblocking).`,
        failures.slice(0, 3)
          .map((item) => `${item.element} ${item.fontSize}px ${item.color} on ${item.background} ratio=${item.ratio}<${item.required} «${item.text}»`)
          .join("; "),
        "Body/secondary text needs contrast >=4.5:1 (large text >=18px needs >=3:1); avoid light gray text on light backgrounds.",
      );
    }

    // 检查 12：tap-targets（warn，1280 断点）
    const tapTargets = probeObject(viewportA11y.tapTargets);
    if (!tapTargets) {
      pushCheck(
        'tap-targets',
        'warn',
        "Interactive-element sizes were not obtained at the 1280px breakpoint (check incomplete).",
        errorMessage(viewportA11y.tapTargets && viewportA11y.tapTargets.error),
        "Ensure the 1280px breakpoint probe can execute, then retry.",
      );
    } else {
      const tooSmall = Array.isArray(tapTargets.tooSmall) ? tapTargets.tooSmall : [];
      const tooSmallCount = Number(tapTargets.tooSmallCount) || tooSmall.length;
      const checked = Number(tapTargets.checked) || 0;
      const pass = tooSmallCount === 0;
      metrics.tapTargetViolations = tooSmallCount;
      pushCheck(
        'tap-targets',
        pass ? 'info' : 'warn',
        pass
          ? `At the 1280px breakpoint, all ${checked} interactive elements are at least ${MIN_TAP_TARGET_PX}×${MIN_TAP_TARGET_PX}px.`
          : `${tooSmallCount} interactive elements at the 1280px breakpoint are smaller than ${MIN_TAP_TARGET_PX}×${MIN_TAP_TARGET_PX}px (warning, nonblocking).`,
        tooSmall.slice(0, 5).map((item) => `${item.element} ${item.width}×${item.height}px «${item.text}»`).join("; "),
        "Give small icon buttons enough padding for comfortable pointer use.",
      );
    }

    // 检查 13：focus-visible（warn）
    const focusStyles = probeObject(viewportA11y.focusStyles);
    if (!focusStyles) {
      pushCheck(
        'focus-visible',
        'warn',
        "Focus-visibility checks are incomplete.",
        errorMessage(viewportA11y.focusStyles && viewportA11y.focusStyles.error),
        "Ensure page scripts can execute and stylesheets are readable, then retry.",
      );
    } else {
      const interactiveCount = Number(focusStyles.interactiveCount) || 0;
      const sampled = Number(focusStyles.sampled) || 0;
      const changedCount = Number(focusStyles.changedCount) || 0;
      const outlineDisabledRules = Number(focusStyles.outlineDisabledRules) || 0;
      const focusReplacementRules = Number(focusStyles.focusReplacementRules) || 0;
      const focusSelectors = Array.isArray(focusStyles.focusSelectors) ? focusStyles.focusSelectors : [];
      // 只有「明确禁用了 outline 且没有任何焦点替代」才 warn；默认 UA 焦点环不算问题。
      const missingIndicator = interactiveCount > 0
        && outlineDisabledRules > 0
        && focusReplacementRules === 0
        && changedCount === 0;
      metrics.focusIndicatorMissing = missingIndicator;
      pushCheck(
        'focus-visible',
        missingIndicator ? 'warn' : 'info',
        missingIndicator
          ? "Stylesheets disable outline without a :focus/:focus-visible replacement (warning, nonblocking)."
          : `Focus visibility is valid (sampled ${sampled}/${interactiveCount}, style changes after focus: ${changedCount} elements).`,
        `outlineDisabledRules=${outlineDisabledRules}; focusReplacementRules=${focusReplacementRules}; changed=${changedCount}/${sampled}${focusSelectors.length > 0 ? `; selectors=${focusSelectors.slice(0, 3).join(',')}` : ''}`,
        "Avoid global outline:none; for custom focus styles, provide :focus-visible { outline: 2px solid ... } or a box-shadow replacement.",
      );
    }

    // 检查 14：duplicate-ids（fail）
    const duplicateIds = probeObject(staticProbes.duplicateIds);
    if (!duplicateIds) {
      pushCheck(
        'duplicate-ids',
        'fail',
        `Cannot complete duplicate-id checks: ${errorMessage(staticProbes.duplicateIds.error)}`,
        '',
        "Ensure page scripts can execute and the DOM is readable, then retry.",
      );
    } else {
      const duplicates = Array.isArray(duplicateIds.duplicates) ? duplicateIds.duplicates : [];
      const totalIds = Number(duplicateIds.totalIds) || 0;
      const pass = duplicates.length === 0;
      metrics.duplicateIdCount = duplicates.length;
      pushCheck(
        'duplicate-ids',
        pass ? 'info' : 'fail',
        pass ? `No duplicate ids (${totalIds} ids total).` : `Found ${duplicates.length} duplicate ids.`,
        duplicates.slice(0, 5).map((item) => `${item.id}×${item.count}`).join("; "),
        "Ids must be unique across the page; duplicates break <label for>/aria-labelledby associations and script queries.",
      );
    }

    // 检查 15：no-broken-inline-links（warn）
    const inlineLinks = probeObject(staticProbes.inlineLinks);
    if (!inlineLinks) {
      pushCheck(
        'no-broken-inline-links',
        'warn',
        "Placeholder-link checks are incomplete.",
        errorMessage(staticProbes.inlineLinks.error),
        "Ensure page scripts can execute and the DOM is readable, then retry.",
      );
    } else {
      const placeholders = Array.isArray(inlineLinks.placeholders) ? inlineLinks.placeholders : [];
      const placeholderCount = Number(inlineLinks.placeholderCount) || placeholders.length;
      const totalLinks = Number(inlineLinks.totalLinks) || 0;
      const pass = placeholderCount <= INLINE_LINK_PLACEHOLDER_THRESHOLD;
      metrics.inlinePlaceholderLinks = placeholderCount;
      pushCheck(
        'no-broken-inline-links',
        pass ? 'info' : 'warn',
        pass
          ? `No placeholder/empty links (${totalLinks} links total).`
          : `${placeholderCount} links use href="#" or javascript: (warning, nonblocking).`,
        placeholders.slice(0, 5).map((item) => `href=${item.href} «${item.text}»`).join("; "),
        "Use <button> for actions without navigation; provide a real href for navigation links.",
      );
    }
  };

  try {
    if (browser) {
      await runInBrowser(browser);
    } else {
      await withBrowser(browserOptions || {}, runInBrowser);
    }
  } catch (error) {
    // 启动失败 / 导航失败 / CDP 中断：真实失败，不伪造通过。
    pushCheck(
      'browser-run',
      'fail',
      `Browser hard checks failed: ${errorMessage(error)}`,
      error && error.code ? `code=${error.code}` : '',
      (error && error.fixHint) || "Ensure Chrome/Edge is installed locally (or set CHROME_PATH) and the preview service is running, then retry.",
    );
  }

  // 检查 6.6：change-scope（变更范围合同：冻结 REQ 语义不变 + 白名单外代码不动 + UI 白名单）
  const changeScopeCheck = () => {
    let scopeNonce = null;
    try { scopeNonce = JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8')).scopeNonce || null; } catch { scopeNonce = null; }
    const scopeResult = verifyChangeScope(projectDir, readSource('requirements.md') || '', scopeNonce);
    if (!scopeResult.declared) {
      let pendingChange = false;
      try { pendingChange = Boolean(JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8')).pendingChange); } catch { pendingChange = false; }
      return { id: 'change-scope', level: pendingChange ? 'fail' : 'info', message: pendingChange ? "This is a change task, but no change-scope contract is declared." : "No change-scope contract is declared (initial version/ordinary iteration).", evidence: '', suggestion: "Before a destructive change, call declare_change_scope to declare target REQs, frozen REQs, allowed files, and allowed new UI." };
    }
    metrics.changeScope = { ok: scopeResult.ok, violations: scopeResult.violations.length, warnings: scopeResult.warnings.length, targetReqIds: scopeResult.targetReqIds, frozenReqIds: scopeResult.frozenReqIds };
    if (!scopeResult.ok) {
      const parts = scopeResult.violations.map((item) => {
        if (item.type === 'frozen-req-changed') return `Frozen REQs changed: ${item.reqId}`;
        if (item.type === 'frozen-req-missing') return `Frozen REQs missing: ${item.reqId}`;
        if (item.type === 'target-req-missing') return `Target REQs missing: ${item.reqId}`;
        if (item.type === 'file-outside-scope') return `Files outside the allowlist changed: ${item.files.join(", ")}`;
        return item.type;
      });
      return { id: 'change-scope', level: 'fail', message: `Change-scope contract has ${parts.length} violations: ${parts.slice(0, 4).join("; ")}`, evidence: parts.join("; "), suggestion: "Revert out-of-scope changes; if a wider scope is necessary, ask_user first and declare_change_scope again." };
    }
    if (scopeResult.warnings.length) {
      const guides = scopeResult.warnings.flatMap((item) => item.guides || []);
      return { id: 'change-scope', level: 'warn', message: `New UI markers outside the allowlist: ${guides.slice(0, 6).join(", ")}`, evidence: guides.join(", "), suggestion: "Remove unauthorized UI elements, or confirm with the user before adding them to allowedNewUi and declaring the scope again." };
    }
    return { id: 'change-scope', level: 'info', message: `Scope contract passed: targets ${scopeResult.targetReqIds.join(", ")}; frozen ${scopeResult.frozenReqIds.length} REQs unchanged; all changes are within the allowlist.`, evidence: '', suggestion: '' };
  };
  reportChecks.push(changeScopeCheck());

  // 检查 6.65：change-log（变更记录：有历史版本/锁定时，CHANGE.md 必须覆盖实际改动文件与未改项）
  const changeLogCheck = () => {
    const revisionsRoot = path.join(projectDir, 'revisions');
    let revisionNames = [];
    try {
      revisionNames = fs.readdirSync(revisionsRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && /^rev_\d+$/.test(entry.name))
        .map((entry) => entry.name)
        .sort();
    } catch { revisionNames = []; }
    const moduleData = readModulesFile(projectDir);
    const hasLockHistory = Boolean(moduleData && ((Array.isArray(moduleData.locks) && moduleData.locks.length) || (Array.isArray(moduleData.unlocks) && moduleData.unlocks.length)));
    const changeMarkdown = readSource('CHANGE.md') || '';
    if (!changeMarkdown.trim()) {
      if (revisionNames.length >= 2 || hasLockHistory) {
        metrics.changeLog = { exists: false, revisions: revisionNames.length };
        return {
          id: 'change-log', level: 'warn',
          message: "Historical versions/locked operations exist, but the CHANGE.md change record is missing.",
          evidence: `revisions=${revisionNames.length}, locks=${hasLockHistory ? 'yes' : 'no'}`,
          suggestion: "Write CHANGE.md with target changes (file/area before→after), individual confirmation of unchanged requirements, locked-module checks, and regression evidence; name every changed file.",
        };
      }
      return { id: 'change-log', level: 'info', message: "Initial delivery does not require CHANGE.md.", evidence: '', suggestion: '' };
    }
    // 有 CHANGE.md：对比最近两个 revision 的代码文件改动，检查是否在 CHANGE.md 中被点名
    const changedFiles = [];
    if (revisionNames.length >= 2) {
      const latest = revisionNames[revisionNames.length - 1];
      const previous = revisionNames[revisionNames.length - 2];
      const hashDir = (revision) => {
        const root = path.join(revisionsRoot, revision);
        const result = new Map();
        const walk = (dir) => {
          let entries = [];
          try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
          for (const entry of entries) {
            const absolute = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(absolute);
            else if (entry.isFile()) {
              const rel = path.relative(root, absolute).replace(/\\/g, '/');
              if (!/\.(js|mjs|html|css)$/.test(rel)) continue;
              try { result.set(rel, crypto.createHash('sha256').update(fs.readFileSync(absolute)).digest('hex')); } catch { result.set(rel, null); }
            }
          }
        };
        walk(root);
        return result;
      };
      const before = hashDir(previous);
      const after = hashDir(latest);
      for (const file of new Set([...before.keys(), ...after.keys()])) {
        if (before.get(file) !== after.get(file)) changedFiles.push(file);
      }
    }
    const missing = changedFiles.filter((file) => !changeMarkdown.includes(file));
    metrics.changeLog = { exists: true, revisions: revisionNames.length, changedFiles: changedFiles.length, missing: missing.length };
    if (missing.length) {
      return {
        id: 'change-log', level: 'warn',
        message: `CHANGE.md does not name ${missing.length}/${changedFiles.length} code files that actually changed: ${missing.slice(0, 5).join(", ")}`,
        evidence: missing.slice(0, 10).join(", "),
        suggestion: "List every changed file in CHANGE.md's change section (including added/deleted files, helper scripts, metadata, and design); list locked, seed, and helper file changes separately.",
      };
    }
    return { id: 'change-log', level: 'info', message: `CHANGE.md covers ${changedFiles.length} code files that actually changed.`, evidence: '', suggestion: '' };
  };
  reportChecks.push(changeLogCheck());

  // 检查 6.7：module-lock（功能模块锁定：锁定模块的文件哈希不可变化）
  const moduleLockCheck = () => {
    const moduleData = readModulesFile(projectDir);
    if (!moduleData || !Array.isArray(moduleData.modules) || !moduleData.modules.length) {
      return {
        id: 'module-lock', level: 'info',
        message: "No functional modules are declared (lock checks skipped).",
        evidence: '',
        suggestion: "Call declare_modules during requirements work to declare functional modules; after the user locks a module, any change to its files will be blocked.",
      };
    }
    const requirementText = readSource('requirements.md') || '';
    const verify = verifyLockedModules(projectDir, moduleData, requirementText);
    const normalizedModules = Array.isArray(moduleData.modules) ? moduleData.modules : [];
    const owners = new Map();
    for (const module of normalizedModules) {
      for (const file of module.files || []) {
        if (String(file).includes('*')) continue;
        if (!owners.has(file)) owners.set(file, new Set());
        owners.get(file).add(module.id);
      }
    }
    const allShared = [...owners.entries()].filter(([file, ids]) => ids.size > 1 && !['index.html', 'styles.css'].includes(file)).map(([file, ids]) => `${file}(${[...ids].join(',')})`);
    if (allShared.length && !verify.violations.length) {
      return {
        id: 'module-lock', level: 'warn',
        message: `Functional modules share code files: ${allShared.slice(0, 4).join("; ")}; locks can enforce REQ semantics, but cannot isolate the code.`,
        evidence: '',
        suggestion: "Split shared files into modules/<module>.js (index.html/styles.css may be shared), then call declare_modules; otherwise, change isolation requires manual CHANGE.md review.",
      };
    }
    const lockedCount = Array.isArray(moduleData.locked) ? moduleData.locked.length : 0;
    metrics.moduleLock = { modules: moduleData.modules.length, locked: lockedCount, violations: verify.violations.length, sharedFiles: (verify.sharedFiles || []).length };
    if (!lockedCount) {
      return { id: 'module-lock', level: 'info', message: `Declared ${moduleData.modules.length} functional modules (none are currently locked).`, evidence: '', suggestion: '' };
    }
    if (verify.violations.length) {
      return {
        id: 'module-lock', level: 'fail',
        message: `Locked modules changed: ${verify.violations.length} violations (affecting ${verify.changedModules.join(", ")}).`,
        evidence: verify.violations.slice(0, 6).map((item) => `${item.moduleId}:${item.file}(${item.reason})`).join("; "),
        suggestion: "Revert changes to locked modules; if changes are necessary, use ask_user to have the user unlock the affected modules first (confirm related changes together).",
      };
    }
    const shared = verify.sharedFiles && verify.sharedFiles.length
      ? `; ${new Set(verify.sharedFiles.map((item) => item.file)).size} shared files cannot be isolated by module (split module files as recommended)`
      : '';
    return { id: 'module-lock', level: shared ? 'warn' : 'info', message: `Locked-module REQs and exclusive files are unchanged (${lockedCount} locked / ${moduleData.modules.length} modules)${shared}.`, evidence: '', suggestion: shared ? "Split shared files into module-exclusive files, or document module changes in CHANGE.md for manual review." : '' };
  };
  reportChecks.push(moduleLockCheck());

  // 检查 6.75：requirement-quality（需求文档治理：版本/原话/假设/不做范围/每条 REQ 规则与验收深度）
  const requirementQualityCheck = () => {
    if (confirmedSource) return adoptedSourceReplacement('requirement-quality');
    const markdown = readSource('requirements.md') || '';
    if (!markdown.trim()) {
      return { id: 'requirement-quality', level: 'fail', message: "requirements.md is missing.", evidence: '', suggestion: "Write the requirements document first (original user input→REQs→acceptance→assumptions→out of scope)." };
    }
    const reqs = String(markdown).split('\n').filter((line) => /^\s*(#{2,4}\s*)?REQ-\d+/i.test(line.trim()) || /^-\s*REQ-\d+/.test(line.trim()));
    // Count the current Markdown section only. The IR renderer writes “暂无” when there are no assumptions.
    const sections = markdown.split(/^#{1,6}\s+/m);
    const bullets = (heading) => {
      const section = sections.find(text => heading.test(text.split('\n', 1)[0]));
      return section?.split('\n').slice(1).filter(line => /^\s*[-*]\s+(?!暂无\s*$|none\s*$)\S/i.test(line)).length ?? 0;
    };
    const hasHeader = /(版本|日期|状态|更新于|v\d+\.\d+)/.test(markdown.slice(0, 600));
    const hasOriginal = /(用户原话|原始需求|用户要求)/.test(markdown);
    const hasAssumptions = /(假设|assumption)/i.test(markdown);
    const assumptionCount = bullets(/假设|assumption/i);
    const hasOutOfScope = /(不做|非目标|范围外|out of scope)/i.test(markdown);
    const outOfScopeCount = bullets(/不做|非目标|范围外|out of scope/i);
    const missingSource = reqs.filter((line, index, all) => {
      const start = markdown.indexOf(line);
      const next = all[index + 1] ? markdown.indexOf(all[index + 1]) : markdown.length;
      return !/(来源|用户原话)/.test(markdown.slice(start, next));
    }).length;
    const missingRule = reqs.filter((line, index, all) => {
      const start = markdown.indexOf(line);
      const next = all[index + 1] ? markdown.indexOf(all[index + 1]) : markdown.length;
      const body = markdown.slice(start, next);
      return !/(规则|描述|行为|边界)/.test(body) && !/验收/.test(body);
    }).length;
    const issues = [
      !hasHeader ? "Missing version/date/status header" : '',
      !hasOriginal ? "Missing original-user-input section" : '',
      !hasAssumptions ? "Missing AI-assumptions section" : '',
      !hasOutOfScope ? "Missing out-of-scope section" : '',
      hasOutOfScope && outOfScopeCount < 2 ? `Insufficient out-of-scope entries (${outOfScopeCount} entries; at least 2 recommended)` : '',
      missingSource > 0 ? `${missingSource} REQs lack source annotations` : '',
      missingRule > 0 ? `${missingRule} REQs lack detailed rules/acceptance criteria` : '',
      reqs.length === 0 ? "Missing requirements mapped to the user input" : '',
    ].filter(Boolean);
    metrics.requirementQuality = { reqCount: reqs.length, issues: issues.length, assumptionCount, outOfScopeCount };
    if (!issues.length) {
      return { id: 'requirement-quality', level: 'info', message: `Requirements-document governance is complete (${reqs.length} REQs, ${assumptionCount} assumptions, ${outOfScopeCount} out-of-scope entries).`, evidence: '', suggestion: '' };
    }
    return {
      id: 'requirement-quality', level: 'warn',
      message: `Requirements-document governance has ${issues.length} items to complete: ${issues.slice(0, 5).join("; ")}`,
      evidence: issues.join("; "),
      suggestion: "Add a version/date/status header, original-input mappings, an AI-assumptions section (state when none), out-of-scope entries (>=2), and source, rules and acceptance for each actual REQ.",
    };
  };
  reportChecks.push(requirementQualityCheck());

  // 检查 6.75：asset-manifest（参考资产管线：manifest 与文件一致、无外链、sha256 可校验）
  const assetManifestCheck = () => {
    const manifestPath = path.join(projectDir, 'workspace', 'assets', 'manifest.json');
    let manifest = null;
    try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { manifest = null; }
    if (!manifest) return { id: 'asset-manifest', level: 'info', message: "The reference-asset pipeline is unused (no assets/manifest.json).", evidence: '', suggestion: "When the user uploads reference images, use ingest_reference_assets to include them in assets/ and write the manifest." };
    if (manifest.schema !== 'aisep-assets/1' || !Array.isArray(manifest.assets)) {
      return { id: 'asset-manifest', level: 'fail', message: "assets/manifest.json has an invalid format (schema=aisep-assets/1 and an assets array are required).", evidence: '', suggestion: "Regenerate it with ingest_reference_assets." };
    }
    const issues = [];
    for (const asset of manifest.assets) {
      if (!asset || !asset.path) { issues.push("An asset is missing its path"); continue; }
      if (/^([a-z]+:)?\/\//i.test(asset.path)) { issues.push(`Assets cannot use external links: ${asset.path}`); continue; }
      const absolute = path.join(projectDir, 'workspace', asset.path);
      if (!fs.existsSync(absolute)) { issues.push(`Asset file is missing: ${asset.path}`); continue; }
      try {
        const buffer = fs.readFileSync(absolute);
        const sha = crypto.createHash('sha256').update(buffer).digest('hex');
        if (asset.sha256 && sha !== asset.sha256) issues.push(`Asset hash mismatch: ${asset.path}`);
        if (asset.bytes && buffer.length !== asset.bytes) issues.push(`Asset size mismatch: ${asset.path}`);
      } catch { issues.push(`Asset cannot be read: ${asset.path}`); }
    }
    let tokens = null;
    try { tokens = JSON.parse(fs.readFileSync(path.join(projectDir, 'workspace', 'assets', 'tokens.json'), 'utf8')); } catch { tokens = null; }
    if (tokens) {
      if (tokens.schema !== 'aisep-design-tokens/1' || !Array.isArray(tokens.palette) || !tokens.palette.length) issues.push("assets/tokens.json has an invalid format");
      else for (const color of tokens.palette) {
        if (!color || !/^#[0-9a-f]{6}$/i.test(String(color.hex || ''))) issues.push(`Invalid token color: ${JSON.stringify(color)}`);
      }
    }
    metrics.assetManifest = { assets: manifest.assets.length, tokens: tokens ? tokens.palette.length : 0, issues: issues.length };
    if (issues.length) return { id: 'asset-manifest', level: 'fail', message: `Reference-asset consistency has ${issues.length} issues: ${issues.slice(0, 3).join("; ")}`, evidence: issues.join("; "), suggestion: "Ingest the assets again or fix the manifest/files." };
    return { id: 'asset-manifest', level: 'info', message: `Reference-asset manifest passed (${manifest.assets.length} entries, files/hashes match).`, evidence: '', suggestion: '' };
  };
  reportChecks.push(assetManifestCheck());

  // 检查 6.77：requirement-ir（结构化需求 IR：禁止绕过 IR 手改 requirements.md；冻结后变更告警）
  const requirementIrCheck = () => {
    if (confirmedSource) return adoptedSourceReplacement('requirement-ir');
    let ir = null;
    try { ir = JSON.parse(fs.readFileSync(path.join(projectDir, 'requirements-ir.json'), 'utf8')); } catch { ir = null; }
    let projectMeta = null;
    try { projectMeta = JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8')); } catch { projectMeta = null; }
    if (!ir && projectMeta && projectMeta.irRequired) {
      return { id: 'requirement-ir', level: 'fail', message: "New projects require structured requirements IR, but requirements-ir.json is missing.", evidence: '', suggestion: "Call write_requirements_ir to write the IR and freeze_requirements_ir before continuing implementation/delivery." };
    }
    if (!ir) {
      return { id: 'requirement-ir', level: 'warn', message: "Structured requirements IR is unused (requirements.md may be freely rewritten, so stability cannot be guaranteed).", evidence: '', suggestion: "Call write_requirements_ir first (original input→REQ sources/rules/acceptance), then freeze_requirements_ir after user confirmation; edit the IR and render again for requirement changes." };
    }
    if (ir.schema !== 'aisep-requirement-ir/1') {
      return { id: 'requirement-ir', level: 'info', message: "Legacy requirements-ir.json detected (IR render-consistency validation is disabled).", evidence: '', suggestion: '' };
    }
    const { ir: normalized, issues } = normalizeRequirementIR(ir);
    if (issues.length) {
      metrics.requirementIr = { issues: issues.length };
      return { id: 'requirement-ir', level: 'fail', message: `Requirements IR validation failed: ${issues.slice(0, 4).join("; ")}`, evidence: issues.join("; "), suggestion: "Fix the IR (sourceRefs/rules/acceptance/original-input coverage), then call write_requirements_ir again." };
    }
    const rendered = renderRequirementsMarkdown(normalized);
    const current = readSource('requirements.md') || '';
    metrics.requirementIr = { frozen: Boolean(ir.frozenHash), changedAfterFreeze: Boolean(ir.frozenHash && requirementIRHash(normalized) !== ir.frozenHash) };
    if (current.trim() !== rendered.trim()) {
      return { id: 'requirement-ir', level: 'fail', message: "requirements.md differs from the IR rendering (possible manual requirements edits bypassing the IR).", evidence: "Call write_requirements_ir to render again", suggestion: "Requirement changes must update the IR and use the tool to render requirements.md; do not edit requirements.md directly." };
    }
    if (ir.frozenHash && requirementIRHash(normalized) !== ir.frozenHash) {
      return { id: 'requirement-ir', level: 'warn', message: "The requirements IR changed after freezing; user confirmation and another freeze are required.", evidence: '', suggestion: "Show the requirements diff to the user, then call freeze_requirements_ir after confirmation." };
    }
    if (projectMeta && projectMeta.irRequired && !ir.frozenHash) {
      return { id: 'requirement-ir', level: 'fail', message: "New-project requirements IR must be frozen with freeze_requirements_ir before delivery.", evidence: '', suggestion: "Call freeze_requirements_ir after the user confirms the requirements." };
    }
    if (!ir.frozenHash) {
      return { id: 'requirement-ir', level: 'warn', message: `Requirements IR is in use but is not frozen: ${normalized.requirements.filter((item) => item.status === 'active').length} active REQs.`, evidence: '', suggestion: "Call freeze_requirements_ir after the user confirms the requirements." };
    }
    return { id: 'requirement-ir', level: 'info', message: `Requirements IR is in use and frozen: ${normalized.requirements.filter((item) => item.status === 'active').length} active REQs.`, evidence: '', suggestion: '' };
  };
  reportChecks.push(requirementIrCheck());

  // 检查 6.78：domain-candidate（DSL 投影候选/编译/coverage 闸门）
  // dslRequired=false 的项目不新增任何输出，保持既有 hard-checks 列表/计数不变。
  {
    const dslMeta = readJsonIfExists(path.join(projectDir, 'project.json'));
    if (dslMeta && dslMeta.dslRequired === true) {
      reportChecks.push(adoptedSourceReplacement('domain-candidate') || checkDomainCandidate({ projectDir, projectMeta: dslMeta }));
    }
  }

  // 检查 6.79：plan（新项目实现前必须有 PLAN.md + 独立评审；旧项目兼容；rdl 项目必须绑定当前开发输入）
  const planCheck = () => {
    let projectMeta = null;
    try { projectMeta = JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8')); } catch { projectMeta = null; }
    const rdl = projectMeta && projectMeta.rdlMode && projectMeta.rdlMode.mode === RDL_PROJECT_MODE;
    const gate = verifyPlanGate({ projectDir, projectMeta, required: rdl || Boolean(projectMeta && projectMeta.irRequired && projectMeta.deliveryMode !== 'fast') });
    return { id: 'plan', level: gate.level, message: gate.message, evidence: '', suggestion: gate.suggestion };
  };
  reportChecks.push(planCheck());

  // 检查 6.80：prototype-review（独立并行评审：需求覆盖 + 前端质量；哈希匹配时 P0 阻断）
  const prototypeReviewCheck = () => {
    if (confirmedSource) return adoptedSourceReplacement('prototype-review');
    const requirements = readSource('requirements.md') || '';
    const files = {};
    let totalChars = 0;
    let entries = [];
    try {
      if (workspace && typeof workspace.listFiles === 'function') entries = workspace.listFiles(pid);
      else entries = fs.readdirSync(path.join(projectDir, 'workspace'), { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => ({ path: entry.name }));
    } catch { entries = []; }
    for (const entry of entries) {
      const name = String(entry.path || entry.name || '');
      if (!name || name === 'requirements.md' || !isReviewSnapshotFile(name)) continue;
      const text = readSource(name) || '';
      if (!text) continue;
      const budgeted = text.slice(0, 40000);
      if (totalChars + budgeted.length > 160000) break;
      files[name] = budgeted;
      totalChars += budgeted.length;
    }
    const currentHash = prototypeReviewHash({ requirements, files });
    let projectMeta = null;
    try { projectMeta = JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8')); } catch { projectMeta = null; }
    const gate = verifyPrototypeReview({ projectDir, currentHash, required: Boolean(projectMeta && projectMeta.irRequired && projectMeta.deliveryMode !== 'fast') });
    return { id: 'prototype-review', level: gate.level, message: gate.message, evidence: '', suggestion: gate.suggestion };
  };
  reportChecks.push(prototypeReviewCheck());

  // 检查 6.78：requirement-consistency（规格一致性：内部术语/旧阈值引用/文档结构）
  const requirementConsistencyCheck = () => {
    if (confirmedSource) return adoptedSourceReplacement('requirement-consistency');
    const markdown = readSource('requirements.md') || '';
    const issues = [];
    const failIssues = [];
    const warnIssues = [];
    const internalMatches = [...String(markdown).matchAll(/module-lock|scope\.json|sha256|declare_change_scope|data-guide|data-req|rev_\d+|checks\/|第[0-9一二三四五]+[轮条点]|修复轮|净化|ask_user|askUser|Headless|headless|aria-[a-z]+|class=|chips?|pill|toast|dialog|\bDOM\b|\bHTML\b|\bCSS\b/g)].map((match) => match[0]);
    if (internalMatches.length) warnIssues.push(`Specification prose includes internal terms/iteration numbers/implementation details: ${[...new Set(internalMatches)].slice(0, 8).join(", ")}`);
    // 单一事实源：同一指标出现多个不同数值（忽略历史/变更记录行）
    const bodyText = String(markdown)
      .split('\n')
      .filter((line) => !/(历史|变更记录|v1\.0|已作废|原 v1|旧值)/i.test(line))
      .join('\n');
    const collect = (regex) => [...bodyText.matchAll(regex)].map((match) => Number(match[1]));
    const limitValues = [...new Set([...collect(/已借\s*\d+\s*\/\s*(\d+)\s*本/g), ...collect(/(?:最多|上限|同时借)\s*(\d+)\s*本/g)])];
    if (limitValues.length > 1) warnIssues.push(`Conflicting borrowing limits (both ${limitValues.join(' / ')} books appear)`);
    const overdueValues = [...new Set([...collect(/(?:超过|阈值|大于)\s*(\d+)\s*天/g), ...collect(/(\d+)\s*天[^\n]{0,8}(?:逾期|算逾期|视作逾期)/g)])];
    if (overdueValues.length > 1) warnIssues.push(`Conflicting overdue thresholds (both ${overdueValues.join(' / ')} days appear)`);
    // 数据/文档冲突：演示数据「在借 N 条/本」超过当前上限，或配额分数 x/y 中 x>y
    const limit = limitValues.length ? Math.min(...limitValues) : null;
    if (limit !== null) {
      const activeCounts = collect(/(?:在借|借了|已借出)\s*(\d+)\s*[条本]/g);
      const over = activeCounts.filter((value) => value > limit);
      if (over.length) warnIssues.push(`Demo-data active loan count ${over.join(", ")} exceeds the current limit of ${limit} books (the document contradicts itself)`);
      for (const match of bodyText.matchAll(/(\d+)\s*\/\s*(\d+)\s*本/g)) {
        if (Number(match[1]) > Number(match[2])) { warnIssues.push(`Quota fraction ${match[1]}/${match[2]} books is impossible (exceeds the limit)`); break; }
      }
    }
    try {
      const revisionsRoot = path.join(projectDir, 'revisions');
      const revisionNames = fs.readdirSync(revisionsRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && /^rev_\d+$/.test(entry.name))
        .map((entry) => entry.name)
        .sort();
      if (revisionNames.length >= 2) {
        const scope = readScopeFile(projectDir);
        const frozen = scope && Array.isArray(scope.frozenReqIds) ? scope.frozenReqIds : [];
        if (frozen.length) {
          const extract = (root) => {
            const map = new Map();
            const walk = (dir) => {
              let entries = [];
              try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
              for (const entry of entries) {
                const absolute = path.join(dir, entry.name);
                if (entry.isDirectory()) walk(absolute);
                else if (entry.isFile() && /\.(js|mjs)$/.test(entry.name)) {
                  const content = fs.readFileSync(absolute, 'utf8');
                  for (const match of content.matchAll(/\b(?:const|let|var)\s+([A-Z][A-Z0-9_]*)\s*=\s*(\d+)/g)) map.set(match[1], Number(match[2]));
                }
              }
            };
            walk(root);
            return map;
          };
          const before = extract(path.join(revisionsRoot, revisionNames[revisionNames.length - 2]));
          const after = extract(path.join(revisionsRoot, revisionNames[revisionNames.length - 1]));
          const changed = [];
          for (const [name, value] of after) {
            if (before.has(name) && before.get(name) !== value) changed.push({ name, from: before.get(name), to: value });
          }
          if (changed.length) {
            const unitOf = (name) => {
              if (name.includes('DAY')) return '天';
              if (name.includes('LIMIT') || name.includes('MAX') || name.includes('ACTIVE')) return '本';
              if (name.includes('STOCK')) return '件';
              return null;
            };
            const parsed = new Map();
            {
              const lines = String(markdown).split('\n');
              let currentId = null;
              let buffer = [];
              const flush = () => {
                if (currentId) parsed.set(currentId, { id: currentId, text: buffer.join(' ') });
              };
              for (const line of lines) {
                const heading = line.match(/^\s*#{2,4}\s*(REQ-\d+)\b(.*)$/i);
                if (heading) { flush(); currentId = heading[1].toUpperCase(); buffer = [heading[2] || '']; continue; }
                if (currentId) buffer.push(line);
              }
              flush();
            }
            for (const reqId of frozen) {
              const item = parsed.get(reqId);
              if (!item) continue;
              const text = item.text;
              for (const change of changed) {
                const unit = unitOf(change.name);
                if (!unit) continue;
                if (new RegExp(`(?<![0-9])${change.from}\\s*${unit}`).test(text)) {
                  failIssues.push(`Frozen REQ ${reqId} still references the old threshold ${change.from}${unit} (${change.name} changed to ${change.to})`);
                }
              }
            }
          }
        }
      }
    } catch { /* 无法解析 revision/常量时跳过旧值检查 */ }
    if (!/(版本|日期|状态)/.test(markdown.slice(0, 600))) warnIssues.push("Missing document header (version/date/status)");
    if (!/(假设|assumption)/i.test(markdown)) warnIssues.push("Missing AI-assumptions section");
    if (!/(不做|非目标|范围外|out of scope)/i.test(markdown)) warnIssues.push("Missing out-of-scope section");
    metrics.requirementConsistency = { issues: failIssues.length + warnIssues.length };
    // 文档质量：重复粘贴验收、常见术语错误（盲评暴露的真实问题）
    const acceptanceLines = String(markdown)
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /^[-*]?\s*验收[:：]/.test(line) && line.length > 30);
    const acceptanceCounter = new Map();
    for (const line of acceptanceLines) acceptanceCounter.set(line, (acceptanceCounter.get(line) || 0) + 1);
    const repeatedAcceptance = [...acceptanceCounter.entries()].filter(([, count]) => count > 1);
    if (repeatedAcceptance.length) {
      failIssues.push(`Acceptance assertions repeat ${repeatedAcceptance.length} entire passages (identical text appears multiple times, suggesting copy/paste)`);
    }
    const termTypos = [];
    const typoMap = [['逆期', '逾期'], ['帐号', '账号'], ['登陆', '登录'], ['按扭', '按钮'], ['渲梁', '渲染']];
    for (const [wrong, correct] of typoMap) {
      if (String(markdown).includes(wrong)) termTypos.push(`${wrong}→${correct}`);
    }
    if (termTypos.length) failIssues.push(`Specification terminology errors: ${termTypos.join(", ")}`);
    // 记录数量分解必须与总数一致（盲评发现「共 5 条 / 未还 2+已归还 1+逾期 1」）
    for (const line of bodyText.split('\n')) {
      const totalMatch = /共\s*(\d+)\s*条/.exec(line);
      if (!totalMatch) continue;
      const total = Number(totalMatch[1]);
      const unpaid = /未还\s*(\d+)\s*条/.exec(line);
      const returned = /已归还\s*(\d+)\s*条/.exec(line);
      const overdue = /逾期\s*(\d+)\s*条/.exec(line);
      if (!unpaid || !returned) continue;
      const includeOverdue = total === Number(unpaid[1]) + Number(returned[1]);
      const excludeOverdue = overdue ? total === Number(unpaid[1]) + Number(returned[1]) + Number(overdue[1]) : false;
      if (!includeOverdue && !excludeOverdue) {
        failIssues.push(`Record-count breakdown differs from the total: ${total} total vs unreturned ${unpaid[1]} + returned ${returned[1]}${overdue ? ` + overdue ${overdue[1]}` : ''}`);
        break;
      }
    }
    const overdueTerms = ['逾期', '超期', '过期'].filter((term) => String(markdown).includes(term));
    if (overdueTerms.length > 1) warnIssues.push(`Mixed terminology: ${overdueTerms.join('/')} (use a consistent overdue term)`);
    // 假设与不做范围重复（同一项既标假设又标不做会让人不知道边界）
    const sectionLines = (heading) => {
      const lines = String(markdown).split('\n');
      const start = lines.findIndex((line) => new RegExp(`^#{1,6}\\s*${heading}`).test(line));
      if (start < 0) return [];
      const out = [];
      for (let i = start + 1; i < lines.length; i += 1) {
        if (/^#{1,6}\s+/.test(lines[i])) break;
        if (lines[i].trim()) out.push(lines[i].trim().replace(/^[-*]\s*/, ''));
      }
      return out;
    };
    const assumptions = sectionLines('AI 假设');
    const outOfScope = sectionLines('不做范围');
    for (const item of outOfScope) {
      const normalized = item.replace(/[（(].*?[)）]/g, '').trim();
      if (normalized.length >= 4 && assumptions.some((line) => line.includes(normalized) || normalized.includes(line.replace(/[（(].*?[)）]/g, '').trim()))) {
        warnIssues.push(`An assumption duplicates an out-of-scope entry: ${normalized.slice(0, 30)}`);
        break;
      }
    }
    if (failIssues.length) return { id: 'requirement-consistency', level: 'fail', message: `Specification consistency has ${failIssues.length} issues: ${failIssues.slice(0, 4).join("; ")}`, evidence: failIssues.join("; "), suggestion: "Describe user-visible behavior in specifications; after a change, use the impact matrix to rewrite affected REQs/examples/data tables; frozen REQs must not reference changed old thresholds." };    if (warnIssues.length) return { id: 'requirement-consistency', level: 'warn', message: `Specification structure needs completion: ${warnIssues.slice(0, 4).join("; ")}`, evidence: warnIssues.join("; "), suggestion: "Add a version/date/status header, AI assumptions, and out-of-scope entries." };
    return { id: 'requirement-consistency', level: 'info', message: "Specification consistency passed.", evidence: '', suggestion: '' };
  };
  reportChecks.push(requirementConsistencyCheck());

  // 检查 6.8：requirement-acceptance（需求验收：每个 active REQ 必须有验收标准与通过记录 + 来源可追溯）
  const requirementAcceptanceCheck = () => {
    if (confirmedSource) return adoptedSourceReplacement('requirement-acceptance');
    const total = requirementAcceptance.total;
    const id = 'requirement-acceptance';
    if (total === 0) {
      return {
        id,
        level: 'info',
        message: "No active requirements; requirement acceptance is skipped.",
        evidence: "No - REQ-x / ## REQ-x / | REQ-x | entries were parsed from requirements.md",
        suggestion: "Add an original-user-input section to requirements.md; use `## REQ-1 Description` entries with recognized source and acceptance markers describing reset→preconditions→steps→expected results.",
      };
    }
    const traceability = requirementAcceptance.traceability || {};
    const traceabilityIssues = [];
    if (!traceability.hasUserQuote) traceabilityIssues.push("Missing original-user-input/original-requirements section");
    if (Array.isArray(traceability.missingSource) && traceability.missingSource.length) {
      traceabilityIssues.push(`Missing source markers for ${traceability.missingSource.length} entries`);
    }
    if (requirementAcceptance.missingCriteria.length) {
      return {
        id,
        level: 'warn',
        message: `Requirement acceptance criteria are missing: ${requirementAcceptance.missingCriteria.length}/${total} REQs lack recognized acceptance assertions (required before delivery confirmation).${traceabilityIssues.length ? `Traceability: ${traceabilityIssues.join("; ")}.` : ''}`,
        evidence: `missing=${requirementAcceptance.missingCriteria.slice(0, 8).join(',')}`,
        suggestion: "Under each REQ, add an acceptance line describing reset/preconditions → actions → expected results, and a source reference to the original input or a recognized derived/pending-confirmation marker.",
      };
    }
    if (requirementAcceptance.failed.length) {
      return {
        id,
        level: 'warn',
        message: `Requirement acceptance failed: ${requirementAcceptance.failed.length}/${total} REQs are recorded as fail (must be fixed before delivery confirmation).`,
        evidence: `failed=${requirementAcceptance.failed.slice(0, 8).join(',')}`,
        suggestion: "After fixing, verify again with a browser/script and call record_acceptance again.",
      };
    }
    if (requirementAcceptance.missingAssertions && requirementAcceptance.missingAssertions.length) {
      return {
        id,
        level: 'warn',
        message: `Insufficient requirement acceptance assertions: ${requirementAcceptance.missingAssertions.length}/${total} REQs lack expected/actual/pass assertions (or contain failed assertions).`,
        evidence: `missingAssertions=${requirementAcceptance.missingAssertions.slice(0, 8).join(',')}`,
        suggestion: "Pass assertions:[{expected,actual,pass}] to record_acceptance; status=pass requires every assertion to have pass=true for machine verification.",
      };
    }
    if (requirementAcceptance.missingAtomic && requirementAcceptance.missingAtomic.length) {
      return {
        id,
        level: 'warn',
        message: `Requirement acceptance cases cannot be rerun independently: ${requirementAcceptance.missingAtomic.length}/${total} REQs lack atomic fields (startState/steps>=2/expected).`,
        evidence: `missingAtomic=${requirementAcceptance.missingAtomic.slice(0, 8).join(',')}`,
        suggestion: "Start each REQ independently from a reset/initial state; pass startState, steps (>=2), expected, and observed to record_acceptance.",
      };
    }
    if (requirementAcceptance.staleRecords && requirementAcceptance.staleRecords.length) {
      return {
        id,
        level: 'warn',
        message: `Requirement acceptance records are stale: ${requirementAcceptance.staleRecords.length}/${total} REQs have acceptance records for a different revision.`,
        evidence: `stale=${requirementAcceptance.staleRecords.slice(0, 8).join(',')}`,
        suggestion: "After final publication, walk through affected REQs again and call record_acceptance to bind evidence to the latest revision.",
      };
    }
    if (requirementAcceptance.timing && requirementAcceptance.timing.suspiciousCount > 0) {
      return {
        id,
        level: 'warn',
        message: `Suspicious requirement acceptance timestamps: adjacent records are less than 1.5s apart (${requirementAcceptance.timing.suspiciousCount} instances), possibly added later in a batch.`,
        evidence: (requirementAcceptance.timing.samples || []).join("; "),
        suggestion: "Record each REQ immediately after its walkthrough (do not add nine records in a final batch); if a script verifies them quickly, explicitly set method to script.",
      };
    }
    if (requirementAcceptance.missingArtifacts && requirementAcceptance.missingArtifacts.length) {
      return {
        id,
        level: 'warn',
        message: `Requirement acceptance evidence cannot be verified: ${requirementAcceptance.missingArtifacts.length}/${total} REQs have pass records without artifact evidence files.`,
        evidence: `missingArtifacts=${requirementAcceptance.missingArtifacts.slice(0, 8).join(',')}`,
        suggestion: "Call browser_screenshot to obtain a screenshot path, then record_acceptance({... , artifacts:[\"checks/agent-xx.png\"]}); the tool checks file existence and records sha256.",
      };
    }
    if (requirementAcceptance.missingEvidence.length) {
      let projectMeta = null;
      try { projectMeta = JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8')); } catch { projectMeta = null; }
      const required = Boolean(projectMeta && projectMeta.irRequired);
      return {
        id,
        level: required ? 'fail' : 'warn',
        message: `Insufficient requirement acceptance evidence: ${requirementAcceptance.missingEvidence.length}/${total} REQs have no verification records (required before delivery confirmation).`,
        evidence: `missingEvidence=${requirementAcceptance.missingEvidence.slice(0, 8).join(',')}`,
        suggestion: "Use browser_* to walk through each REQ main flow, take a screenshot, then call record_acceptance({reqId,status:\"pass\",method,evidence,artifacts}).",
      };
    }
    if (traceabilityIssues.length) {
      return {
        id,
        level: 'warn',
        message: `Requirement acceptance passed, but traceability is insufficient: ${traceabilityIssues.join("; ")}.`,
        evidence: `hasUserQuote=${Boolean(traceability.hasUserQuote)}; missingSource=${(traceability.missingSource || []).slice(0, 8).join(',')}`,
        suggestion: "Add an original-user-input section; give each REQ a recognized source reference to the corresponding input item, and mark derived or pending-confirmation requirements with the recognized markers.",
      };
    }
    return {
      id,
      level: 'info',
      message: `Requirement acceptance passed (${requirementAcceptance.verifiedCount}/${total} REQs have acceptance criteria, sources, and pass records).`,
      evidence: `coverageRate=${requirementAcceptance.coverageRate}`,
      suggestion: '',
    };
  };
  reportChecks.push(requirementAcceptanceCheck());

  // 检查 7：coverage（只报告不阻断）
  reportChecks.push(coverageCheck());

  // 检查 7.5：rdl 生成物合同（显式 rdl 项目模式才出现；legacy 项目的检查列表/计数完全不变）
  const rdlChecks = applyRdlDevelopmentChecks({ projectDir, workspaceDir: path.join(projectDir, 'workspace'), projectMeta: null, pushCheck, metrics });
  if (confirmedSource) {
    let sourceStillCurrent = false;
    try {
      const currentProject = readJsonIfExists(path.join(projectDir, 'project.json'));
      const current = readCurrentDevelopmentInput(projectDir, currentProject);
      sourceStillCurrent = current.record.sha256 === confirmedSource.record.sha256 &&
        current.record.input.inputHash === confirmedSource.record.input.inputHash &&
        current.source.bundle.hash === confirmedSource.source.bundle.hash && rdlChecks.applied;
      if (!sourceStillCurrent) throw Object.assign(new Error('The source or its execution gate changed during verification.'), {code: 'DEVELOPMENT_INPUT_CHANGED'});
    } catch (error) {
      pushCheck('adopted-requirements-source-current', 'fail',
        'The adopted requirements source changed during verification; source replacement cannot certify this report.',
        {code: error?.code || 'DEVELOPMENT_SOURCE_UNVERIFIED'},
        'Restore the current adopted source and rerun all implementation and browser checks.');
    }
    metrics.requirementAcceptance = {authority: 'rdl-generated-contracts', legacyRequired: false,
      status: sourceStillCurrent && rdlChecks.applied ? (rdlChecks.report.ok ? 'passed' : 'failed') : 'blocked',
      complete: sourceStillCurrent && rdlChecks.applied && rdlChecks.report.ok === true,
      scenarios: rdlChecks.report?.metrics?.scenarios ?? null};
  }

  return buildReport();
}



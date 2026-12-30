import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseUnique } from '../parse-unique.mjs';
import { validateUi } from '../ui-check.mjs';
import { productDesign } from './design.mjs';
import { diffRules, needsUi } from './change.mjs';
import { isCompleteDesign, viewDirection } from './view-design.mjs';
import { applyViewEdits, viewRevisionGuidance } from './view-revision.mjs';
import { includeVisualFoundation } from './visual-foundation.mjs';
import { uiBriefGuidance, uiPrompt, viewBindings } from './prompts.mjs';
import { approvedPlanGuidance } from './thinking-mode.mjs';
import { applyScopedStyles, uiCapabilityGuidance } from './route-view.mjs';
import { checkUiFollowUp } from './route-follow-up.mjs';
import { generateNativePresentation } from './presentation-gen.mjs';
import { formatUiGuidance } from './guidance-prompt.mjs';
import { checked, nonempty, problem, save } from './contract-helpers.mjs';
import { verifyChangeStability } from '../dsl/stability-guard.mjs';
import { checkFreeStorage, inspectFreeValues } from './free-ui-guard.mjs';
import { deriveScopeEvidence } from './scope-evidence.mjs';

function htmlSections(html) {
  const source = typeof html === 'string' ? html : '';
  const styles = [...source.matchAll(/<style\b[^>]*>[\s\S]*?<\/style\s*>/giu)].map(match => match[0]).join('\n');
  const scripts = [...source.matchAll(/<script\b[^>]*>[\s\S]*?<\/script\s*>/giu)].map(match => match[0]).join('\n');
  const markup = source.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, '');
  return { markup, styles, scripts };
}

function changedText(before, after) {
  const visible = source => source.replace(/<!--[\s\S]*?-->|<[^>]*>/gu, ' ').replace(/\s+/gu, ' ').trim();
  const a = visible(before), b = visible(after);
  if (a === b) return {};
  let start = 0, end = 0;
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++;
  while (end < Math.min(a.length - start, b.length - start) && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const left = Math.min(a.lastIndexOf(' ', start - 1) + 1, b.lastIndexOf(' ', start - 1) + 1);
  const right = (text, pos) => { const next = text.indexOf(' ', pos); return next < 0 ? text.length : next; };
  return { beforeText: a.slice(left, right(a, a.length - end)).slice(0, 120),
    afterText: b.slice(left, right(b, b.length - end)).slice(0, 120) };
}

// HTML has no P tree to certify. Reuse the rule-scope guard, and explicitly
// leave changed page structure, styles and script behavior for review.
export function assessFreeChange({ previous, contract, html, changeContext = {}, request, cosmetic = false }) {
  if (!previous?.contract || !nonempty(previous.html) || previous.presentation) return;
  const context = changeContext || {};
  const scope = deriveScopeEvidence({ previous, ...context, text: context.text || request || '', cosmetic });
  const receipt = verifyChangeStability({ beforeContract: previous.contract, afterContract: contract,
    scopeConfig: scope, replayControls: true });
  if (receipt.verdict === 'BLOCKED_SCOPE_VIOLATION') {
    throw problem('UI_INVALID', { failure: { code: 'UI_CHANGE_SCOPE', violations: receipt.violations, receipt } });
  }
  receipt.unresolvedChanges ||= [];
  const old = htmlSections(previous.html), next = htmlSections(html);
  const labels = { markup: '页面结构与文字', styles: '页面样式', scripts: '页面交互脚本' };
  for (const part of Object.keys(labels)) if (old[part] !== next[part]) {
    const key = `html:${part}`;
    receipt.actualChanges.push({ key, kind: 'html', id: labels[part], change: 'modified',
      ...(part === 'markup' && changedText(old[part], next[part])) });
    receipt.unresolvedChanges.push(key);
  }
  if (!receipt.actualChanges.length && !receipt.unresolvedChanges.length) return;
  receipt.passed = false;
  receipt.verdict = 'UNKNOWN_SCOPE';
  receipt.scopeDiagnostic = 'HTML 页面差异和交互行为未完成范围核验；业务规则另按原话和已知范围检查。';
  return receipt;
}

// Compose a preview chain against the adopted version. A later passing step
// cannot retroactively prove the scope of an earlier unresolved step.
export function combinePreviewStability({ base, candidate, prior, latest }) {
  if (base?.contract && candidate?.contract && !base.presentation && !candidate.presentation && base.html && candidate.html) {
    const net = assessFreeChange({ previous: base, contract: candidate.contract, html: candidate.html });
    if (!net) return undefined;
    const actual = new Set(net.actualChanges.map(change => change.key));
    net.unresolvedChanges = [...new Set([...(net.unresolvedChanges || []), ...(prior?.unresolvedChanges || []),
      ...(latest?.unresolvedChanges || [])].filter(key => actual.has(key)))];
    return net;
  }
  if (!base?.contract || !base?.presentation || !candidate?.contract || !candidate?.presentation) return latest;
  const net = verifyChangeStability({ beforeContract: base.contract, afterContract: candidate.contract,
    beforePresentation: base.presentation, afterPresentation: candidate.presentation,
    scopeConfig: { status: 'unknown' }, replayControls: false });
  const { graph: _graph, frozenReport: _frozen, violations: _violations, overrideAudit: _audit,
    scenarioReplays: _replays, controlChecks: _checks, ...summary } = latest || {};
  const actual = new Set(net.actualChanges.map(change => change.key));
  const unresolved = [...(prior?.unresolvedChanges || []), ...(latest?.unresolvedChanges || []),
    ...net.actualChanges.map(change => change.key)].filter(key => actual.has(key));
  return { ...summary, passed: false, verdict: 'UNKNOWN_SCOPE', actualChanges: net.actualChanges, retest: net.retest,
    unresolvedChanges: [...new Set(unresolved)],
    scopeDiagnostic: 'Multiple preview steps have not been independently assessed together.' };
}

// Compare the two authored contracts outside the requested projection and its
// exact row assertions. Never add a field locally or weaken the replay.
export function projectionBasis(contract, extern, eligible) {
  const copy = structuredClone(contract);
  for (const q of copy.queries) if (eligible.has(q.id)) q.fields = q.fields.filter(f => f !== '_id');
  for (const scenario of copy.scenarios) for (const step of scenario.steps) {
    if (eligible.has(step.query)) for (const row of step.expect.rows ?? []) delete row._id;
  }
  return { contract: copy, extern };
}

// Test fixtures describe counterexamples and other identities, never the live view.
export function contractForUi({ scenarios, ...contract }) {
  return contract;
}

export function changedPageBasis(before, after) {
  return !isDeepStrictEqual(contractForUi(before.contract), contractForUi(after.contract)) ||
    ['labels', 'design', 'extern'].some(key => !isDeepStrictEqual(before[key], after[key]));
}

// Existing pages keep their representation. A cold start may choose the HTML
// path only from a separately validated, user-evidenced authoring hint.
export function useNativePage({ previous, native, uiIntent } = {}) {
  if (previous?.presentation) return true;
  if (nonempty(previous?.html)) return false;
  return Boolean(native && uiIntent?.mode !== 'html');
}

export function recoverableView(error) {
  return ['MODEL_ERROR', 'UI_INVALID'].includes(error?.code)
    && !['UI_RECORD_PROJECTION', 'UI_CHANGE_SCOPE', 'UI_PATCH_FAILED'].includes(error.failure?.code);
}

export function publishView(dir, provisionalDir, page) {
  const uiDir = join(dir, 'ui');
  const uiFile = join(uiDir, 'index.html');
  mkdirSync(uiDir);
  if (existsSync(join(provisionalDir, 'ui-check.json'))) {
    renameSync(join(provisionalDir, 'ui-check.json'), join(dir, 'ui-check.json'));
  }
  for (const extra of ['presentation.json', 'stability-receipt.json']) {
    if (existsSync(join(provisionalDir, extra))) renameSync(join(provisionalDir, extra), join(dir, extra));
  }
  renameSync(page.uiFile, uiFile);
  return { ...page, uiFile };
}

export function parseHtml(raw) {
  const text = raw.trim();
  const blocks = [...text.matchAll(/^[ \t]*```html[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```[ \t]*\r?$/gimu)];
  const bareFence = text.match(/^```[ \t]*\r?\n([\s\S]*?)\r?\n```$/u);
  const html = (blocks[0]?.[1] ?? bareFence?.[1] ?? text).trim();
  if (blocks.length > 1 || !/^(?:<!doctype\s+html|<html)(?=[\s>])/iu.test(html) || /^\s*```/mu.test(html) || /<\/html\s*>\s*\S/iu.test(html)) {
    throw new TypeError('Expected a single plain HTML document starting with <!doctype html> or <html>');
  }
  return html;
}

export function reviewLine(value) {
  if (!nonempty(value) || value.length > 200 || /[<>\p{Cc}]/u.test(value)) return;
  return value.trim();
}

export function visualReview(direction, display) {
  const review = {};
  const business = direction?.business;
  for (const [key, value] of Object.entries({
    focus: business?.focus,
    action: business?.action,
    feedback: business?.result,
    mood: business?.tone,
  })) {
    const line = reviewLine(value);
    if (line) review[key] = line;
  }
  const practices = direction?.practices?.map(practice => reviewLine(practice.use ?? practice.apply)).filter(Boolean);
  if (practices?.length) review.practices = [...new Set(practices)];

  const scope = Array.isArray(display?.limitations) ? display.limitations : [];
  const comparison = Array.isArray(display?.comparison?.notes) ? display.comparison.notes : [];
  const limitations = [...scope, ...comparison].map(reviewLine).filter(Boolean);
  const viewports = Array.isArray(display?.viewports) ? display.viewports : [];
  const sizes = [];
  for (const viewport of viewports) {
    const { width, height, observations, issues: findings } = viewport ?? {};
    if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) || !observations || !Array.isArray(findings)) continue;
    const issues = [...new Set(findings.flatMap(issue => {
      if (typeof issue?.code !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/u.test(issue.code)) return [];
      const recommendation = reviewLine(issue.recommendation);
      return [recommendation ? `${issue.code} · ${recommendation}` : issue.code];
    }))];
    // The inspector distinguishes dimensions it could not finish from ordinary scope notes.
    const incomplete = limitations.some(line => line.startsWith(`${width}×${height} `));
    const measured = [observations.documentWidth, observations.scrollWidth, observations.controlsChecked].every(Number.isFinite);
    if (issues.length || (measured && !findings.length && !incomplete)) sizes.push({ width, height, issues });
  }
  if (sizes.length) review.sizes = sizes;
  if (limitations.length) review.limitations = [...new Set(limitations)];
  if (Object.keys(review).length) return review;
}

export async function generateUi({ ask, contract, labels, design: rawDesign, brief, dir, externDir, inspect = validateUi, previous, uiRequested, request, cosmetic = false, authoredHtml, scoped = false, inspectionParent, retainStyle, viewFailure, approvedPlan, native = false, selectedTarget = null, guidancePack = null, changeContext = null, impactScope = null }) {
  const design = productDesign(contract, rawDesign);
  if (native) {
    if (authoredHtml && previous?.presentation) {
      mkdirSync(join(dir, 'ui'), { recursive: true });
      const uiFile = join(dir, 'ui', 'index.html');
      writeFileSync(uiFile, authoredHtml);
      save(dir, 'presentation.json', previous.presentation);
      save(dir, 'ui-check.json', { native: true, mode: 'reused', ...(previous.title && { title: previous.title }), controls: [] });
      return {
        html: authoredHtml,
        presentation: previous.presentation,
        ...(previous.title && { title: previous.title }),
        attempts: 0,
        mode: 'reused',
        uiFile,
      };
    }
    const direction = viewDirection({ contract, design, labels });
    const out = await generateNativePresentation({
      ask, contract, labels, design, previous, request, cosmetic, selectedTarget, changeContext, impactScope,
      subsystems: Array.isArray(rawDesign?.subsystems) ? rawDesign.subsystems
        : (Array.isArray(design?.subsystems) ? design.subsystems : undefined),
      guidancePack,
      direction,
    });
    if (out.mode === 'patch-fallback') {
      throw problem('UI_INVALID', { failure: { code: 'UI_PATCH_FAILED', diagnostics: out.diagnostics || [] } });
    }
    mkdirSync(join(dir, 'ui'), { recursive: true });
    const uiFile = join(dir, 'ui', 'index.html');
    writeFileSync(uiFile, out.html);
    save(dir, 'presentation.json', out.presentation);
    save(dir, 'ui-check.json', { native: true, mode: out.mode, ...(out.title && { title: out.title }),
      ...(out.diagnostics && { diagnostics: out.diagnostics }), controls: [] });
    if (out.stabilityReceipt) save(dir, 'stability-receipt.json', out.stabilityReceipt);
    return {
      html: out.html,
      presentation: out.presentation,
      ...(out.stabilityReceipt && { stabilityReceipt: out.stabilityReceipt }),
      ...(out.diagnostics && { diagnostics: out.diagnostics }),
      ...(out.title && { title: out.title }),
      attempts: out.attempts,
      mode: out.mode,
      uiFile,
    };
  }
  const previousHtml = nonempty(previous?.html) ? previous.html : undefined;
  const hasSources = Array.isArray(contract?.sources) && contract.sources.some(source => nonempty(source?.text));
  // A complete validated design covers the brief for page composition. Keep
  // the brief when either that design or the original sources are unavailable.
  const useBriefFallback = !previous && !request && nonempty(brief) && (!isCompleteDesign(design) || !hasSources);
  const reuse = !authoredHtml && previousHtml && previous.contract && !needsUi(previous, { contract, extern: previous.extern }, uiRequested);
  const direction = reuse ? undefined : viewDirection({ contract, design, labels });
  const { direction: omitted, ...displayDesign } = design ?? {};
  async function check(html) {
    checkFreeStorage(html);
    const priorPage = previous && previousHtml !== html ? { html: previousHtml, contract: previous.contract } : undefined;
    const observed = await inspect(contract, html, {
      externDir,
      ...(priorPage && { previous: priorPage }),
      ...(inspectionParent && { parentId: inspectionParent }),
      checkFollowUp: !previousHtml,
    });
    if (observed.commands?.length) throw Object.assign(new Error('UI_AUTO_COMMAND'), {
      code: 'UI_AUTO_COMMAND', diagnostic: { code: 'UI_AUTO_COMMAND', reason: '页面加载时不能自动发起业务命令。' },
    });
    if (observed.records && observed.queries?.length) {
      observed.provenance = await inspectFreeValues(contract, html, { externDir });
    }
    if (!previousHtml && observed.entries?.length) {
      const failure = observed.followUpChecked
        ? observed.followUpFailure
        : await checkUiFollowUp(contract, html, externDir);
      if (failure) throw problem(failure.code, { diagnostic: failure });
    }
    save(dir, 'ui-check.json', observed);
    const review = visualReview(direction, observed.display);
    return { html, controls: observed.controls, ...(observed.title && { title: observed.title }), ...(review && { visualReview: review }) };
  }
  let result;
  if (authoredHtml) {
    try {
      const html = parseHtml(authoredHtml);
      result = { ...await check(scoped ? authoredHtml : includeVisualFoundation(html)), attempts: 0 };
    }
    catch (error) {
      if (error.syscall || error.code === 'UI_RECORD_PROJECTION') throw error;
      const reason = reviewLine(String(error));
      throw problem('UI_INVALID', { attempts: 0, failure: error.diagnostic ?? { code: error.code ?? 'UI_INVALID', ...(reason && { reason }) } });
    }
  } else if (reuse) {
    result = { ...await check(previousHtml), attempts: 0 };
  } else {
    const priorSources = new Set(previous?.contract?.sources?.map(source => source.text));
    const newSources = previousHtml && contract.sources?.filter(source => !priorSources.has(source.text));
    // Older hosts only pass the request for explicit appearance edits.
    const currentRequest = request || (newSources?.length ? newSources.map(source => source.text).join('\n') : undefined);
    const changes = previousHtml && previous.contract
      ? diffRules(previous, { contract, extern: previous.extern }).map(({ group, id, kind }) => ({ group, id, kind })) : [];
    const referenceGuidance = changeContext?.referenceContext || changeContext?.selectedTarget
      ? '引用只提供页面背景，不是修改授权。页面元素标为 page-location-unverified 时，不能声称已核实其位置；结合本轮原话和原页面理解需求，选择本身不执行操作。'
      : '';
    const instruction = [uiPrompt, uiCapabilityGuidance, viewBindings(contract), referenceGuidance, useBriefFallback && uiBriefGuidance,
      previousHtml && viewRevisionGuidance, approvedPlanGuidance(approvedPlan), formatUiGuidance(guidancePack)].filter(Boolean).join('\n');
    const parse = raw => {
      const updated = scoped ? applyScopedStyles(previousHtml, parseUnique(raw)?.edits)
        : previousHtml && raw.trimStart().startsWith('{') ? applyViewEdits(previousHtml, raw) : raw;
      const html = parseHtml(updated);
      return scoped ? updated : includeVisualFoundation(retainStyle ? retainStyle(html) : html);
    };
    result = await checked({
      ask, stage: 'ui', dir, parse, check, prompt: instruction,
      data: {
        contract: contractForUi(contract), direction, ...(labels && { labels }),
        ...(Object.keys(displayDesign).length && { design: displayDesign }), ...(useBriefFallback && { brief }),
        ...(currentRequest && { request: currentRequest }), ...(viewFailure && { failure: viewFailure }),
        ...(changeContext?.referenceContext && { referenceContext: changeContext.referenceContext }),
        ...(changeContext?.selectedTarget && { selectedTarget: changeContext.selectedTarget }),
        ...(previousHtml && { previousHtml, revision: { changes }, ...(cosmetic && { cosmetic: true }) }),
      },
    });
  }
  const stabilityReceipt = assessFreeChange({ previous, contract, html: result.html, changeContext, request, cosmetic });
  if (stabilityReceipt) save(dir, 'stability-receipt.json', stabilityReceipt);
  mkdirSync(join(dir, 'ui'), { recursive: true });
  const uiFile = join(dir, 'ui', 'index.html');
  writeFileSync(uiFile, result.html);
  return { ...result, ...(stabilityReceipt && { stabilityReceipt }), uiFile };
}

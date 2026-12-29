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

export function recoverableView(error) {
  return ['MODEL_ERROR', 'UI_INVALID'].includes(error?.code) && error.failure?.code !== 'UI_RECORD_PROJECTION';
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

export async function generateUi({ ask, contract, labels, design: rawDesign, brief, dir, externDir, inspect = validateUi, previous, uiRequested, request, cosmetic = false, authoredHtml, scoped = false, inspectionParent, retainStyle, viewFailure, approvedPlan, native = false, selectedTarget = null, guidancePack = null }) {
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
      ask, contract, labels, design, previous, request, cosmetic, selectedTarget,
      subsystems: Array.isArray(rawDesign?.subsystems) ? rawDesign.subsystems
        : (Array.isArray(design?.subsystems) ? design.subsystems : undefined),
      guidancePack,
      direction,
    });
    mkdirSync(join(dir, 'ui'), { recursive: true });
    const uiFile = join(dir, 'ui', 'index.html');
    writeFileSync(uiFile, out.html);
    save(dir, 'presentation.json', out.presentation);
    save(dir, 'ui-check.json', { native: true, mode: out.mode, ...(out.title && { title: out.title }), controls: [] });
    if (out.stabilityReceipt) save(dir, 'stability-receipt.json', out.stabilityReceipt);
    return {
      html: out.html,
      presentation: out.presentation,
      ...(out.stabilityReceipt && { stabilityReceipt: out.stabilityReceipt }),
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
    const priorPage = previous && previousHtml !== html ? { html: previousHtml, contract: previous.contract } : undefined;
    const observed = await inspect(contract, html, {
      externDir,
      ...(priorPage && { previous: priorPage }),
      ...(inspectionParent && { parentId: inspectionParent }),
      checkFollowUp: !previousHtml,
    });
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
    const instruction = [uiPrompt, uiCapabilityGuidance, viewBindings(contract), useBriefFallback && uiBriefGuidance,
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
        ...(previousHtml && { previousHtml, revision: { changes }, ...(cosmetic && { cosmetic: true }) }),
      },
    });
  }
  mkdirSync(join(dir, 'ui'), { recursive: true });
  const uiFile = join(dir, 'ui', 'index.html');
  writeFileSync(uiFile, result.html);
  return { ...result, uiFile };
}

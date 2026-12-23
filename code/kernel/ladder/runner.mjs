import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateTurn, generateUi } from '../gen/pipeline.mjs';
import { verificationSummary } from '../gen/expectation.mjs';
import { createMeter } from '../gen/usage.mjs';
import { bind } from './bind.mjs';
import { verify } from './checks.mjs';
import { beginChange } from './change-checks.mjs';
import { desktop } from './browser.mjs';
import { validateUi } from '../ui-check.mjs';

export const save = (dir, summary) => writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
const fail = code => { throw Object.assign(new Error(code), { code }); };
export function empty(out) {
  mkdirSync(out, { recursive:true });
  if (readdirSync(out).length) throw new Error('Output directory must be empty');
}
function difference(after, before) {
  return Object.fromEntries(Object.keys(after).map(key => [key, after[key] === null ? null : after[key] - before[key]]));
}

export async function runLadder({ out, suite, to, levels:frozen, client, smoke = desktop, inspect = validateUi, strict = false, authoring = 'rdl' }) {
  if (!frozen?.some(l => l.id === to)) throw new Error('A non-empty level list with the target id is required');
  if (!client && (smoke !== desktop || inspect !== validateUi)) throw new Error('A live run requires desktop validation');
  empty(out);
  const meter = createMeter(out, client);
  const report = { suite, to, authoring, mode: meter.summary().mode, highest: null, levels: [], interventions: 0 };
  let previous, prior;
  for (const level of frozen) {
    const start = performance.now(), before = meter.summary();
    const dir = join(out, level.id);
    mkdirSync(dir);
    const detail = { id: level.id, passed: false, questions: 0, contractAccepted: null,
      checks: { passed: 0, total: level.checks.length } };
    report.levels.push(detail);
    let layer='check';
    const send = meter.forLevel(level.id);
    const ask = (stage,...args) => {
      if (strict && stage==='expectation' && level.mustAsk?.length && !detail.questions) fail('MISSING_QUESTION');
      layer=stage==='intake' ? 'question' : stage;
      return send(stage,...args);
    };
    try {
      const change = level.change || level.checks.some(step => step.preview) ? beginChange({ dir, level, prior }) : undefined;
      if (change) detail.checks = change.initial;
      const generated = await generateTurn({ dir, ask, authoring, text: level.say, previous, sources:prior?.verification?.sources, selection: change?.selection,
        answer: questions => { detail.questions = questions.length; return level.answer; } });
      const { contract, extern, externDir, decisions, attempts, labels, design } = generated;
      detail.contractAttempts = attempts;
      detail.verification = verificationSummary(generated.verification);
      detail.contractAccepted = true;
      if (contract.gaps.length) fail('GAPS');
      if (level.mustAsk?.length && !decisions.length) fail('MISSING_QUESTION');
      if (strict && !generated.verification?.aligned) fail('EXPECTATION_MISMATCH');
      layer='ui';
      const ui = await generateUi({ dir, ask, contract, labels, design, externDir, inspect, previous: change && prior });
      detail.uiAttempts = ui.attempts;
      layer='binding';
      const binding = await bind({ saved:change?.saved, dir, ask, level, contract, externDir, decisions, controls: ui.controls });
      const context = { dir, level, contract, labels, design, verification:generated.verification, extern, externDir, binding, uiFile: ui.uiFile, html: ui.html, saved: new Map() };
      layer='check';
      detail.checks = change ? change.verify(context) : verify(context);
      if ((change || strict) && detail.checks.passed !== detail.checks.total) fail('CHECK_FAILED');
      if (change?.trial) context.trial = change.trial;
      layer='browser';
      if (prior && ui.attempts===0) context.priorView={say:prior.level.say,queries:prior.binding.queries};
      try { detail.browser = await smoke(context); }
      catch (e) { detail.browser = { passed: false, reason: String(e).slice(0, 600) }; }
      if (detail.checks.passed !== detail.checks.total) fail('CHECK_FAILED');
      if (!detail.browser.passed) fail('BROWSER_FAILED');
      detail.passed = true;
      report.highest = level.id;
      previous = { contract, extern, ...(labels && {labels}), ...(design && {design}) };
      prior = context;
    } catch (e) {
      if (e.checks) detail.checks = e.checks;
      detail.error = e.code ?? 'RUN_ERROR';
      const code=detail.error;
      if (['QUESTION_INVALID','MISSING_QUESTION','ANSWER_REQUIRED'].includes(code)) layer='question';
      if (['EXPECTATION_INVALID','EXPECTATION_MISMATCH'].includes(code)) layer='expectation';
      if (['GAPS','CONTRACT_INVALID'].includes(code)) layer='contract';
      if (code==='CHECK_FAILED') layer='check';
      detail.failureLayer=e.layer ?? layer;
      if (e.code === 'CONTRACT_INVALID' || e.failedStage === 'contract') {
        detail.contractAccepted = false;
        detail.contractAttempts = e.attempts ?? 1;
      }
      if (e.code === 'UI_INVALID') detail.uiAttempts = e.attempts;
      report.stop = detail.error;
    }
    detail.ms = Math.round(performance.now() - start);
    report.usage = meter.summary();
    detail.product = difference(report.usage.product, before.product);
    detail.binding = difference(report.usage.binding, before.binding);
    save(out, report);
    if (!detail.passed || level.id === to) break;
  }
  return report;
}

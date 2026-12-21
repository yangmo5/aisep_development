import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateContract } from '../runtime/contract.mjs';
import { replay } from '../runtime/replay.mjs';
import { validateUi } from '../http.mjs';
import { contractPrompt, uiPrompt } from './prompts.mjs';

const nonempty = s => typeof s === 'string' && s.trim().length > 0;
const problem = (code, details) => Object.assign(new Error(code), { code, ...details });
const save = (dir, name, data) => writeFileSync(join(dir, name), JSON.stringify(data, null, 2) + '\n');
function checkCard(decisions, text) {
  if (!Array.isArray(decisions) || !decisions.length || decisions.length > 4 || decisions.some(q =>
    !nonempty(q?.source) || !text.includes(q.source) || !nonempty(q.text) || !nonempty(q.reason) ||
    !Array.isArray(q.options) || q.options.length < 2 || q.options.length > 4 || !q.options.every(nonempty) ||
    new Set(q.options.map(s => s.trim())).size !== q.options.length)) throw problem('QUESTION_INVALID');
}

// Stage only explicitly bound, schema-validated names. Each revision replays its own sources.
function materialize(dir, contract, files) {
  const names = new Set([...contract.commands, ...contract.queries].flatMap(op => op.impl ? [op.impl.extern] : []));
  if (!files || typeof files !== 'object' || Array.isArray(files) || Object.keys(files).length !== names.size ||
    [...names].some(name => !Object.hasOwn(files, name) || !nonempty(files[name]))) throw problem('EXTERN_MISMATCH');
  const externDir = join(dir, 'extern');
  if (names.size) {
    mkdirSync(externDir, { recursive: true });
    for (const name of names) writeFileSync(join(externDir, `${name}.mjs`), files[name]);
  }
  return externDir;
}

async function checked({ ask, stage, prompt, dir, data, first, check }) {
  let previousOutput, failure;
  for (let retry = 0; retry <= 1; retry++) {
    let raw = first;
    if (retry || first === undefined) {
      try { raw = await ask(stage, prompt, retry ? { ...data, previousOutput, failure } : data, retry); }
      catch (error) {
        // The first candidate already failed even if a revision could not be obtained.
        if (retry) error.failedStage = stage;
        throw error;
      }
    }
    const attempts = retry + 1;
    try {
      return { ...check(JSON.parse(raw), attempts), attempts };
    } catch (e) {
      if (e.syscall) throw e;
      failure = e.diagnostic ?? String(e);
      previousOutput = raw;
      save(dir, `${stage}-failure-${attempts}.json`, { failure, previousOutput });
      if (retry) throw problem(`${stage.toUpperCase()}_INVALID`, { attempts, failure });
    }
  }
}

export async function generateContract({ ask, text, previous, answer, dir, now }) {
  const data = { text, previous };
  let first = await ask('contract', contractPrompt, data);
  let parsed;
  try { parsed = JSON.parse(first); } catch { /* checked() supplies the syntax error for one revision. */ }
  const decisions = parsed?.decisions ?? [];
  if (parsed && Object.hasOwn(parsed, 'decisions')) {
    checkCard(parsed.decisions, text);
    save(dir, 'questions.json', decisions);
    if (!answer) return { decisions };
    data.decisions = decisions;
    data.answer = await answer(structuredClone(decisions));
    if (!nonempty(data.answer)) throw problem('ANSWER_REQUIRED');
    first = undefined;
  }
  save(dir, 'request.json', { text, decisions, answer: data.answer });
  const result = await checked({ ask, stage: 'contract', prompt: contractPrompt, data, dir, first,
    check(value, attempt) {
      const contract = validateContract(value?.contract ?? value);
      if (!contract.scenarios.length) throw problem('EMPTY_SCENARIOS');
      for (const quote of [text, data.answer].filter(Boolean)) {
        if (!contract.sources.some(s => s.text.includes(quote))) throw problem('MISSING_SOURCE');
      }
      const extern = value.extern ?? {};
      const externDir = materialize(join(dir, `attempt-${attempt}`), contract, extern);
      const report = replay(contract, contract.scenarios, { now, externDir });
      if (!report.passed) {
        const scenario = report.scenarios.find(s => !s.passed);
        const step = scenario.steps.findIndex(s => !s.passed);
        throw problem('REPLAY_FAILED', { diagnostic: { scenario: scenario.id, step, ...scenario.steps[step] } });
      }
      return { contract, extern, report };
    } });
  const externDir = materialize(dir, result.contract, result.extern);
  save(dir, 'contract.json', result.contract);
  save(dir, 'replay.json', result.report);
  return { ...result, decisions, externDir };
}

export async function generateUi({ ask, contract, dir }) {
  const result = await checked({ ask, stage: 'ui', prompt: uiPrompt, dir, data: { contract },
    check({ html }) {
      validateUi(contract, html);
      return { html };
    } });
  mkdirSync(join(dir, 'ui'), { recursive: true });
  const uiFile = join(dir, 'ui', 'index.html');
  writeFileSync(uiFile, result.html);
  return { ...result, uiFile };
}

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { draftNotes, traceReview } from '../../../../../code/kernel/gen/product-review.mjs';
import { intakeEvidence } from '../../../../../code/kernel/gen/pipeline.mjs';
import { evidenceRoot, readCases, sha256 } from '../../candidate-evidence.mjs';

const ids = ['02', '03', '05', '07', '08', '10', '13', '16'];
const legacy = {
  '02': { '01': false, '02': false },
  '03': { '01': false, '02': false },
  '05': { '01': false },
  '07': { '01': true },
  '08': { '01': true },
  '10': { '01': false },
  '13': { '01': true },
  '16': { '01': false },
};

function replay(id, text, suffix) {
  const dir = join(import.meta.dirname, 'dev', 'D', id);
  const file = join(dir, 'raw', `${suffix}.txt`);
  const value = JSON.parse(readFileSync(file, 'utf8'));
  const draft = readFileSync(join(dir, 'product-draft.md'), 'utf8');
  const notes = draftNotes(draft);
  const rows = Array.isArray(value.choices) ? value.choices : [];
  const decisionTexts = Array.isArray(value.decisions) ? value.decisions.map(decision => decision?.text) : [];
  const questionForms = rows.map(row => typeof row?.question);
  const exactMatches = rows.map(row => {
    if (typeof row?.question !== 'string') return null;
    const question = row.question.trim();
    return decisionTexts.filter(text => typeof text === 'string' && text.trim() === question).length;
  });
  try {
    const understanding = traceReview({ text, notes, value, decisions: value.decisions, evidence: intakeEvidence });
    return { id, response: suffix, legacyValid: legacy[id][suffix] ?? null, currentValid: true,
      rawSha256: sha256(readFileSync(file)), questionForms, exactMatches,
      questions: value.decisions?.length ?? null, choices: understanding?.choices?.length ?? 0 };
  } catch (error) {
    return { id, response: suffix, legacyValid: legacy[id][suffix] ?? null, currentValid: false,
      rawSha256: sha256(readFileSync(file)), questionForms, exactMatches,
      questions: value.decisions?.length ?? null, choices: rows.length,
      error: error.code ?? error.message, diagnostic: error.diagnostic?.reason ?? null };
  }
}

const cases = readCases(evidenceRoot, 'dev', ids.join(','));
const responses = cases.flatMap(({ id, text }) => ['01', '02']
  .filter(suffix => existsSync(join(import.meta.dirname, 'dev', 'D', id, 'raw', `${suffix}.txt`)))
  .map(suffix => replay(id, text, suffix)));
const first = responses.filter(row => row.response === '01');
const repairs = responses.filter(row => row.response === '02');
const result = {
  schema: 'intent-concise-protocol-replay/1',
  parser: 'working-tree/code/kernel/gen/product-review.mjs',
  source: 'diagnosis/concise/dev/D/<id>/raw/<response>.txt',
  ids,
  responses,
  legacy: {
    first: { valid: first.filter(row => row.legacyValid).length, total: first.length },
    repairs: { valid: repairs.filter(row => row.legacyValid).length, total: repairs.length },
    all: { valid: responses.filter(row => row.legacyValid).length, total: responses.length },
  },
  current: {
    first: { valid: first.filter(row => row.currentValid).length, total: first.length },
    repairs: { valid: repairs.filter(row => row.currentValid).length, total: repairs.length },
    all: { valid: responses.filter(row => row.currentValid).length, total: responses.length },
    remainingFailure: responses.filter(row => !row.currentValid).map(row => `${row.id}/${row.response}`),
  },
  unchangedEvidence: 'Original result.json, productReview-failure-*.json and raw responses were not rewritten.',
};

const jsonFile = join(import.meta.dirname, 'protocol-replay.json');
writeFileSync(jsonFile, `${JSON.stringify(result, null, 2)}\n`, { flag: 'w' });
console.log(JSON.stringify(result, null, 2));

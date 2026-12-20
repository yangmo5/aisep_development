import {validRecommendation,checkedDesignCard} from '../../../core/question-group.mjs';
import {questionLimit} from './question-round.mjs';
// Each business feedback turn may open an independent persisted question card.
// Answering preserves original text and does not adopt or regenerate any DSL.
import fs from 'node:fs';
import path from 'node:path';
import {canonicalHash} from '../../identity.mjs';
import {isCanonicalEnglish} from '../drafting/draft-language.mjs';

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const safeId = value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/u.test(value);
const safeRequestId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value);
const optionText = (value, maximum, original) => typeof value === 'string' && value.trim() && value.length <= maximum
  && !value.includes('\0') && isCanonicalEnglish(value, [original]);
function validOptions(options, original) {
  return Array.isArray(options) && options.length >= 2 && options.length <= 3
    && Array.from(options).every(option => plain(option) && Object.keys(option).length === 3
      && Object.keys(option).every(key => ['id','label','text'].includes(key))
      && typeof option.id === 'string' && /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/u.test(option.id)
      && optionText(option.label, 80, original) && optionText(option.text, 500, original))
    && new Set(options.map(option => option.id)).size === options.length
    && new Set(options.map(option => option.text.trim().toLowerCase())).size === options.length;
}
const same = (left, right) => canonicalHash(left) === canonicalHash(right);
const reject = (code, message) => {throw Object.assign(new Error(message), {code, status:/(?:STALE|CONFLICT|ALREADY)/u.test(code) ? 409 : 400});};
function requireWorking(working) {
  if (!plain(working) || !Number.isSafeInteger(working.revision) || working.revision < 0 || !/^[a-f0-9]{64}$/u.test(working.hash ?? '')) {
    reject('RULE_FEEDBACK_WORKING_INVALID', 'A trusted working revision and hash are required.');
  }
  return {revision:working.revision, hash:working.hash};
}

export function validateRecurringQuestions(questions, original = '') {
  if(Array.isArray(questions)&&questions[0]?.id?.startsWith?.('decision-')&&checkedDesignCard(questions))return structuredClone(questions);
  if (!Array.isArray(questions) || !questions.length || questions.length > 5
    || questions.some(item => !plain(item) || !safeId(item.id) || typeof item.text !== 'string' || !item.text.trim() || item.text.length > 1000
      || item.text.includes('\0') || !isCanonicalEnglish(item.text, [original]) || typeof item.required !== 'boolean'
      || Object.keys(item).some(key => !['id','text','required','options','recommendation'].includes(key))
      || (Object.hasOwn(item,'recommendation') && !validRecommendation(item.recommendation,item.options))
      || (Object.hasOwn(item, 'options') && !validOptions(item.options, original)))
    || new Set(questions.map(item => item.id)).size !== questions.length) {
    reject('FEEDBACK_CLARIFICATION_INVALID', 'Ask a valid saved set of distinct English business questions with exact IDs and required flags; optional choices need two or three distinct IDs and bounded English labels and answer text.');
  }
  return structuredClone(questions);
}

// Saved optionless cards retain their original text-answer contract.
// Every newly authored business question must supply its own bounded choices.
export function validateNewRecurringQuestions(questions, original = '') {
  const validated = validateRecurringQuestions(questions, original);
  if(validated.length>questionLimit)reject('FEEDBACK_CLARIFICATION_INVALID','Ask at most four business questions in a new round.');
  if (validated.some(question => !Object.hasOwn(question, 'options'))) {
    reject('FEEDBACK_CLARIFICATION_INVALID', 'Every new business question needs two or three distinct English answer choices.');
  }
  return validated;
}

export const RECURRING_CLARIFICATION_SCHEMA = 'aisep-recurring-feedback-clarification/2';
const fileFor = (projectDir, requestId) => {
  if (!safeRequestId(requestId)) reject('FEEDBACK_CLARIFICATION_REQUEST_INVALID', 'Use a valid conversation request ID.');
  return path.join(projectDir, '.aisep', 'requirements-feedback-v2', requestId + '.json');
};
function save(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', {flag: 'w'});
  fs.renameSync(temporary, file);
}
const contentHash = value => {const {hash: ignored, ...body} = value; return canonicalHash(body);};
export function readRecurringClarification(projectDir, requestId) {
  const file = fileFor(projectDir, requestId);
  if (!fs.existsSync(file)) return null;
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (record.schema !== RECURRING_CLARIFICATION_SCHEMA || record.requestId !== requestId || record.hash !== contentHash(record)) {
    reject('FEEDBACK_CLARIFICATION_CORRUPT', 'The saved feedback question card failed its integrity check.');
  }
  return record;
}
export function openRecurringClarification(projectDir, {projectId, requestId, working, objectIds, original, questions, now = new Date().toISOString()} = {}) {
  const boundWorking = requireWorking(working);
  validateRecurringQuestions(questions, original);
  if (!safeId(projectId) || typeof original !== 'string' || !original.trim() || original.includes('\0') || original.length > 20000
    || !Array.isArray(objectIds) || !objectIds.length || objectIds.length > 16
    || objectIds.some(item => !plain(item) || !safeId(item.id) || typeof item.kind !== 'string')
    || new Set(objectIds.map(item => item.kind + ':' + item.id)).size !== objectIds.length) {
    reject('FEEDBACK_CLARIFICATION_INVALID', 'A question card needs exact feedback, typed targets and one to four distinct business questions.');
  }
  const content = {schema: RECURRING_CLARIFICATION_SCHEMA, projectId, requestId, working: boundWorking,
    objectIds: structuredClone(objectIds), original, questions: structuredClone(questions)};
  const questionnaireHash = canonicalHash(content), prior = readRecurringClarification(projectDir, requestId);
  if (prior) {
    if (prior.questionnaireHash !== questionnaireHash) reject('FEEDBACK_CLARIFICATION_REQUEST_CONFLICT', 'This request ID already belongs to another feedback question card.');
    return prior;
  }
  validateNewRecurringQuestions(questions, original);
  const body = {...content, questionnaireHash, status: 'awaiting_answers', revision: 0, answers: [], resumable: false, openedAt: now};
  const record = {...body, hash: canonicalHash(body)};
  save(fileFor(projectDir, requestId), record);
  return record;
}
export function answerRecurringClarification(projectDir, {projectId, requestId, questionnaireHash, currentWorking, expectedRevision, answers,
  now = new Date().toISOString()} = {},{preview=false}={}) {
  const record = readRecurringClarification(projectDir, requestId);
  if (!record) reject('FEEDBACK_CLARIFICATION_UNKNOWN', 'The feedback question card was not found.');
  if (record.projectId !== projectId) reject('FEEDBACK_CLARIFICATION_PROJECT_MISMATCH', 'This question card belongs to another project.');
  requireWorking(currentWorking);
  if (!same(record.working, currentWorking) || record.questionnaireHash !== questionnaireHash) reject('FEEDBACK_CLARIFICATION_STALE', 'The working version or question card changed.');
  if (!Array.isArray(answers) || answers.length > record.questions.length || answers.some(answer => !plain(answer)
    || !record.questions.some(question => question.id === answer.questionId) || typeof answer.text !== 'string' || answer.text.includes('\0') || answer.text.length > 20000
    || Object.keys(answer).some(key => !['questionId', 'text'].includes(key)))
    || new Set(answers.map(answer => answer.questionId)).size !== answers.length) {
    reject('FEEDBACK_CLARIFICATION_ANSWERS_INVALID', 'Answer each current question at most once, using its exact ID.');
  }
  if (record.questions.some(question => question.required && !answers.find(answer => answer.questionId === question.id)?.text.trim())) {
    reject('FEEDBACK_CLARIFICATION_ANSWERS_INCOMPLETE', 'Answer every required business question before resuming this feedback.');
  }
  const orderedAnswers = record.questions.flatMap(question => answers.filter(answer => answer.questionId === question.id));
  const answerHash = canonicalHash({questionnaireHash, answers: orderedAnswers});
  if (record.status === 'answered') {
    if (record.answerHash === answerHash) return record;
    reject('FEEDBACK_CLARIFICATION_ALREADY_ANSWERED', 'This question card already has a different saved answer receipt.');
  }
  if (expectedRevision !== record.revision) reject('FEEDBACK_CLARIFICATION_REVISION_STALE', 'Refresh the question card before submitting answers.');
  if (record.original.length + orderedAnswers.reduce((sum, answer) => sum + answer.text.length, 0) > 20000) {
    reject('FEEDBACK_CLARIFICATION_SOURCE_LIMIT', 'The feedback and answers exceed the source text limit.');
  }
  const {hash: ignored, ...prior} = record;
  const body = {...prior, revision: record.revision + 1, status: 'answered', answers: structuredClone(orderedAnswers), answerHash,
    resumable: true, answeredAt: now};
  const saved = {...body, hash: canonicalHash(body)};
  if(!preview)save(fileFor(projectDir, requestId), saved);
  return saved;
}

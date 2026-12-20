import {createHash} from 'node:crypto';

const invalid = () => {throw Object.assign(new Error('Question pairing requires exact spans in an admitted answer source.'),
  {code: 'INITIAL_INTAKE_PAIRING_INVALID'});};
const boundary = (text, index) => !(index > 0 && index < text.length
  && /[\uD800-\uDBFF]/u.test(text[index - 1]) && /[\uDC00-\uDFFF]/u.test(text[index]));

/** Interpretation-only question context. The caller owns admission of the unchanged answer source. */
export function exactQuestionAnswerContext({id, requestId, answerSource, questions, answerSpans,
  title = `Questions paired in order with ${answerSource?.id}. Context only. Keep unknown answers pending.`}) {
  if (!answerSource || typeof answerSource.id !== 'string' || typeof answerSource.text !== 'string'
    || !Array.isArray(questions) || !Array.isArray(answerSpans) || questions.length !== answerSpans.length
    || new Set(questions.map(question => question.id)).size !== questions.length
    || new Set(answerSpans.map(span => span.questionId)).size !== answerSpans.length) invalid();
  const spans = new Map(answerSpans.map(span => [span.questionId, span]));
  let questionOffset = 0;
  const entries = questions.map(question => {
    const span = spans.get(question.id);
    if (typeof question.id !== 'string' || typeof question.text !== 'string' || !span
      || !Number.isSafeInteger(span.start) || !Number.isSafeInteger(span.end)
      || span.start < 0 || span.end < span.start || span.end > answerSource.text.length
      || !boundary(answerSource.text, span.start) || !boundary(answerSource.text, span.end)) invalid();
    const questionEnd = questionOffset + question.text.length;
    const entry = {questionId: question.id, questionStart: questionOffset, questionEnd,
      answerStart: span.start, answerEnd: span.end};
    questionOffset = questionEnd + 1;
    return entry;
  });
  return {id, version: 'aisep-hci-initial-intake/1', text: questions.map(question => question.text).join('\n'), title,
    applicability: {source: 'initial-intake-question', requestId, answerSourceId: answerSource.id, entries}};
}

/** Synthetic submission context; exact fragments are admitted separately, never attributed to individual cards. */
export function exactQuestionAnswerBundleContext({id, requestId, answerSources, questions,
  title = 'Synthetic submitted answer bundle: all fact fragments referenced in order. No per-card attribution or resolution asserted. Keep unknown answers pending.'}) {
  const safeId = value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(value);
  const body = value => typeof value === 'string' && value.trim().length > 0 && !value.includes('\0') && value.isWellFormed();
  if (!safeId(id) || !safeId(requestId) || !Array.isArray(answerSources) || !answerSources.length || answerSources.length > 128
    || answerSources.some(source => !source || !safeId(source.id) || !body(source.text))
    || new Set(answerSources.map(source => source.id)).size !== answerSources.length
    || !Array.isArray(questions) || !questions.length || questions.length > 128
    || questions.some(question => !question || !safeId(question.id) || !body(question.text))
    || new Set(questions.map(question => question.id)).size !== questions.length) invalid();
  const sha256 = text => createHash('sha256').update(text).digest('hex');
  let questionOffset = 0;
  const entries = questions.map(question => {
    const questionEnd = questionOffset + question.text.length;
    const entry = {questionId: question.id, questionStart: questionOffset, questionEnd};
    questionOffset = questionEnd + 1;
    return entry;
  });
  return {id, version: 'aisep-hci-submitted-answer-bundle/1', text: questions.map(question => question.text).join('\n'), title,
    applicability: {source: 'initial-intake-submitted-answer-bundle', requestId, kind: 'submitted-answer-bundle', spanUnit: 'utf-16', entries,
      sourceRefs: answerSources.map(source => ({sourceId: source.id, start: 0, end: source.text.length, sha256: sha256(source.text)})),
      bundleSha256: sha256(answerSources.map(source => source.text).join('')), perCardAttribution: false, resolutionAsserted: false,
      workingInput: true, userConfirmed: false, adopted: false}};
}

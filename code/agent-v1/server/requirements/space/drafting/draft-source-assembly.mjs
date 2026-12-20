import {splitInputClauses} from './draft-schema.mjs';
import {assembleDraftSources} from '../hci/conversation-sources.mjs';

/** Apply the native server-owned source assembly without changing the model response. */
export function assembleDraftInput(draft, {inputText, requireProposedAssignment = false,
  sourceBundle = null, canonicalNarrative = false} = {}) {
  const assembled = structuredClone(draft);
  if (!requireProposedAssignment || Object.hasOwn(assembled, 'inputText')) return assembled;
  const hints = Array.isArray(assembled.clauseKinds) ? assembled.clauseKinds : [];
  delete assembled.clauseKinds;
  assembled.inputText = inputText;
  assembled.sources = sourceBundle ? assembleDraftSources({bundle: sourceBundle, inputText})
    : [{id: 'source.user.1', kind: 'user_stated', text: inputText}];
  assembled.clauses = splitInputClauses(inputText).map(({text}, index) => {
    const quality = /(?:P\s*95|P\s*99|百分位|响应时间|并发.*(?:测量|负载))/iu.test(text);
    const example = /^(?:例如|示例|分批方案示例)/u.test(text);
    const scope = /^(?:暂不|本期不|范围外)/u.test(text);
    const kind = quality ? 'quality' : example ? 'example' : scope ? 'scope' : hints[index]?.kind ?? 'unknown';
    const targetStage = quality ? 'system' : hints[index]?.targetStage ?? (scope ? 'interaction' : 'behavior');
    const {interpretation, objectRefs} = hints[index] ?? {};
    return {text, kind, targetStage, ...(canonicalNarrative && typeof interpretation === 'string' ? {interpretation} : {}),
      ...(canonicalNarrative && Array.isArray(objectRefs) ? {objectRefs} : {})};
  });
  return assembled;
}

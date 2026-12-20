// Diagnostics for untouched model text only. Parsing and acceptance stay with
// each caller; this module never normalizes or repairs a candidate.
export const JSON_SYNTAX_REPAIR_GUIDANCE = 'For an invalid JSON diagnostic, return exactly one valid JSON object without fences, prose, comments or a second object. Check balanced braces, brackets, quotes and commas at the reported untouched candidate position and excerpt. Repair syntax while preserving source text, IDs and business semantics; never delete requirements or change policy to make parsing pass.';

export function modelJsonFailureContext(candidate, parserMessage, {candidateKind = 'raw', candidateStart = 0} = {}) {
  // Anchor at the parser suffix so quoted source text such as "at position 123"
  // cannot masquerade as an offset when the parser supplies none.
  const match = /\bat position (\d+)(?: \(line \d+ column \d+\))?$/.exec(String(parserMessage).trim());
  const parsedPosition = match ? Number(match[1]) : null;
  const position = Number.isSafeInteger(parsedPosition) && parsedPosition >= 0 && parsedPosition <= candidate.length ? parsedPosition : null;
  const localStart = position === null ? null : Math.max(0, position - 120);
  const localEnd = localStart === null ? null : Math.min(candidate.length, localStart + 240);
  return {
    candidateKind,
    candidateStart,
    position,
    absolutePosition: position === null ? null : candidateStart + position,
    excerptStart: localStart === null ? null : candidateStart + localStart,
    excerptEnd: localEnd === null ? null : candidateStart + localEnd,
    excerpt: localStart === null ? null : candidate.slice(localStart, localEnd),
  };
}

export const formatModelJsonFailure = (parserMessage, context) => `${parserMessage}\nUntouched JSON fault: ${JSON.stringify(context)}`;

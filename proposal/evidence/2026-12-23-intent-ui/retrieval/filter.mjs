// Offline hypothesis. Its only inputs are the request and the same short concepts
// as production. No case identifiers, expected outcomes, draft body or decisions.
import { currentPractices, practiceDisplay, reviewPracticeScope, scoringReferenceApplies } from '../../../../code/agent-v1/server/knowledge/practices.mjs';
import { productReviewContext } from '../../../../code/agent-v1/server/knowledge/decision-guidance.mjs';
import { retrieveForProductReview } from '../../../../code/agent-v1/server/knowledge/product-review-retrieval.mjs';

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const normalize = s => s.normalize('NFKC').toLowerCase().trim();
const unique = list => [...new Set(list)];
const intersect = (left, right) => [...left].filter(t => right.has(t));
const common = new Set('and are but can each for from has have into its may one other than that the their then this two use when where which will with without you your'.split(' '));
function words(text) {
  const result = new Set();
  for (const { segment, isWordLike } of segmenter.segment(normalize(text))) {
    if (!isWordLike || segment.length < 2 || /^\d+$/u.test(segment) || common.has(segment)) continue;
    const word = segment.replace(/^([a-z]{3,})ies$/u, '$1y').replace(/^([a-z]{3,}[^siu])s$/u, '$1');
    if (/^[a-z]{1,2}$/u.test(word)) continue;
    result.add(word);
  }
  return result;
}

// Align the two published translations by practice id. A title/scope term
// occurring in multiple records cannot discriminate among those records.
// Guidance may corroborate a scope hit but never introduces one by itself.
const index = currentPractices.map(p => {
  const { title, scope, guidance } = practiceDisplay(p);
  const primary = words([title, scope].flat().join(' '));
  const all = new Set([...primary, ...words([guidance].flat().join(' '))]);
  return { id: p.id, primary, all };
});
for (const doc of index) {
  doc.anchor = new Set([...doc.primary].filter(t => index.filter(d => d.primary.has(t)).length === 1));
  doc.support = new Set([...doc.anchor, ...[...doc.all].filter(t => index.filter(d => d.all.has(t)).length === 1)]);
}

// Mirror the existing policy boundaries and check relationships. These are
// versioned by the audit manifest. No extra subject/domain terms are added.
const implementation = new Set(['form-errors', 'stock-retry']);
const routes = {
  visibility: ['scoped-visibility', 'guarded-transitions'],
  completion: ['game-scoring-rules', 'guarded-transitions'],
  'resource-conflict': ['interval-policy', 'reserve-release', 'concurrent-edits'],
  quantities: ['allocation-total', 'money-boundaries', 'stock-consistency', 'coordinate-units'],
  correction: ['change-history', 'reserve-release', 'snapshot-membership'],
};
const split = /[，,。；;！!？?\n]|\.\s+|但是|但要|\bbut\b|\s+(?=without\b)/iu;
const negation = /(?:不做|不加|不设|不含|不需要|不涉及|不保留|不用|不要|排除|无[需须]?|\b(?:no|without|exclude|do not|don't)\s+)/iu;
function partition(text) {
  const positive = [], negative = [];
  for (const clause of normalize(text).split(split)) {
    const denial = clause.match(negation);
    if (!denial) positive.push(clause);
    else {
      positive.push(clause.slice(0, denial.index));
      negative.push(clause.slice(denial.index + denial[0].length));
    }
  }
  return { positive: positive.join(' ').trim(), negative: negative.join(' ').trim() };
}
const qualifier = /(\p{L})(?:只(?:能|允许|可(?:以)?)?|仅(?:可|能)?|才(?:能|可)|不得|无权|不可|不能)|\b(?:only|cannot|can't|never)\b/giu;
// Interrogative quantities, comparisons with numbers and written arithmetic.
// A cue can request the existing check. It supplies no formula or policy.
const numeric = /多少|\bhow (?:many|much)\b|(?:超过|低于|小于|大于|等于|至少|至多|\b(?:over|under|at least|at most)\s+|[<>≤≥=])\s*[\d零一二三四五六七八九十]|[×÷]/iu;
// A separate, post-error experiment. A prohibited action can veto a
// reference, while two opposed access clauses can affirm a boundary.
const denial = /不再|不支持|禁止|请勿|不得|不能|不允许|不使用|不提供|\b(?:never|nobody|no one|not|neither|nor|mustn't|cannot|can't)\b/iu;
function polarity(text) {
  const signs = [new Set(), new Set()];
  const negative = [];
  for (const clause of normalize(text).split(split)) {
    const denied = denial.test(clause);
    if (denied) negative.push(clause.slice(clause.search(denial)));
    for (const id of reviewPracticeScope(clause).matched) signs[Number(denied)].add(id);
  }
  return { opposed: new Set(intersect(signs[0], signs[1])), negative: words(negative.join(' ')) };
}
const han = text => /\p{Script=Han}/u.test(text);
const coreChecks = checks => checks.filter(c => c.status === 'provided' && c.reason !== 'baseline');

export function candidate(text, concepts = [], { strict = true, guarded = false } = {}) {
  const { positive, negative } = partition(text);
  const raw = words(positive), denied = words(negative);
  const hints = unique(concepts.map(normalize).filter(s => s.length && s.length <= 80 && !/[\r\n\0]/u.test(s))).slice(0, 12)
    .map(phrase => partition(phrase).positive).filter(Boolean).map(phrase => ({
      phrase, tokens: words(phrase), operations: reviewPracticeScope(phrase).matched,
    }));
  const shared = intersect(raw, new Set(hints.flatMap(h => [...h.tokens])));
  const source = reviewPracticeScope(text);
  const unqualified = reviewPracticeScope(text.replace(qualifier, '$1')).matched;
  const originalContext = productReviewContext(text);
  const original = originalContext.practices;
  const signs = guarded && polarity(text);
  const details = [];
  for (const { id, anchor, support } of index) {
    const originalMatch = source.matched.has(id);
    const originalBasis = original.find(p => p.id === id)?.decisionBasis;
    const direct = intersect(raw, support);
    const rawAnchor = intersect(raw, anchor);
    const fromHints = hints.flatMap(hint => {
      const hits = intersect(hint.tokens, support);
      return hits.length ? [{ phrase: hint.phrase, hits, operation: hint.operations.has(id) }] : [];
    });
    const tokens = unique([...direct, ...fromHints.flatMap(row => row.hits)]);
    const anchors = tokens.filter(t => anchor.has(t));
    const exclusions = intersect(denied, anchor);
    if (guarded) exclusions.push(...intersect(signs.negative, anchor).filter(t => !exclusions.includes(t)));
    const fresh = anchors.filter(t => !raw.has(t));
    const relation = originalMatch && (!unqualified.has(id) || (guarded && signs.opposed.has(id)));
    const fromOperation = hints.some(h => h.operations.has(id));
    if (!originalMatch && !fromOperation && !tokens.length && !exclusions.length && !source.excluded.has(id)) continue;
    let rule;
    if (implementation.has(id) || (id === 'game-scoring-rules' && !scoringReferenceApplies(text))) rule = 'policy-veto';
    else if (source.excluded.has(id) || (exclusions.length && (strict || !rawAnchor.length))) rule = 'excluded';
    else if (strict) {
      // Second hypothesis, after seeing first-pass errors. Avoid counting a
      // repeated noun twice. Require a new scope cue as well as corroboration.
      const corroboration = fromHints.some(row => row.operation) || fromHints.length >= 2 || fresh.length >= 2;
      const coherent = !guarded || shared.length >= 2 || (rawAnchor.length && fromHints.some(h => han(h.phrase) !== han(text)));
      if (originalMatch && (relation || rawAnchor.length >= 2 || originalBasis)) rule = 'direct';
      else if (direct.length && fresh.length && corroboration && coherent) rule = 'corroborated';
      else if (anchors.length >= 2 && fromHints.length >= 2 && fromHints.some(row => row.operation) && shared.length >= 2) rule = 'concept-pair';
      else rule = 'insufficient';
    }
    else if (originalMatch && (relation || rawAnchor.length || originalBasis)) rule = 'direct';
    else if (direct.length && anchors.length && tokens.length >= 2) rule = 'corroborated';
    else if (anchors.length >= 2 && fromHints.length >= 2 && fromHints.some(row => row.operation)) rule = 'concept-pair';
    else rule = 'insufficient';
    details.push({ id, originalMatch, relation, direct, fromHints, anchors, fresh, exclusions, rule, ...(originalBasis && { originalBasis }) });
  }
  const rank = ['direct', 'corroborated', 'concept-pair'];
  const selected = details.filter(row => rank.includes(row.rule)).sort((a, b) =>
    rank.indexOf(a.rule) - rank.indexOf(b.rule) || b.anchors.length - a.anchors.length || a.id.localeCompare(b.id, 'en')).slice(0, 4);
  const practices = selected.map(row => row.id);
  const eligible = selected.filter(row => row.rule === 'direct' && row.originalBasis).map(row => row.id);

  // Start with checks justified by the original request in isolation. Edges
  // from a practice must be justified by a surviving practice. Do not copy
  // an entire set of topic hints from a draft into the proposed payload.
  const { diagnostics: { checks: rawChecks } } = retrieveForProductReview(text, []);
  const checks = new Map();
  for (const check of coreChecks(rawChecks)) {
    if (!check.practiceIds.length) checks.set(check.id, 'request');
  }
  if (originalContext.trace.some(row => row.id === 'scoring-end' && row.status === 'provided')) checks.set('scoring-end', 'request');
  for (const [topic, ids] of Object.entries(routes)) {
    const supporting = practices.filter(id => ids.includes(id));
    if (supporting.length && !rawChecks.some(row => row.id === topic && row.reason === 'excluded-by-text')) checks.set(topic, supporting.join('+'));
  }
  if ((numeric.test(positive) || (strict && hints.some(h => numeric.test(h.phrase)))) && !rawChecks.some(row => row.id === 'quantities' && row.reason === 'excluded-by-text')) checks.set('quantities', 'quantity-syntax');
  // Weak evidence can justify a check when a different concept independently
  // triggers it. Use no new check text, no practice and no recommendation.
  if (guarded && shared.length >= 2) {
    for (const detail of details.filter(d => d.rule === 'insufficient' && d.anchors.length >= 2)) {
      const rest = hints.filter(h => !detail.fromHints.some(hit => hit.phrase === h.phrase));
      for (const [topic, ids] of Object.entries(routes)) {
        if (!ids.includes(detail.id) || checks.has(topic)) continue;
        const separate = rest.some(h => retrieveForProductReview(text, [h.phrase]).diagnostics.checks.some(c =>
          c.id === topic && c.status === 'provided' && !c.practiceIds.length && c.matchedBy.includes('concepts')));
        if (separate) checks.set(topic, 'separate-concept');
      }
    }
  }
  return { practices, eligible, shared, checks: [...checks.keys()], checkSources: Object.fromEntries(checks), details };
}

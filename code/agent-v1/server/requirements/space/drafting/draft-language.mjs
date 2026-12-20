// Generated narrative is checked at generation time. Legacy spaces stay readable.
export const MAX_CLAUSE_INTERPRETATION_LENGTH = 2000;

// Narrative gate policy. 'strict' keeps the historical hard-blocker behaviour and is
// the default for every low-level function; 'advisory' downgrades the natural-language
// narrative diagnostics to non-blocking warnings while structural and formal checks
// stay fully blocking.
export const NARRATIVE_GATE_MODES = Object.freeze(['strict', 'advisory']);

const ADVISORY_NARRATIVE_CODES = new Set([
  'DRAFT_CLAUSE_MEANING_INCOMPLETE',
  'DRAFT_CLAUSE_INTERPRETATION_REQUIRED',
  'DRAFT_CLAUSE_OBJECT_REF_REQUIRED',
  'DRAFT_NARRATIVE_ENGLISH_REQUIRED',
]);

/** Normalize a narrative gate value; an unknown explicit value fails closed. */
export function normalizeNarrativeGate(value, fallback = 'strict') {
  const fallbackMode = NARRATIVE_GATE_MODES.includes(fallback) ? fallback : 'strict';
  if (value === undefined || value === null || value === '') return fallbackMode;
  const mode = typeof value === 'string' ? value.trim().toLowerCase() : value;
  if (NARRATIVE_GATE_MODES.includes(mode)) return mode;
  const error = new Error(`narrativeGate must be one of ${NARRATIVE_GATE_MODES.join(', ')}; received ${JSON.stringify(value)}.`);
  error.code = 'WORKFLOW_CONFIG_INVALID';
  error.value = value ?? null;
  throw error;
}

/**
 * Split canonical-narrative diagnostics into blocking failures and advisory warnings.
 * Only the four natural-language narrative codes become warnings in 'advisory' mode;
 * every unknown code stays blocking so new structural checks fail closed.
 */
export function partitionCanonicalNarrativeDiagnostics(diagnostics, {narrativeGate = 'strict'} = {}) {
  const mode = normalizeNarrativeGate(narrativeGate);
  const items = list(diagnostics).filter(item => item !== null && typeof item === 'object');
  if (mode === 'strict') return {mode, blocking: [...items], warnings: []};
  const blocking = [];
  const warnings = [];
  for (const item of items) (ADVISORY_NARRATIVE_CODES.has(item.code) ? warnings : blocking).push(item);
  return {mode, blocking, warnings};
}

const field = {name: true, element: {fields: [{name: true}]}};
const entity = {name: true, fields: [field]};
const action = {name: true, inputFields: [field], notices: [{message: true}]};
const scenario = {name: true, steps: [{label: true}]};
const narrative = {
  title: true, summary: true, scope: {description: true, deliveryCapabilities: [true]}, notes: [true],
  clauses: [{interpretation: true}], entities: [entity], roles: [{name: true, privilege: true}], actions: [action],
  qualities: [{text: true, condition: true, target: {metric: true}, verification: {procedure: true}}],
  capabilities: [{audience: true}], invariants: [{text: true}], knowledge: [{audience: true}],
  holes: [{title: true, question: true, defaultOptionBasis: {rationale: true}, options: [{label: true, consequence: true,
    overlay: {entities: [entity], roles: [{name: true, privilege: true}], actions: [action], capabilities: [{audience: true}]}}]}],
  queries: [{name: true}], presentation: {odoo: {actions: [{variant: true}]}}, trajectory: scenario, scenarios: [scenario], configConditions: [{note: true}],
  generation: {bindingNotApplicableReason: true},
};

const list = value => Array.isArray(value) ? value : [];
const script = /\p{Letter}/u;
const latin = /\p{Script=Latin}/u;
const notation = /\p{Script=Greek}/u;

export function draftNarrativeEntries(draft) {
  const entries = [];
  function visit(owner, schema, path) {
    if (!owner || typeof owner !== 'object') return;
    for (const [key, value] of Object.entries(owner)) {
      const child = Array.isArray(schema) ? schema[0] : Object.hasOwn(schema, key) ? schema[key] : null;
      if (child === true && typeof value === 'string' && value.trim()) entries.push({owner, key, path: `${path}/${key}`, text: value});
      else if (child && child !== true) visit(value, child, `${path}/${key}`);
    }
  }
  visit(draft, narrative, '');
  return entries;
}

const quoted = /"([^"\r\n]+)"|“([^”\r\n]+)”|「([^」\r\n]+)」|『([^』\r\n]+)』|`([^`\r\n]+)`/gu;

export function isCanonicalEnglish(text, sources = []) {
  if (typeof text !== 'string') return false;
  const prose = text.replace(quoted, (match, ...captures) => {
    const value = captures.slice(0, 5).find(Boolean);
    return sources.some(source => source.includes(value)) ? '' : match;
  });
  if (!latin.test(prose)) return false;
  return ![...prose].some(char => script.test(char) && !latin.test(char) && !notation.test(char));
}

const cues = [
  ['unresolved status', /待定|未知|不清楚|尚未决定|还没定|需要.{0,8}确认|\b(?:undecided|unresolved|unknown|to be determined|pending confirmation)\b/iu,
    /\b(?:undecided|unresolved|unknown|unclear|open question|not (?:yet )?decided|to be (?:decided|determined|confirmed)|pending|awaits? (?:review|confirmation)|awaiting (?:review|confirmation)|requires? (?:business )?confirmation)\b/iu],
  ['negation', /不得|不能|不可|禁止|禁止访问|不允许|不应|无权|拒绝|不能够|\b(?:must not|cannot|may not|forbid(?:den)?|prohibit(?:ed)?|den(?:y|ied)|do not)\b/iu,
    /\b(?:not|never|no|cannot|forbid(?:den)?|prohibit(?:ed)?|den(?:y|ied)|refus(?:e|ed)|prevent(?:ed)?)\b/iu],
  ['exception', /除非|除外|例外|不包含|不包括|不在.{0,8}(?:范围|一期|首期)|\b(?:except|unless|out of scope)\b/iu, /\b(?:except|unless|exclud(?:e|ed|ing)|exception|out of scope|outside (?:the )?scope)\b/iu],
  ['condition', /(?:仅|只)(?:可|能|允许)?在|当.+时|如果|若|前提|(?:后|前)才|\b(?:if|when|provided that)\b/iu,
    /\b(?:if|when|provided|before|after|once|unless|while|until|where|with)\b/iu],
  ['restriction', /仅可|仅允许|只能|只有|只可|\bonly\b/iu, /\b(?:only|solely|exclusive(?:ly)?)\b/iu],
  ['lower bound', /至少|最低|不低于|不少于|≥|\bat least\b/iu, /≥|>=|\b(?:at least|no less than|minimum|not below|or more)\b/iu],
  ['upper bound', /至多|最多|不超过|上限|≤|\bat most\b/iu, /≤|<=|\b(?:at most|no more than|maximum|not exceed|up to|or fewer|or less)\b/iu],
  ['actor (warehouse)', /仓管员|仓库员工|仓库管理员|\bwarehouse (?:clerk|operator|staff|manager)s?\b/iu,
    /\b(?:warehouse|storekeeper|inventory (?:clerk|operator|manager))\b/iu],
  ['actor (sales)', /销售员|销售人员|销售代表|业务员|\b(?:salesperson|sales rep(?:resentative)?)s?\b/iu,
    /\b(?:sales|salesperson|salespersons|salespeople|salesman|saleswoman)\b/iu],
  ['actor (administrator)', /管理员|\badministrator\b/iu, /\b(?:administrator|administrators|admin|admins|manager|managers)\b/iu],
  ['actor (customer)', /客户|顾客|\bcustomers?\b/iu, /\b(?:customers?|clients?|shoppers?)\b/iu],
  ['actor (approver)', /审批人|审核员|\bapprovers?\b/iu, /\b(?:approvers?|reviewers?)\b/iu],
];

const units = [
  [/^(?:件|个(?!核)|本|盒|支|台|瓶|份|套)/u, /^[ -]*(?:(?:more|additional) )?(?:items?|units?|pieces?|books?|boxes|copies)\b/iu],
  [/^(?:行|记录|条)/u, /^[ -]*(?:records?|rows?|entries|items?)\b/iu],
  [/^(?:千克|公斤)/u, /^[ -]*(?:kg|kilograms?)\b/iu],
  [/^毫秒/u, /^[ -]*(?:ms|milliseconds?)\b/iu],
  [/^秒/u, /^[ -]*(?:s|seconds?)\b/iu],
  [/^分钟/u, /^[ -]*(?:min|minutes?)\b/iu],
  [/^小时/u, /^[ -]*(?:h|hours?)\b/iu],
  [/^(?:工作日|天)/u, /^[ -]*(?:days?|business days?)\b/iu],
  [/^元/u, /^[ -]*(?:yuan|CNY|RMB)\b/iu],
  [/^%/u, /^[ -]*(?:%|percent\b)/iu],
  [/^(?:个)?核/u, /^[ -]*cores?\b/iu],
  [/^(?:GiB|GB)/iu, /^[ -]*(?:GiB|GB)\b/iu],
  [/^并发/u, /^[ -]*(?:concurrent|concurrency)\b/iu],
];

const displayEnglishCues = new Map([
  ['condition', /\b(?:if|when|provided that|unless|only after|only before)\b/iu],
  ['negation', /\b(?:must not|may not|should not|never|cannot|forbid(?:den)?|prohibit(?:ed)?|den(?:y|ied)|refus(?:e|ed)|prevent(?:ed)?)\b/iu],
]);

const introducedNegation = /不得|不能|不可(?!超过)|禁止|不允许|不应|无权|不准/u;
const englishProhibition = /\b(?:must not|may not|should not|will not|can not|cannot|never|do not|does not|don['’]t|forbid(?:den)?|prohibit(?:ed)?|den(?:y|ied))\b/iu;
const rejection = /\b(?:reject(?:s|ed)?|den(?:y|ies|ied)|refus(?:e|es|ed)|disallow(?:s|ed)?|forbid(?:s|den)?|prohibit(?:s|ed)?|must not|may not|cannot|can not|do not|does not|not allowed|insufficient[- ](?:stock|inventory))\b/iu;
const exceeds = /\b(?:exceeds?|(?:is|are) (?:greater|more|higher) than|(?:is|are) above)\b|>(?!=)/iu;
const withinLimit = /\b(?:(?:does|do|must|can|should) not exceed|cannot exceed|(?:is|are) (?:at most|no (?:greater|more|higher) than|less than or equal to))\b|<=|≤/iu;
const conditionPart = /\b(?<only>only\s+(?:(?:allowed|permitted)\s+)?)?(?:if|when|provided that)\s+(?<condition>[^,;.!?]+)(?<outcome>,[^,;.!?]*)?/giu;

const boundName = phrase => phrase.toLowerCase().trim().replace(/^(?:the|a|an)\s+/u, '')
  .replace(/’/gu, "'").replace(/\s+/gu, ' ')
  .replace(/^source warehouse(?:'s|s')\s+(?=available stock\b)/u, '');

function comparison(condition, operator) {
  if (/\b(?:and|or|unless)\b/iu.test(condition.replace(/\bless than or equal to\b/iu, ''))) return null;
  const match = operator.exec(condition);
  if (!match) return null;
  const quantity = boundName(condition.slice(0, match.index));
  const limit = boundName(condition.slice(match.index + match[0].length));
  return quantity && limit ? {quantity, limit} : null;
}

function conditionalBoundaries(text) {
  return [...text.matchAll(conditionPart)].flatMap(match => {
    const {only, condition, outcome} = match.groups;
    if (only) {
      return [{kind: 'allowance', condition: boundName(condition), ...comparison(condition, withinLimit),
        start: match.index, end: match.index + match[0].indexOf(condition) + condition.length}];
    }
    if (withinLimit.test(condition)) return [];
    const boundary = comparison(condition, exceeds);
    if (!boundary) return [];
    const before = text.slice(0, match.index).match(/[^,;.!?]*$/u)[0];
    const consequent = [outcome, before].find(part => part && rejection.test(part));
    if (!consequent) return [];
    const signal = rejection.exec(consequent);
    const start = (consequent === outcome ? match.index + match[0].length - outcome.length
      : match.index - before.length) + signal.index;
    return [{kind: 'rejection', ...boundary, start, end: start + signal[0].length}];
  });
}

const sameBoundary = (left, right) => left.quantity === right.quantity && left.limit === right.limit;
const withoutSpans = (text, spans) => spans.toSorted((a, b) => b.start - a.start).reduce((prose, {start, end}) =>
  `${prose.slice(0, start)} ${prose.slice(end)}`, text);

function compareRejectionBoundaries(original, interpretation) {
  const sources = conditionalBoundaries(original).filter(({kind}) => kind === 'rejection');
  if (!sources.length) return {missing: false, originalWithoutBounds: original, interpretationWithoutBounds: interpretation};
  const candidates = conditionalBoundaries(interpretation);
  const equivalent = candidates.filter(candidate => sources.some(source => sameBoundary(source, candidate)));
  const changedPermission = candidates.some(candidate => candidate.kind === 'allowance' && !equivalent.includes(candidate)
    && sources.some(({quantity}) => candidate.condition.startsWith(`${quantity} `)));
  const allowances = equivalent.filter(({kind}) => kind === 'allowance');
  const paraphrased = sources.filter(source => allowances.some(candidate => sameBoundary(source, candidate)));
  return {
    missing: changedPermission || sources.some(source => !equivalent.some(candidate => sameBoundary(source, candidate))),
    originalWithoutBounds: withoutSpans(original, paraphrased),
    // Exempt only the matched inclusive comparison from introduced-prohibition detection.
    interpretationWithoutBounds: withoutSpans(interpretation, allowances),
  };
}

const chineseCue = new Map([
  ['unresolved status', /待定|未知|不清楚|尚未决定|还没定|待.{0,8}(?:确认|审阅|决定)|需要.{0,8}确认/u],
  ['negation', /不得|不能|不可|禁止|不允许|不应|无权|拒绝|不要|否决|没有/u],
  ['exception', /除非|除外|例外|排除|除.+之外|不包含|不包括|不在.{0,8}(?:范围|一期|首期)/u],
  ['condition', /(?:仅|只)(?:可|能|允许)?在|当.+时|如果|若|前提|(?:后|前)才|时|后才|之前|之后|除非/u],
  ['restriction', /仅|只|唯一|专属/u],
  ['lower bound', /至少|最低|不低于|不少于|大于等于|及以上|≥|>=/u],
  ['upper bound', /至多|最多|不超过|上限|最高|不大于|小于等于|及以下|≤|<=/u],
  ['actor (warehouse)', /仓库|仓管员|库管/u],
  ['actor (sales)', /销售|业务员/u],
  ['actor (administrator)', /管理员|经理/u],
  ['actor (customer)', /客户|顾客|买家|买方/u],
  ['actor (approver)', /审批人|审核员|审查员/u],
]);


const chineseDigits = '零一二三四五六七八九';
const chinesePlaces = {十: 10, 百: 100, 千: 1000, 万: 10000, 亿: 100000000};
const englishDigits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const englishTens = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const englishNumber = new RegExp(`\\b(?:${englishTens.join('|')})(?:[- ](?:${englishDigits.slice(1, 10).join('|')}))?\\b|\\b(?:${englishDigits.join('|')})\\b`, 'giu');

function chineseAmount(value) {
  const digits = value.replace(/两/gu, '二').replace(/〇/gu, '零');
  const [whole, fraction] = digits.split('点');
  let total = 0, section = 0, number = null;
  for (const char of whole) {
    if (!Object.hasOwn(chinesePlaces, char)) {
      number = (number ?? 0) * 10 + chineseDigits.indexOf(char);
      continue;
    }
    const place = chinesePlaces[char];
    if (place < 10000) section += (number ?? 1) * place;
    else {
      total += (section + (number ?? 0)) * place;
      section = 0;
    }
    number = null;
  }
  return total + section + (number ?? 0) + (fraction ? Number('0.' + [...fraction].map(digit => chineseDigits.indexOf(digit)).join('')) : 0);
}

function numericMentions(value) {
  const normalized = String(value ?? '').normalize('NFKC').replace(/(?<=\d),(?=\d{3}(?:\D|$))/gu, '')
    .replace(/(\d+(?:\.\d+)?)万/gu, (_, amount) => String(Number(amount) * 10000));
  const suffixOf = match => normalized.slice(match.index + match[0].length).trimStart();
  const signedAmount = (match, amount) => {
    const prefix = normalized.slice(0, match.index);
    const negative = /(?:负|負|\bnegative\b|\bminus\b|−)\s*$/iu.test(prefix)
      || /(?<![0-9A-Za-z])-[ \t]*$/u.test(prefix) && !/\d[ \t]*-[ \t]*$/u.test(prefix);
    return negative ? -amount : amount;
  };
  const isIdentifierNumber = (text, match) => {
    const start = match.index;
    const end = start + match[0].length;
    const before = text.slice(0, start);
    const after = text.slice(end);
    // Markdown ATX heading section numbers: "## 1. Title", "### 2.1 Scope"
    if (/(?:^|\n)[ \t]*#{1,6}[ \t]+(?:\d+\.)*$/u.test(before) && /^(?:\.\d+)*\.?(?:\s|$)/u.test(after)) return true;
    // Markdown ordered list markers at the start of a line: "1. topics", "2. replies".
    // A decimal such as "1.5" never qualifies because the dot is followed by a digit.
    if (/^\d+$/u.test(match[0]) && /(?:^|\n)[ \t]*$/u.test(before) && /^\.(?:[ \t]|$)/u.test(after)) return true;
    // Alphanumeric identifiers like V1, V2, F-01, A-04, REQ-12, id_1, UTF-8, and
    // requirement/case numbers such as T0-01, B-01 or V2_1 (letters+digits before
    // the separator). Keep statistical percentile metrics P50/P90/P95/P99.
    if (/[A-Za-z]$/u.test(before)) {
      if (/(?:^|[^A-Za-z0-9_])[Pp]$/u.test(before) && /^(?:50|90|95|99)(?:\.\d+)?$/u.test(match[0])) return false;
      return true;
    }
    if (/[A-Za-z][A-Za-z0-9]*[-_]$/u.test(before)) return true;
    return false;
  };
  const mentions = [...normalized.matchAll(/\d+(?:\.\d+)?/gu)]
    .filter(match => !isIdentifierNumber(normalized, match))
    .map(match => ({amount: signedAmount(match, Number(match[0])), suffix: suffixOf(match)}));
  for (const match of normalized.matchAll(/[零〇一二两三四五六七八九十百千万亿]+(?:点[零〇一二两三四五六七八九]+)?/gu)) {
    const suffix = suffixOf(match);
    // 一个 often functions as an indefinite article rather than an explicit numeric constraint.
    if (match[0] === '一' && /^个(?!核)/u.test(suffix) && signedAmount(match, 1) === 1) continue;
    if (units.some(([zh]) => zh.test(suffix))) mentions.push({amount: signedAmount(match, chineseAmount(match[0])), suffix});
  }
  for (const match of normalized.matchAll(englishNumber)) {
    const suffix = suffixOf(match);
    if (!units.some(([, en]) => en.test(suffix))) continue;
    const [head, tail] = match[0].toLowerCase().split(/[- ]/u);
    const tens = englishTens.indexOf(head);
    const amount = tens < 0 ? englishDigits.indexOf(head) : (tens + 2) * 10 + (tail ? englishDigits.indexOf(tail) : 0);
    mentions.push({amount: signedAmount(match, amount), suffix});
  }
  return mentions;
}

export function droppedQuantities(source, meaning) {
  const translated = numericMentions(meaning);
  const missing = new Set();
  for (const {amount, suffix} of numericMentions(source)) {
    const matches = translated.filter(other => other.amount === amount);
    if (!matches.length) missing.add(`quantity ${amount}`);
    const unit = units.find(([zh, en]) => zh.test(suffix) || en.test(suffix));
    if (unit && !matches.some(other => unit.some(term => term.test(other.suffix)))) missing.add(`unit for ${amount}`);
  }
  return [...missing];
}

function declaredObjectIds(value) {
  // A missing draft is still a checkable input: it declares no objects at all.
  const draft = value && typeof value === 'object' ? value : {};
  const objects = ['goal.main', 'scope'];
  for (const key of ['roles', 'entities', 'actions', 'queries', 'qualities', 'invariants', 'holes', 'capabilities', 'scenarios']) {
    for (const object of list(draft[key])) {
      objects.push(object?.id);
      if (key === 'entities') for (const item of list(object?.fields)) objects.push(item?.id);
      if (key === 'actions') for (const item of list(object?.inputFields)) objects.push(item?.id);
    }
  }
  if (draft.trajectory?.id) objects.push(draft.trajectory.id);
  return new Set(objects.filter(id => typeof id === 'string'));
}

export function requiresCanonicalNarrative(draft, canonicalNarrative = false) {
  return canonicalNarrative || list(draft?.clauses).some(clause => Array.isArray(clause?.objectRefs));
}

export function checkCanonicalNarrative(draft, {additionalObjectIds = [], deferUnknownObjectRefs = false} = {}) {
  const diagnostics = [];
  const sources = list(draft?.sources).map(source => source?.text).filter(text => typeof text === 'string');
  const add = (code, path, message) => diagnostics.push({code, path, message});
  for (const {text, path} of draftNarrativeEntries(draft)) {
    if (!isCanonicalEnglish(text, sources)) add('DRAFT_NARRATIVE_ENGLISH_REQUIRED', path,
      'Use English for generated DSL narrative. Quote verbatim source literals explicitly.');
  }
  const objects = declaredObjectIds(draft);
  for (const id of additionalObjectIds) if (typeof id === 'string') objects.add(id);
  if (!list(draft?.clauses).length) add('DRAFT_CLAUSE_INTERPRETATION_REQUIRED', '/clauses', 'Provide English interpretations for the source clauses.');
  for (const [index, clause] of list(draft?.clauses).entries()) {
    const path = `/clauses/${index}`;
    const original = typeof clause?.text === 'string' ? clause.text : '';
    const meaning = typeof clause?.interpretation === 'string' ? clause.interpretation : '';
    if (!meaning.trim()) add('DRAFT_CLAUSE_INTERPRETATION_REQUIRED', `${path}/interpretation`, 'Provide the English DSL interpretation for this exact source clause.');
    const originalProse = original.replace(quoted, '');
    const interpretationProse = meaning.replace(quoted, '');
    const missing = [...droppedQuantities(original, meaning), ...cues.filter(([, source, target]) => source.test(originalProse) && !target.test(interpretationProse)).map(([label]) => label)];
    // Canonical English may quote terms taken directly from the source. Keep those
    // terms in comparative operands without treating quoted literal data as prose.
    const meaningWithSourceTerms = meaning.replace(quoted, (match, ...captures) => {
      const value = captures.slice(0, 5).find(Boolean);
      return originalProse.includes(value) ? value : '';
    });
    const boundaries = compareRejectionBoundaries(originalProse, meaningWithSourceTerms);
    if (boundaries.missing) missing.push('conditional rejection boundary');
    if (/可以|允许|准许|有权|\b(?:may|can|permit(?:ted)?|allow(?:ed)?)\b/iu.test(originalProse)
        && !introducedNegation.test(originalProse) && !englishProhibition.test(boundaries.originalWithoutBounds)
        && englishProhibition.test(boundaries.interpretationWithoutBounds)) {
      missing.push('negation introduced into an affirmative permission');
    }
    const hasVerbatimLiteral = literal => meaning.includes(literal)
      || (() => { const trimmed = literal.replace(/[.,;。，]+$/u, ''); return trimmed.length > 0 && meaning.includes(trimmed); })();
    if ([...original.matchAll(quoted)].some(match => !hasVerbatimLiteral(match.slice(1, 6).find(Boolean)))) missing.push('verbatim literal');
    if (missing.length) add('DRAFT_CLAUSE_MEANING_INCOMPLETE', `${path}/interpretation`,
      `Review the English interpretation for changed source meaning: ${missing.join(', ')}. `
      + `Source clause index ${index} (zero-based): ${JSON.stringify(original)}. Current interpretation: ${JSON.stringify(meaning)}. `
      + 'Preserve the complete meaning within this exact source clause; do not split, reorder or move meaning into a different clause. '
      + `For source assembly, correct clauseKinds[${index}].interpretation and return the complete clauseKinds array in repairSections. Otherwise correct clauses[${index}].interpretation.`);
    const refs = list(clause?.objectRefs);
    // Early declarations do not yet contain real action input IDs. Only that caller
    // defers unresolved existence; complete native validation keeps the strict default.
    if (!refs.length || refs.some(id => !deferUnknownObjectRefs && !objects.has(id) || id === 'goal.main' && !['goal', 'scope', 'interaction_request', 'unknown'].includes(clause?.kind) || id === 'scope' && clause?.kind !== 'scope') || new Set(refs).size !== refs.length) {
      const kind = JSON.stringify(clause?.kind ?? null);
      const invalid = refs.flatMap(id => !deferUnknownObjectRefs && !objects.has(id) ? [`Undeclared object reference ${JSON.stringify(id)} for kind ${kind}.`]
        : id === 'scope' && clause?.kind !== 'scope' ? [`Object reference "scope" is invalid for kind ${kind}; "scope" is allowed only for kind "scope".`]
          : id === 'goal.main' && !['goal', 'scope', 'interaction_request', 'unknown'].includes(clause?.kind)
            ? [`Object reference "goal.main" is invalid for kind ${kind}; allowed kinds are "goal", "scope", "interaction_request" and "unknown".`] : []);
      add('DRAFT_CLAUSE_OBJECT_REF_REQUIRED', `${path}/objectRefs`,
        `Link source clause index ${index} (zero-based), kind ${kind}, to nonempty unique declared DSL object IDs. `
        + (invalid.length ? invalid.join(' ') + ' ' : refs.length ? 'Duplicate object references are not allowed. ' : 'No object references were supplied. ')
        + `For source assembly, correct clauseKinds[${index}].objectRefs and return the complete clauseKinds array in repairSections. Otherwise correct clauses[${index}].objectRefs. Preserve the source text and its classification.`);
    }
  }
  return diagnostics;
}

export const CLAUSE_OBJECT_REFERENCE_GUIDANCE = 'objectRefs must be nonempty, unique declared DSL object IDs. The special reference goal.main is allowed only for clause kinds goal, scope, interaction_request or unknown. The special reference scope is allowed only for clause kind scope. A clause with kind goal must not include scope; use goal.main and any declared business objects that the goal actually references. A scope clause may use goal.main, scope or both. Clause kinds behavior, policy, observation, quality, exception and example must reference their actual declared business objects rather than either special reference.';

export const CANONICAL_ENGLISH_DSL_GUIDANCE = `Write canonical DSL narrative in English. This applies to names, labels, titles, summaries, descriptions, notices, questions, consequences, rationales, notes and quality verification prose. Machine IDs and enums follow their existing DSL contracts. Leave source text, inputText, literal business data, quotes and recorded identifiers unchanged. In English prose, put verbatim source literals in double quotes. Existing examples illustrate the structure only and their display language does not override this requirement.
For each exact source clause, preserve the actor, action, quantity, unit, comparator, access restrictions, preconditions, negation and exceptions. Link the interpretation to the declared DSL object IDs that implement or record it. Do not invent a resolved rule when the source leaves it open. Reflect ambiguity with an unresolved hole or a pending question. Numeric values retain the source units and policy bounds. For quality requirements preserve the dataset, load script, evidence and measurement steps in English.`;

export const ENGLISH_DSL_PROMPT = `${CANONICAL_ENGLISH_DSL_GUIDANCE}
In source assembly mode output clauseKinds with one {kind,targetStage,interpretation,objectRefs} object per numbered source clause. Outside source assembly mode add interpretation and objectRefs to each of the verbatim clauses. ${CLAUSE_OBJECT_REFERENCE_GUIDANCE}
Imported materials are separate frozen reference sources, not extra user-message clauses. Read their applicable business rules and retain their exact source IDs, units, conditions and exceptions in the proposed model. Do not add reference headings, page numbers or copyright lines to clauseKinds. A user asking to apply a standard does not make every reference line a user statement or establish company adoption, missing physical facts or human approval. Keep the applicable source-backed criteria and trace their provenance; do not omit a requested rule merely to shorten the draft.
In the same JSON response you may include presentationTranslations: {locale:"zh-CN", entries:[{text:"exact English narrative field value",translation:"Chinese display translation"}]}. This resource is stripped before validation and does not change the DSL. Translate business titles, role and action names, labels, notices, questions and each interpretation. Copy text exactly from an English narrative field. Preserve literal values and qualified conditions in the Chinese display translation. Never include the source excerpts or business data in this resource.`;

export const DISPLAY_LOCALE = 'zh-CN';
export const DISPLAY_TRANSLATIONS_SCHEMA = 'aisep-dsl-display-translations/1';
export const MAX_DISPLAY_TRANSLATIONS = 800;

export function sanitizeNarrativeTranslations(draft, resource) {
  const allowed = new Set(draftNarrativeEntries(draft).map(entry => entry.text));
  const entries = new Map();
  const diagnostics = [];
  if (resource?.locale === DISPLAY_LOCALE) {
    for (const item of list(resource.entries).slice(0, MAX_DISPLAY_TRANSLATIONS)) {
      const {text, translation} = item ?? {};
      if (!allowed.has(text) || typeof translation !== 'string' || !/\p{Script=Han}/u.test(translation)
          || translation.length > 2400 || entries.has(text)) continue;
      const missing = [...droppedQuantities(text, translation), ...droppedQuantities(translation, text),
        ...cues.filter(([label, , english]) => (displayEnglishCues.get(label) ?? english).test(text)).filter(([label]) => !chineseCue.get(label).test(translation)).map(([label]) => label)];
      const englishProse = text.replace(quoted, '');
      const chineseProse = translation.replace(quoted, '');
      if (introducedNegation.test(chineseProse) && !englishProhibition.test(englishProse)
          && !/\b(?:not|no|refus(?:e|ed)|prevent(?:ed)?)\b/iu.test(englishProse)) {
        missing.push('new negation');
      }
      if (/\b(?:only if|provided that|if)\b/iu.test(englishProse) && !/(?:仅|只)(?:可|能|允许)?在|如果|若|前提|(?:时|后|前)才|当.+时/u.test(chineseProse)) {
        missing.push('condition separate from the exception');
      }
      const literalChanged = [...text.matchAll(quoted)].some(match => !translation.includes(match.slice(1, 6).find(Boolean)));
      if (literalChanged) missing.push('verbatim literal');
      if (missing.length) {
        diagnostics.push({code: 'DSL_DISPLAY_TRANSLATION_MEANING_INCOMPLETE', text,
          message: `The Chinese display translation failed these checks: ${[...new Set(missing)].join(', ')}.`});
        continue;
      }
      entries.set(text, translation);
    }
  }
  return {schema: DISPLAY_TRANSLATIONS_SCHEMA, locale: DISPLAY_LOCALE,
    entries: [...entries].map(([text, translation]) => ({text, translation})), diagnostics};
}

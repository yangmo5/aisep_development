import { currentPractices, practiceDisplay, reviewPracticeScope, uniqueDecisionBasis } from './practices.mjs';

const practiceLimit = 4;
const conceptLimit = 12;
const conceptLength = 80;
const implementationOnly = new Set(['form-errors', 'stock-retry', 'entry-feedback']);
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const stopWords = new Set((
  'a an and as at be by can for from in is of on or that the to when where which who will with each one other same two their then this into only before should must your ' +
  'record data value unit quantity measurement system tool 的 可以 需要 使用 进行 相关 工具 系统 功能 记录 数据 单位 数量 测量'
).split(' '));
const fold = value => value.normalize('NFKC').trim().toLowerCase();

function terms(value) {
  const words = new Set();
  for (const { segment, isWordLike } of segmenter.segment(fold(value))) {
    if (!isWordLike || segment.length < 2 || /^\d+$/u.test(segment)) continue;
    // Match ordinary English plurals without changing Chinese word boundaries.
    const word = segment.replace(/^([a-z]{3,})ies$/u, '$1y').replace(/^([a-z]{3,}[^siu])s$/u, '$1');
    if (!stopWords.has(word)) words.add(word);
  }
  return words;
}

// A term can identify only one practice across both published languages.
// Guidance may corroborate a scope hit. It cannot introduce a practice.
const catalog = currentPractices.map(practice => {
  const { title, scope, guidance } = practiceDisplay(practice);
  const primary = terms([title, scope].flat().join(' '));
  const label = terms(practice.id.replaceAll('-', ' '));
  const all = new Set([...primary, ...terms([guidance].flat().join(' '))]);
  return { practice, title, primary, all, label };
});
const intersection = (a, b) => [...a].filter(word => b.has(word));
for (const doc of catalog) {
  const distinct = key => [...doc[key]].filter(word => !catalog.some(d => d !== doc && d[key].has(word)));
  doc.anchors = new Set(distinct('primary'));
  doc.support = new Set([...doc.anchors, ...distinct('all')]);
}

// Separate omitted features from active work before reusing the operation
// selector. Denying an actor access is itself an access rule.
const clauseBreak = /[，,。；;！!？?\n]|\.\s+|但(?:是|要)?|\bbut\b|\s+(?=without\b)/iu;
const exclusion = /^无(?!权|论)|无[须需]|排除|禁止|不(?:判|计|限|会|做|涉及|需要|含|保留|提供|支持|使用|加|设|要|用|允许|能|得)|\b(?:without|exclude|do not|don't|never|nobody|not|cannot|can't|no(?! overlapping\b))\b/iu;
const outside = /\bout of scope\b|\bleave .+ to\b|范围之外|范围外|另行处理/u;
const readLimit = /(?:无权|禁止|不能|不得|不可|不允许)(?:查?看|见|读|访问)|\b(?:(?:cannot|can't|not|never|no one (?:can|may)) (?:see|read|view|access)|not visible to|hidden from)\b/iu;
function partition(text) {
  const active = [], denied = [];
  for (const part of fold(text).split(clauseBreak)) {
    const clause = part.trim();
    if (!clause) continue;
    if (outside.test(clause)) { denied.push(clause); continue; }
    const index = clause.search(exclusion);
    if (index < 0 || readLimit.test(clause)) active.push(clause);
    else {
      if (index) active.push(clause.slice(0, index));
      denied.push(clause.slice(index));
    }
  }
  return { positive: active.join('，').trim(), negative: denied.join('，').trim() };
}

function normalizeConcepts(concepts) {
  if (!Array.isArray(concepts)) return [];
  const phrases = new Map();
  for (const value of concepts) {
    if (typeof value !== 'string') continue;
    const phrase = value.trim();
    if (!phrase || phrase.length > conceptLength || /[\r\n\0]/u.test(phrase)) continue;
    const key = fold(phrase);
    if (!phrases.has(key)) phrases.set(key, phrase);
    if (phrases.size === conceptLimit) break;
  }
  return [...phrases.values()];
}

const narrowTask = /只(?:要|想|需|读|看|显示|列出)|仅(?:需|显示|列出)|\b(?:just|only|read-only)\b/iu;
const han = text => /\p{Script=Han}/u.test(text);
function hintFor(phrase) {
  const { positive } = partition(phrase);
  if (!positive) return [];
  return [{ phrase, positive, words: terms(positive), scope: reviewPracticeScope(positive) }];
}

function conceptEvidence({ practice: { id }, primary, anchors, support, label }, hints, words, positive) {
  if (!hints.length) return { matchedConcepts: [], fresh: [], corroborated: false };
  const named = h => label.size > 1 && intersection(label, h.words).length === label.size;
  const related = hints.filter(h => !h.scope.excluded.has(id) &&
    (h.scope.matched.has(id) && !implementationOnly.has(id) || intersection(h.words, support).length || named(h)));
  const tokens = new Set(related.flatMap(h => [...h.words]));
  const fresh = intersection(anchors, tokens).filter(w => !words.has(w));
  const shared = intersection(tokens, words);
  // Across languages, require evidence on both sides of the same published
  // scope. Within a language, related phrases must connect back to the task.
  const cross = related.some(h => han(h.positive) !== han(positive) && intersection(h.words, anchors).length);
  const precise = related.some(h => h.scope.matched.has(id) && intersection(anchors, h.words).length >= 2);
  // A lone role or attribute in a narrowly scoped request is insufficient.
  const direct = intersection(anchors, words).filter(w => !positive.includes(w + '者'));
  const anchored = direct.length >= 2 || direct.length === 1 && !narrowTask.test(positive);
  const linked = shared.length >= 2 && related.length >= 2 && intersection(support, words).length > 0;
  const reinforced = shared.length && (fresh.length > 1 || related.length > 1 || related.some(h => h.scope.matched.has(id)));
  const corroborated = fresh.length > 0 && (linked || anchored && (cross || precise || reinforced));
  const matchedConcepts = related.filter(h => corroborated || named(h) || h.scope.matched.has(id) ||
    intersection(h.words, primary).length >= 2 || h.words.size === 1 && intersection(h.words, anchors).length)
    .map(h => h.phrase);
  return { matchedConcepts, corroborated, fresh };
}

function selectForReview(text, concepts) {
  const { matched, excluded } = reviewPracticeScope(text);
  const { positive, negative } = partition(text);
  const active = negative ? reviewPracticeScope(positive).matched : matched;
  const words = terms(positive), denied = terms(negative);
  // Also recognize the equivalent forms X一样, X相同 and 同X.
  for (const [, attribute] of positive.matchAll(/(\p{Script=Han})(?:一样|相同)/gu)) words.add('同' + attribute);
  const hints = normalizeConcepts(concepts).flatMap(hintFor);
  const shared = intersection(words, new Set(hints.flatMap(h => [...h.words])));
  const privacy = readLimit.test(positive) ||
    /\b(?:see|read|view)\b[^.]{1,80}(?:,|\bbut\b)\s*(?:never|not|(?:\w+ ){0,3}(?:cannot|can't))\b/iu.test(text);
  if (privacy) excluded.delete('scoped-visibility');
  // A role name alone does not request an approval or handoff.
  const actions = positive.replace(/\b(?:reviewers?|inspectors?)\b/gu, '');
  if (actions !== positive && !reviewPracticeScope(actions).matched.has('guarded-transitions')) {
    matched.delete('guarded-transitions');
  }
  const rows = catalog.map(doc => {
    const { practice, title, anchors } = doc;
    const { id, version, hash } = practice;
    const textMatch = matched.has(id) && active.has(id) || id === 'scoped-visibility' && privacy;
    const { matchedConcepts, corroborated, fresh } = conceptEvidence(doc, hints, words, positive);
    const matchedBy = [...(textMatch ? ['text'] : []), ...(matchedConcepts.length ? ['concepts'] : [])];
    if (!textMatch && (matched.has(id) || matchedConcepts.length && intersection(denied, anchors).length)) excluded.add(id);
    let reason = 'review-budget';
    if (excluded.has(id)) reason = 'excluded-by-text';
    else if (!matchedBy.length) reason = 'no-match';
    else if (implementationOnly.has(id)) reason = 'implementation-detail';
    else if (id === 'game-scoring-rules' && !textMatch) reason = 'requires-text-scope';
    else if (!textMatch && !corroborated) reason = 'insufficient-scope';
    const detail = { id, version, hash, matchedBy, matchedConcepts, status: 'not-selected', reason };
    const checkOnly = reason === 'insufficient-scope' && fresh.length >= 2 && shared.length >= 2;
    return { practice, title, textMatch, detail, checkOnly };
  });

  const selected = rows.filter(row => row.detail.reason === 'review-budget').sort((a, b) =>
    Number(b.textMatch) - Number(a.textMatch) || b.detail.matchedConcepts.length - a.detail.matchedConcepts.length,
  ).slice(0, practiceLimit);
  for (const row of selected) {
    row.decisionBasis = row.textMatch ? uniqueDecisionBasis(row.practice.id) : undefined;
    row.detail.status = row.decisionBasis ? 'recommendation-eligible' : 'candidate';
    row.detail.reason = row.textMatch ? 'matched-text' : 'matched-concepts';
  }
  return { selected, rows, excluded, positive, negative, hints };
}

const checks = [
  {
    id: 'first-data',
    title: ['第一笔业务的数据来源', 'Data for the first operation'],
    text: '从空状态走一遍主要业务。每步依赖的对象、候选值或数据从哪来、由谁提供？沿用原话给定的来源；外部已提供时不增加维护流程。',
  },
  {
    id: 'visibility',
    title: ['角色权限与可见范围', 'Role permissions and visibility'],
    pattern: /权限|保密|隐私|公开范围|可见范围|匿名|不同(?:角色|身份)|\b(?:permissions?|confidential(?:ity)?|privacy|visibility|anonymity|(?:access|read) (?:control|polic(?:y|ies))|different (?:roles?|actors?))\b/iu,
    practices: ['scoped-visibility', 'guarded-transitions', 'identity-profile', 'author-display', 'search-filter'],
    text: '有不同参与者时，核对谁创建、修改或完成，谁能看哪些信息，归属或状态变更后是否还可见、可操作。初始筛选与读取权限分别理解。',
  },
  {
    id: 'completion',
    title: ['完成条件与重复操作', 'Completion and repeat actions'],
    pattern: /判胜|输赢|胜负|平局|(?:完成|结束|终止)(?:条件|规则|后)|到期|截止|重复提交|\b(?:winning|finish(?:ing)?|completion) (?:conditions?|criteria)\b|\b(?:expiry|expiration|tie[- ]?break|terminal state|duplicate submissions?)\b/iu,
    practices: ['game-scoring-rules', 'guarded-transitions'],
    text: '有完成或结束判定时，核对边界值、并列或重复操作，以及结束后能否继续或重新开始。显式变体优先；只记下已有结果时，不补自动裁定或终止规则。',
  },
  {
    id: 'resource-conflict',
    title: ['资源占用与冲突', 'Resource use and conflicts'],
    pattern: /争用|抢占|争抢|超卖|稀缺|名额|容量限制|\b(?:scarce resources?|limited capacity|available slots?|last slot|overbook\w*|contention)\b/iu,
    practices: ['interval-policy', 'reserve-release', 'concurrent-edits'],
    text: '确有稀缺资源或同一对象可能被重复占用或并发修改时，核对按哪个对象和范围判断冲突，何时占用和释放。允许共用或重叠的场景保留原规则。',
  },
  {
    id: 'quantities',
    title: ['数量、单位与计算边界', 'Quantities, units, and calculation limits'],
    pattern: /累计|累加|多少|(?:超过|低于|小于|大于|等于|至少|至多|\b(?:over|under|at least|at most)\b|[<>≤≥=])\s*[\d零一二三四五六七八九十]|[×÷]|\b(?:how (?:many|much)|number of|cumulative)\b|换算|数量|用量|单位|精度|舍入|合计|总额|阈值|上限|下限|\b(?:quantit(?:y|ies)|units?|convert|conversion|rounding|precision|totals?|thresholds?|limits?)\b/iu,
    practices: ['allocation-total', 'money-boundaries', 'stock-consistency', 'coordinate-units'],
    text: '确有计算或数量约束时，核对单位、单笔与合计，以及边界相等时的结果。样例值不成为上限，不从字段类型推断业务限额。',
  },
  {
    id: 'correction',
    title: ['撤销、更正与历史', 'Reversals, corrections, and history'],
    pattern: /撤销|作废|冲正|回滚|更正|追溯|取消(?:后|申请|操作)|\b(?:revok\w*|reversals?|undo|retroactiv\w*|cancellation|historical corrections?)\b/iu,
    practices: ['change-history', 'reserve-release', 'snapshot-membership', 'historical-state'],
    text: '撤销或更正影响已办结果时，核对谁可操作、恢复哪些占用或数量、已履行的部分与历史如何处理。用户只要求记录时，不增设业务撤销流程。',
  },
  {
    id: 'open-decisions',
    title: ['仍需确认的业务选择', 'Business decisions still open'],
    text: '把明确排除的功能和外部流程留在范围之外。用两个合理答案各走一遍，只有可观察结果不同、且原话没有解决的业务选择才值得追问。涉及权限、资金、审批、数据归属或不可逆行为的重大未决分歧，不能仅因原话未提及就默认或标为已排除。相同业务决定只问一次。',
  },
];

function scopedChecks({ positive, negative, hints, selected, rows, excluded }) {
  return checks.map(({ id, title, pattern, practices, text }) => {
    if (!pattern) return { text, title,
      detail: { id, matchedBy: [], practiceIds: [], status: 'provided', reason: 'baseline' } };
    const supporting = selected.filter(row => practices.includes(row.practice.id));
    const textMatch = pattern.test(positive) || supporting.some(row => row.textMatch);
    const mentions = hints.filter(h => pattern.test(h.positive));
    // A check may use a second, independent cue without supplying the practice.
    const corroborated = mentions.length && (rows.some(row => row.checkOnly && practices.includes(row.practice.id) &&
      mentions.some(h => !row.detail.matchedConcepts.includes(h.phrase))) ||
      id === 'quantities' && /读数|差值|\breadings?\b/iu.test(positive));
    const conceptMatch = supporting.some(row => row.detail.matchedConcepts.length) || Boolean(corroborated);
    const blocked = !textMatch && (pattern.test(negative) || !supporting.length && practices.some(p => excluded.has(p)));
    const status = !blocked && (textMatch || conceptMatch) ? 'provided' : 'not-selected';
    let reason = 'no-match';
    if (status === 'provided') reason = textMatch ? 'matched-text' : 'matched-concepts';
    else if (blocked && (pattern.test(negative) || mentions.length)) reason = 'excluded-by-text';
    const matchedBy = [...(textMatch ? ['text'] : []), ...(conceptMatch ? ['concepts'] : [])];
    return { text, title, detail: { id, matchedBy, practiceIds: supporting.map(row => row.practice.id), status, reason } };
  });
}

const displayReasons = {
  baseline: ['每次产品复核都检查这一点。', 'This check is part of every product review.'],
  'matched-text': ['用户原话涉及这项参考的适用场景。', 'The user’s request covers this reference’s scope.'],
  'matched-concepts': ['首轮识别的业务概念提示可核对这一点。', 'A business concept from the first draft prompted this check.'],
  'recommendation-eligible': ['用户原话符合适用条件，可用于核对首项建议。', 'The user’s request fits the scope for checking a first-option recommendation.'],
  'excluded-by-text': ['用户原话限定的范围与此项的适用条件不符。', 'The applicable scope falls outside what the user requested.'],
  'implementation-detail': ['这项实践用于实现阶段的检查。', 'This practice is for implementation checks.'],
  'requires-text-scope': ['原话未满足使用这项标准规则的适用条件。', 'The user’s request does not meet the conditions for applying this standard rule.'],
  'matched-curated-library': ['已批准入库的共享实践与当前业务场景匹配。', 'An approved curated shared-library practice matches this business scope.'],
  'project-adaptation': ['来自本项目上一轮实践适配 (Adapt) 识别出的待补强项。', 'Derived from this project’s local practice adaptation (Adapt) pass.'],
};

function matchPromotedPractices(promotedPractices, positive, negative, hints) {
  if (!Array.isArray(promotedPractices) || !promotedPractices.length) return [];
  const positiveWords = terms(positive);
  const deniedWords = terms(negative);
  const conceptWords = new Set(hints.flatMap(h => [...h.words]));
  const combinedWords = new Set([...positiveWords, ...conceptWords]);
  const out = [];
  for (const item of promotedPractices) {
    if (!item || typeof item.id !== 'string' || typeof item.title !== 'string') continue;
    const scopeTerms = terms([item.title, item.scope || ''].join(' '));
    const fullTerms = new Set([...scopeTerms, ...terms(item.guidance || '')]);
    const textHits = intersection(scopeTerms, positiveWords);
    const allHits = intersection(fullTerms, combinedWords);
    const deniedHits = intersection(scopeTerms, deniedWords);
    const matched = (textHits.length >= 2 || (textHits.length >= 1 && allHits.length >= 2)) && deniedHits.length === 0;
    if (!matched) continue;
    out.push({
      practice: {
        id: item.id,
        version: item.version || 'curated',
        hash: item.id,
        title: item.title,
        scope: item.scope || '',
        guidance: item.guidance || '',
        exceptions: '',
        basis: item.reviewerNote || 'curated-shared-library',
        curated: true,
      },
      title: item.title,
      textMatch: textHits.length > 0,
      detail: {
        id: item.id,
        version: item.version || 'curated',
        hash: item.id,
        matchedBy: textHits.length ? ['text', 'curated'] : ['concepts', 'curated'],
        matchedConcepts: [],
        status: 'candidate',
        reason: 'matched-curated-library',
      },
    });
    if (out.length >= 2) break;
  }
  return out;
}

function adaptationChecks(projectLocalRules) {
  if (!Array.isArray(projectLocalRules) || !projectLocalRules.length) return [];
  return projectLocalRules
    .filter(r => r && (r.verdict === 'missing' || r.verdict === 'conflict') && typeof r.adaptedGuidance === 'string' && r.adaptedGuidance.trim())
    .slice(0, 4)
    .map(r => ({
      // Older adaptations are free text derived from a previous candidate.
      // Preserve their trace, but do not turn their conclusions into project policy.
      text: '本项目的历史适配记录提示待补强，需核查是否适用于当前原话、实答和版本；旧检查或建议不能代替用户决定。',
      title: [r.title || '项目适配检查', r.title || 'Project adaptation check'],
      detail: {
        id: r.id || r.originPracticeId || 'project-adaptation',
        matchedBy: ['adaptation'],
        practiceIds: r.originPracticeId ? [r.originPracticeId] : [],
        status: 'provided',
        reason: 'project-adaptation',
      },
    }));
}

function displayTrace(rows, language) {
  return rows.flatMap(({ title, detail: { id, version, status, reason } }) => {
    const canRecommend = status === 'recommendation-eligible';
    const message = displayReasons[canRecommend ? status : reason];
    if (!message) return [];
    return [{
      id, ...(version && { version }), title: Array.isArray(title) ? title[language] : title,
      purpose: canRecommend ? 'recommend' : 'check',
      status: status === 'not-selected' ? 'excluded' : 'provided',
      reason: message[language],
    }];
  });
}

export function retrieveForProductReview(text, concepts, openScoringCheck, extra = {}) {
  const selection = selectForReview(text, concepts);
  const { selected, rows, positive, negative, hints } = selection;
  const curatedSelected = matchPromotedPractices(extra?.promotedPractices, positive, negative, hints);
  const allSelected = [...selected, ...curatedSelected];
  const reviewedChecks = scopedChecks(selection);
  const adaptedChecks = adaptationChecks(extra?.projectLocalRules);
  reviewedChecks.push(...adaptedChecks);
  if (openScoringCheck) reviewedChecks.push({ text: openScoringCheck,
    title: ['一局如何结束', 'How a game ends'],
    detail: { id: 'scoring-end', matchedBy: ['text'], practiceIds: [], status: 'provided', reason: 'matched-text' } });
  const allPracticeRows = [...rows, ...curatedSelected];
  return {
    selected: allSelected,
    checks: reviewedChecks.filter(check => check.detail.status === 'provided').map(check => check.text),
    trace: displayTrace([...allPracticeRows, ...reviewedChecks], han(text) ? 0 : 1),
    diagnostics: { practices: allPracticeRows.map(row => row.detail), checks: reviewedChecks.map(row => row.detail) },
  };
}

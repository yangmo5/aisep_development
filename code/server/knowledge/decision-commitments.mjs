// These patterns recognize whole commitments from the published decision bases.
// Additional conditions or effects require their own evidence.
const normalize = text => typeof text === 'string' ? text.normalize('NFKC')
  .replace(/[‐‑‒–—]/gu, '-').replace(/’/gu, "'").replace(/\s+/gu, ' ').trim() : '';
const end = /\s*[.。!]?\s*/u;
const join = /\s*[,;，；、。.]\s*|\s+and\s+|\s*并(?:且)?\s*/iu;
const pause = /[,，:]?\s*/u;
const full = (...parts) => new RegExp(`^${parts.map(part => `(?:${part.source})`).join('')}(?:${end.source})$`, 'iu');
const sharedExceptions = /除非|除外|例外|另有约定|但仅限|\b(?:unless|except|only if|special cases?|different rules? for)\b/iu;

// Compositional semantic proof for the standard single-game scoring rule (11 points,
// win by 2 after 10-all, with optional final-score lock & new-game reset).
const allowedScoreNumbers = new Set(['11', '10', '2']);
const gameWinTarget = /(?:^|\D)11\s*(?:分|points?\b)|\bfirst to 11\b/iu;
const gameTieRule = /(?:^|\D)10\s*(?:分?\s*平|[比:\u2013-]\s*10(?!\d)|[- ]all\b)|\bdeuce\b/iu;
const gameMarginRule = /(?:领先|净胜|拉开|赢够|多得|多出|相差)\s*(?:至少)?\s*[2两二]\s*分|\b(?:win by (?:two|2)|(?:two|2)[- ]point (?:lead|margin))\b/iu;
const gameWinOutcome = /赢|获胜|胜出|胜|判胜|结束|拿(?:下|到)|\b(?:win|wins|winner|takes? the game|ends?|award)\b/iu;
const gameOutcomeConflicts = /不(?:用|需|必|要求|论|领先|加赛|设平局|区分|判)|无[须需]|封顶|一分定|黄金分|突然死亡|结转|带入下一局|多局制|三局两胜|五局三胜|七局四胜|让分|计时|倒计时|换发球|发球权|排行榜|统计报表|\b(?:unless|except|without|not|never|cap|sudden death|carry over|best of|handicap|timer|serve|ranking|leaderboard)\b/iu;

const gameOutcome = option => {
  const written = normalize(option);
  if (!written || written.length > 130) return false;
  if (sharedExceptions.test(written) || gameOutcomeConflicts.test(written)) return false;
  if (!gameWinTarget.test(written) || !gameTieRule.test(written) || !gameMarginRule.test(written) || !gameWinOutcome.test(written)) {
    return false;
  }
  return [...written.matchAll(/\d+/gu)].every(([n]) => allowedScoreNumbers.has(n));
};

const gameQuestion = question => {
  const text = normalize(question);
  const subject = /(?:本局|一局|单局|当前局|每局|这一局|比赛|比分|[记计]分[器牌板]|game|scoreboard|score)/iu.test(text);
  const decision = /(?:结束|胜负|胜分|胜局|赢局|判胜|获胜|胜者|加分|记分|锁定|开新(?:一)?局|规则|判定|game end|winner|winning|continue scoring|score after)/iu.test(text);
  return subject && decision;
};

const orderCancellation = /取消(?:该|本|这笔|这张)?订单(?:后|时)|订单取消(?:后|时)|(?:on|after|upon) order cancellation\b|(?:if|when|after|once) (?:(?:an?|the|this) order (?:is|has been) cancell?ed|(?:we|you) cancel (?:an?|the|this) order)\b/iu;
const cancelling = new RegExp(`(?:${orderCancellation.source}|取消(?:后|时)|(?:on|after|upon) cancellation\\b)`, 'iu');
const remainingHold = /(?:the )?(?:remaining )?(?:stock )?(?:hold|reservation)/iu;
const release = /(?:只|仅)?(?:释放|解除)(?:该订单的?)?(?:尚?未履约的?|未使用的?|剩余(?:的)?)(?:剩余(?:的)?)?(?:预占(?:的库存|量)?|库存预留|预留量)|release (?:only )?(?:the )?(?:remaining|unfulfilled|unused) (?:stock hold|hold|reservation|reserved stock|inventory reservation)/iu;
const keepFulfilled = /已(?:履约|发货)的?(?:数量|件数)?(?:保持原样|不变|不回退|保持不变)|不(?:改|改变|修改|撤回|回退)已(?:履约|发货)的?(?:数量|件数)|(?:keep|leave) (?:the )?(?:fulfilled|shipped) quantit(?:y|ies) unchanged/iu;
const conflict = /(?:编辑|版本)?冲突(?:时|后)|(?:on|after|in) (?:an? |the )?(?:(?:editing|edit|version) )?conflict|when (?:edits conflict|an edit conflicts)/iu;
const keepDraft = /保留(?:我(?:的)?|未保存的?)?草稿|(?:keep|retain|preserve) (?:my |the )?(?:unsaved )?draft/iu;
const showLatest = /显示(?:已保存的)?最新(?:保存的)?版本|show (?:the )?latest(?: saved| accepted)? (?:version|result)/iu;
const releaseConflicts = [
  /不(?:锁库|预占|(?:得|许|自动)?释放)|只报价|取消[^。!?]{0,18}(?:继续|仍须|一直)保留/iu,
  /\b(?:nonbinding|no (?:stock )?reservations?|(?:do not|don't|never|must not) (?:automatically )?(?:release|reserve))\b/iu,
  /\b(?:keep|retain) [^.?!]{0,32}(?:hold|reservation) [^.?!]{0,12}(?:after|on) cancellation\b/iu,
  new RegExp(`${cancelling.source}[,.]?\\s*(?:keep|retain) [^.?!]{0,32}(?:hold|reservation|reserved stock)`, 'iu'),
];

const rules = {
  'game-winning-score': {
    // The sport and an open scoring decision are checked by the source selector.
    conflicts: [/(?:先|打|到|满).{0,5}(?:[0-9]|[一二三四五六七八九十])\s*分.{0,6}(?:就|算|判|结束|赢)|\b(?:play to|finish(?:es)? at|ends? at|winning score (?:is|of)|scoring cap|keep (?:counting|adding)|no automatic (?:winner|finish))\b/iu],
    questionMatcher: gameQuestion,
    questions: [full(/本局(?:怎么|如何|何时)结束|(?:如何|何时|怎样)结束一局|(?:怎么|怎样)判胜|一局怎么结束|一局打到什么程度算结束[^。!?]{0,30}|比分达到什么条件时结束本局[^。!?]{0,30}|[^。!?]{0,35}(?:什么情况下|什么时候|要不要|是否)[^。!?]{0,24}(?:结束|判胜|继续加分)[^。!?]{0,20}|(?:how|when) (?:should|does) (?:a|the) game end/iu)],
    outcomeMatcher: gameOutcome,
  },
  'release-hold': {
    scope: /订单(?:在?接单时|接下后|先|会|要|须|需要|会先|要先)?(?:预占库存|预占物料|预留库存|锁库)|\b(?:reserve (?:stock|inventory|materials?) (?:on|for) (?:an?|each|the) orders?|orders? (?:pre-)?reserv(?:es?|ing) (?:stock|inventory|materials?))\b/iu,
    conflicts: releaseConflicts,
    trigger: orderCancellation,
    questions: [
      full(cancelling, pause, /怎么办|(?:如何|怎样)处理(?:(?:尚?未履约的?)?(?:剩余的?)?(?:预占|占用))?|已预占的库存怎么办/iu),
      full(cancelling, pause, /what (?:happens|should happen) to /iu, remainingHold),
      full(/(?:what (?:happens|should happen) to|how should we handle) /iu, remainingHold, /\s+/u, cancelling),
    ],
    genericQuestion: full(/(?:如何|怎样)处理(?:剩余)?预占|which part of the order hold should be released/iu),
    outcomes: [
      full(release), full(release, join, keepFulfilled), full(keepFulfilled, join, release),
      full(cancelling, pause, release), full(cancelling, pause, release, join, keepFulfilled),
      full(release, /\s*/u, cancelling), full(release, /\s*/u, cancelling, join, keepFulfilled),
    ],
  },
  'keep-draft': {
    scope: /(?:同时|并发)(?:编辑|修改)[^。!?]{0,16}(?:同一|同个|冲突)|(?:编辑|版本)冲突|\b(?:edit(?:ing)? conflicts?|stale (?:edits?|updates?))\b|\b(?:concurrent|simultaneous) (?:edits?|updates?) [^.?!]{0,26}(?:same|shared) (?:record|document|entry)\b/iu,
    conflicts: [/覆盖(?:对方|最新|已保存)|(?:不|不要|无需)保留[^。!?]{0,5}草稿|自动合并|(?:最后|后)一次(?:提交|保存)(?:为准|优先)|\b(?:last (?:writer|save) wins|overwrite|discard (?:the |my )?draft|merge automatically|automatically merge)\b/iu],
    questions: [
      full(/(?:两人同时编辑发生)?/u, conflict, /\s*(?:怎么办|如何处理|怎么处理)/u),
      full(conflict, pause, /what (?:happens|should happen)/iu),
      full(/what (?:happens|should happen) /iu, conflict),
    ],
    outcomes: [full(keepDraft, join, showLatest), full(showLatest, join, keepDraft), full(conflict, pause, keepDraft, join, showLatest)],
  },
  'preserve-existing': {
    conflicts: [/(?:旧单|已有订单|已确认)[^。!?]{0,14}(?:改用|也用|按新|重新计算)|\b(?:apply [^.?!]{0,25} retroactively|recalculate existing|reprice existing|apply (?:the )?new (?:price|terms|rules?) to (?:all )?existing)\b/iu],
    variants: [
      {
        scope: /(?:调价|涨价|降价|(?:变更|调整|修改)价格|价格(?:变更|调整|修改))[^。!?]{0,35}(?:旧单|已有订单|已下单|已经接单)|\bexisting (?:orders?|bookings?|agreements?)[^.?!]{0,28}(?:price change|change in price)\b/iu,
        questions: [full(/(?:旧单|已有订单)在调价(?:时|后)怎么办|(?:调价前的订单|已经下的订单)(?:如何处理|按哪天的价格算)|what happens to existing (?:bookings?|orders?) after a price change/iu)],
        outcomes: [full(/(?:旧单|已有订单)(?:沿用|按)原价(?:结算)?|keep the agreed price|keep (?:the )?original price for existing (?:bookings?|orders?)/iu)],
      },
      {
        scope: /(?:(?:变更|调整|修改)[^。!?]{0,8}(?:规则|门槛)|(?:规则|门槛)[^。!?]{0,8}(?:变更|调整|修改))[^。!?]{0,35}(?:旧单|已有订单|已确认)|\bexisting requests?[^.?!]{0,28}(?:revised approval threshold|change in rules?)\b/iu,
        questions: [full(/(?:旧单|已有订单)(?:在规则变更(?:时|后))?怎么办|what happens to existing requests? after a rule change/iu)],
        outcomes: [full(/(?:旧单|已有订单)(?:沿用|按)(?:原(?:有)?标准|原约定)(?:[,，]\s*新单按新标准)?|keep (?:the )?original decision for existing requests/iu)],
      },
    ],
  },
  'historical-roster': {
    scope: /(?:过往|过去|以前|每次|当次|出勤|活动)[^。!?]{0,24}(?:名单|名册)|(?:名单|名册)[^。!?]{0,16}(?:变更|版本|快照|冻结)[^。!?]{0,18}(?:活动|出勤)|\b(?:attendance|events?|reviews?)\b[^.?!]{0,32}\broster (?:revisions?|history|versions?)\b/iu,
    conflicts: [/过去[^。!?]{0,12}(?:按|用)当前名单|历史[^。!?]{0,12}(?:随|跟)最新名单|\b(?:rewrite (?:past|earlier)|recalculate (?:past|earlier)|live directory|(?:current|latest) roster for (?:all )?(?:past|earlier))\b/iu],
    questions: [full(/成员变化后[,，]\s*过去活动的名单怎么处理|when the roster changes,\s*which roster counts for earlier events/iu)],
    outcomes: [full(/按活动当时的名单统计|保留(?:该|每次)?活动当时的名单|use the roster in effect at the time of the event/iu)],
  },
  'prevent-double-use': {
    scope: /(?:入库|出库|收货|调拨|过账)[^。!?]{0,8}重试|\b(?:retry|replay) (?:the same|a) (?:receipt|shipment|stock transaction)\b/iu,
    conflicts: [/每次都(?:累加|入库)|\b(?:count|post) every retry\b/iu],
    questions: [full(/同一笔(?:入库单|出库单|收货单)重试时(?:库存)?怎么(?:记|算)|what happens when (?:the same|a) stock transaction is retried/iu)],
    outcomes: [full(/相同单据只(?:入库|出库|收货)一次|同一笔(?:入库|出库|收货)只(?:记账|过账|入库|出库)一次|(?:apply|post) the same stock transaction only once/iu)],
  },
  'preserve-input': {
    scope: /表单[^。!?]{0,10}(?:校验|验证)|\bform\b[^.?!]{0,25}\bvalidation\b/iu,
    conflicts: [/清空(?:所有|全部|其他)输入|\b(?:discard|clear) all (?:fields|inputs?)\b/iu],
    questions: [full(/表单(?:校验|验证)失败时怎么处理|how should a form handle validation errors/iu)],
    outcomes: [full(/保留其他(?:有效)?输入[,，]\s*只改出错的地方|keep the other (?:valid )?inputs? and show the error/iu)],
  },
};

function commits(rule, option) {
  if (typeof rule.outcomeMatcher === 'function') return rule.outcomeMatcher(option);
  return Array.isArray(rule.outcomes) && rule.outcomes.some(pattern => pattern.test(option));
}

// Historical cards may also use previously accepted wording. This matcher only
// checks the written option when reading pins made by the stricter authoring path.
export function recognizedCommitment(basis, option) {
  const written = normalize(option);
  if (!Object.hasOwn(rules,basis)) return false;
  const rule = rules[basis];
  return (rule.variants ?? [rule]).some(variant => commits(variant,written));
}

export function provesCommitment(basis, original, question, option) {
  if (!Object.hasOwn(rules,basis)) return false;
  const rule = rules[basis];
  const text = normalize(original), asked = normalize(question).replace(/\?$/u, ''), written = normalize(option);
  if (!text || sharedExceptions.test(text) || rule.conflicts.some(pattern => pattern.test(text))) return false;
  return (rule.variants ?? [rule]).some(variant => {
    if (variant.scope?.test(text) === false || !commits(variant,written)) return false;
    if (variant.questionMatcher?.(asked)) return true;
    if (variant.questions.some(pattern => pattern.test(asked))) return true;
    return variant.genericQuestion?.test(asked) && (variant.trigger.test(text) || variant.trigger.test(written));
  });
}

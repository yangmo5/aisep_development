// These patterns recognize whole commitments from the published decision bases.
// Additional conditions or effects require their own evidence.
const normalize = text => typeof text === 'string' ? text.normalize('NFKC')
  .replace(/[‐‑‒–—]/gu, '-').replace(/’/gu, "'").replace(/\s+/gu, ' ').trim() : '';
const end = /\s*[.。!]?\s*/u;
const join = /\s*[,;，；、。.]\s*|\s+and\s+|\s*并(?:且)?\s*/iu;
const pause = /[,，:]?\s*/u;
const full = (...parts) => new RegExp(`^${parts.map(part => `(?:${part.source})`).join('')}(?:${end.source})$`, 'iu');
const sharedExceptions = /除非|除外|例外|另有约定|但仅限|\b(?:unless|except|only if|special cases?|different rules? for)\b/iu;

const phrase = (template, ...parts) =>
  new RegExp(String.raw(template, ...parts.map(part => `(?:${part.source})`)), 'iu');

// The two scoring clauses must describe a single rule. Only the documented
// final-score lock and restart behavior may accompany it as interaction advice.
const scoreIntroZh = /(?:(?:按|采用)\s*(?:标准(?:(?:乒乓球)?(?:单局)?)?规则|乒乓球(?:标准|单局)?(?:规则|常规))\s*[:,，]\s*)?/u;
const targetZh = /(?:一方\s*)?先(?:到|得|拿到)\s*11\s*分/u;
const winZh = /赢(?:下(?:本局|该局|一局)?)?|获胜|胜出|判胜|胜|(?:自动)?(?:判定|判)?(?:本局|该局|单局|当前局|一局)?结束(?:本局|该局)?/u;
const targetResultZh = phrase`\s*(?:的一方|者|就|即|则|时)?\s*(?:自动(?:判定|判)?)?${winZh}`;
const leadZh = /(?:领先|净胜)\s*[2两二]\s*分/u;
const leadClauseZh = phrase`(?:\s*且\s*(?:至少\s*)?${leadZh})?`;
const leadResultZh = phrase`\s*(?:才(?:能|算)?|方可|就|即)?\s*${winZh}`;
const winByTwoZh = phrase`(?:须|需要?|要|必须)\s*${leadZh}${leadResultZh}?|${leadZh}${leadResultZh}|(?:继续\s*)?(?:打到|打至|直到)\s*${leadZh}`;
const tiedScoreZh = /10\s*(?:分?\s*平|[:比-]\s*10)\s*(?:后|时)/u;
const deuceZh = phrase`${tiedScoreZh}${pause}${winByTwoZh}`;
// A parenthetical deuce clause can qualify a threshold stated with the lead.
const deuceAsideZh = phrase`\s*\(\s*${deuceZh}\s*\)`;
const scoringRuleZh = phrase`${targetZh}${leadClauseZh}(?:${targetResultZh}?${join}${deuceZh}|${targetResultZh}${deuceAsideZh}|${deuceAsideZh}${targetResultZh}?)`;

const lockActionZh = /(?:锁定|冻结)\s*(?:本局|该局|当前局|单局|最终)?\s*(?:比分|分数)/u;
const lockTriggerZh = /(?:(?:比赛|一局|本局|该局|单局|当前局)?结束|终局|出现胜者|胜负确定|获胜|胜出|赢下(?:本局|该局)?)(?:后|时)/u;
const lockAfterWinZh = phrase`${lockTriggerZh}\s*(?:自动)?\s*${lockActionZh}`;
const lockClauseZh = phrase`${join}${lockAfterWinZh}|\s*并(?:且)?\s*(?:自动)?\s*${lockActionZh}`;
const ignoredPointsZh = /再点(?:击)?加分(?:也)?不再变化/u;
const restartZh = /重新(?:开(?:一)?局|开始)|重开(?:一)?局|开新(?:一)?局|开始新(?:一)?局/u;
const resetActionZh = /归零|进入下一局|继续(?:加分|记分|计分)?|重新(?:开始|记分|计分)/u;
const resetZh = phrase`直到\s*(?:点(?:击)?\s*[“"「『]?)?${restartZh}[”"」』]?|(?:点(?:击)?\s*[“"「『]?)?${restartZh}[”"」』]?\s*(?:后)?(?:才(?:能|可以|允许)?|再)\s*${resetActionZh}`;
const lockZh = phrase`(?:(?:${lockClauseZh})(?:${join}${ignoredPointsZh})?(?:(?:${join}|\s*)${resetZh})?)?`;

const pauseEn = /[,:]\s*| /u;
const targetEn = /(?:the )?first(?: (?:side|player))? to 11(?: points)?(?: wins| is the winner| takes the game)?|award the game at 11(?: points)?/u;
const leadEn = /two|2/u;
const playOnEn = phrase`(?:keep playing|continue playing|play on) until (?:one|either) (?:side|player) (?:is|gets) ${leadEn} points ahead`;
const winByTwoEn = phrase`(?:win(?: the game)?|take the game) by ${leadEn}(?: points)?|${playOnEn}|a ${leadEn}[- ]point lead is required`;
const tiedScoreEn = /10\s*(?:[-:]\s*10|[- ]all)/u;
const deuceEn = phrase`(?:at|after) ${tiedScoreEn}${pauseEn}${winByTwoEn}|${winByTwoEn} after ${tiedScoreEn}`;
const scoringRuleEn = phrase`${targetEn}(?:${join}${deuceEn}| unless tied at 10,\s*then ${winByTwoEn})`;

const endingEn = /after (?:the win|winning|the game ends)/u;
const lockScoreEn = /(?:lock|freeze) (?:the )?(?:final )?(?:score|scoring)/u;
const resetEn = /until (?:reset|(?:the )?next game)/u;
const lockAfterWinEn = phrase`${endingEn}${pauseEn}${lockScoreEn}(?: ${resetEn})?|${lockScoreEn} (?:${endingEn}(?: ${resetEn})?|${resetEn})`;
const lockEn = phrase`(?:${join}(?:then )?${lockAfterWinEn})?`;

const gameQuestion = question => {
  const text = normalize(question);
  const subject = /(?:本局|一局|单局|当前局|每局|比赛|比分|[记计]分[器牌板]|game|scoreboard|score)/iu.test(text);
  const decision = /(?:结束|胜负|胜局|判胜|获胜|胜者|自动判定|自动结束|判定方式|规则|开新(?:一)?局|后续得分|继续加分|game end|winner|winning|continue scoring|score after)/iu.test(text);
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
    outcomes: [full(scoreIntroZh, scoringRuleZh, lockZh), full(scoringRuleEn, lockEn)],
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
  return rule.outcomes.some(pattern => pattern.test(option));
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

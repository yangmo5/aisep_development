import {requestedOperations} from './operation-topics.mjs';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {measureIntent} from '../core/activity-constraints.mjs';
import {provesCommitment} from './decision-commitments.mjs';

const amountColumn=m=>m.precision?'amountMinor':'amount';
const EFFECT_SHAPE={
  'format.number':[1,9], 'derive.rate':[1,1], 'download.csv':[1,16], 'navigate.url':[2,2], 'preview.color':[1,1], 'preview.markdown':[1,1],
  'reveal.card':[2,2], 'plot.location':[2,2], 'play.audio':[1,1], 'download.srt':[3,3],
};
function validEffects(effects,model,sources){
  if(!Array.isArray(effects)||!effects.length||effects.length>12||!Array.isArray(sources)||!Array.isArray(model?.queries)||!Array.isArray(model.entities))return false;
  const seen=new Set();
  return effects.every(e=>{
    if(!e||e.version!==1||!Object.hasOwn(EFFECT_SHAPE,e.kind)||!/^effect\.[a-z0-9.-]+$/u.test(e.id)||seen.has(e.id)||
      Object.keys(e).some(k=>!['id','kind','sourceId','quote','queryId','fieldIds','version','formats',...(e.kind==='derive.rate'?['rate']:[])].includes(k)))return false;
    seen.add(e.id);
    const source=sources.find(s=>s?.id===e.sourceId);
    if(typeof source?.text!=='string'||typeof e.quote!=='string'||!e.quote.trim()||!source.text.includes(e.quote))return false;
    const q=model.queries.find(q=>q?.id===e.queryId);
    if(!q||!Array.isArray(e.fieldIds))return false;
    const table=model.entities.flatMap(t=>Array.isArray(t?.fields)?t.fields:[]).find(f=>f?.id===(q.sourceFieldId??q.source?.id));
    const cols=q.resultType?.elementType?.fields??table?.element?.fields??table?.valueType?.elementType?.fields;
    const [min,max]=EFFECT_SHAPE[e.kind],ids=new Set(e.fieldIds);
    if(!Array.isArray(cols)||ids.size!==e.fieldIds.length||ids.size<min||ids.size>max)return false;
    const type=id=>{const f=cols.find(c=>c?.id===id);return f?.type??f?.valueType?.kind;};
    if(e.kind==='derive.rate'){
      const rate=e.rate;
      if(!rate||Object.keys(rate).length!==5||e.queryId!=='query.collection.list'||type(e.fieldIds[0])!=='integer'||rate.fieldId!==e.fieldIds[0]||
         typeof rate.label!=='string'||!rate.label.trim()||rate.label.length>40||!Number.isInteger(rate.percent)||rate.percent<1||rate.percent>=100||
         !['nearest','truncate','exact'].includes(rate.rounding)||typeof rate.exported!=='boolean'||rate.exported&&!effects.some(x=>x?.kind==='download.csv'&&x.queryId===e.queryId))return false;
      return true;
    }
    if(e.kind==='format.number'){
      if(!Array.isArray(e.formats)||e.formats.length!==ids.size||e.queryId!=='query.collection.list')return false;
    }else if(!e.fieldIds.every(id=>typeof id==='string'&& (e.kind==='download.csv'?!!type(id):type(id)==='text')))return false;
    if(e.formats!==undefined&&(!Array.isArray(e.formats)||new Set(e.formats.map(f=>f?.fieldId)).size!==e.formats.length||
       !e.formats.every(f=>f&&Object.keys(f).length===3&&ids.has(f.fieldId)&&type(f.fieldId)==='integer'&&['decimal','money'].includes(f.kind)&&Number.isInteger(f.scale)&&f.scale>=1&&f.scale<=6&&(f.kind!=='money'||f.scale===2))))return false;
    return true;
  });
}

// The manifest selects the active edition. Retained editions resolve existing project pins.
const root=new URL('../../software_engineering_templates/practices/',import.meta.url);
const read=name=>JSON.parse(fs.readFileSync(new URL(name,root),'utf8'));
const manifest=read('manifest.json');
const editions=new Map();
const translations=new Map();
const displayFields=['title','scope','guidance','exceptions','check','basis'];
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
for(const [version,digest] of Object.entries(manifest.editions)) {
  const rows=read(`${version}.json`);
  const expected=manifest.display?.[version]?.['zh-CN'];
  const zh=expected && read(`${version}.zh-CN.json`);
  if(expected && hash(zh)!==expected)throw new Error(`Practice translations for ${version} changed.`);
  if(hash(rows)!==digest)throw new Error(`Practice edition ${version} changed. Publish a new edition.`);
  for(const row of rows) {
    if(row.version!==version||editions.has(`${row.id}@${version}`)) throw new Error(`Invalid practice ${row.id}@${version}`);
    if(zh) {
      if(displayFields.some(k=>!row[k]?.trim()||!zh[row.id]?.[k]?.trim()))throw new Error(`Missing practice text for ${row.id}`);
      translations.set(`${row.id}@${version}`,zh[row.id]);
    }
    editions.set(`${row.id}@${version}`,{...row,hash:hash(row)});
  }
}
export const currentPractices=[...editions.values()].filter(p=>p.version===manifest.current);
// New project pins hash canonical English. The UI still accepts both languages in historical order.
export function practiceDisplay(p) {
  const zh=translations.get(`${p.id}@${p.version}`);
  if(!zh)return p;
  return {...p,...Object.fromEntries(displayFields.map(k=>[k,[zh[k],p[k]]]))};
}
const practiceId=p=>`knowledge.practice.${p.id}`;
// Domain-neutral scoring reference metadata derived from the loaded practice catalog.
// Avoids hardcoding sport lists, authority names, or numeric thresholds in matching logic.
const numberWords = new Map([['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5]]);
const subjectAliases = new Map([['table tennis', ['ping pong', 'ping-pong']]]);
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
function parseScoringRuleFromPractice(practice) {
  if (!practice) return null;
  const display = practiceDisplay(practice);
  const enScope = Array.isArray(display.scope) ? display.scope[1] : display.scope ?? '';
  const zhScope = Array.isArray(display.scope) ? display.scope[0] : '';
  const enGuidance = Array.isArray(display.guidance) ? display.guidance[1] : display.guidance ?? '';
  const enBasis = Array.isArray(display.basis) ? display.basis[1] : display.basis ?? '';
  const zhBasis = Array.isArray(display.basis) ? display.basis[0] : '';
  const enSubject = enScope.match(/^a\s+(.+?)\s+scoring\s+tool\b/iu)?.[1]?.toLowerCase() ?? '';
  const zhSubject = zhScope.match(/^(.+?)[记计]分工具/u)?.[1] ?? '';
  const winMatch = enGuidance.match(/\bfirst\s+to\s+(\d+)\b/iu);
  const tieMatch = enGuidance.match(/\btied\s+at\s+(\d+)\b/iu);
  const marginMatch = enGuidance.match(/\b(\d+|one|two|three|four|five)[- ]point\s+lead\b/iu);
  const winScore = winMatch ? Number(winMatch[1]) : null;
  const tieScore = tieMatch ? Number(tieMatch[1]) : null;
  const rawMargin = marginMatch?.[1]?.toLowerCase();
  const winMargin = rawMargin ? (numberWords.get(rawMargin) ?? Number(rawMargin)) : null;
  const authorities = [
    enBasis.match(/^([A-Z]{2,8})\s/u)?.[1],
    zhBasis.match(/^([\p{Script=Han}]{2,6})《/u)?.[1],
  ].filter(Boolean);
  const enVariants = enSubject ? [enSubject, ...(subjectAliases.get(enSubject) ?? [])] : [];
  const zhVariants = zhSubject ? [zhSubject, zhSubject.replace(/球$/u, '')].filter(Boolean) : [];
  const enParts = enVariants.map(v => `\\b${escapeRegex(v).replace(/[- ]/gu, '[ -]?')}\\b`);
  const zhParts = zhVariants.map(v => escapeRegex(v));
  const subjectPattern = [...zhParts, ...enParts].length ? new RegExp([...zhParts, ...enParts].join('|'), 'iu') : null;
  const subjectGlobal = [...zhParts, ...enParts].length ? new RegExp([...zhParts, ...enParts].join('|'), 'giu') : null;
  const exclusionParts = [
    ...zhVariants.map(v => `(?:并非|排除|除去|不含|不要|不按|非).{0,5}${escapeRegex(v)}`),
    ...enVariants.map(v => `\\b(?:not|except|excluding|without)\\b.{0,14}${escapeRegex(v).replace(/[- ]/gu, '[ -]?')}`),
  ];
  const exclusionPattern = exclusionParts.length ? new RegExp(exclusionParts.join('|'), 'iu') : null;
  const authorityPattern = authorities.length
    ? new RegExp(`(?:按|用|采用|遵循)(?:国际|官方|${authorities.map(escapeRegex).join('|')})?(?:标准|常规|正式|${authorities.map(escapeRegex).join('|')})|\\b(?:standard rules?|official rules?|${authorities.map(escapeRegex).join('|')})\\b`, 'iu')
    : /(?:按|用|采用|遵循)(?:国际|官方)?(?:标准|常规|正式)|\b(?:standard rules?|official rules?)\b/iu;
  const allowedNumbers = new Set([winScore, tieScore, winMargin].filter(Number.isFinite).map(String));
  return {
    winScore, tieScore, winMargin, allowedNumbers,
    zhSubject, enVariants, subjectPattern, subjectGlobal, exclusionPattern, authorityPattern,
  };
}
const activeScoringRule = () => parseScoringRuleFromPractice(currentPractices.find(p => p.id === 'game-scoring-rules'));

// Generic check: after removing the matched reference subject, does the text name another sport scope?
function mentionsAnotherScope(input, rule) {
  if (!rule?.subjectGlobal) return false;
  const rest = input.replace(rule.subjectGlobal, ' __MATCHED__ ');
  if (/(?<!__MATCHED__)\p{Script=Han}球/u.test(rest.replace(/球馆|球桌|球拍|球台|球场/gu, ''))) return true;
  if (/\b(?:multi[- ]?sports?|(?:multiple|different|several) sports)\b/iu.test(rest)) return true;
  if (/\b(?!(?:a|an|the|simple|generic|basic|personal|digital|portable|online|web|live|real-time|match|game|sports?|__matched__)\b)[a-z][a-z-]+\s+(?:(?:match|game)\s+)?(?:scoreboard|score[ -]?keeper)\b/iu.test(rest)) return true;
  if (/__MATCHED__\s*(?:and|or|&|\/)\s*(?!new\b|reset\b|history\b|clear\b|custom\b|keep\b|track\b|share\b|export\b|undo\b|save\b|timer\b|clock\b|sound\b|theme\b|color\b|dark\b|light\b|stats?\b|rounds?\b|sets?\b|matches?\b|games?\b|players?\b|teams?\b|sides?\b|points?\b|scores?\b|no\b|without\b)[a-z]{3,}\b/iu.test(rest)) return true;
  return false;
}

// A published practice can supply context for a short, scope-matched request.
// A generic review needs independent evidence of a live scoring workflow.
export function openScoringDecision(text, {requireLiveMatch=false}={}) {
  const input=String(text).normalize('NFKC');
  const clauses=input.split(scoringClauseBreak).map(part=>part.trim()).filter(Boolean);
  const live=hasLiveScoreEntry(clauses);
  if (!live && (!scoreSurface.test(input) || pastPlay.test(input))) return false;
  if (noLiveScoring.test(input) || hasFreeScoring(clauses) || hasExplicitScoringRule(clauses)) return false;
  return !requireLiveMatch || (live && !sharedScoringScope.test(input) && namedMatchScope.some(pattern=>pattern.test(input)));
}
export function scoringReferenceApplies(text) {
  const rule = activeScoringRule();
  if (!rule?.subjectPattern) return false;
  const input=String(text).normalize('NFKC');
  // A single convention cannot be attributed to mixed or explicitly excluded scopes.
  if (!rule.subjectPattern.test(input) || sharedScoringScope.test(input) || !openScoringDecision(input)) return false;
  if (rule.exclusionPattern?.test(input)) return false;
  return !mentionsAnotherScope(input, rule);
}

const scoringClauseBreak=/[，,。；;！？?!\r\n]+|\.(?:\s+|$)/u;
const pastPlay=/赛后|散场后|往届|历史|过去(?:的)?(?:比赛|比分)|(?:比赛|对局)(?:已(?:经)?)?(?:结束|打完)[后的]|(?:已(?:经)?(?:结束|打完)的?|(?:结束|打完)的)(?:比赛|对局)|\b(?:post[- ]match|after (?:play|(?:the )?(?:match|game))|(?:past|final|historical|completed) (?:matches|games|scores?|results?)|score history)\b/iu;
const duringPlay=/实时|现场|(?:比赛|对局)(?:进行|过程)?[中时]|打球时|\b(?:live|real[- ]time|during (?:play|(?:the )?(?:match|game)))\b/iu;
const archiveScore=/补录|登记|录入|归档|\b(?:archive|backfill|enter|record)\b/iu;
const changePoints=/[加扣减]\s*[\d一二两三四五六七八九十]*\s*分|\b(?:add|award|subtract)\s+(?:\d+\s+)?points?\b|\b(?:score points?|points? buttons?)\b/iu;
const recordScore=/[记计]分(?![牌板器])|(?:更新|记录|录入).{0,8}(?:比分|得分)|\b(?:(?:keep|update|record|enter) (?:the )?(?:scores?|points?)|live scoring)\b/iu;
const scoreControls=/左右|两边|双方|两队|每边|每队|主客队|选手|点击|点按|点一下|一键|按钮|手动|\b(?:teams?|sides?|players?|tap|click|buttons?)\b/iu;
const noLiveScoring=/(?:没|没有|不含|不做|不要|不需要|无需).{0,10}(?:实时|现场)?(?:记分|计分|比分|加分)/iu;
const sharedScoringScope=/多(?:个|项|种)(?:球类|运动|体育项目)|多球类|多运动|混合运动|(?:共用|通用).{0,8}[记计]分[牌板器]|\p{Script=Han}球(?:和|与|及|、|\/)\s*\p{Script=Han}{1,5}球|\b(?:multi[- ]?sports?|(?:multiple|different|several) sports)\b/iu;
// Look for an activity qualifying the match or scoring tool, without listing sports.
const namedMatchScope=[
  /\p{Script=Han}球(?:赛|比赛)?(?:的)?[记计]分/u,
  /(?:^|[，。；]|给|为|用于|做(?:一个|个)?)(?!(?:我|想|做|个|一[个款场]|通用|简易|个人|网页|电子|双方|两队|选手))(?:(?!的|现场|实时|比赛|对局)\p{Script=Han}){2,10}(?:比赛|对局|[记计]分[牌板器])/u,
  /\b(?!(?:a|an|the|simple|generic|basic|personal|digital|portable|online|web|live|real-time|match|game|sports?)\b)[a-z][a-z-]+\s+(?:(?:match|game)\s+)?(?:scoreboard|score[ -]?keeper)\b/iu,
];
const undecidedScoring=/是否|要不要|还是|未定|不确定|怎么|如何|吗$|\b(?:whether|should|how|undecided)\b/iu;
const freeScoring=/(?:自由(?:[记计]分|加分|累计|累加)|只(?:做|记|记录|累计)?(?:加分|得分|比分|计数)|不(?:判|需要|用|要求)(?:胜负|输赢|赛制|结束)|不设(?:胜负|输赢|赛制|结束)|\b(?:free scoring|no winning score|tally only|without scoring|house rules?)\b)/iu;
const scoreLimit=/(?:无限|不限|无上限|不设上限|不封顶|不需要上限|无需上限|no limit|unlimited|no cap|uncapped|no upper limit)/iu;
const scoreTerms=/(?:记分|计分|比分|加分|得分|分数|\b(?:scores?|points?|scoring)\b)/iu;
const scoreSurface=/(?:[记计]分牌|[记计]分板|[记计]分器|\b(?:scoreboard|score[ -]?keeper)\b)/iu;
const baseExplicitScoring=/(?:抢|先到|先得|先拿到|打到)\s*[\d一二三四五六七八九十]|\d+\s*分(?:制|一局|就赢|即胜|封顶)|自定义(?:赛制|计分|规则|玩法)|\b(?:first to|custom (?:scoring|rules?|game|match))\b/iu;
const humanFinish=/由(?:裁判|用户|主持人|人工).{0,10}(?:结束|叫停)|(?:手动|人工)(?:点(?:击|按)?)?(?:结束|叫停)|(?:手动|人工).{0,12}(?:何时|什么时候)结束|(?:何时|什么时候)结束.{0,12}(?:手动|人工|用户决定)|\b(?:referee|user|operator) (?:ends|decides when to end)\b/iu;
const timedFinish=/(?:计时(?:归零|到零|结束)|时间到|到点)(?:就|即|则|后)?(?:结束|终场)|\b(?:game|match) ends when (?:the )?(?:clock|timer) (?:hits zero|runs out)\b/iu;

function hasLiveScoreEntry(clauses) {
  const entries=clauses.map(clause=>clause.split(pastPlay,1)[0])
    .filter(part=>changePoints.test(part) || recordScore.test(part));
  if (entries.some(part=>duringPlay.test(part))) return true;
  // Historical entry can have the same controls. Require an explicit in-play action in that case.
  if (clauses.some(clause=>pastPlay.test(clause) && archiveScore.test(clause))) return false;
  return entries.some(part=>scoreControls.test(part));
}
function hasFreeScoring(clauses) {
  return clauses.some((clause,index)=>{
    if (undecidedScoring.test(clause)) return false;
    if (freeScoring.test(clause)) return true;
    const limit=scoreLimit.exec(clause);
    if (!limit) return false;
    if (scoreTerms.test(clause)) return true;
    const previous=clauses[index-1] ?? '';
    return (scoreTerms.test(previous)||scoreSurface.test(previous)||scoreSurface.test(clause)) && unqualifiedScoreLimit(clause,limit);
  });
}
function unqualifiedScoreLimit(clause,limit) {
  let prefix=clause.slice(0,limit.index);
  const surface=scoreSurface.exec(prefix);
  if (surface) prefix=prefix.slice(surface.index+surface[0].length);
  prefix=prefix.replace(/(?:可以|可|允许|支持|设置|设|没有|无|无需|不需要|不设|with|and|can|may|the|a|an|的)\s*/giu,'').trim();
  const suffix=clause.slice(limit.index+limit[0].length).replace(/^[\s:：,，]*/u,'').trim();
  return !prefix&&!suffix;
}
function hasExplicitScoringRule(clauses) {
  const authorityPattern = activeScoringRule()?.authorityPattern;
  return clauses.some(clause=>!undecidedScoring.test(clause) &&
    (baseExplicitScoring.test(clause) || authorityPattern?.test(clause) || humanFinish.test(clause) || timedFinish.test(clause) ||
    /不(?:加赛|设平局|区分胜负)|\b(?:no winner|no winning score|without scoring|sudden death)\b/iu.test(clause)));
}
export function supportedScoringChoice(text) {
  const rule = activeScoringRule();
  if (!rule || !rule.winScore || !rule.tieScore || !rule.winMargin) return false;
  const s=String(text).normalize('NFKC');
  const winWord = rule.winMargin === 2 ? 'two|2|两|二' : String(rule.winMargin);
  const winChars = rule.winMargin === 2 ? '2两二' : String(rule.winMargin);
  const hasWin = new RegExp(`(?:^|\\D)${rule.winScore}\\s*(?:分|points?\\b)|\\bfirst to ${rule.winScore}\\b`, 'iu').test(s);
  const hasTie = new RegExp(`(?:^|\\D)${rule.tieScore}\\s*(?:平|[比:\u2013-]\\s*${rule.tieScore}(?!\\d)|-all\\b)|\\bdeuce\\b`, 'iu').test(s);
  const hasMargin = new RegExp(`(?:领先|净胜|拉开|赢够|多得|多出|相差)\\s*(?:至少)?\\s*[${winChars}]\\s*分|\\b(?:win by (?:${winWord})|(?:${winWord})[- ]point (?:lead|margin))\\b`, 'iu').test(s);
  const hasConflict = /不(?:用|需|必|要求|论|领先|加赛|设平局|区分|判)|无[须需]|封顶|一分定|黄金分|突然死亡|\b(?:unless|except|without|not|never|cap|sudden death)\b/iu.test(s);
  return hasWin && hasTie && hasMargin && !hasConflict &&
    [...s.matchAll(/\d+/gu)].every(([n])=>rule.allowedNumbers.has(n));
}
const matches={
  'scoped-visibility':/(?:只(?:能|允许|可以|可)?(?:查看|看见|看到|看|读到|读取)|仅(?:可|能|允许)?(?:查看|看到|看|可见)|才(?:能|可以|可)(?:查看|看到|看见)|(?:本人|作者|自己|管理员|审核后|通过后)可见|无权查看|不可查看|不可见|不(?:允许|能|得)(?:看到|查看))|\b(?:only (?:see|view|read)|can(?:not|'t) (?:see|view|read)|visible only to|only visible (?:to|after)|not visible to|hidden from|totals?[- ]only)\b/iu,
  'guarded-transitions':/审批|审核|驳回|质检|确认借出|确认归还|不同角色|复核|评委|盲审|退回|确认预约|认领|验证通过|验收通过|打回|\b(?:approvals?|approves?|reviewers?|inspectors?|authoriz(?:e|ation))\b/iu,
  'stock-consistency':/调拨|待检|质检|借出|可用数量|扣库存|减库存|库存不足|库存不够|库存.{0,4}不(?:足|够)|物料.{0,8}收货|\b(?:stock|inventory|availability|goods receipt|check[ -]?out)\b/iu,
  'change-history':/审批(?:金额|数量)?(?:门槛|阈值|起点)|(?:达到|满|超过|至少).{0,16}(?:审批|审核)|旧单|(?<!批次|来源|库存|物料)追溯|\b(?:approval threshold|existing requests|retroactive)\b/iu,
  'form-errors':/表单|录入|登记|管理|清单|列表|记录|账本|记账|台账|通讯录|便签|待办|看板|计算器|报价|新增|添加|填写|表格|订单|收货|入库|调拨|报销|提交|编辑|借用|打卡|跟踪|追踪|备忘|收藏|笔记|\b(?:forms?|to[ -]?do|lists?|checklist|tracker|records?|contacts?|journal|log|notes?|kanban|board|tasks?|expenses?|register|add|manage|manager|calculator|submit|orders?|transfers?)\b/iu,
  'board-move':/(?<!数据|指标|统计)看板|拖[动拽](?:任务|卡片)|\b(?:kanban|(?<!message |discussion |notice |white )board|drag (?:a |the )?card)\b/iu,
  'stock-retry':/调拨|收货|过账|入库|出库|扣库存|\b(?:warehouse transfers?|stock (?:movements?|transfers?|posting)|goods receipt|post(?:ing)? (?:a )?transfer)\b/iu,
  'identity-profile':/头像|昵称|个人资料|成员资料|名录|通讯录|员工名录|\b(?:avatars?|member profiles?|user profiles?|nicknames?|display names?|staff directory|member directory)\b/iu,
  'author-display':/作者|发布者|留言人|发帖人|署名|显示(?:是谁|发帖人|作者)|\b(?:author(?:ship| attribution)?|posted by|byline|who posted)\b/iu,
  'search-filter':/检索|搜索|筛选|过滤|默认(?:只看|筛选)|\b(?:search(?:ing)?|filter(?:s|ing)?|default filter)\b/iu,
  'entry-feedback':/回执|读回|提交后.{0,6}提示|即时反馈|失败保留输入|\b(?:submission receipt|readback|immediate feedback|preserve input)\b/iu,
  'historical-state':/存量|历史(?:记录|数据|单据|留言|订单)|旧(?:单|记录|留言|数据)|原有(?:记录|库存|单据)|生效(?:时间|边界)|\b(?:historical records?|existing (?:records?|orders?|stock|posts?)|stock state|effective boundary)\b/iu,
  'import-preview':/批量导入|导入预览|导入冲突|坏行|去重导入|(?:csv|excel).{0,8}导入|\b(?:import preview|bulk import|csv import|import conflicts?|dry[- ]?run import)\b/iu,
};
const anonymousIdentityRe = /匿名|隐去身份|不显示(?:提交者|作者|姓名|头像|身份)|看不到(?:提交者|作者)|\b(?:anonymous|anonymity|hide (?:submitter|author))\b/iu;
// The first turn only has a request. Use a value *and* an operation in the
// same sentence. A typed plan, draft or compiled space can refine that guess.
const price=/金额|单价|价格|售价|总价|价款|原价|应收款|\b(?:prices?|pricing|monetary amounts?)\b/iu;
const currency=/人民币|\d\s*(?:元|美元|欧元)|[¥￥$]\s*\d|\b(?:CNY|RMB|USD|EUR|currency|cents?|yuan)\b/iu;
const prose=/(?:金额|单价|价格|售价|总价|价款|原价|付款|支付)(?:的)?(?:说明|描述|备注|标签|文案|解释|简介|标题|文字|文本)|\b(?:unit )?(?:prices?|payments?) (?:descriptions?|notes?|labels?|comments?|text|explanations?)\b/giu;
const points=/积分|点数|\b(?:reward |loyalty )?points?\b/iu;
const noPoints=/(?:不要|不再|不|禁止|无需)(?:使用|用|以|按)?(?:积分|点数)(?:计价|定价|结算|支付)?|\b(?:no|without|not in) (?:reward |loyalty )?points?\b/giu;
const pricedInPoints=/(?:积分|点数)(?:兑换)?(?:计价|定价|标价|支付|结算|为单位|单价|售价|价格)|(?:\d|改成|改为|均为|单位为|单位是|只收|只要|用|以|按)\s*(?:整数)?(?:积分|点数)(?!奖励|赠送|兑换礼物)|(?:单价|价格|售价|金额)\s*(?:[（(:：]|是|为|按|单位)?\s*(?:积分|点数)|\b(?:(?:in|use|using|with) (?:reward |loyalty )?points?|(?:reward |loyalty )?points? (?:only|instead|as (?:the )?currency))\b/iu;
const priceIsText=/(?:价格|单价|售价|金额)(?:字段)?\s*(?:[（(:：]|只|仅|按|用|为|是|作为|存|记|保存|当作|设为|改为|纯|自由|普通|的|型){0,8}(?:文本|字符串|文字|非货币)|\bprices?\s+(?:(?:is|as|in|store|stored|plain|free|field|a)\s+){0,6}(?:text|string)\b/iu;
const excluded=/(?:不要|不需要|不涉及|无[需须]|排除|不用|不使用|不做|不含|不记录|不录入|不登记|不是|禁止|不允许|\b(?:without|exclude|no|do not|don't)\b)\s*(?:做|包含|支持)?[^。]{0,10}(?:调拨|收货|过账|库存|看板|表单|金额|单价|价格|售价|货币|人民币|付款|收款|支付|结算|报销|审批|审核|质检|借出|board|stock|forms?|approvals?|inventory|payments?|prices?|money|currency)/iu;
const operations={
  entry:/录入|登记|记录|维护|记账|台账|输入|新增|添加|填写|填报|保存|编辑|表单|价目表|报价表|\b(?:enter|input|record|log|track|add|register|save|edit|forms?|price list)\b/iu,
  calculation:/计算|合计|汇总|乘以|折扣|[×*=＝]|\b(?:compute|calculate|sum|total|multiply)\b/iu,
  decision:/审批|审核|门槛|阈值|达到|超过|\b(?:approvals?|thresholds?|exceeds?)\b/iu,
  payment:/(?<!不)(?:报销|付款|支付|收款|结算)|\b(?:pay|payments?|reimbursements?)\b/iu,
};
const aggregateKinds=new Map([['observations','observation'],['meter-delta','reading'],['daily-sum','increment']]);
const measureKinds=[...aggregateKinds.values(),'quantity'];
const list=value=>Array.isArray(value)?value:[];

function inputSemantic(field,form,measure,formats) {
  const kind=field.kind??field.type??field.valueType?.kind;
  const unit=field.unit??field.valueType?.unit;
  const name=String(field.label??field.name??'');
  const id=field.id?.split('.').at(-1);
  if(kind==='date'||form?.dates?.includes(id)||measure&&id==='date')return 'date';
  if(measure&&id===amountColumn(measure))return aggregateKinds.get(measure.aggregate)??'quantity';
  if(['text','choice','bool','enum'].includes(kind)||name.replace(prose,'')!==name)return null;
  if(field.semantic==='points'||points.test(unit)||points.test(name))return 'points';
  if(measureKinds.includes(field.semantic))return field.semantic;
  if(unit&&unit!=='1')return /^(?:元|人民币|cent|cents|yuan|CNY|RMB|USD|EUR)$/iu.test(unit)?'money':'quantity';
  if(kind==='integer'&&formats.has(id))return formats.get(id)==='money'?'money':'quantity';
  if(kind==='money'||field.semantic==='money'||kind==='integer'&&form?.money?.includes(id))return 'money';
  if(!['integer','decimal','number'].includes(kind)||['rowId','minute'].includes(id))return null;
  // Compiled collections lower both counts and minor units to integers. A
  // declared non-currency unit or an explicit process binding takes priority.
  return !form&&price.test(name)?'money':'quantity';
}

function requestFacts(text) {
  const active=[],uses=new Set(),hints=new Set();
  let blocked=false,formExcluded=false,description=false;
  for(const sentence of text.split(/[。；;！!\n]|\.\s+/u)) {
    const parts=sentence.replace(noPoints,'').split(/[，,]|但是|但要|\bbut\b|\s+(?=without\b)/iu);
    const positive=parts.filter(part=>{
      const denial=part.match(excluded)?.[0];
      if(!denial)return true;
      if(/表单|forms?/iu.test(denial))formExcluded=true;
      if(/金额|货币|人民币|价格|单价|售价|money|currency|prices?/iu.test(denial))blocked=true;
      return false;
    }).join(' ');
    active.push(positive);
    const subject=positive.replace(prose,'');
    if(subject!==positive)description=true;
    if(pricedInPoints.test(positive)||priceIsText.test(positive))blocked=true;
    const tasks=Object.keys(operations).filter(key=>operations[key].test(subject));
    if(!tasks.length)continue;
    for(const key of tasks)uses.add(key);
    const value=subject.replace(/\bprice list\b/giu,'');
    // A price mentioned inside a description can include an example amount.
    const amount=price.test(value)||(subject===positive&&currency.test(value));
    if(amount||(tasks.includes('payment')&&tasks.length>1))hints.add('money');
    if(points.test(subject))hints.add('points');
    if(/日期|\bdates?\b/iu.test(subject))hints.add('date');
    const measurement=aggregateKinds.get(measureIntent(subject));
    if(measurement)hints.add(measurement);
    if(/数量|件数|\bquantit(?:y|ies)\b/iu.test(subject))hints.add('quantity');
  }
  return {scope:active.join(' '),uses,hints,blocked:blocked||description&&!hints.has('money'),formExcluded};
}

// Only finite semantic categories go to the workflow. Never copy examples,
// user content, field values or unresolved project decisions into guidance.
function assessment(text,context) {
  const {scope,uses,hints,blocked,formExcluded}=requestFacts(text);
  const model=context.base?.model??context;
  const inputs=[...list(context.fields),...list(model.actions).flatMap(a=>list(a.inputFields))];
  const form=context.presentation?.recordForm,measure=context.presentation?.activity?.measure;
  const effects=context.presentation?.effects;
  const formats=new Map();
  if((context.id==='space.llm.collection'||context.domain==='collection')&&validEffects(effects,model,context.sources)) {
    for(const effect of effects){
      if(effect.queryId!=='query.collection.list'||!['download.csv','format.number'].includes(effect.kind))continue;
      for(const f of effect.formats??[])formats.set(f.fieldId,f.kind);
    }
  }
  const semantics=inputs.length?new Set(inputs.map(f=>inputSemantic(f,form,measure,formats)).filter(Boolean)):hints;
  if(inputs.length)uses.add('entry');
  const incompatible=inputs.length>0&&!semantics.has('money')&&
    (form||measure||formats.size||semantics.has('points')||inputs.some(f=>price.test(f.label??f.name??'')));
  if(blocked)semantics.delete('money');
  const hasForm=inputs.length||matches['form-errors'].test(scope)||uses.has('entry')&&semantics.size;
  return {requested:requestedOperations(text),scope,semantics:[...semantics].sort(),operations:[...uses].sort(),form:!formExcluded&&!!hasForm,
    formExcluded,blocked:blocked||!!incompatible};
}

// Rechecking can only suppress incompatible pins. Refresh semantic hints for
// the next packet without rewriting the bundle or changing advice identities.
export function applicablePracticeEntries(entries,text,context) {
  if(!entries.length)return [];
  const facts=assessment(text,context);
  return entries.flatMap(entry=>{
    const p=resolvePractice(entry);
    if(!p||facts.requested.get(p.id)===false||(p.id==='money-boundaries'&&facts.blocked)||(p.id==='form-errors'&&facts.formExcluded))return [];
    if(p.id==='game-scoring-rules'&&!scoringReferenceApplies(text))return [];
    if(!entry.applicability?.semantics)return [entry];
    return [{...entry,applicability:practiceApplicability(p,facts)}];
  });
}

// Take only known categories, including when rebuilding a historical packet.
// A practice must never be interpreted as an explicitly selected clause.
export function practiceApplicability(practice,facts={}) {
  const scope={source:'engineering-practice',guidanceOnly:true};
  const kinds=practice.id==='money-boundaries'?['money']:practice.id==='form-errors'?['money','date','points',...measureKinds]:[];
  const semantics=kinds.filter(key=>list(facts.semantics).includes(key)).sort();
  if(semantics.length) {
    scope.semantics=semantics;
    scope.operations=Object.keys(operations).filter(key=>list(facts.operations).includes(key)).sort();
  }
  return scope;
}

// A removable default filter says nothing about permission to read other rows.
function explicitVisibility(text){
  return text.split(/[，,。；;！!？?\n]|但是|同时|但|\bbut\b/iu).some(part=>{
    const rule=part.replace(/(?:默认|初始|打开时|进入时)(?:筛选|显示)?(?:仅|只)(?:查看|看见|看到|看)|\b(?:by default|initially|start (?:with a filter to|by))\s+only (?:see|view|read)\b/giu,'');
    return matches['scoped-visibility'].test(rule);
  });
}
function matchingPractices(text,facts) {
  const anonymous = anonymousIdentityRe.test(text);
  return currentPractices.filter(p=>{
    if(p.id==='game-scoring-rules')return scoringReferenceApplies(text);
    if(p.id==='scoped-visibility')return explicitVisibility(text)&&matches[p.id].test(facts.scope);
    if(p.id==='money-boundaries')return facts.semantics.includes('money');
    if(p.id==='form-errors')return facts.form;
    if((p.id==='identity-profile'||p.id==='author-display')&&anonymous)return false;
    return facts.requested.get(p.id)??matches[p.id]?.test(facts.scope);
  });
}
function selection(text,context) {
  if(context.useTemplateDefaults===false)return [];
  const facts=assessment(text,context);
  return matchingPractices(text,facts).map(practice=>({practice,facts}));
}

const optionalFilter = /(?:默认|初始|打开时|进入时)(?:显示|先)?(?:筛选|过滤)|(?:清除|清空|取消)(?:该|此)?(?:筛选|过滤)|\b(?:default|initial|optional|removable|clearable) filters?\b/iu;
const initialOnlyRead = /(?:默认|初始|打开时|进入时)(?:显示)?(?:只|仅)(?:能|可(?:以)?|允许)?(?:查看|看见|看到|读取|看)|\b(?:by default|initially)\s+(?:can\s+)?only (?:see|view|read)\b/giu;

// Product review can widen discovery without widening the original selector.
export function reviewPracticeScope(text) {
  const facts=assessment(text,{});
  const anonymous = anonymousIdentityRe.test(text);
  const matched=new Set(matchingPractices(text,facts).map(p=>p.id));
  const excluded=new Set(currentPractices.filter(({id})=>{
    if(matched.has(id))return false;
    const pattern=matches[id];
    return facts.requested.get(id)===false ||
      ((id==='identity-profile'||id==='author-display')&&anonymous) ||
      (pattern?.test(text)&&!pattern.test(facts.scope)) ||
      (id==='money-boundaries'&&facts.blocked) ||
      (id==='form-errors'&&facts.formExcluded) ||
      (id==='scoped-visibility'&&pattern.test(text)&&!explicitVisibility(text));
  }).map(p=>p.id));
  if (optionalFilter.test(text) && !explicitVisibility(text.replace(initialOnlyRead,''))) {
    matched.delete('scoped-visibility');
    excluded.add('scoped-visibility');
  }
  return {matched,excluded};
}
export function selectPractices(text,context={}) {
  return selection(String(text),context).map(({practice})=>practice);
}
export function practiceEntries(text,context={}) {
  const lang=/\p{Script=Han}/u.test(text)?0:1;
  return selection(String(text),context).map(({practice:p,facts})=>({id:practiceId(p),version:p.version,
    hash:p.hash,title:Array.isArray(p.title)?p.title[lang]:p.title,text:practiceAdvice(p,lang),applicability:practiceApplicability(p,facts)}));
}
// Only new, automatically guided projects use this pass. It sees the compiled
// field model locally. The first prompt and previously installed bundles stand.
export function reconcilePractices({text,initial=[],facts={},excluded=[],useTemplateDefaults=true}){
  const before=new Map(initial.filter(resolvePractice).map(entry=>[entry.id,entry]));
  const skip=new Set(excluded),selected=[],added=[],removed=[],reasons=[];
  const candidates=useTemplateDefaults?practiceEntries(text,facts):[];
  for(const entry of candidates){
    const id=entry.id;
    if(skip.has(id)||skip.has(resolvePractice(entry).id))continue;
    const prior=before.get(id);
    const chosen=prior?{...prior,applicability:entry.applicability}:entry;
    selected.push(chosen);
    if(!prior)added.push(chosen);
    reasons.push({id,reason:prior?'retained':'compiled-model'});
  }
  for(const entry of before.values())if(!selected.some(e=>e.id===entry.id)){
    removed.push(entry);
    reasons.push({id:entry.id,reason:!useTemplateDefaults?'disabled':skip.has(entry.id)||skip.has(resolvePractice(entry).id)?'excluded':'outside-scope'});
  }
  return {selected,added,removed,reasons};
}
function practiceAdvice(p,lang) {
  if(typeof p.guidance==='string')return 'Default only where the user is silent. '+p.guidance+' '+p.exceptions;
  return (lang?'Default only where the user is silent. ':'仅补全用户未指定的部分。')+p.guidance[lang];
}
export function resolvePractice(entry) {
  if(!entry?.id?.startsWith('knowledge.practice.'))return null;
  const p=editions.get(`${entry.id.slice('knowledge.practice.'.length)}@${entry.version}`);
  return p && (entry.hash===undefined||entry.hash===p.hash) && [0,1].some(lang=>entry.text===practiceAdvice(p,lang)) ? p : null;
}
export function practiceContext(knowledgeInput,context) {
  const records=new Map(context.records.map(r=>[r.id,r])),provenance=new Map(context.provenance.map(p=>[p.recordId,p]));
  // A retained edition and its successor can have byte-identical advice. Bind
  // sidecars by basis AND edition so the supplied hash never shadows a pin.
  for(const basis of ['supplied','pinned'])for(const r of knowledgeInput[`${basis}Records`]??[]) {
    const meta=knowledgeInput.recordProvenance?.find(m=>m.basis===basis&&m.recordId===r.id&&m.version===r.version&&m.excerptHash===r.sha256);
    const practice=resolvePractice({...r,hash:meta?.sourceEntryHash});
    const reference=!r.id.startsWith('knowledge.practice.')&&meta?.applicability?.knowledgeSelection;
    if(!reference&&!practice)continue;
    records.set(r.id,r);
    provenance.set(r.id,{recordId:r.id,kind:reference?'selected-reference':'engineering-practice',
      version:r.version,excerptHash:r.sha256,selected:true,adopted:false,...(reference?{applicability:meta.applicability}:
        {sourceEntryHash:practice.hash,applicability:practiceApplicability(practice,meta?.applicability)})});
  }
  return {records:[...records.values()],provenance:[...provenance.values()]};
}

// Interpret a response only when a user clause links it to the same operation.
export function retryPolicy(sources,operation) {
  const subject=operation==='receipt'?/收货|回执|入库|recei(?:pt|v)/iu:/调拨|过账|post(?:ing|ed)?|transfer/iu;
  for(const s of [...sources].reverse()) {
    if(!['user_stated','feedback'].includes(s.kind))continue;
    for(const line of s.text.split(/[。！；;\n]|\.\s/u).reverse()) {
      if(!subject.test(line)||!/重复|重试|重发|再次|duplicate|resend|retry|already .?posted|twice/iu.test(line))continue;
      if(/(?:允许重复|每次|重复.{0,8}也)(?:过账|收货|入库|计入|记一笔|增加库存)|count (?:each|every) (?:retry|duplicate)/iu.test(line))return 'separate';
      if(/返回(?:首次|第一次|原)(?:的|有)?(?:结果|响应)|return (?:the )?(?:original|previous|first) (?:result|response)/iu.test(line))return 'original';
      if(/(?:不|不得|不能|不要)拒绝|(?:do not|never|must not) reject/iu.test(line))continue;
      if(/拒绝|禁止重复|不得重复|不能重复|\breject(?:ed)?\b/iu.test(line))return 'reject';
    }
  }
  return 'unchanged';
}
export function probeStockRetry({practice,action,sources,first,input,execute}) {
  if(!practice||first.status!=='allowed')return null;
  const name=`${action.id} ${action.name}`;
  const operation=/过账|\bpost(?:ing)?\b/iu.test(name)?'posting':/入库|收货|\breceive\b|\breceipt\b/iu.test(name)?'receipt':null;
  if(!operation||!action.effects.some(e=>/stock|inventory|warehouse|receipt|库存|收货/iu.test(e.fieldId))||
    !action.inputFields.some(f=>/单号|编号|回执|(?:transfer|order|receipt|request|document|posting|transaction)[. _-]*(?:id|no|number|key)\b/iu.test(`${f.id} ${f.name}`)))return null;
  const expected=retryPolicy(sources,operation);
  const base={id:practice.id,version:practice.version,hash:practice.hash,expected};
  if(expected==='separate')return {...base,passed:null,status:'excluded'};
  try {
    const again=execute(structuredClone(first.state),structuredClone(input));
    const unchanged=isDeepStrictEqual(first.state,again.state);
    // The simulator includes a private pre-state and scope trace in each result.
    const {state:one,before:prior,recordScope:scope,...response}=first;
    const {state:two,before:previous,recordScope:trace,...repeated}=again;
    const sameResponse=isDeepStrictEqual(response,repeated);
    const passed=unchanged && (expected==='original'?sameResponse:expected==='reject'?again.status==='denied':['allowed','denied'].includes(again.status));
    const hasOutput=['result','output','response','body'].some(key=>Object.hasOwn(response,key))||Boolean(response.notices?.length);
    if(expected==='original'&&passed&&!hasOutput)return {...base,passed:null,status:'no-response',unchanged,sameResponse};
    return {...base,passed,status:again.status,unchanged,sameResponse};
  } catch {return {...base,passed:null,status:'unavailable'};}
}

// A short menu of decisions with a concrete, supportable first choice. Other
// practices can inform checks without deciding a business policy for the user.
const decisionBasis = new Map([
  ['game-winning-score', ['game-scoring-rules','Use only for the stated sport and the complete standard threshold and deuce rule.']],
  ['preserve-existing', ['change-history','Keep previous agreements when changing terms going forward.']],
  ['release-hold', ['reserve-release','Release only the remaining active hold when cancelling.']],
  ['keep-draft', ['concurrent-edits','On a conflicting edit retain the draft and show the latest saved state.']],
  ['historical-roster', ['snapshot-membership','Keep the roster used for an earlier event when membership changes.']],
  ['prevent-double-use', ['stock-retry','Applying the same transaction twice should have one effect.']],
  ['preserve-input', ['form-errors','Keep valid fields when correcting a form.']],
]);
export function decisionPractices(excluded=[]){
  const skip=new Set(excluded);
  const supported=new Set([...decisionBasis.values()].map(([id])=>id));
  return currentPractices.filter(p=>supported.has(p.id)&&!skip.has(p.id)&&!skip.has(practiceId(p))).map(p=>({id:practiceId(p),version:p.version,
    hash:p.hash,title:p.title,text:practiceAdvice(p,1),applicability:practiceApplicability(p)}));
}
export function uniqueDecisionBasis(practice) {
  const matches=[...decisionBasis].filter(([, [id]])=>id===practice);
  return matches.length===1 ? matches[0][0] : undefined;
}
export function decisionIndex(entries){
  const ids=new Set(entries.map(e=>resolvePractice(e)?.id));
  return [...decisionBasis].filter(([, [id]])=>ids.has(id)).map(([basis,[id,meaning]])=>`${id} / ${basis}: ${meaning}`).join('\n');
}
export function selectDecisionPractices(decision,entries){
  const basis=decision.decision==='effective-scope'&&decision.affectsExisting&&decision.action==='change'?'preserve-existing':decision.basis;
  const [id]=decisionBasis.get(basis)??[];
  if(!id||decision.practice&&decision.practice!==id)return [];
  return entries.filter(e=>e.hash&&resolvePractice(e)?.id===id);
}
export function validDecisionReference(ref,basis){
  const [id]=decisionBasis.get(basis)??[];
  const p=id&&editions.get(`${id}@${ref?.version}`);
  return !!p&&ref?.id===practiceId(p)&&ref.hash===p.hash&&Object.keys(ref).length===3;
}

export function decisionReference({text, question, option, practice, basis}, entries) {
  if (typeof text !== 'string' || typeof practice !== 'string' || !basis || uniqueDecisionBasis(practice) !== basis) return;
  const eligible = selectDecisionPractices({practice,basis},entries);
  if (eligible.length !== 1) return;
  const {id,version,hash}=eligible[0];
  const ref={id,version,hash};
  // Past pins remain readable; new recommendations bind strictly to manifest.current.
  if (version !== manifest.current || !validDecisionReference(ref,basis)) return;
  if (basis==='game-winning-score' && !scoringReferenceApplies(text)) return;
  // Proof uses the original request. Discovery may supply a candidate, but
  // a topic match supplies neither the trigger nor the proposed effect.
  if (provesCommitment(basis,text,question,option) && !reviewPracticeScope(text).excluded.has(practice)) return ref;
}

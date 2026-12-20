// This module sees only verbatim decisions. It cannot inspect a candidate,
// a model-written description, guards, example inputs or expected statuses.
import {fact,assertedSources,remainingFacts,quantityGate,sameGate} from './source-conditions.mjs';
import {stageAccessFacts,expectedStageProbes} from './source-stage-access.mjs';
import {quantityFacts} from './quantity-conditions.mjs';
import {dayTransitions,firstDayCounts} from '../record-date-terms.mjs';
import {gapMinutes} from '../../../core/allocation-draft.mjs';

const different=values=>new Set(values).size>1;
const unsupported=/特批|除外|例外|不是规则|不再需要|不用等|不必等|取消.{0,8}(?:限制|等待)|工作日|节假日|视情况|待定|例如|比如|假设|是否|或者|[?？]|\b(?:unless|except|business days|for example)\b/iu;
const replacement=/(?:改成|改为|改到|调整为|调整到|变为|换成|change(?:d)? to)\s*(?:第|满)?\s*(\d{1,5})\s*天/iu;
const timeRate=/每\s*(半小时|\d{1,3}\s*分钟)\s*(?:单价|收费)?\s*(?:改收|调整为|改成|改为|收取|收)?\s*(\d{1,6})\s*元/gu;

// Billing and freeing a resource are different decisions. Parse each submitted
// answer separately: prior suggestions and superseded choices are not votes.
function departureChoice(text){
  if(!/释放|保留|占用|锁定|可(?:以)?(?:再约|重新预约)|\b(?:release|keep)\b/iu.test(text))return;
  const decisions=new Set();
  for(const clause of text.split(/[，,；;。\n]/u)){
    if(/(?:不|不能|不得|不要|不允许|禁止)(?:提前|自动|立即|马上|再)*释放/u.test(clause))decisions.add('keep');
    else if(/(?:提前|实际|清扫|打扫|离场|离开|改为|改成).{0,18}释放|释放(?:原|剩余|余下)?时段|^释放[！!\s]*$|\brelease (?:the )?(?:remaining )?slot/iu.test(clause)){
      if(/不|禁止|别|勿|\b(?:no|not|never)\b/iu.test(clause))return 'unknown';
      decisions.add('release');
    }
    if(/(?:保留|占用|锁定).{0,12}(?:原(?:定|预约|预订)|预约结束|剩余时段|原时段)|^保留$|keep (?:the )?(?:original )?(?:slot|booking)/iu.test(clause)&&
       !/(?:不|不用|不要|无需|不能|不再)(?:继续)?(?:保留|占用|锁定)|\b(?:no|not|never)\b/iu.test(clause))decisions.add('keep');
    if(/(?:清扫|打扫).{0,8}(?:可(?:以)?再约|可(?:以)?重新预约)/u.test(clause)&&!/不|禁止/u.test(clause))decisions.add('release');
  }
  if(!decisions.size)return;
  return decisions.size===1&&!/还是|待定|未确定|要不要|是否|或者|[?？]/u.test(text)?[...decisions][0]:'unknown';
}
// A rate based on usage does not by itself require a clock-in/out form.
// An explicit request to record clock times does.
function recordedTimes(text){
  const clauses=text.split(/[，,；;。\n]/u).filter(x=>/(?:记录|登记|填写|录入|保存).{0,20}实际/u.test(x)&&!/不|无需|不用|取消/u.test(x));
  const start=clauses.some(x=>/实际(?:开始|到场|入场)(?:时间|时刻)/u.test(x));
  const end=clauses.some(x=>/实际(?:结束|离开|离场)(?:时间|时刻)/u.test(x));
  return start||end?{recorded:{start,end}}:{};
}
function bookingFacts(sources){
  const text=sources.map(s=>s.text).join('\n');
  if(!/约时间|预约|预订|预定|\b(?:reservations?|bookings?)\b/iu.test(text)||
     !/实际(?:使用|时长|用时|离场)|提前(?:离场|离开|结束)|actual (?:use|duration|departure)/iu.test(text)||
     !/离场|离开|结账|结算|checkout|check out|departure/iu.test(text))return null;
  let gap,choice,source;
  for(const s of sources){
    gap=gapMinutes(s.text)??gap;
    for(const line of s.text.split('\n')){
      const policy=departureChoice(line);
      if(policy){choice={policy,line};source=s;}
    }
  }
  if(gap===undefined||gap<1||gap>55)return null;
  const policy=choice?.policy??'unknown';
  const afterEnd=policy==='keep'&&/(?:预约|原定)(?:时间)?结束[，,]?(?:后|再|才).{0,6}(?:清扫|打扫)/u.test(choice.line);
  return {condition:{gap,policy,afterEnd,...recordedTimes(text)},source:source??sources.at(-1),uncertain:policy==='unknown'||unsupported.test(choice.line)};
}
export const releasePolicy=text=>bookingFacts([{text}])?.condition??null;

function historyChoice(text,n){
  const pending=/(?:旧|之前|以前|原有|已有|存量).{0,24}(?:未|还没|没|待办)([^，。；,;\n]*)/u.exec(text)?.[1];
  const retained=/(?:已|办完)[^，。；,;\n]{0,14}(?:保持原样|不变|不动|不回退|保留|保持原状)/u.test(text)&&
    !/(?:不|不用|不要|无需)(?:保持|保留)/u.test(text);
  if(!pending&&!retained)return null;
  const original=/不(?:用|再|要)?重(?:判|算|新)|(?:仍|还|依然)?按(?:照)?(?:原|旧)|沿用(?:原|旧)/u.test(pending);
  const updated=/(?:重新判断|重新计算|重判|重算|按(?:照)?新|适用新)/u.test(pending)||
    [...(pending??'').matchAll(/按(?:照)?\s*(\d+)\s*天/gu)].some(m=>Number(m[1])===n);
  const negated=/不(?:用|再|要)?(?:按|适用)|不允许|不应|禁止/u.test(pending);
  return {pending:!retained||negated?'unknown':original?'original':updated?'updated':'unknown'};
}
// An explicitly retained old bill and the price for open work are two
// independent decisions. Do not infer either from a revised formula alone.
const historicScope=p=>/(?:已结|结清|已付|还没结|未结|没结|旧[单账]|未付)/u.test(p.text);
const oldBill=p=>historicScope(p)||/(?:原价|旧价|新价)/u.test(p.text);
const restatesRate=p=>/^新(?:单|账单|订单|预约)(?:都|仍|也)?按(?:照)?新(?:价|单价|费率|标准)$/u.test(p.text);
function competingRate(part,history){
  if(!/单价|价格|元|计费|收费|费率|新价|原价|旧价/u.test(part.text))return false;
  if(restatesRate(part))return false;
  return !history||!historicScope(part)||/元|单价改|费率改|新(?:单|账单|订单|预约)/u.test(part.text);
}
function rateHistory(prior,current,parts,ratePart){
  const billing=parts.filter(p=>oldBill(p)&&!restatesRate(p));
  if(!billing.length||!prior)return;
  const closed=billing.filter(p=>/(?:已结|(?<![未没])结清|已付)/u.test(p.text));
  const pending=billing.filter(p=>/(?:还没结|未结|没结|未付)/u.test(p.text));
  const retained=closed.length===1&&/(?:别动|不变|不动|不改|不调|不重算|保持原样|保留原价)[了的]?[。！!]?$/u.test(closed[0].text)&&
    !/不(?:用|要|能|许|再|必|应该?)?(?:再|继续)?(?:保持|保留|不|别动)|禁止|无需|别保|例外|除外/u.test(closed[0].text);
  const target=pending[0]?.text??'';
  const original=/按(?:照)?(?:原|旧)(?:价|单价|费率|标准)|沿用(?:原|旧)/u.test(target);
  const updated=/按(?:照)?新(?:价|单价|费率|标准)|适用新/u.test(target);
  const explicit=pending.length===1&&original!==updated&&!/别|不|禁止|不能|无需|不要|(?:除|另)外/u.test(target)&&
    !billing.some(p=>p!==pending[0]&&p!==closed[0]&&p!==ratePart);
  const choice=explicit?(original?'original':'updated'):'unknown';
  const condition={...current.condition,previous:prior.condition,pending:choice};
  return fact(billing[0],'timeChargeHistory',condition,!retained||!explicit||prior.uncertain||current.uncertain||
    prior.condition.block!==current.condition.block||prior.condition.rate===current.condition.rate||billing.some(p=>p.conditional||p.grouped),[ratePart,...billing]);
}
function calendarClaims(sources){
  let limit,period,history,convention=null,conventionPart,threshold;
  for(const {source:s,text,parts:policyParts} of sources){
    const edit=s.kind==='feedback',start=firstDayCounts(text);
    const limits=dayTransitions(text),change=edit&&limit&&replacement.exec(text);
    const prior=period;
    if(start!==null){convention=start;conventionPart=policyParts.find(p=>firstDayCounts(p.text)!==null);}
    const asksManual=text.split(/[，。；,;\n]/u).some(line=>/(?:手动|自己|自行).{0,6}(?:输入|填|录).{0,6}天数/u.test(line)&&!/不|禁止|无需|别/u.test(line));
    if(limits.length||change){
      const n=Number(change?.[1]??limits.at(-1)[1]);
      const action=limits.at(-1)?.[2]??limit?.action;
      const uncertain=!n||asksManual||unsupported.test(text)||different(limits.map(m=>m[1]+m[2]))||
        !!change&&limits.some(m=>Number(m[1])!==n)||!edit&&!!limit&&(limit.n!==n||limit.action!==action);
      threshold=policyParts.find(p=>sameGate(p.text,dayTransitions(p.text)[0],{days:n,action}))??
        (change&&policyParts.find(p=>replacement.test(p.text)));
      limit={n,action,uncertain:uncertain||!threshold||threshold.conditional||threshold.grouped};
      if(!limit.uncertain&&!change)threshold.used=true;
    }else if(!limit)continue;
    else if(start===null){
      if(edit&&(/天数|\d+\s*天|首日|次日|取消.{0,6}(?:限制|等待)/u.test(text)||unsupported.test(text))||asksManual){
        limit.uncertain=true;period.uncertain=true;if(history)history.uncertain=true;
      }
      continue;
    }
    const includeStart=typeof convention==='boolean'?convention:null;
    const condition={days:limit.n,includeStart,offset:limit.n-Number(includeStart),action:limit.action};
    period=fact(threshold||s,'calendarBoundary',condition,limit.uncertain||includeStart===null||unsupported.test(text),[threshold,conventionPart]);
    if(prior&&edit){
      const choice=historyChoice(text,limit.n);
      const edits=policyParts.filter(p=>historyChoice(p.text,limit.n));
      history=choice?fact(edits[0]??s,'calendarHistory',{...condition,previous:prior.condition,...choice},
        period.uncertain||prior.uncertain||choice.pending==='unknown',[...edits,threshold]):null;
    }
  }
  return period?[period,...(history?[history]:[])]:[];
}
export function outcomeClaims(messages,existing=[]){
  const sources=assertedSources(messages);
  const asserted=sources.filter(s=>s.parts.length),all=asserted.map(s=>s.text).join('\n');
  const parts=asserted.flatMap(s=>s.parts),results=calendarClaims(asserted);
  let volume,charge,history,rateEdit;
  for(const {source,text,parts:clauses} of asserted){
    const edit=source.kind==='feedback',ambiguous=unsupported.test(text);
    if(ambiguous&&edit)for(const claim of [volume,charge])if(claim)claim.uncertain=true;
    const matches=pattern=>clauses.flatMap(p=>[...p.text.matchAll(pattern)].map(m=>({p,m})));
    const minimum=matches(quantityGate);
    for(const {p,m} of minimum){
      const [,n,unit,action]=m,condition={limit:Number(n),unit,action};
      if(p.grouped||p.conditional||!sameGate(p.text,m,condition)||minimum.length!==1){p.unresolved=true;continue;}
      // This adapter can exercise one gate. A second operation is not an
      // amendment of the first one, even if the unit happens to match.
      const prior=volume?.condition;
      if(prior&&(prior.action!==action||prior.unit!==unit)){p.unresolved=true;continue;}
      if(prior&&!edit&&prior.limit!==condition.limit){volume.uncertain=true;p.unresolved=true;continue;}
      volume=fact(p,'quantityBoundary',condition,ambiguous||!Number(n));p.used=true;
    }
    const timed=matches(timeRate);
    const prior=charge;
    if(timed.length&&/实际(?:使用|用时|时长)/u.test(all)){
      const {p,m:[,unit,n]}=timed[0],block=unit==='半小时'?30:parseInt(unit,10);
      charge=fact(p,'timeCharge',{block,rate:Number(n),...recordedTimes(all)},ambiguous||p.conditional||p.grouped||timed.length!==1||!Number(n)||!block||block>120||
        !/(?:不足|不满).{1,10}(?:算|按)|向上取整|进位/u.test(all)||/折扣|封顶|阶梯|起步|加收|优惠/u.test(all)||
        /(?:不再|不能|不要|没有|不应|取消|禁止|不按|不收)/u.test(p.text)||!edit&&prior&&prior.condition.rate!==Number(n));
      rateEdit=edit&&prior?{prior,part:p,parts:[...clauses]}:null;
      if(edit&&clauses.some(x=>x!==p&&competingRate(x,rateEdit)))charge.uncertain=true;
      history=null;
    }else if(charge&&(edit||source.kind==='user_answer')){
      // A clarification can settle just one side of the old/open choice.
      // Keep the verbatim spans for this rate only. A different price or
      // competing answer is not evidence for either choice.
      if(rateEdit)rateEdit.parts.push(...clauses);
      if(clauses.some(x=>competingRate(x,rateEdit)))charge.uncertain=true;
    }
    if(rateEdit)history=rateHistory(rateEdit.prior,charge,rateEdit.parts,rateEdit.part);
  }
  if(volume)results.push(volume);
  results.push(...quantityFacts(parts),...stageAccessFacts(sources));
  if(charge&&/预约|预订|约时间/u.test(all))results.push(charge,...(history?[history]:[]));
  const booking=bookingFacts(asserted);
  if(booking){
    const policy=booking.source.parts.filter(p=>departureChoice(p.text));
    results.push(fact(policy.at(-1)??booking.source.source,'releaseWindow',booking.condition,booking.uncertain,policy));
  }
  // An explicit retraction with no identifiable replacement is not a new
  // threshold and does not leave an earlier decision certified.
  const lastRetraction=sources.findLastIndex(s=>s.withdrawn);
  if(lastRetraction>=0){
    const prior=new Set(sources.slice(0,lastRetraction+1).map(s=>s.source.id));
    for(const c of results)if(prior.has(c.sourceId)||c.spans?.some(p=>prior.has(p.sourceId)))c.uncertain=true;
  }
  return [...results,...remainingFacts(parts,results,existing)];
}

// Fix the probes and values before locating any action. A partial result is
// never valid, including when an old receipt has lost just one observation.
export function expectedOutcomes(kind,c){
  switch(kind){
    case 'stageAccess':return expectedStageProbes(c);
    case 'sameLabel':return {control:'unchanged',label:'same'};
    case 'calendarBoundary':return {early:'denied',due:'allowed',later:'allowed',tomorrow:'allowed'};
    case 'quantityBoundary':return {early:'denied',due:'allowed',later:'allowed'};
    case 'calendarHistory':return {early:'denied',pending:'allowed',tomorrow:'allowed',completed:'retained'};
    case 'unitRate':return {...(c.stages?{skip:'denied'}:{}),...(c.positive?{zero:'denied'}:{}),
      first:c.samples[0]*c.rate,...(c.samples.length>1?{second:c.samples[1]*c.rate}:{})};
    case 'quantityRange':return {...(c.min!==undefined?{below:'denied'}:{}),...(c.max!==undefined?{above:'denied'}:{}),
      first:'allowed',...(c.samples.length>1?{second:'allowed'}:{})};
    case 'singleCompletion':return {first:'allowed',repeat:'denied',...(c.samples.length>1?{changed:'denied'}:{}),another:'allowed'};
    case 'timeCharge':return {first:c.rate,second:2*c.rate};
    case 'timeChargeHistory':{
      const rate=c.pending==='original'?c.previous.rate:c.rate;
      return {completed:2*c.previous.rate,pending:2*rate,waiting:rate};
    }
    case 'releaseWindow':return {before:'denied',after:c.policy==='keep'?'denied':'allowed',
      ...(c.policy==='keep'?{beforeEnd:'denied',...(c.afterEnd?{cleaning:'denied'}:{})}:{}),available:'allowed'};
  }
}

// The source unit follows the accepted numeric rule through local edits. These
// are display labels, with no conversion between different kinds of quantities.
const countUnits={份:'copies',小时:'hours',天:'days',台:'devices',本:'books',张:'sheets',页:'pages',箱:'boxes',套:'sets',人:'people',次:'times',个:'items',件:'units'};
function unitOf(token){
  const key=token.toLowerCase();
  if(Object.hasOwn(countUnits,key))return key;
  return Object.keys(countUnits).find(unit=>countUnits[unit]===key);
}
export function sourceUnit(text){
  const seen=new Set([...text.matchAll(/\d\s*(小时|份|天|台|本|张|页|箱|套|人|次|个|件|(?:copies|hours|days|devices|books|sheets|pages|boxes|sets|people|times|items|units)\b)/giu)].map(m=>unitOf(m[1])));
  if(seen.size>1)return null;
  return [...seen][0]??'件';
}
export function sameUnit(rule,selection){
  return (selection?.unit??'piece')===rule.unit && (selection?.unitLabel??'件')===(rule.unitLabel??'件');
}
// Match an entire request. Exclusive bounds, another unit or an additional
// rule must never be silently converted into this inclusive quantity change.
export function parseApprovalRequest(request) {
  if(typeof request!=='string' || request.length>180)return null;
  const text=request.normalize('NFKC').trim().replace(/[。.!]$/u,'').trim();
  const zh=/\d\s+\d/u.test(text)?'':text.replace(/\s+/gu,'');
  const currency=/^(?:请)?(?:(\d{1,8}(?:\.\d{1,2})?)元(?:有点|太)(?:高|低)了?,?)?(?:把|将)?(?:主管)?审批(?:金额)?(?:门槛|起点|阈值)(?:从(\d{1,8}(?:\.\d{1,2})?)元)?(?:调到|改到|改成|改为|设为|降至|降到|提高到|调整为)(\d{1,8}(?:\.\d{1,2})?)元(?:起|及以上)?(?:吧)?$/u.exec(zh)
    ?? /^(?:please )?(?:set|change|lower|raise) (?:the )?(?:supervisor )?approval threshold (?:from (\d{1,8}(?:\.\d{1,2})?) (?:yuan|CNY) )?()to (\d{1,8}(?:\.\d{1,2})?) (?:yuan|CNY)$/iu.exec(text);
  if(currency){
    if(currency[1]&&currency[2])return null;
    const previous=currency[1]||currency[2],threshold=toCents(currency[3]);
    return threshold>0&&(!previous||toCents(previous)>0)?{unit:'cent',threshold,...(previous?{previous:toCents(previous)}:{}),request}:null;
  }
  const counted=/^(?:请)?(?:把|将)?(?:主管)?(?:审批|审核)(?:数量)?(?:门槛|起点|阈值)(?:从([1-9]\d{0,7})([\p{Script=Han}]{1,2}))?(?:调到|改到|改成|改为|设为|降至|降到|提高到|调整为)([1-9]\d{0,7})([\p{Script=Han}]{1,2})$/u.exec(zh)
    ?? /^(?:please )?(?:set|change|lower|raise) (?:the )?approval threshold (?:from ([1-9]\d{0,7}) ([a-z]+) )?to ([1-9]\d{0,7}) ([a-z]+)$/iu.exec(text);
  if(counted){
    const unitLabel=unitOf(counted[4]);
    if(counted[2] && unitLabel!==unitOf(counted[2]))return null;
    if(unitLabel)return {threshold:Number(counted[3]),...(unitLabel==='件'?{}:{unitLabel}),...(counted[1]?{previous:Number(counted[1])}:{}),request};
  }
  const match=/^(?:请)?(?:把|将)?(?:需(?:要)?(?:主管)?审批的起点|(?:主管)?审批(?:数量)?(?:门槛|起点|阈值))(?:从([1-9]\d{0,7})件?)?(?:调到|改到|改成|改为|设为|降至|降到|调整为)([1-9]\d{0,7})件(?:起|及以上)?$/u.exec(zh)
    ?? /^(?:请)?(?:把|将)?(?:(?:从?([1-9]\d{0,7})件(?:太多了?,?)?)?(?:改到|改成|改为|设为|降至|降到|调整为))?(?:满|达到)?([1-9]\d{0,7})件(?:起|及以上|以上)?(?:就|才)?(?:需(?:要)?|要)?(?:主管)?审批$/u.exec(zh)
    ?? /^(?:please )?(?:set|change|lower|raise) (?:the )?(?:supervisor )?approval threshold (?:from ([1-9]\d{0,7})(?: units?)? )?to ([1-9]\d{0,7}) units?$/iu.exec(text);
  return match?{...(match[1]?{previous:Number(match[1])}:{}),threshold:Number(match[2]),request}:null;
}

export function toCents(value) {
  const match=/^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(value));
  return match?Number(match[1])*100+Number((match[2]??'').padEnd(2,'0')):NaN;
}
export function moneyText(cents) {
  const n=Math.abs(cents);
  return (cents<0?'-':'')+String(Math.trunc(n/100))+(n%100?'.'+String(n%100).padStart(2,'0'):'');
}
export function approvalAmount(rule,n,tr) {
  const label=rule.unitLabel??'件';
  return rule.unit==='cent'?tr(`${moneyText(n)} 元`,`${moneyText(n)} CNY`):tr(`${n} ${label}`,`${n} ${countUnits[label]}`);
}

// A narrow, exact change grammar. Unrecognised conditions stay in the main workflow.
export function parseRate(text,plan){
  const money=plan?.fields?.filter(f=>f.kind==='money');
  if(typeof text!=='string'||text.length>140||money?.length!==1||plan.calculation)return null;
  const existing=plan.effects?.find(e=>e.kind==='derive.rate')?.rate;
  const choice=/(四舍五入到分|舍去不足一分|round to (?:the )?nearest cent|truncate fractional cents)[.。]?$/iu.exec(text.trim());
  const rounding=choice&&/四舍五入|^round/iu.test(choice[1])?'nearest':'truncate';
  const prefix=choice?text.trim().slice(0,choice.index).trim():'';
  if(existing){
    if(!choice||existing.fieldId!==money[0].id||prefix.toLowerCase()!==existing.label.toLowerCase()||existing.rounding===rounding)return null;
    return {...existing,rounding};
  }
  if(choice&&/[.!。！]$/u.test(prefix)){
    const original=parseRate(prefix,plan);
    return original?.rounding==='exact'?{...original,rounding}:null;
  }
  const zh=/^(?:请)?(?:再)?(?:增加|新增|添加|加上|加)(?:一列|一个|个)?[“「]?([\p{Script=Han}]{1,8}价)[”」]?[，,]?(?:按|为|是|等于)?(?:原价|售价|价格|单价)?(?:的)?(?:打)?([一二三四五六七八九1-9][零一二三四五六七八九0-9]?|\d\.\d)(?:折)(?:[，,]?(四舍五入到分|四舍五入|舍去不足一分|截断到分))?(?:[，,]?((?:导出(?:的时候|时)?|CSV)(?:也|中也)?(?:带上|包含|加上|一起导出|显示)(?:这一列|会员价)?))?[。.!！]?$/iu.exec(text.replace(/\s+/gu,''));
  const en=/^(?:please )?add (?:a )?([a-z ]{1,25} price)(?: column)? (?:at|for) (\d{1,2})% of (?:the )?(?:original )?price(,? (?:include (?:it )?in|and include (?:it )?in) (?:the )?csv)?[.!]?$/iu.exec(text.trim());
  if(!zh&&!en)return null;
  const label=(zh??en)[1];const exported=!!(zh?zh[4]:en[3]);
  if(plan.fields.some(f=>f.label===label)||exported&&!plan.effects?.some(e=>e.kind==='download.csv'))return null;
  const percent=zh?Number(zh[2].replace('.','').replace(/[零一二三四五六七八九]/gu,s=>String('零一二三四五六七八九'.indexOf(s))).padEnd(2,'0')):Number(en[2]);
  if(!(percent>0&&percent<100))return null;
  return {label,percent,rounding:!zh?.[3]?'exact':zh[3].startsWith('四舍五入')?'nearest':'truncate',exported,fieldId:money[0].id};
}
export function rateValue(rule,cents){
  if(!Number.isSafeInteger(cents))return null;
  const n=BigInt(cents)*BigInt(rule.percent);
  if(rule.rounding==='exact'&&n%100n!==0n)return null;
  return Number((n+(rule.rounding==='nearest'?(n<0n?-50n:50n):0n))/100n);
}

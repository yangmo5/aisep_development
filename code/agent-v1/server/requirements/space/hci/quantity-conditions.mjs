// Integer quantities for a single action. Select valid probes before looking
// for a table or command; neither the implementation nor its examples vote.
import {fact} from './source-conditions.mjs';

const rate=/每\s*([件份箱张页个瓶包台本套])\s*(\d{1,7})\s*元/gu;
const sequence=/(?:按|从|^|\s)([\p{Script=Han}]{1,10})\s*→\s*([\p{Script=Han}]{1,10})\s*→\s*([\p{Script=Han}]{1,10}?)(?=的?顺序|\s|$)/u;
const adjustment=/折扣|封顶|阶梯|起步|另收|加收|免费|优惠|打折|不足|半价|\d+\s*折|最低消费|满减|翻倍|超(?:过)?\s*\d+.{0,6}每/u;
const perItem=/^(?:同时)?(?:(?:每|单)(?:单|笔|次|个|条)(?:订单|记录)?|一单|单笔订单)(?:的)?/u;
const comparison=/^(至少|最少|不(?:能|得)?少于|不低于|下限|最多|至多|不(?:能|得)?超过|不高于|上限)(?:从\d+[^\d]?)?(?:为|是|改为|改到|改成|调整为)?(\d{1,7})(.)$/u;
const change=/^(?:改成|改为|改到|调整为|调整到|放宽到|收紧到)(\d{1,7})(.)$/u;
const quantitySignal=/超\d|改到|改为|改成|取消|不限|例外|特批|除外|最多|最少|至少|至多|超过|少于|上限|下限|不再|不必|不用|正整数|大于|小于|[<>≤≥]|以上|以下|[奇偶]数|倍数|限[制定]|不算了/u;
const repeatRule=/^(?:(?:同一|每|一)(?:笔|条|单|个)?(?:订单|记录|单据|单)?)?(?:(?:不能|不可|不得|禁止|不允许)(?:再次|重复|再)(.+)|只能(.+?)一次)$/u;

function readBounds(original,unit,current,edit){
  const text=edit?original.replace(/^(?:现在)?(?:把|改成|改为|改到|调整为)/u,''):original;
  const body=text.replace(perItem,'').replace(/^(?:实际)?(?:数量|[件份箱张页个瓶包台本套]数)?(?:必须|只能|限制为|限定)?/u,head=>
    !head.includes('数')||head.includes('数量')||head.includes(unit+'数')?'':head);
  const pair=/^(?:至少|最少)?(\d{1,7})(.?)(?:至|到|~|～|—|-|最多|不超过)(\d{1,7})(.)$/u.exec(body);
  if(pair&&(!pair[2]||pair[2]===unit)&&pair[4]===unit)return {min:+pair[1],max:+pair[3]};
  const m=comparison.exec(body);
  if(m&&m[3]===unit)return {[/^(至少|最少|不(?:能|得)?少于|不低于|下限)$/u.test(m[1])?'min':'max']:+m[2]};
  const keys=Object.keys(current),n=edit&&change.exec(original);
  if(n&&n[2]===unit&&keys.length===1)return {[keys[0]]:+n[1]};
}
function sampleDomain(min,max){
  if(min!==undefined&&max!==undefined)return min>max?[]:min===max?[min]:[min,max];
  if(max!==undefined)return max===1?[1]:[Math.min(3,max-1),max];
  return min!==undefined?[min,Math.max(min+1,7)]:[3,7];
}
function pricing(parts){
  let price,steps;
  for(const p of parts){
    const m=sequence.exec(p.text);
    if(m&&!p.conditional)steps={source:p,stages:[m[1].split('按').at(-1),m[2],m[3]]};
    const matches=[...p.text.matchAll(rate)],edit=p.kind==='feedback';
    if(!matches.length){
      if(edit&&price&&/单价|价格|计费|收费|元/u.test(p.text))price.uncertain=true;
      continue;
    }
    const [raw,unit,n]=matches[0];
    // A conditional or tiered price is not an edit to the ordinary rate.
    const qualified=p.conditional||p.grouped||adjustment.test(p.text)||/超|满\d|除|或者|不再|取消|不用|不按|特价/u.test(p.text);
    if(qualified&&price){p.unresolved=true;price.uncertain=true;continue;}
    const amended=price&&(!edit||price.source.id===p.id||price.unit!==unit);
    const uncertain=qualified||matches.length>1||!Number(n)||!!amended;
    if(uncertain)p.unresolved=true;
    price={source:{...p,text:raw,start:p.start+matches[0].index},unit,rate:+n,uncertain};
  }
  if(price)for(const p of parts)if(adjustment.test(p.text)){p.unresolved=true;price.uncertain=true;}
  return {price,steps};
}

// A standalone limit has to explicitly specify a per-entry scope. Never
// translate a total across people, time or records to an individual limit.
function standaloneUnit(parts){
  const units=new Set(parts.filter(p=>perItem.test(p.text)&&!p.grouped&&!p.conditional)
    .map(p=>/\d\s*([件份箱张页个瓶包台本套])$/u.exec(p.text)?.[1]).filter(Boolean));
  return units.size===1?[...units][0]:null;
}
export function quantityFacts(parts){
  const {price,steps}=pricing(parts),unit=price?.unit??standaloneUnit(parts);
  if(!unit)return [];
  const action=steps?.stages[2],bounds={},anchors={},conflicts=new Set();
  let positive,repeat,rangeSource,unclear=false;
  for(const p of parts){
    const text=p.text.replace(/\s/gu,''),edit=p.kind==='feedback';
    const scoped=p.conditional||p.grouped;
    const limit=!scoped&&readBounds(text,unit,bounds,edit);
    if(limit){
      for(const [key,n] of Object.entries(limit)){
        const previous=anchors[key];
        if(edit&&previous?.id!==p.id)conflicts.delete(key);
        if(!n||previous&&bounds[key]!==n&&(!edit||previous.id===p.id))conflicts.add(key);
        bounds[key]=n;anchors[key]=p;
      }
      p.used=true;rangeSource=p;continue;
    }
    const sign=/^(?:实际)?(.数|数量)?(?:是|为|必须是|必须为|必须)?(?:正整数|大于0)$/u.exec(text);
    if(!scoped&&price&&sign&&(!sign[1]||sign[1]===unit+'数'||sign[1]==='数量')){positive=p;p.used=true;continue;}
    const once=repeatRule.exec(text);
    if(!scoped&&action&&once&&(once[1]??once[2])===action){repeat=p;p.used=true;continue;}
    if(edit&&repeat&&action&&text.includes(action)&&/允许|可以|取消|改为|改成/u.test(text)&&/重复|再次|多次|再/u.test(text)){repeat=null;p.unresolved=true;}
    if((text.includes(unit)||/上限|下限|数量|限制|[奇偶]数|倍数|不算了/u.test(text))&&quantitySignal.test(text)){
      unclear=true;p.unresolved=true;
    }
  }
  const samples=sampleDomain(bounds.min,bounds.max),conflict=!!conflicts.size||!samples.length;
  const base={unit,...(steps?{stages:steps.stages}:{}),samples,...(rangeSource?{bounded:true}:{})};
  const domain=[anchors.min,anchors.max],rows=[];
  if(price)rows.push(fact(price.source,'unitRate',{...base,rate:price.rate,positive:!!positive},
    price.uncertain||conflict||unclear,[price.source,positive,steps?.source,...domain]));
  if(rangeSource)rows.push(fact(rangeSource,'quantityRange',{...base,...bounds,...(conflict?{conflict:true}:{})},conflict||unclear,domain));
  if(repeat)rows.push(fact(repeat,'singleCompletion',base,conflict||unclear,[repeat,steps.source,...domain]));
  return rows;
}

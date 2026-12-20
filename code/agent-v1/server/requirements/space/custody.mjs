// The same plan is checked before emission, trial binding and delivery.
const names=['item','customer','service','storage','equipment','process','result'];
const keys=new Set([...names,'kind','prefix','roles','duplicate','release','verifier','pickupFee','days','escalate','shipping','suffixSearch','finance']);
const label=v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=48&&!/[\n\r\0]/u.test(v);
export function validCustody(p){
  return p?.kind==='custody'&&Object.keys(p).every(k=>keys.has(k))&&names.every(k=>label(p[k]))&&
    typeof p.prefix==='string'&&/^[A-Za-z]{1,10}$/.test(p.prefix)&&Array.isArray(p.roles)&&p.roles.length===4&&p.roles.every(label)&&new Set(p.roles).size===4&&
    ['warn','reject'].includes(p.duplicate)&&['checkout','completion'].includes(p.release)&&['peer','supervisor'].includes(p.verifier)&&
    ['days','escalate','pickupFee'].every(k=>Number.isSafeInteger(p[k])&&p[k]>=0&&Number.isSafeInteger(p[k]*1440))&&
    (!p.escalate||p.escalate>p.days)&&['shipping','suffixSearch','finance'].every(k=>typeof p[k]==='boolean')&&(p.finance||!p.pickupFee);
}
// The suffix is entered independently at handover. Only the original booking
// may derive it. A stale second browser must not reuse the daily sequence.
export function custodyRegistration(plan,rows,input){
  const day=input['book.day'],digits=input['book.phone']?.replace?.(/[+ ()-]/gu,'');
  if(typeof day!=='string'||typeof digits!=='string'||!/^\d{8}$/u.test(day)||!/^\d{4,}$/u.test(digits)||digits.slice(-4)!==input['book.tail'])return false;
  const date=new Date(Date.UTC(+day.slice(0,4),+day.slice(4,6)-1,+day.slice(6,8)));
  return date.toISOString().slice(0,10).replaceAll('-','')===day&&
    input['book.id']===plan.prefix+'-'+day+'-'+String(rows.filter(r=>r.day===day).length+1).padStart(3,'0');
}
export function custodyChange(plan,rule,text){
  if(!rule||Object.keys(rule).length!==1)return null;
  if(rule.suffixSearch===true&&!plan.suffixSearch)return {...plan,suffixSearch:true};
  const targets=[...text.matchAll(/(\d+)\s*(?:天|日|days?\b)/giu)].map(m=>Number(m[1]));
  if(Number.isSafeInteger(rule.days)&&rule.days>0&&rule.days!==plan.days&&targets.at(-1)===rule.days&&
    targets.slice(0,-1).every(n=>n===plan.days)&&validCustody({...plan,days:rule.days}))return {...plan,days:rule.days};
  return null;
}

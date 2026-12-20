const label=v=>typeof v==='string'&&v.length>0&&v.length<=48&&v.trim()===v&&!/[\0\r\n]/u.test(v);
const list=(v,max)=>Array.isArray(v)&&v.length>=1&&v.length<=max&&v.every(label)&&new Set(v).size===v.length;
export function validRoster(p){
 if(p?.kind!=='roster'||!Object.keys(p).every(k=>['kind','item','owner','member','verifier','slots','checks','single','swap'].includes(k))||
   !list([p.owner,p.member,p.verifier],3)||!label(p.item)||!list(p.checks,6)||typeof p.single!=='boolean'||typeof p.swap!=='boolean'||
   !Array.isArray(p.slots)||!list(p.slots.map(s=>s?.name),6))return false;
 return p.slots.every(s=>Object.keys(s).length===2&&Number.isSafeInteger(s.capacity)&&s.capacity>0)&&p.slots.reduce((n,s)=>n+s.capacity,0)<=32;
}
export function validDuty(p){
 return p.kind==='roster'&&p.mode==='duty'&&Object.keys(p).every(k=>['kind','mode','item','owner','member','periods','limit','transfer','conflicts','absence'].includes(k))&&
  list([p.owner,p.member],2)&&label(p.item)&&list(p.periods,8)&&typeof p.conflicts==='boolean'&&typeof p.transfer==='boolean'&&Number.isSafeInteger(p.limit)&&p.limit>=1&&p.limit<=2000&&[undefined,true,false].includes(p.absence);
}

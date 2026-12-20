const name=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=48&&!/[\r\n\0]/u.test(s);
const labels=(values,min,max)=>Array.isArray(values)&&values.length>=min&&values.length<=max&&values.every(name);
export function validServiceOrders(p){
  return p?.kind==='serviceOrders'&&Object.keys(p).every(k=>['kind','prefix','annual','item','service','customer','roles','stages','perItem','rework','zero','cancel','lock','methods','express','discount'].includes(k))&&
    [p.item,p.service,p.customer].every(name)&&typeof p.prefix==='string'&&/^[a-zA-Z]{1,10}$/.test(p.prefix)&&labels(p.roles,4,4)&&
    labels(p.stages,3,6)&&new Set(p.stages).size===p.stages.length&&labels(p.methods,0,8)&&new Set(p.methods).size===p.methods.length&&
    (!p.rework||p.stages.length>=4)&&['annual','perItem','rework','zero','cancel','lock','discount'].every(k=>typeof p[k]==='boolean')&&Number.isSafeInteger(p.express)&&p.express>=0;
}
export function serviceOrderNumber(p,rows,day){
  const year=day.slice(0,4),count=p.annual?rows.filter(r=>r.day.slice(0,4)===year).length:rows.length;
  return p.prefix+'-'+(p.annual?year+'-':'')+String(count+1).padStart(4,'0');
}
export function businessDay(value){
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d$/.test(value))return false;
  const d=new Date(value+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===value;
}
export function orderSummary({rows,payments},day){
  const created=rows.filter(r=>r.day===day),done=rows.filter(r=>r.status==='done'&&r.end===day),daily=payments.filter(p=>p.day===day);
  const sum=(list,key)=>list.reduce((s,row)=>s+BigInt(row[key]),0n);
  const methods=new Map();for(const p of daily)if(p.amount>0)methods.set(p.method,(methods.get(p.method)??0n)+BigInt(p.amount));
  return {created:created.length,done,cancelled:rows.filter(r=>r.status==='cancelled'&&r.end===day).length,
    express:sum(created.filter(r=>r.status!=='cancelled'),'fee'),original:sum(done,'total'),discount:sum(done,'discount'),collected:sum(done,'amount'),methods,
    refunds:-sum(daily.filter(p=>p.amount<0),'amount'),net:sum(daily,'amount')};
}
export function validPlacement(p){return p?.kind==='placement'&&Object.keys(p).every(k=>['kind','item','author','group','category','roles','types','levels','columns','mixed','editable','freeze'].includes(k))&&
  [p.item,p.author,p.group,p.category].every(name)&&labels(p.roles,2,2)&&new Set(p.roles).size===2&&labels(p.types,1,12)&&new Set(p.types).size===p.types.length&&
  [p.levels,p.columns].every(v=>Number.isSafeInteger(v)&&v>=1&&v<=12)&&['editable','freeze','mixed'].every(k=>typeof p[k]==='boolean');}
export function validOccupancy(p){
 return p?.kind==='occupancy'&&Object.keys(p).every(k=>['kind','resource','units','roles','turnover','inclusive','deposit','maintenance'].includes(k))&&
  name(p.resource)&&labels(p.units,1,40)&&new Set(p.units).size===p.units.length&&labels(p.roles,3,3)&&['credit','separate'].includes(p.deposit)&&
  ['turnover','inclusive','maintenance'].every(k=>typeof p[k]==='boolean');
}

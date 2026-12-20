// Each row is a completed business event. A shipment and its receipt share
// a reference, so an upgrade never changes the meaning of a historical move.
export function validTransfer(p){
  const label=s=>typeof s==='string'&&s.length>0&&s.length<=36&&s.trim()===s&&!/[\r\n\0]/u.test(s);
  const names=(a,min,max)=>Array.isArray(a)&&a.length>=min&&a.length<=max&&a.every(label)&&new Set(a).size===a.length;
  return p?.kind==='transfer'&&Object.keys(p).every(k=>['kind','locations','keys','item','unit','inTransit'].includes(k))&&
    label(p.item)&&label(p.unit)&&names(p.keys,1,4)&&names(p.locations,2,4)&&(p.inTransit===undefined||typeof p.inTransit==='boolean');
}
export function inventory(plan,rows){
  const groups=new Map(),open=new Map(),locations=plan.locations;
  for(const row of rows){
    const keys=plan.keys.map((_,i)=>row['k'+(i+1)]),id=JSON.stringify(keys);
    if(!groups.has(id))groups.set(id,{id,keys,available:locations.map(()=>0),transit:0});
    const entry=groups.get(id),from=locations.indexOf(row.from),to=locations.indexOf(row.to);
    if(row.kind==='move'||row.kind==='ship')entry.available[from]-=row.units;
    if(row.kind==='stock'||row.kind==='move'||row.kind==='receive')entry.available[to]+=row.units;
    if(row.kind==='ship'){open.set(row.id,row);entry.transit+=row.units;}
    if(row.kind==='receive'){open.delete(row.ref);entry.transit-=row.units;}
  }
  return {balances:[...groups.values()],pending:[...open.values()]};
}

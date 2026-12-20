// Keep payments in hundredths. Round only the displayed rate, half-up.
function rate(amount,distance,digits){
  const scale=10n**BigInt(digits),den=BigInt(distance)*100n;
  const value=String((2n*BigInt(amount)*scale+den)/(2n*den)).padStart(digits+1,'0');
  return digits?value.slice(0,-digits)+'.'+value.slice(-digits):value;
}
export function measureUsage({plan,logs,services,rows},asset){
 const current=rows.find(r=>r.id===asset.id);
 const entries=logs.filter(r=>r.asset===asset.id).sort((a,b)=>a.reading-b.reading).map((r,i,list)=>{
  const distance=i?r.reading-list[i-1].reading:null;
  return {...r,distance,rate:distance?rate(r.amount,distance,plan.digits):null};
 });
 const work=services.filter(r=>r.asset===asset.id),base=work.at(-1)?.reading??current.base,latest=entries.at(-1)?.reading;
 return {entries,work,base,latest,remaining:latest===undefined?null:base+current.interval-latest,
  distance:latest===undefined?0:latest-entries[0].reading,amount:entries.reduce((sum,e)=>sum+e.amount,0)};
}


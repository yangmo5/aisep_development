// All amounts are integer minor units. Never round each share in isolation.
export function moneyUnits(value){
 const v=String(value).trim();if(!/^\d{1,9}(?:\.\d{1,2})?$/.test(v))return null;
 const [a,b='']=v.split('.');return Number(a)*100+Number(b.padEnd(2,'0'));
}
const label=v=>typeof v==='string'&&!!v.trim()&&v===v.trim()&&v.length<=40&&!/[\0\r\n]/u.test(v);
export function validSharing(p){return p?.kind==='sharing'&&Object.keys(p).every(k=>['kind','item','member','currency','remainder','maximum','proxy','void'].includes(k))&&
 [p.item,p.member,p.currency].every(label)&&['first','last'].includes(p.remainder)&&typeof p.proxy==='boolean'&&moneyUnits(p.maximum)>0&&[undefined,true,false].includes(p.void);}
export function shareProjection({plan,rows,members:people,parts},book){
 const members=people.filter(m=>m.book===book).map(m=>({...m,paid:0,share:0,net:0,used:false}));
 const byId=new Map(members.map(m=>[m.id,m])),groups=new Map();
 for(const part of parts)if(part.book===book){if(!groups.has(part.entry))groups.set(part.entry,new Set());groups.get(part.entry).add(part.member);}
 const entries=[];let original=0,total=0;
 for(const row of rows){
  if(row.book!==book)continue;
  const payer=byId.get(row.payer),ids=groups.get(row.id),selected=members.filter(m=>ids?.has(m.id));
  if(!selected.length||!payer||selected.length!==ids.size)throw Error('Incomplete entry');
  const n=selected.length,extra=row.amount%n,base=Math.floor(row.amount/n);
  payer.used=true;original+=row.amount;if(!row.voided){total+=row.amount;payer.paid+=row.amount;}
  const shares=selected.map((m,i)=>{const amount=base+Number(plan.remainder==='first'?i<extra:i>=n-extra);m.used=true;if(!row.voided)m.share+=amount;return {id:m.id,name:m.name,amount};});
  entries.push({...row,shares,paidBy:payer.name});
 }
 const debit=[],credit=[],transfers=[];
 for(const m of members){m.net=m.paid-m.share;if(m.net)(m.net>0?credit:debit).push({id:m.id,name:m.name,open:Math.abs(m.net)});}
 for(const side of [debit,credit])side.sort((a,b)=>b.open-a.open);
 let i=0,j=0;
 while(i<debit.length&&j<credit.length){
  const a=debit[i],b=credit[j],amount=Math.min(a.open,b.open);
  transfers.push({from:a.id,to:b.id,sender:a.name,receiver:b.name,amount});
  a.open-=amount;b.open-=amount;if(!a.open)i++;if(!b.open)j++;
 }
 return {members,entries,original,total,transfers};
}

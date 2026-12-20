// Declarative shared calendar. The aggregate is always a projection of the
// authorized order rows, so displaying a report never books another payment.
const label=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=48&&!/[\0\n\r]/u.test(s);
const closed=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
const between=(n,lo,hi)=>Number.isSafeInteger(n)&&n>=lo&&n<=hi;
const labels=(a,lo,hi)=>Array.isArray(a)&&a.every(label)&&new Set(a).size===a.length&&between(a.length,lo,hi);
export function cents(raw){
 const s=String(raw).trim();if(!/^\d{1,9}(?:\.\d{1,2})?$/.test(s))return null;
 const [a,b='']=s.split('.');return Number(a)*100+Number(b.padEnd(2,'0'));
}
export function validSchedule(p){
 if(!closed(p,['kind','owner','person','asset','detail','address','item','session','billing','stamp','margin'])||p.kind!=='schedule'||![p.owner,p.person,p.item,p.detail].every(label))return false;
 const {session:s,billing:b}=p;
 if(s)return b===undefined&&p.address===undefined&&p.margin===undefined&&[undefined,true,false].includes(p.stamp)&&
  closed(s,['member','min','max'])&&label(p.asset)&&labels([s.member,p.person,p.owner],3,3)&&between(s.min,1,99)&&between(s.max,s.min,99);
 if(!closed(b,['people','assets','minimum','maximum','worker','cashier','manager','prefix','digits','materials','charge','requireIssue','adjust','partial','deposit','cancel','dispatch'])||s!==undefined||p.stamp!==undefined)return false;
 if(![b.worker,b.cashier,b.manager,p.address].every(label)||!labels(b.people,1,8)||!labels(b.assets,0,24)||(b.assets.length?!label(p.asset):p.asset!==undefined))return false;
 if(!between(b.minimum,1,b.people.length)||!between(b.maximum??b.people.length,b.minimum,b.people.length)||!['now','later'].includes(b.dispatch))return false;
 if(typeof b.prefix!=='string'||b.prefix.length>12||/[\0\r\n]/u.test(b.prefix)||!between(b.digits,1,9))return false;
 if(!['charge','requireIssue','adjust','partial','deposit','cancel'].every(k=>typeof b[k]==='boolean')||![undefined,true,false].includes(p.margin))return false;
 if(!Array.isArray(b.materials)||!labels(b.materials.map(m=>m?.name),1,12))return false;
 if(!b.materials.every(m=>closed(m,['name','unit','price','stock'])&&label(m.unit)&&between(m.stock,0,1000000)&&cents(m.price)!==null&&cents(m.price)<=100000000))return false;
 if(b.dispatch==='now'&&6+Number(b.deposit)+Number(b.assets.length>0)+b.people.length+1>16)return false;
 return b.worker===p.owner||b.people.length<=6;
}
export function scheduleCode(b,order){return b.prefix+String(order.serial).padStart(b.digits,'0');}
export function scheduleRoles(p){
 const roles=[{id:'role.owner',name:p.owner}],b=p.billing;
 const role=(key,name)=>{const found=roles.find(r=>r.name===name);if(found)return found.id;const id='role.'+key;roles.push({id,name});return id;};
 if(p.session){role('host',p.person);role('member',p.session.member);return {roles};}
 const workers=b.worker===p.owner?[{roleId:'role.owner',suffix:''}]:b.people.map((name,i)=>({roleId:role('worker'+(i+1),b.worker+' · '+name),suffix:String(i+1)}));
 return {roles,workers,cashier:role('cashier',b.cashier),manager:role('manager',b.manager)};
}
export function calendarConflict(slots,slot,plan){
 for(const s of slots){if(s.day!==slot.day||s.begin>=slot.end||slot.begin>=s.end)continue;
  if(plan.session&&s.person===slot.person)return {resource:slot.person,slot:s};
  if(slot.asset&&s.asset===slot.asset)return {resource:slot.asset,slot:s};
  const who=plan.billing?.people.find((_,i)=>s['p'+(i+1)]&&slot['p'+(i+1)]);if(who)return {resource:who,slot:s};
 }
 return null;
}
export function statement({rows},day){
 let income=0,cost=0,count=0;
 for(const row of rows)if(row.day===day&&['due','settled'].includes(row.status)){
  income+=row.paid;cost+=row.items;count++;
 }
 return {income,cost,margin:income-cost,count};
}

// A shared scale for the visible day, in local minutes. Preserve creation order for ties.
export function scheduleDay(records,day){
 const days=[...new Set(records.map(r=>r.day))].sort((a,b)=>a-b);
 const rows=records.filter(r=>r.day===day).sort((a,b)=>a.begin-b.begin);
 if(!rows.length)return {days,rows,start:0,end:1440};
 const first=rows[0].begin,last=rows.reduce((n,r)=>Math.max(n,r.end),0);
 let start=Math.max(0,Math.floor(first/60)*60-60);
 const end=Math.min(1440,Math.max(Math.ceil(last/60)*60+60,start+360));
 start=Math.min(start,end-360);
 return {days,rows,start,end};
}

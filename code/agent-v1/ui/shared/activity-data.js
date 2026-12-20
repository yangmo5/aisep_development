// Local calendar arithmetic, including 23/25-hour days. Never bucket by UTC or by elapsed 24h.
export function dayKey(date=new Date()) {
  const pad=n=>String(n).padStart(2,'0');
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}`;
}
// The native integer column is in the smallest declared unit. Never round a
// supplied value, coerce a blank to zero, or add floating point display values.
export function amountUnits(value,precision=0) {
  if(!Number.isInteger(precision)||precision<0||precision>6||!['number','string'].includes(typeof value))return null;
  const parts=/^([+-]?)(\d+)(?:\.(\d+))?$/.exec(String(value).trim());
  if(!parts)return null;
  const [,sign,whole,fraction='']=parts;
  if(fraction.length>precision)return null;
  const units=Number(sign+whole+fraction.padEnd(precision,'0'));
  if(!Number.isSafeInteger(units))return null;
  // A number returned by the trial must round-trip at the declared precision.
  const number=units/10**precision;
  if(Number(number.toFixed(precision).replace('.',''))!==units)return null;
  return units===0?0:units;
}
const validDay=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const nextDay=(a,b)=>Date.parse(b)-Date.parse(a)===86400000; // ISO date-only keys, never local timestamps

// Build the sparse series from all authorized rows, including the predecessor
// outside a displayed window. Sort a copy so backfilling cannot reorder the log.
export function measureSeries(rows,measure={}) {
  const {aggregate='daily-sum',precision=0}=measure,scale=10**precision;
  const meter=aggregate==='meter-delta';
  const sorted=rows.filter(row=>validDay(row.date)).sort((a,b)=>a.date.localeCompare(b.date)||
    (meter?a.minute-b.minute:0)||a.rowId-b.rowId);
  const days=new Map(),previous=new Map();
  for(const row of sorted){
    const {date,device,minute}=row;
    if(!days.has(date))days.set(date,{date,points:[]});
    const day=days.get(date);
    const units=typeof row.amount==='number'?amountUnits(row.amount,precision):null;
    const point={...row,amount:units===null?null:row.amount};
    day.points.push(point);
    if(!meter)continue;
    const prior=previous.get(device);
    point.delta=null;
    if(units===null||units<0||!device||!Number.isInteger(minute)||minute<0||minute>=1440)point.status='unknown';
    else if(!prior)point.status='baseline';
    else if(prior.blocked)point.status='pending';
    else {
      point.from=prior.date;point.fromMinute=prior.minute;
      if(units<prior.units)point.status='rollback';
      else if(date===prior.date&&minute===prior.minute)point.status='pending';
      else {
        point.delta=(units-prior.units)/scale;
        point.status=minute===prior.minute&&nextDay(prior.date,date)?'daily':'interval';
      }
    }
    previous.set(device,{date,minute,units,blocked:['rollback','pending','unknown'].includes(point.status)});
  }
  return [...days.values()].map(({date,points})=>{
    let total=null,status;
    if(meter){
      status=points.length===1?points[0].status:'multiple';
      if(status==='daily')total=points[0].delta;
    }else if(points.some(p=>p.amount===null))status='unknown';
    else if(aggregate==='observations')status='observed';
    else {
      const sum=points.reduce((n,p)=>n+BigInt(amountUnits(p.amount,precision)),0n);
      if(Number.isSafeInteger(Number(sum))&&amountUnits(Number(sum)/scale,precision)===Number(sum)){
        total=Number(sum)/scale;status='sum';
      }else status='unknown';
    }
    return {date,points,total,status};
  });
}

export function dailyReport(rows,goal,days,now=new Date(),measure={},series=measureSeries(rows,measure)) {
  const byDay=new Map(series.map(d=>[d.date,d]));
  const additive=!measure.aggregate||measure.aggregate==='daily-sum';
  function day(date){
    const data=byDay.get(date)??{date,status:'missing',points:[],total:additive?0:null};
    return {...data,complete:goal&&data.total!==null?data.total>=goal:null};
  }
  const today=day(dayKey(now)),total=today.total,precision=measure.precision??0;
  const target=additive&&goal&&total!==null?amountUnits(goal,precision):null;
  const logged=amountUnits(total,precision);
  return {today,total,remaining:target?Math.max(0,target-logged)/10**precision:null,
    percent:target?Math.round(logged*1000/target)/10:null,
    days:Array.from({length:days},(_,i)=>day(dayKey(new Date(now.getFullYear(),now.getMonth(),now.getDate()+i-days+1,12))))};
}
// A tick is an observation of the clock, never a user command. Skip missed periods.
export function dueAt({enabled,minutes,startedAt},now,seen=0) {
  const start=Date.parse(startedAt),period=minutes*60000;
  if(!enabled||!Number.isFinite(start)||!(period>0)||now<start+period)return null;
  const due=start+Math.floor((now-start)/period)*period;
  return due>seen?due:null;
}

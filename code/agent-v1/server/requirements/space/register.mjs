import {rowExpression} from './worksheet.mjs';
// Presentation and summaries are pure projections of one authorized query.
const label=s=>typeof s==='string'&&s.trim()===s&&!!s&&s.length<=48&&!/[\r\n\0]/u.test(s);
const closed=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k));
const list=(v,min=1,max=12)=>Array.isArray(v)&&v.length>=min&&v.length<=max&&v.every(label)&&new Set(v).size===v.length;
// Civil days are signed integers. The day immediately before 0001-01-01
// is reserved solely for a blank optional date. 0 remains 1970-01-01.
export const missingRegisterDay=-719163;
const duties=['create','edit','move','comment','archive','remove'];
export function validRegister(p){
 if(p?.kind!=='register'||!closed(p,['kind','item','roles','fields','stages','layout','deadline','load','zero','unique','filterBy','totals','sort','label','search','hideDone','group','elapsed','latest','calculation','signals','bounds','share','history','log','progression',...duties])||
   !label(p.item)||!list(p.roles,1,8)||!list(p.stages,2,8)||!['list','board'].includes(p.layout)||!p.create?.length||!Array.isArray(p.move)||
   !duties.every(d=>p[d]===undefined||list(p[d],0,8)&&p[d].every(v=>p.roles.includes(v))))return false;
 if(!Array.isArray(p.fields)||!list(p.fields.map(f=>f?.label),1,12)||!list(p.fields.map(f=>f?.key),1,12))return false;
 const fields=new Map(p.fields.map(f=>[f.key,f]));
 for(const f of p.fields){
  if(!closed(f,['key','label','type','options','min','max','optional','limit','format','pastOnly','digits','flag'])||!/^[a-zA-Z][a-zA-Z0-9_]{0,23}$/.test(f.key)||
     ['id','stage','archived','event','at','constructor','prototype','toString','valueOf'].includes(f.key)||!['text','integer','date','choice','decimal'].includes(f.type))return false;
  if(f.type==='choice'?!list(f.options,1,24):f.options!==undefined)return false;
  if(f.optional!==undefined&&(typeof f.optional!=='boolean'||f.optional&&!['text','date'].includes(f.type)))return false;
  if(f.type==='date'&&f.optional&&(f===p.fields[0]||[p.deadline?.date,p.latest?.date,p.load?.date,p.group].includes(f.key)))return false;
  if(f.limit!==undefined&&(f.type!=='text'||!Number.isSafeInteger(f.limit)||f.limit<1||f.limit>4096))return false;
  if(f.format!==undefined&&(f.type!=='text'||f.format!=='code'))return false;
  if(f.flag!==undefined&&(f.type!=='text'||!f.optional||f.format||!label(f.flag)||f.flag.length>f.limit))return false;
  if(f.pastOnly!==undefined&&(f.type!=='date'||typeof f.pastOnly!=='boolean'))return false;
  if(f.type==='decimal'?![1,2,3].includes(f.digits):f.digits!==undefined)return false;
  if(![f.min,f.max].every(n=>n===undefined||f.type==='integer'&&Number.isSafeInteger(n)||f.type==='decimal'&&['string','number'].includes(typeof n)&&registerUnits(f,n)!==null)||Number(f.min)>Number(f.max))return false;
 }
 if(!validInsights(p,fields))return false;
 if(p.zero!==undefined&&fields.get(p.zero)?.type!=='integer')return false;
 if(p.unique!==undefined&&(!list(p.unique)||p.unique.some(k=>!fields.has(k)||fields.get(k).optional||k===p.zero)))return false;
 if(p.deadline!==undefined){
  const d=p.deadline;
  if(!closed(d,['date','days','duration','includeStart'])||fields.get(d.date)?.type!=='date'||!Number.isSafeInteger(d.days)||d.days<0)return false;
  if(d.duration!==undefined){const f=fields.get(d.duration);
   if(f?.type!=='integer'||!(f.min>=1&&f.max<=100000)||typeof d.includeStart!=='boolean'||p.zero===d.duration)return false;
  }else if(d.includeStart!==undefined)return false;
 }
 if(p.progression!==undefined&&!validProgression(p,p.progression))return false;
 if(p.hideDone!==undefined&&typeof p.hideDone!=='boolean')return false;
 if(p.search!==undefined&&(!list(p.search)||p.search.some(k=>!fields.has(k))))return false;
 if(p.group!==undefined&&(p.filterBy!==p.group||!fields.get(p.group)?.optional))return false;
 if(p.label!==undefined){
  const l=p.label;
  if(!closed(l,['fields','separator','quantity','suffix'])||!list(l.fields)||l.fields.some(k=>!fields.has(k))||typeof l.separator!=='string'||l.separator.length>8||/[\r\n\0]/.test(l.separator))return false;
  if(l.quantity!==undefined&&(!['decimal','integer'].includes(fields.get(l.quantity)?.type)||l.fields.indexOf(l.quantity)<=0))return false;
  if(l.suffix!==undefined&&(l.fields.includes(l.suffix)||!fields.get(l.suffix)?.flag))return false;
 }
 if(p.load!==undefined&&(!closed(p.load,['field','date','limit'])||!fields.has(p.load.field)||fields.get(p.load.date)?.type!=='date'||!Number.isSafeInteger(p.load.limit)||p.load.limit<1))return false;
 if(p.filterBy!==undefined&&p.filterBy!=='stage'&&!fields.has(p.filterBy))return false;
 if(p.totals!==undefined&&(typeof p.totals!=='boolean'))return false;
 if(p.sort!==undefined&&(!closed(p.sort,['field','order'])||!fields.has(p.sort.field)||!['asc','desc'].includes(p.sort.order)))return false;
 return true;
}
function validInsights(p,fields){
 const numeric=k=>['decimal','integer'].includes(fields.get(k)?.type);
 const date=k=>fields.get(k)?.type==='date';
 if(p.elapsed!==undefined){
  const e=p.elapsed;
  if(p.deadline||!closed(e,['date','days','comparison','label','action'])||!date(e.date)||!Number.isSafeInteger(e.days)||e.days<0||
    !['gt','gte'].includes(e.comparison)||!label(e.label)||e.action!==undefined&&(!label(e.action)||!p.edit?.length||p.unique?.includes(e.date)))return false;
 }
 if(p.latest!==undefined&&(!closed(p.latest,['by','date'])||!fields.has(p.latest.by)||fields.get(p.latest.by).optional||!date(p.latest.date)||p.latest.by===p.latest.date))return false;
 if(p.calculation!==undefined){
  const c=p.calculation;
  if(!label(c.label)||c.unit!==undefined&&!label(c.unit)||c.digits!==undefined&&(!Number.isInteger(c.digits)||c.digits<0||c.digits>6))return false;
  if(c.formula!==undefined){
   if(!closed(c,['formula','label','unit','digits']))return false;
   try{rowExpression(c.formula,p.fields,c.digits);}catch{return false;}
  }else if(!closed(c,['label','left','op','right','unit','digits'])||!numeric(c.left)||!numeric(c.right)||
   !['add','subtract','multiply','divide'].includes(c.op))return false;

 }
 if(p.signals!==undefined){
  if(!Array.isArray(p.signals)||!p.signals.length||p.signals.length>4)return false;
  for(const s of p.signals){
   if(!closed(s,['label','field','comparison','value','adjustable'])||!label(s.label)||!['gt','gte','lt','lte','eq'].includes(s.comparison))return false;
   if(s.adjustable!==undefined&&(typeof s.adjustable!=='boolean'||!Number.isSafeInteger(s.value)||s.value<0))return false;
   if(numeric(s.field)||s.field==='$result'&&p.calculation){if(!Number.isFinite(s.value))return false;}
   else if(s.comparison!=='eq'||!fields.get(s.field)?.options?.includes(s.value))return false;
  }
 }
 if(p.bounds!==undefined&&(!Array.isArray(p.bounds)||p.bounds.length>6||!p.bounds.every(b=>closed(b,['field','maxField'])&&
   b.field!==b.maxField&&numeric(b.field)&&numeric(b.maxField)&&fields.get(b.field).digits===fields.get(b.maxField).digits)))return false;
 if(p.share!==undefined){
  const r=p.share;
  if(!closed(r,['field','value','label','scope'])||r.scope!==undefined&&!['all','filtered'].includes(r.scope)||!label(r.label)||!(r.field==='stage'?p.stages:fields.get(r.field)?.options)?.includes(r.value))return false;
 }
 if(p.log!==undefined){
  const l=p.log;
  if(!closed(l,['action','item','roles','oncePerDay','performer'])||l.performer!==undefined&&!label(l.performer)||!label(l.action)||!label(l.item)||!list(l.roles,1,8)||
    !l.roles.every(name=>p.roles.includes(name))||typeof l.oncePerDay!=='boolean')return false;
 }
 if(p.history!==undefined&&(typeof p.history!=='boolean'||p.history&&(p.fields.length+(p.move.length?1:0)>8||[...fields.keys()].some(k=>['actor','record'].includes(k)))))return false;
 return true;
}
// A cue does not grant permission. A progression must describe the same
// ordered key, pair of counts and fixed thresholds as the display projection.
export const maxProgressCount=Math.floor(Number.MAX_SAFE_INTEGER/100);
function validProgression(p,g){
 if(!closed(g,['level','total','success','min','percent','excluded'])||p.unique?.length!==1||p.unique[0]!==g.level||
    p.stages.length!==2||!p.edit?.length||!p.move.length||p.remove?.length||p.zero||p.bounds?.length!==1||p.signals?.length!==2)return false;
 const field=k=>p.fields.find(f=>f.key===k),levels=field(g.level)?.options;
 const keys=[g.total,g.success,...(g.excluded===undefined?[]:[g.excluded])];
 return levels?.length>=2&&levels.length<=12&&new Set(keys).size===keys.length&&
  keys.every(k=>field(k)?.type==='integer'&&field(k).min===0&&(field(k).max===undefined||field(k).max>=g.min))&&
  p.bounds[0].field===g.success&&p.bounds[0].maxField===g.total&&
  p.calculation?.formula?.replace(/\s+/gu,'')===`${g.success}*100/${g.total}`&&
  Number.isSafeInteger(g.min)&&g.min>=1&&g.min<=maxProgressCount&&Number.isInteger(g.percent)&&g.percent>0&&g.percent<=100&&
  [[g.total,g.min],['$result',g.percent]].every(([key,target])=>p.signals.some(s=>!s.adjustable&&s.field===key&&s.comparison==='gte'&&s.value===target));
}
export function registerQualified(g,row){
 return row[g.total]>=g.min&&row[g.success]*100>=g.percent*row[g.total];
}
export function registerLevelAvailable(p,rows,level){
 const g=p.progression,levels=p.fields.find(f=>f.key===g.level).options,i=levels.indexOf(level);
 return i===0||i>0&&rows.some(r=>r[g.level]===levels[i-1]&&r.stage===p.stages.at(-1)&&registerQualified(g,r));
}
export function registerProgressConflict(p,rows){
 const g=p.progression;
 // Pending legacy records can be read while locked. Completed records must
 // already form a valid prefix. We never silently demote or delete a record.
 return rows.some(r=>r.stage===p.stages.at(-1)&&(!registerLevelAvailable(p,rows,r[g.level])||!registerQualified(g,r))||
   [g.total,g.success,g.excluded].filter(Boolean).some(k=>r[k]>maxProgressCount));
}
export function calculationFormula(c){
 return c.formula??`${c.left} ${{add:'+',subtract:'-',multiply:'*',divide:'/'}[c.op]} ${c.right}`;
}
export function showCalculation(p,format){
 const formula=calculationFormula(p.calculation),keys=new Set(p.fields.map(f=>f.key));
 return formula.replace(/[A-Za-z][A-Za-z0-9_]*|[*/]/g,t=>t==='*'?'×':t==='/'?'÷':keys.has(t)?format(t):t);
}
export function computedRegisterValue(p,row){
 const c=p.calculation;if(!c)return null;
 try{return rowExpression(calculationFormula(c),p.fields,c.digits).evaluate(row);}catch{return null;}
}
export function registerIndicators(p,row,limits={}){
 const computed=computedRegisterValue(p,row),signals=[];
 for(const [index,s] of (p.signals??[]).entries()){
  const f=p.fields.find(f=>f.key===s.field);
  const v=s.field==='$result'&&p.progression?(row[p.progression.total]?100*row[p.progression.success]/row[p.progression.total]:null):s.field==='$result'?computed:f?.type==='decimal'?row[s.field]/10**f.digits:row[s.field];
  const target=s.adjustable?limits[index]??s.value:s.value;
  if(v!=null&&({gt:v>target,gte:v>=target,lt:v<target,lte:v<=target,eq:v===target})[s.comparison])signals.push(s.label);
 }
 return {computed,signals};
}
// Decimals are persisted as integer minor units. Calendar arithmetic operates
// on whole civil days, so a clock change never shifts an expiry boundary.
export function registerUnits(f,value){
 const s=String(value).trim();if(!/^-?\d+(?:\.\d+)?$/.test(s)||(s.split('.')[1]?.length??0)>f.digits)return null;
 const scale=10**f.digits,n=Math.round(Number(s)*scale);
 return Number.isSafeInteger(n)&&n/scale===Number(s)?n:null;
}
export function registerText(field,value){
 if(field.type==='date')return value===missingRegisterDay?'':new Date(value*86400000).toISOString().slice(0,10);
 return field.type==='decimal'?String(value/10**field.digits):String(value??'');
}
export function registerLabel(p,row){
 const l=p.label;if(!l)return '';
 const parts=[];
 for(const key of l.fields){const v=registerText(p.fields.find(f=>f.key===key),row[key]);if(!v)continue;
  if(key===l.quantity&&parts.length)parts[parts.length-1]+='×'+v;else parts.push(v);
 }
 if(l.suffix&&row[l.suffix])parts.push(row[l.suffix]);return parts.join(l.separator);
}
export function registerFieldIssue(f,v,day){
 if(f.format==='code'&&(v||!f.optional)&&!/^[A-Za-z0-9-]+$/.test(v))return 'code';
 if(f.limit!==undefined&&Array.from(String(v)).length>f.limit)return 'limit';
 if(f.flag&&v!==''&&v!==f.flag)return 'flag';
 if(f.pastOnly&&v>day)return 'future';
 return null;
}
export const registerRole=i=>'role.r'+(i+1);

// A civil day is local, while history uses elapsed UTC minutes. Studio and the
// installed service both fill these fields on receipt of a command.
export function registerOperationInput(op,input,history,now=new Date(),newId=()=>crypto.randomUUID()){
 const result={...input};
 if(op==='touch')result['touch.day']=Math.floor((+now-now.getTimezoneOffset()*60000)/86400000);
 const record=op==='log'||(history&&['create','edit','touch','stage','attempt'].includes(op));
 if(record)result[op+'.event']=newId();
 if(record||op==='comment')result[op+'.at']=Math.floor(+now/60000);
 return result;
}
// One exact filter on authorized plain fields. A full-text search across
// fields cannot tell a classification from an identical name. Do not turn
// optional free-form notes, dates, amounts or internal keys into facets.
export function registerFacets(plan,rows){
 if(plan.filterBy||!(plan.elapsed||plan.share||plan.latest))return [];
 return plan.fields.flatMap(({key,label,type,optional})=>{
  if(optional||!['text','choice'].includes(type)||plan.share?.field===key)return [];
  const values=[...new Set(rows.filter(r=>!r.archived).map(r=>r[key]).filter(Boolean))];
  return values.length&&values.every(s=>s.length<=64)?[{key,label,values}]:[];
 });
}
export function projectRegister({plan:p,rows,limits,events=[]},{day,scope='',filterField,status='',archives=false,search='',other='—'}={}){
 const facet=filterField&&!p.filterBy&&registerFacets(p,rows).find(f=>f.key===filterField);
 const field=p.filterBy||facet?.key,filterFieldInfo=field&&p.fields?.find(f=>f.key===field);
 if(!field)scope='';
 const latestByKey=new Map(),byRecord=new Map();
 if(p.log)for(const event of events){
  if(!byRecord.has(event.record))byRecord.set(event.record,[]);
  byRecord.get(event.record).push(event);
 }
 for(const entries of byRecord.values())entries.reverse().sort((a,b)=>b.day-a.day||b.at-a.at);
 // Both scopes start at the authorized query. Display filters can only narrow that result.
 const whole=p.share?.scope==='all'?rows:null;
 const buckets=new Map(),work=new Map(),items=[];
 let soon=0,late=0,done=0,active=0,visible=0;const needle=search.trim().toLowerCase();
 for(const row of rows){
  const closed=row.stage===p.stages.at(-1),d=p.deadline;
  if(!archives&&(row.archived||p.hideDone&&closed))continue;
  if(needle&&p.search&&!p.search.some(k=>registerText(p.fields.find(f=>f.key===k),row[k]).toLowerCase().includes(needle)))continue;
  const expires=d?row[d.date]+(d.duration?row[d.duration]-(d.includeStart?1:0):0):null;
  const days=d?expires-day:null;
  const state=closed?'done':p.deadline?(days<0?'late':days<=p.deadline.days?'soon':'open'):'open';
  // Empty groups have no business value. A translated placeholder is never a filter key.
  const raw=field?String(row[field]??''):'';
  const value=p.group?JSON.stringify(raw):raw;
  const label=p.group?(!raw?other:raw===other?`“${raw}”`:raw):filterFieldInfo?registerText(filterFieldInfo,row[field])||'—':raw;
  if(field){
   if(!buckets.has(value))buckets.set(value,{value,label,count:0,soon:0,open:0});
   const bucket=buckets.get(value);bucket.count++;if(state==='soon')bucket.soon++;if(!closed&&!row.archived)bucket.open++;
  }
  if(scope&&scope!==value)continue;
  visible++;if(!closed&&!row.archived)active++;
  if(closed)done++;else if(state==='soon')soon++;else if(state==='late')late++;
  if(p.load&&!closed&&!row.archived){
   const group=row[p.load.field],date=row[p.load.date],k=JSON.stringify([group,date]);
   if(!work.has(k))work.set(k,{group,date,count:0});work.get(k).count++;
  }
  if(!status||status===state){
   const item={row,days,state,expires};
   if(p.log)item.events=byRecord.get(row.id)??[];
   if(p.elapsed){
    item.elapsed=row[p.elapsed.date]===missingRegisterDay?null:day-row[p.elapsed.date];
    item.stale=item.elapsed!==null&&(p.elapsed.comparison==='gt'?item.elapsed>p.elapsed.days:item.elapsed>=p.elapsed.days);
   }
   if(p.calculation||p.signals)Object.assign(item,registerIndicators(p,row,limits));
   if(p.latest){
    // Resolve equal dates in query insertion order, before any display sort.
    const {by,date}=p.latest,previous=latestByKey.get(row[by]);
    if(!previous||row[date]>=previous.row[date])latestByKey.set(row[by],item);
   }
   items.push(item);
  }
 }
 if(p.deadline?.duration&&!p.sort)items.sort((a,b)=>a.expires-b.expires);
 else if(p.sort||p.deadline){const key=p.sort?.field??p.deadline.date,sign=p.sort?.order==='desc'?-1:1;
  const date=p.fields.find(f=>f.key===key&&f.type==='date'&&f.optional);
  items.sort(({row:a},{row:b})=>(date&&Number(a[key]===missingRegisterDay)-Number(b[key]===missingRegisterDay))||sign*(typeof a[key]==='number'?a[key]-b[key]:String(a[key]).localeCompare(String(b[key]))));}
 const metrics={};
 if(p.elapsed){
  if(!p.sort)items.sort((a,b)=>Number(a.elapsed===null)-Number(b.elapsed===null)||b.elapsed-a.elapsed);
  metrics.undated=items.filter(r=>r.elapsed===null).length;
  metrics.stale=items.filter(r=>r.stale).length;
 }
 if(p.share){
  const population=whole??items.map(item=>item.row);
  const total=population.length,count=population.filter(row=>row[p.share.field]===p.share.value).length;
  metrics.share={count,total,percent:total?Number((100*count/total).toFixed(2)):null};
  const options=p.share.field==='stage'?p.stages:p.fields.find(f=>f.key===p.share.field).options;
  metrics.breakdown=options.map(value=>({value,count:population.filter(row=>row[p.share.field]===value).length}));
 }
 if(p.latest)metrics.latest=[...latestByKey.values()];
 const loads=[...work.values()];return {...metrics,rows:items,soon,late,done,active,visible,loads,warnings:loads.filter(g=>g.count>=p.load.limit),groups:[...buckets.values()]};
}

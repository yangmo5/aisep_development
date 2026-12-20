// Read only human requirements and adopted feedback. Keep source locations, not
// copies of business records. A missing or ambiguous statement has no oracle.
import {computedRegisterValue,projectRegister,registerIndicators,showCalculation} from './register.mjs';
const signs={gt:'>',gte:'≥',lt:'<',lte:'≤',eq:'='};
const binary={multiply:'×',divide:'÷',add:'+',subtract:'−'};
const human=s=>['user_stated','feedback'].includes(s.kind)&&typeof s.text==='string';
const unique=values=>new Set(values).size===1?values[0]:undefined;
const clean=s=>s.normalize('NFKC').trim().toLowerCase();
const name=f=>clean(f.label).replace(/\s*\([^()]*\)$/u,'');
const quote=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const ignored=s=>/(?:按原需求修正|restore .+ to the requested rule|不需要|取消|不要|无需|不按|不是|例如|比如|\b(?:ignore|without|example|instead of|do not)\b)/iu.test(s);
const label=(p,key)=>key==='stage'?'状态':key==='$result'?p.calculation?.label:p.fields.find(f=>f.key===key)?.label??key;
function clauses(source){
 return [...source.text.matchAll(/[^。！？；;,，\n]+/gu)].filter(m=>!ignored(m[0])).map(m=>({sourceId:source.id,start:m.index,end:m.index+m[0].length,line:clean(m[0])}));
}
function stated(sources,extract){
 for(const source of sources.filter(human).reverse()){
  const choices=clauses(source).flatMap(span=>{
   const value=extract(span.line,source);return value===undefined?[]:[{span,value}];
  });
  if(choices.length)return unique(choices.map(c=>JSON.stringify(c.value)))?choices[0]:null;
 }
}
export function shareScope(line){
 if(/(?:查看|浏览|访问|权限|有权|\b(?:access|view|read|browse)\b)/iu.test(line)&&!/(?:分母|按|占比|比例|denominator|percentage|share)/iu.test(line))return;

 const all=/(?:全部|所有|全体|全量)(?:已?登记|已?注册|记录|数据|成员|对象|样本|人数|户数|条目|条数)|(?:分母|比例|占比).{0,12}(?:全部|全体|全量)|不随筛选|\b(?:all (?:registered|records|entries|members|rows)|regardless of (?:the )?filter|unfiltered (?:rows|records|total))\b/iu.test(line);
 const filtered=/(?:按|用|仅|只|基于|随|当前|改为|改成)(?:当前)?筛选(?:后|结果|范围|的)|(?:分母|占比|比例).{0,12}筛选后|\b(?:filtered (?:rows|records|results|entries|selection)|current filter)\b/iu.test(line);
 return all===filtered?undefined:all?'all':'filtered';
}
export function effectiveRegister(plan,sources){
 if(plan?.kind!=='register'||!plan.share||plan.share.scope!==undefined)return plan;
 const scope=stated(sources,shareScope)?.value;
 return scope?{...plan,share:{...plan.share,scope}}:plan;
}
const comparisons=[['gte','大于等于|大于或等于|不少于|不低于|至少|达到|满|at least|greater than or equal to|>=|≥'],['lte','小于等于|小于或等于|不超过|至多|at most|less than or equal to|<=|≤'],['gt','超过|大于|高于|more than|greater than|over|>'],['lt','少于|小于|低于|less than|under|<'],['eq','等于|equals?|=']];
function comparison(line,days){
 for(const [op,token] of comparisons){
  const m=new RegExp(`(?:${token})\\s*(-?\\d+(?:\\.\\d+)?)(?!\\d|\\.\\d)\\s*(天|日|days?\\b)?`,'iu').exec(line);
  if(m&&Boolean(m[2])===days)return {op,n:Number(m[1]),before:line.slice(0,m.index)};
 }
}
function fieldAtEnd(fields,text){
 const hits=fields.filter(f=>text.trim().endsWith(name(f)));
 if(hits.length)return unique(hits.map(f=>f.key));
 const candidates=fields.filter(f=>name(f).length>=2&&text.trim().endsWith(name(f).slice(-2)));
 return unique(candidates.map(f=>f.key));
}
function explicitArithmetic(p,line){
 const fields=p.fields.filter(f=>['integer','decimal'].includes(f.type));
 const keys=new Map(fields.map(f=>[name(f),f.key]));
 if(!fields.length||keys.size!==fields.length)return;
 // Bind operands by the field names in the request, never by the proposed operator.
 let marked=line.replace(new RegExp([...keys.keys()].sort((a,b)=>b.length-a.length).map(quote).join('|'),'gu'),m=>'@'+keys.get(m)+'@');
 marked=marked.replace(/乘以?|×|\btimes\b|\bmultiplied by\b/gu,'*').replace(/除以|÷|\bdivided by\b/gu,'/').replace(/加上?|\bplus\b/gu,'+').replace(/减去?|−|\bminus\b/gu,'-').replace(/\s+/gu,'');
 const m=/@([A-Za-z][\w]*)@([+*/-])@([A-Za-z][\w]*)@/u.exec(marked);
 if(!m||/[+*/-]$/u.test(marked.slice(0,m.index))||/^[+*/-]/u.test(marked.slice(m.index+m[0].length)))return;
 return {left:m[1],right:m[3],op:{'*':'multiply','/':'divide','+':'add','-':'subtract'}[m[2]]};
}
// Unit conversion is independent of the expression in the worksheet. Only
// infer a rectangular volume from three named dimensions and explicit units.
const lengths=[[/毫米|\bmm\b|millimet(?:er|re)s?/iu,1000],[/厘米|公分|\bcm\b|centimet(?:er|re)s?/iu,100],[/(?<![厘毫立方])米|\bm\b|\bmet(?:er|re)s?/iu,1]];
const volumes=[[/毫升|\b(?:ml|millilit(?:er|re)s?)\b/iu,'mL',1000000],[/(?<!毫)升(?:数|$|[\s。；，,])|\b(?:l|lit(?:er|re)s?)\b/iu,'L',1000],[/立方米|\bm3\b|cubic met(?:er|re)s?/iu,'m³',1]];
const volumeUnit=text=>unique(volumes.filter(([re])=>re.test(clean(text??''))).map(([,unit])=>unit));
function volume(p,source){
 const text=clean(source.text),unit=volumeUnit(text);
 if(!unit||ignored(text)||/(?:圆柱|圆锥|球体|折扣|系数|损耗|cylinder|sphere|waste|coefficient)/iu.test(text))return;
 const fields=p.fields.filter(f=>['integer','decimal'].includes(f.type));
 const dimensions=[/长(?:度)?$|\blength$/u,/宽(?:度)?$|\bwidth$/u,/厚(?:度)?$|高(?:度)?$|深(?:度)?$|\b(?:height|depth|thickness)$/u];
 if(fields.length!==3||!dimensions.every(re=>fields.some(f=>re.test(name(f)))))return;
 if(!/(?:长[度、和与乘*×\s]*宽|length.{0,20}width)/u.test(text)||!/(?:厚|高|深|height|depth|thickness)/iu.test(text))return;
 const scale=unique(lengths.filter(([re])=>re.test(text)).map(([,n])=>n));
 if(!scale||!fields.every(f=>lengths.some(([re,n])=>n===scale&&re.test(f.label))))return;
 const divisor=scale**3/volumes.find(([,u])=>u===unit)[2];
 const explicit=/(?:除以|\/|÷|divided by)\s*(\d+(?:\.\d+)?)/u.exec(text);
 if(explicit&&Number(explicit[1])!==divisor)return;
 return {keys:fields.map(f=>f.key),divisor,unit};
}
function durationBasis(sources){
 let current;
 for(const source of sources.filter(human)){
  const next=stated([source],line=>{
   const c=comparison(line,true);
   if(c&&['gt','gte'].includes(c.op))return {op:c.op,n:c.n};
   if(source.kind==='feedback'&&current){
    const match=/(?:提醒|提示|reminder|warning).{0,22}(?:改成|调成|改为|设为|换成|调整为| to )\s*(\d+)\s*(?:天|days?)/iu.exec(line);
    if(match)return {op:current.value.op,n:Number(match[1])};
   }
  });
  if(next!==undefined)current=next;
 }
 return current;
}
function formulaSamples(p,expected){
 const rows=[],c=p.calculation;
 for(const seed of [2,7,13]){
  const row={},values={};
  for(const [i,f] of p.fields.filter(f=>['integer','decimal'].includes(f.type)).entries()){
   const n=Math.min(f.max??Infinity,Math.max(f.min??-Infinity,seed+i*3));values[f.key]=n;row[f.key]=Math.round(n*10**(f.digits??0));
  }
  const a=values[expected.left],b=values[expected.right];
  const wanted=expected.keys?expected.keys.reduce((n,key)=>n*values[key],1)/expected.divisor:
    ({add:a+b,subtract:a-b,multiply:a*b,divide:a/b})[expected.op];
  if(!Number.isFinite(wanted))continue;
  const actual=computedRegisterValue(p,row),scale=10**(c.digits??6);
  rows.push({expected:Math.round(wanted*scale)/scale,actual,match:Number.isFinite(actual)&&Math.abs(actual-wanted)<=0.5/scale+Math.abs(wanted)*Number.EPSILON*2});
 }
 return rows;
}
const matches=(op,a,b)=>({gt:a>b,gte:a>=b,lt:a<b,lte:a<=b,eq:a===b})[op];
export function registerBusinessChecks(plan,sources,{includeBasis=false}={}){
 if(plan?.kind!=='register')return [];
 const p=effectiveRegister(plan,sources),checks=[];
 function add(path,label,source,expected,actual,ok=expected===actual,example){
  const {sourceId,start,end}=source?.span??{};
  checks.push({path,label,status:!source?'unverified':ok?'matched':'conflict',actual,
    ...(source?{sourceId,start,end,expected,...(includeBasis?{basis:source.value}:{}),...(example?{example}: {})}:{})});
 }
 if(p.share){
  const {field,value,label:title,scope='filtered'}=p.share;
  const options=field==='stage'?p.stages:p.fields.find(f=>f.key===field).options;
  const choice=stated(sources,line=>unique(options.filter(opt=>{
   const word=quote(clean(opt));
   return new RegExp(`(?:${word}[」”"']?(?:的)?(?:比例|率|占比|百分比|(?:[\\p{Script=Han}]{0,4}数)\\s*(?:除以|÷|/))|(?:比例|占比|分子)(?:改为|改成|只算|为|用|是)[「“"']?${word}|(?:share|percent(?:age)?|proportion) of (?:the )?["']?${word}\\b)`, 'iu').test(line);
  })));
  add('share.value',title,choice,choice?.value,value);
  const basis=stated(sources,shareScope);
  const selected=basis?.value==='all'?2:1;
  const sample=[value,options.find(v=>v!==value)].map((v,i)=>({id:'sample.'+i,stage:p.stages[0],[field]:v}));
  const probe=projectRegister({plan:{...p,filterBy:field,hideDone:false},rows:sample},{day:20000,scope:value,archives:true}).share;
  add('share.scope',title,basis,basis?.value,scope,scope===basis?.value&&probe.total===selected&&probe.count===1);
 }
 if(p.elapsed){
  const e=p.elapsed,source=durationBasis(sources);
  const v=source?.value,edge=v&&[v.n-1,v.n,v.n+1].every(delta=>{
   const rows=[{stage:p.stages[0],[e.date]:20000}];
   return projectRegister({plan:p,rows},{day:20000+delta,archives:true}).rows[0]?.stale===matches(v.op,delta,v.n);
  });
  add(e.days===v?.n?'elapsed.comparison':'elapsed.days',e.label,source,v&&`${signs[v.op]} ${v.n}`,`${signs[e.comparison]} ${e.days}`,edge&&e.days===v.n&&e.comparison===v.op);
 }
 if(p.calculation){
  const c=p.calculation;
  let basis=stated(sources,line=>explicitArithmetic(p,line));
  if(!basis)for(const src of sources.filter(human).reverse()){
   const value=volume(p,src);if(value){basis={value,span:{sourceId:src.id,start:0,end:src.text.length}};break;}
  }
  const v=basis?.value,display=k=>label(p,k),actual=showCalculation(p,display);
  const expected=v&&(v.keys?v.keys.map(display).join(' × ')+(v.divisor===1?'':` ÷ ${v.divisor}`):`${display(v.left)} ${binary[v.op]} ${display(v.right)}`);
  const samples=v?formulaSamples(p,v):[],bad=samples.find(s=>!s.match);
  const wrongUnit=v?.unit&&volumeUnit(c.unit)!==v.unit;
  const path=wrongUnit?'calculation.unit':c.op?'calculation.op':'calculation.formula';
  add(path,c.label,samples.length?basis:null,wrongUnit?v.unit:expected,wrongUnit?c.unit??'—':actual,!wrongUnit&&!bad&&(!c.op||v?.op===c.op),bad??samples[0]);
 }
 for(const [i,s] of (p.signals??[]).entries()){
  const source=stated(sources,line=>{
   const cmp=comparison(line,false);if(!cmp)return;
   const fields=[...p.fields.filter(f=>['integer','decimal'].includes(f.type)),...(p.calculation?[{key:'$result',label:p.calculation.label}]:[])];
   const key=fieldAtEnd(fields,cmp.before.trim().replace(/\s+(?:are|is)$/iu,''));if(!key||p.signals.length>1&&key!==s.field)return;
   return {key,op:cmp.op,n:cmp.n};
  });
  const v=source?.value,f=p.fields.find(f=>f.key===s.field),step=1/10**(f?.digits??0);
  const edge=!v||!f||[v.n-step,v.n,v.n+step].every(n=>{
   const actual=registerIndicators({...p,signals:[s]},{[s.field]:Math.round(n/step)}).signals;
   return actual.includes(s.label)===matches(v.op,n,v.n);
  });
  const prop=!v||s.comparison!==v.op?'comparison':s.field!==v.key?'field':'value';
  add(`signals.${i}.${prop}`,s.label,source,v&&`${label(p,v.key)} ${signs[v.op]} ${v.n}`,`${label(p,s.field)} ${signs[s.comparison]} ${s.value}`,
    edge&&v?.key===s.field&&v.op===s.comparison&&v.n===s.value);
 }
 return checks;
}

// This action carries only a label. Always reconstruct a unique, supported
// correction from the pinned human source, including when adopting a preview.
export function restoreRegisterRule(plan,sources,text){
 if(plan?.kind!=='register')return;
 const match=/^(?:按原需求修正「([^」]+)」|restore “([^”]+)” to the requested rule)[。.]?$/iu.exec(text.trim());
 if(!match)return;
 const title=match[1]??match[2];
 const conflicts=registerBusinessChecks(plan,sources,{includeBasis:true}).filter(c=>c.status==='conflict'&&c.label===title);
 if(conflicts.length!==1)return;
 const {path,actual,expected,basis:v}=conflicts[0],next=structuredClone(plan);
 if(path==='share.value')next.share.value=v;
 else if(path==='share.scope')next.share.scope=v;
 else if(path.startsWith('elapsed.'))Object.assign(next.elapsed,{comparison:v.op,days:v.n});
 else if(path.startsWith('signals.')){
  const signal=next.signals[Number(path.split('.')[1])];
  if(v.key!==signal.field||signal.value!==v.n&&signal.adjustable)return;
  Object.assign(signal,{comparison:v.op,value:v.n});
 }else if(path.startsWith('calculation.')){
  // Division by a user field requires a change to the write guards as well.
  if(path==='calculation.unit'||v.op==='divide'||next.calculation.op==='divide')return;
  const {label,unit,digits}=next.calculation;
  const expression=v.keys?{formula:v.keys.join(' * ')+(v.divisor===1?'':' / '+v.divisor)}:v;
  next.calculation={label,...(unit?{unit}:{}),...(digits!==undefined?{digits}:{}),...expression};
 }else return;
 if(!registerBusinessChecks(next,sources).some(c=>c.label===title&&c.status==='matched'&&c.path.split('.')[0]===path.split('.')[0]))return;
 return {next,rule:{restore:{label:title,path,before:actual,after:expected}}};
}

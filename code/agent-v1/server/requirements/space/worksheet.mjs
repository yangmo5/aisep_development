// Exact rationals. Intermediate values stay unrounded across named formulas.
// Formulas are a small arithmetic grammar, never JavaScript or HTML.
const requireValid=(ok,msg='Invalid worksheet')=>{if(!ok)throw Error(msg);};
const abs=x=>x<0n?-x:x;
function ratio(n,d=1n){
  requireValid(d!==0n,'ZERO_DIVISOR');if(d<0n){d=-d;n=-n;}
  let a=abs(n),b=d;while(b)[a,b]=[b,a%b];n/=a;d/=a;
  requireValid(abs(n)<2n**512n&&d<2n**512n,'OUT_OF_RANGE');return {n,d};
}
function decimal(raw){
  const s=String(raw).trim();requireValid(/^-?\d{1,16}(?:\.\d{1,9})?$/.test(s));
  return ratio(BigInt(s.replace('.','')),10n**BigInt(s.split('.')[1]?.length??0));
}
const sum=(a,b)=>ratio(a.n*b.d+b.n*a.d,a.d*b.d),diff=(a,b)=>ratio(a.n*b.d-b.n*a.d,a.d*b.d),mul=(a,b)=>ratio(a.n*b.n,a.d*b.d),div=(a,b)=>ratio(a.n*b.d,a.d*b.n);
const zero=ratio(0n),ceil=a=>ratio(a.n/a.d+(a.n%a.d>0n?1n:0n)),floor=a=>ratio(a.n/a.d-(a.n%a.d<0n?1n:0n));
const round=a=>ratio((a.n<0n?-1n:1n)*((abs(a.n)*2n+a.d)/(2n*a.d)));
const binary={'+':sum,'-':diff,'*':mul,'/':div,min:(a,b)=>diff(a,b).n<0n?a:b,max:(a,b)=>diff(a,b).n>0n?a:b};
const unary={floor,ceil,round,abs:a=>ratio(abs(a.n),a.d)};
const ops={'<':n=>n<0n,'<=':n=>n<=0n,'>':n=>n>0n,'>=':n=>n>=0n,'==':n=>n===0n,'!=':n=>n!==0n};
export function inputUnits(raw){
  if(!['string','number'].includes(typeof raw)||!/^[-+]?\d+(\.\d{1,3})?$/.test(String(raw).trim()))return null;
  const n=Number(raw),value=Math.round(1000*n);return Number.isSafeInteger(value)&&value/1000===n?value:null;
}
export function renderNumber(v,digits=2){
  const n=round(mul(v,ratio(10n**BigInt(digits)))).n,s=abs(n).toString().padStart(digits+1,'0');
  return (n<0n?'-':'')+(digits?s.slice(0,-digits)+'.'+s.slice(-digits):s);
}
function parse(text,keys,check=false){
  requireValid(typeof text==='string'&&text.length<=350);
  const tokens=text.match(/[A-Za-z][A-Za-z0-9_]*|\d+(?:\.\d+)?|<=|>=|==|!=|[^\s]/g)??[];
  requireValid(tokens.length>0&&tokens.length<=128);let i=0;
  const expression=(level=0)=>{
    let left;const t=tokens[i++];
    if(t==='('){left=expression();requireValid(tokens[i++]===')');}
    else if(t==='-'){const v=expression(3);left=ctx=>diff(zero,v(ctx));}
    else if(t==='if'&&tokens[i]==='('){
      i++;const lhs=expression(),op=tokens[i++];requireValid(Object.hasOwn(ops,op));
      const rhs=expression();requireValid(tokens[i++]===',');
      const yes=expression();requireValid(tokens[i++]===',');
      const no=expression();requireValid(tokens[i++]===')');
      // Parse both branches, but an inactive branch cannot fail a valid row.
      left=(ctx,trace)=>(ops[op](diff(lhs(ctx),rhs(ctx)).n)?yes:no)(ctx,trace);
    }
    else if(tokens[i]==='('&&['ceil','floor','round','abs','min','max'].includes(t)){
      i++;const a=expression();
      if(t==='round'&&tokens[i]===','){
        i++;requireValid(/^[0-6]$/.test(tokens[i]));const factor=ratio(10n**BigInt(tokens[i++]));
        left=(ctx,trace)=>div(round(mul(a(ctx,trace),factor)),factor);
      }else if(t==='round')left=(ctx,trace)=>round(a(ctx,trace));
      else if(Object.hasOwn(unary,t))left=ctx=>unary[t](a(ctx));
      else{
        requireValid(tokens[i++]===',');const b=expression();
        // A limit survives nested clamping and rounding, but not a later
        // arithmetic operation. Evaluate the variable exactly once.
        if((a.literal===undefined)!==(b.literal===undefined)){
          const [fixed,variable]=a.literal===undefined?[b,a]:[a,b];
          left=(ctx,trace)=>{
            const value=variable(ctx,trace),bound=fixed(ctx),d=diff(value,bound).n;
            if(t==='max'?d>=0n:d<=0n)return value;
            if(trace)trace.limit={type:t==='max'?'min':'max',value:fixed.literal};
            return bound;
          };
        }else left=ctx=>binary[t](a(ctx),b(ctx));
      }
      requireValid(tokens[i++]===')');
    }else if(keys.has(t))left=ctx=>ctx.get(t);
    else{const val=decimal(t);left=()=>val;left.literal=t;}
    for(;;){
      const op=tokens[i],next=['+','-'].includes(op)?1:['*','/'].includes(op)?2:0;if(next<=level)break;
      i++;const a=left,b=expression(next);left=ctx=>binary[op](a(ctx),b(ctx));
    }
    return left;
  };
  const left=expression();
  if(check){const op=tokens[i++];requireValid(Object.hasOwn(ops,op));const right=expression();requireValid(i===tokens.length);return ctx=>ops[op](diff(left(ctx),right(ctx)).n);}
  requireValid(i===tokens.length);return left;
}
const closed=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>ks.includes(k));
const label=v=>typeof v==='string'&&v.length<=64&&v.trim()!==''&&!/[\0\n\r]/.test(v);
const inputKeys=plan=>new Set(plan.inputs.map(f=>f.key));
// A scheduled change can replace one unambiguous unit price in an existing
// product. It cannot substitute a duration, a fixed fee or executable text.
function rateEdit(formula,{was,now,factor}){
  const tokens=[...formula.matchAll(/[A-Za-z][A-Za-z0-9_]*|\d+(?:\.\d+)?|[^\s]/g)];
  const at=i=>tokens[i]?.[0];
  const hits=tokens.filter(([t],i)=>t===was&&(
    at(i-2)===factor&&at(i-1)==='*'||at(i+2)===factor&&at(i+1)==='*'&&at(i-1)!=='/'));
  requireValid(hits.length===1);
  const [{index}]=hits;
  return formula.slice(0,index)+now+formula.slice(index+was.length);
}
function compile(plan){
  requireValid(closed(plan,['kind','inputs','outputs','checks','roundUp','sum','deduct','compare','scale','notes','journal','increment','band','copy','sort','clipboard','rateSchedule','formulaHistory','pendingFlag','display'])&&plan.kind==='worksheet');
  const {inputs,outputs,checks=[],roundUp,sum:aggregate,deduct}=plan;
  requireValid(Array.isArray(inputs)&&inputs.length&&inputs.length<=14&&Array.isArray(outputs)&&outputs.length&&outputs.length<=24&&Array.isArray(checks)&&checks.length<=16);
  const keys=new Set(['id','name','switched','credit','constructor','prototype','toString','valueOf']);
  for(const [i,f] of [...inputs,...outputs].entries()){
    requireValid(typeof f?.key==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,23}$/.test(f.key)&&!keys.has(f.key)&&label(f.label)&&(!f.unit||label(f.unit)));keys.add(f.key);
    if(i<inputs.length){
      requireValid(closed(f,['key','label','unit','min','max','initial','whole'])&&[f.min,f.max,f.initial].every(v=>v===undefined||inputUnits(v)!==null));
      requireValid((f.whole===undefined||typeof f.whole==='boolean')&&Number(f.min??-Infinity)<=Number(f.max??Infinity));
      if(f.initial!==undefined)requireValid(+f.initial>=(f.min??-Infinity)&&+f.initial<=(f.max??Infinity)&&(!f.whole||Number.isInteger(+f.initial)));
    }else requireValid(closed(f,['key','label','unit','formula','digits','prefix'])&&(!f.prefix||label(f.prefix))&&Number.isInteger(f.digits)&&f.digits>=0&&f.digits<=6);
  }
  if(plan.notes!==undefined)requireValid(Array.isArray(plan.notes)&&plan.notes.every(label)&&new Set(plan.notes).size===plan.notes.length&&inputs.length+plan.notes.length<=14&&plan.notes.every((_,i)=>!keys.has('memo'+i)));
  if(plan.compare!==undefined)requireValid(Number.isInteger(plan.compare)&&plan.compare>=2&&plan.compare<=8&&!deduct);
  if(plan.scale!==undefined){
    const {basis,targets}=plan.scale,source=inputKeys(plan);
    requireValid(!deduct&&closed(plan.scale,['basis','targets'])&&source.has(basis)&&Array.isArray(targets)&&targets.length>0&&
      new Set(targets).size===targets.length&&targets.every(k=>k!==basis&&source.has(k)));
  }
  const vars=inputKeys(plan),assertions=checks.map(f=>{requireValid(closed(f,['message','condition'])&&label(f.message));return {...f,run:parse(f.condition,vars,true)};});
  const derived=outputs.map(f=>{const run=parse(f.formula,vars);vars.add(f.key);return {...f,run};});
  const references=new Set();
  for(const f of [...derived].reverse()){
    f.consumed=references.has(f.key);
    for(const name of f.formula.match(/[A-Za-z][A-Za-z0-9_]*/gu)??[])references.add(name);
  }
  const result=k=>outputs.some(f=>f.key===k);
  if(plan.display!==undefined){
    const d=plan.display;
    requireValid(closed(d,['primary','sliders','accent'])&&(d.primary===undefined||result(d.primary))&&
      (d.accent===undefined||typeof d.accent==='string'&&/^#[a-f\d]{6}$/iu.test(d.accent))&&
      (d.sliders===undefined||Array.isArray(d.sliders)&&d.sliders.length<=inputs.length&&
        d.sliders.every(k=>inputs.some(f=>f.key===k&&Number(f.min)<Number(f.max)))));
  }
  if(plan.copy!==undefined)requireValid(plan.copy===true&&!plan.deduct&&!plan.increment);
  if(plan.clipboard!==undefined)requireValid(plan.clipboard===true);
  if(plan.sort!==undefined)requireValid(closed(plan.sort,['value','order'])&&result(plan.sort.value)&&['desc','asc'].includes(plan.sort.order));
  if(plan.band!==undefined){
    const b=plan.band;
    requireValid(closed(b,['value','min','max','labels'])&&result(b.value)&&inputUnits(b.min)!==null&&inputUnits(b.max)!==null&&
      Number(b.min)<=Number(b.max)&&Array.isArray(b.labels)&&b.labels.length===3&&b.labels.every(label));
  }
  if(plan.journal!==undefined){
    const j=plan.journal;
    requireValid(closed(j,['item','date','remove','total'])&&(j.total===undefined||(!aggregate&&result(j.total)))&&label(j.item)&&label(j.date)&&typeof j.remove==='boolean'&&
      !deduct&&!plan.compare&&!plan.notes&&!plan.scale&&inputs.length<=12&&!keys.has('day')&&!keys.has('parent'));
  }
  if(plan.increment!==undefined)requireValid(plan.journal&&label(plan.increment)&&plan.inputs.every(f=>Number(f.min)>=0));
  if(roundUp)requireValid(closed(roundUp,['step','value'])&&result(roundUp.value)&&inputUnits(roundUp.step)>0);
  if(aggregate!==undefined)requireValid(result(aggregate));
  if(deduct!==undefined){
    requireValid(Array.isArray(deduct)&&deduct.length>0&&deduct.length<=inputs.length&&new Set(deduct.map(d=>d.value)).size===deduct.length);
    for(const d of deduct)requireValid(closed(d,['value','count','pack'])&&result(d.value)&&result(d.count)&&inputKeys(plan).has(d.pack));
  }
  const editions=[],versions=[];
  if(plan.formulaHistory||plan.pendingFlag){
    requireValid(!plan.journal&&!plan.rateSchedule&&!keys.has('rateEdition')&&!plan.deduct);
    if(plan.pendingFlag){
      const f=inputs.at(-1);
      requireValid(!plan.formulaHistory&&closed(plan.pendingFlag,['key','previous'])&&f.key===plan.pendingFlag.key&&f.whole&&f.min===0&&f.max===1);
    }
    const history=plan.pendingFlag?[plan.pendingFlag.previous]:plan.formulaHistory;
    requireValid(Array.isArray(history)&&history.length>0);
    for(const formulas of history){
      requireValid(Array.isArray(formulas)&&formulas.length===derived.length);
      const visible=inputKeys(plan);if(plan.pendingFlag)visible.delete(plan.pendingFlag.key);
      versions.push(derived.map((f,i)=>{
        const run=parse(formulas[i],visible);visible.add(f.key);return {...f,formula:formulas[i],run};
      }));
    }
  }else requireValid(plan.pendingFlag===undefined&&plan.formulaHistory===undefined);
  if(plan.rateSchedule!==undefined){
    requireValid(plan.journal&&!keys.has('rateEdition')&&Array.isArray(plan.rateSchedule)&&plan.rateSchedule.length>0);
    let active=derived;
    for(const rate of plan.rateSchedule){
      requireValid(closed(rate,['from','output','factor','was','now','dayLabel'])&&label(rate.dayLabel));
      const {from,output,factor,was,now}=rate;
      requireValid(/^\d{4}-\d{2}-\d{2}$/.test(from)&&from>='0001-01-01'&&from>(editions.at(-1)?.from??''));
      const day=Date.parse(from+'T00:00Z')/86400000;
      requireValid(Number.isInteger(day)&&new Date(day*86400000).toISOString().slice(0,10)===from);
      requireValid([was,now].every(v=>typeof v==='string'&&/^\d+(?:\.\d{1,3})?$/.test(v)&&inputUnits(v)!==null)&&Number(was)!==Number(now));
      const i=active.findIndex(f=>f.key===output);
      const visible=new Set([...inputs,...active.slice(0,i)].map(f=>f.key));
      requireValid(i>=0&&visible.has(factor));
      const formula=rateEdit(active[i].formula,rate);
      active=active.slice();active[i]={...active[i],formula,run:parse(formula,visible)};
      editions.push({day,from,derived:active});
    }
  }
  return {derived,assertions,editions,versions};
}
export function validateSheet(plan){try{compile(plan);return true;}catch{return false;}}
export function sheetValues(plan,row,built=compile(plan)){
  const ctx=new Map(),text={},limits=[],precision={};
  const pending=plan.pendingFlag&&row[plan.pendingFlag.key]===-1000;
  for(const f of plan.inputs){const v=row[f.key];
    if(pending&&f.key===plan.pendingFlag.key)continue;
    requireValid(Number.isSafeInteger(v)&&(!f.whole||v%1000===0)&&v/1000>=(f.min??-Infinity)&&v/1000<=(f.max??Infinity),f.label);
    ctx.set(f.key,ratio(BigInt(v),1000n));}
  for(const f of built.assertions)requireValid(f.run(ctx),f.message);
  let derived=pending?built.versions[0]:built.derived;
  if(plan.formulaHistory&&row.rateEdition!==undefined){
    requireValid(Number.isSafeInteger(row.rateEdition)&&row.rateEdition>=0&&row.rateEdition<=built.versions.length);
    derived=built.versions[row.rateEdition]??built.derived;
  }
  if(built.editions.length){
    // A new unsaved estimate has the latest version. A stored journal entry
    // always has a server-assigned version, including legacy edition zero.
    const version=row.rateEdition??built.editions.length;
    requireValid(Number.isSafeInteger(version)&&version>=0&&version<=built.editions.length&&Number.isInteger(row.day));
    for(const entry of built.editions.slice(0,version))if(row.day>=entry.day)derived=entry.derived;
  }
  for(const f of derived){
    const trace={},value=f.run(ctx,trace),{limit}=trace;
    if(f.consumed&&value.n*10n**BigInt(f.digits)%value.d!==0n){
      precision[f.key]=value.n*1000000000n%value.d===0n?renderNumber(value,9).replace(/0+$/u,''):null;
    }
    if(limit)limits.push({key:f.key,...limit});
    ctx.set(f.key,value);text[f.key]=renderNumber(value,f.digits);
  }
  return {ctx,text,limits,precision};
}
// Recompute in input units from the original saved values. Never derive the
// scaled quantities from a rounded display value or a previous slider move.
export function scaleInputs(plan,row,raw){
  const built=compile(plan),{basis,targets}=plan.scale,value=inputUnits(raw);
  requireValid(value>0&&row[basis]>0,'POSITIVE_BASIS');
  const factor=ratio(BigInt(value),BigInt(row[basis]));
  const next=Object.fromEntries(plan.inputs.map(f=>{
    const prior=row[f.key];
    const v=f.key===basis?value:targets.includes(f.key)?Number(round(mul(ratio(BigInt(prior)),factor)).n):prior;
    return [f.key,v];
  }));
  sheetValues(plan,next,built);return next;
}
function combinedInputs(plan,row,events){
  const combined={...row};
  for(const event of events){
    requireValid(plan.increment&&event.day>=row.day&&plan.inputs.some(f=>event[f.key]>0));
    for(const {key,whole} of plan.inputs){
      const amount=event[key];requireValid(Number.isSafeInteger(amount)&&amount>=0&&(!whole||amount%1000===0));
      combined[key]+=amount;
    }
  }
  return combined;
}
// Both the preview and the generated repository validate the complete candidate
// before committing it. A change can invalidate later entries or a running total.
export function checkWorksheetState(plan,state){
  const rows=state['field.interaction.rows'];
  if(plan.rateSchedule||plan.formulaHistory)requireValid(rows.every(r=>Number.isSafeInteger(r.rateEdition)));
  worksheet(plan,rows,state['field.interaction.additions']);
}
// Only order the displayed indices. Balances and the identity of selected rows
// always follow the original event stream, including after a sort or an edit.
export function sheetOrder(entries,order){
  const indices=entries.map((_,i)=>i).reverse();
  if(!order)return indices;
  requireValid(['asc','desc'].includes(order));
  return indices.sort((i,j)=>{
    const a=entries[i].sortValue,b=entries[j].sortValue,delta=a.n*b.d-b.n*a.d;
    return (order==='desc'?-1:1)*(delta>0n?1:delta<0n?-1:0);
  });
}
export function worksheet(plan,rows,additions=[]){
  const built=compile(plan),entries=[],remaining={};let total=zero,count=0;
  const precision=k=>plan.outputs.find(f=>f.key===k).digits;
  const byParent=new Map();
  for(const delta of additions){
    if(!byParent.has(delta.parent))byParent.set(delta.parent,[]);
    byParent.get(delta.parent).push(delta);
  }
  for(const row of rows){
    if(row.credit){requireValid(plan.deduct);
      plan.deduct.forEach((d,i)=>{const raw=row[plan.inputs[i].key];requireValid(Number.isSafeInteger(raw)&&raw>=0);remaining[d.value]=ratio(BigInt(raw),1000n);});continue;
    }
    const events=byParent.get(row.id)??[];
    const combined=events.length?combinedInputs(plan,row,events):row;
    const {ctx,text,limits,precision:original}=sheetValues(plan,combined,built),entry={row,text};
    if(Object.keys(original).length)entry.precision=original;
    if(limits.length)entry.limits=limits;
    if(plan.sort)entry.sortValue=ctx.get(plan.sort.value);
    if(plan.journal){entry.combined=combined;entry.events=events;}
    if(plan.band){
      const b=plan.band,val=ctx.get(b.value);
      entry.band=b.labels[diff(val,decimal(b.min)).n<0n?0:diff(val,decimal(b.max)).n>0n?2:1];
    }
    // Journal amounts are posted at their displayed precision. A selection
    // of estimates, in contrast, keeps full precision until its final total.
    if(plan.journal?.total){
      const key=plan.journal.total,scale=ratio(10n**BigInt(precision(key)));
      total=sum(total,div(round(mul(ctx.get(key),scale)),scale));count++;
    }
    if(plan.sum&&!row.switched){total=sum(total,ctx.get(plan.sum));count++;}
    if(plan.roundUp&&row.switched){const {value,step}=plan.roundUp,stepV=decimal(step);entry.suggested=renderNumber(mul(ceil(div(ctx.get(value),stepV)),stepV),Math.max(precision(value),String(step).split('.')[1]?.length??0));}
    if(plan.deduct&&Object.keys(remaining).length){
      entry.missing={};entry.needed={};
      for(const {value,count,pack} of plan.deduct){
        const quantity=ctx.get(value),balance=remaining[value],size=ctx.get(pack);requireValid(quantity.n>=0n&&size.n>0n);
        const missing=binary.max(diff(quantity,balance),zero);remaining[value]=binary.max(diff(balance,quantity),zero);
        entry.missing[value]=renderNumber(missing,precision(value));entry.needed[count]=renderNumber(ceil(div(missing,size)),0);
      }
    }
    entries.push(entry);
  }
  if(plan.journal)entries.sort((a,b)=>a.row.day-b.row.day);
  const aggregate=plan.journal?.total??plan.sum;
  return {entries,remaining,count,total:aggregate?renderNumber(total,precision(aggregate)):null};
}
// Registers and worksheets share a bounded arithmetic grammar, rational
// intermediate values, and a single final rounding step. The form supplies
// integer minor units. This adapter never evaluates executable model text.
export function rowExpression(formula,fields,digits=6){
  const numeric=new Map(fields.filter(f=>f.type==='integer'||f.type==='decimal').map(f=>[f.key,f.digits??0]));
  const run=parse(formula,numeric);
  const refs=[...new Set(formula.match(/[A-Za-z][A-Za-z0-9_]*/g)??[])].filter(k=>numeric.has(k));
  requireValid(refs.length>0&&Number.isInteger(digits)&&digits>=0&&digits<=6);
  const evaluate=row=>{
    const ctx=new Map(refs.map(key=>{
      requireValid(Number.isSafeInteger(row[key]));
      return [key,ratio(BigInt(row[key]),10n**BigInt(numeric.get(key)))];
    }));
    const value=Number(renderNumber(run(ctx),digits));
    requireValid(Number.isFinite(value)&&Math.abs(value)<=Number.MAX_SAFE_INTEGER);
    return value;
  };
  return {refs,evaluate};
}

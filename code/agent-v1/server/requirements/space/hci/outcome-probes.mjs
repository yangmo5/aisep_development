// Adapter from source-only probes to the same commands and authorized queries
// used by Studio. A binding is a way to try something, never its expected answer.
import {canonicalHash} from '../../identity.mjs';
import {clockInput,clientInputs} from '../../calendar.mjs';
import {stageAccessProbe} from './stage-access-probe.mjs';
import {dateControl} from './calendar-gates.mjs';
import {planLinkedRecords} from './linked-records.mjs';
import {required,keyInputs} from './record-target.mjs';
import {expectedOutcomes,outcomeClaims} from './outcome-claims.mjs';

const day=86400000,anchor=Date.UTC(2032,2,1);
const date=(offset=0)=>new Date(anchor+offset*day).toISOString().slice(0,10);
const same=(a,b)=>canonicalHash(a)===canonicalHash(b);
const stop=(reason,status='unmeasured')=>{throw Object.assign(Error(reason),{reason,status});};
const check=(ok,reason)=>{if(!ok)stop(reason,'failed');};
const one=items=>items.length===1?items[0]:stop('binding');
const clean=s=>s.replace(/^(?:标记为?|标为?|设为|改为|已)/u,'').replace(/[“”「」\s]/gu,'');
const stage=/^(?:当前)?(?:状态|阶段|进度|status|stage)$/iu;
const amount=/^(?:应收(?:金额|费用)?|收费金额|总金额|金额|费用|总价|实收(?:金额)?|价款|fee|amount|charge)(?:[（(]元[）)]|元)?$/iu;
const isDate=name=>/日期|[年月]日$|\bdate\b/iu.test(name);
const unitName=(name,unit)=>/^(?:数量|实际数量|count|quantity)$/iu.test(name)||
  name.includes(unit)&&!/预估|预计|计划|赠品|单价|费用|金额|编号|单号|名称/u.test(name);

function operationTables({candidate,space}){
  const tables=planLinkedRecords(candidate,space).filter(t=>t.key==='id'&&t.create.length);
  const action=id=>candidate.model.actions.find(a=>a.id===id);
  return tables.map(t=>{
    const query=candidate.queryModule.queries.find(q=>q.id===t.queryId);
    const columns=query.resultType.elementType.fields.map(f=>({...f,name:space.presentation.queryLabels?.[query.id]?.[f.id]??f.id}));
    // Keep a command even when its update is malformed. If the target can
    // be selected, actually exercise it and catch writes to the wrong row.
    const updates=candidate.model.actions.flatMap(a=>{
      const keys=new Set(required(a.guard).filter(n=>n.op==='some')
        .map(n=>keyInputs(n,t.source,['id'],a)?.[0]).filter(Boolean));
      const id=keys.size===1?[...keys][0]:null;
      return id&&a.effects.some(e=>e.fieldId===t.source)?[{id,action:a,fields:clientInputs(a).filter(f=>f.id!==id)}]:[];
    });
    const creates=t.create.map(x=>({id:x.inputId,action:action(x.actionId),fields:clientInputs(action(x.actionId)).filter(f=>f.id!==x.inputId)}));
    return {store:t.source,query,columns,updates,creates};
  });
}

function tableFor(r,claim){
  const c=claim.condition,options=operationTables(r);
  const table=one(options.filter(t=>c.action?t.updates.some(u=>clean(u.action.name)===clean(c.action)):
    c.samples?[...t.creates,...t.updates].some(u=>u.fields.some(f=>unitName(f.name,c.unit))):
      t.creates.some(u=>u.fields.some(f=>isDate(f.name)))&&t.updates.some(u=>/离场|离开|结算|结账|check.?out/iu.test(u.action.name))));
  table.create=one(table.creates);
  table.column=match=>one(table.columns.filter(f=>match(f.name,f))).id;
  return table;
}

function session(r,table,operations,world,row,initial=r.initial){
  const {query,store}=table;
  const roles=r.roles.filter(p=>[query,...operations.map(o=>o.action)].every(op=>!op.allowedRoles.length||op.allowedRoles.includes(p.id)));
  const person={roleId:one(roles).id,number:1};
  if(!Array.isArray(initial[store])||initial===r.initial&&initial[store].length)stop('initial');
  const sim=world({...r,initial});
  const read=()=>sim.read(person,query);
  const target=(rows,id)=>{
    const found=rows.filter(x=>x.id===id);check(found.length===1,'readback');return found[0];
  };
  function visible(id){return target(read(),id);}
  function run(op,id,values={},expected='allowed',calendar=date()){
    const before=structuredClone(sim.state),beforeView=read();
    const input={[op.id]:id,...values};
    for(const f of op.fields)if(!Object.hasOwn(input,f.id)){
      // Never supply a substitute for a system fact or guess a prerequisite.
      if(op!==table.create||f.valueType.kind!=='text'||isDate(f.name))stop('binding');
      input[f.id]=/(?:编号|批号|单号|编码|code|number)/iu.test(f.name)?'N-'+id:'同名对照';
    }
    const status=sim.command(person,op.action,input,calendar);
    if(status!==expected){
      if(expected==='allowed'&&op===table.create&&!row.at)stop('setup');
      stop(expected==='denied'?'unexpected-permission':'unexpected-denial','failed');
    }
    const after=read();
    if(expected==='denied'){
      check(same(beforeView,after)&&same(before,sim.state),'unexpected-write');
      return status;
    }
    const others=rows=>rows.filter(x=>x.id!==id);
    check(same({...before,[store]:others(before[store])},{...sim.state,[store]:others(sim.state[store])})&&
      same(others(beforeView),others(after)),'wrong-target');
    const value=target(after,id),stored=target(sim.state[store],id);
    // Check the visible, directly projected business fields against storage.
    for(const [key,expr] of Object.entries(query.projection.fields)){
      if(expr.op==='get'&&expr.record.name===query.rowVariable)check(value[key]===stored[expr.fieldId],'readback');
    }
    if(op!==table.create)check(!same(value,target(beforeView,id)),'no-change');
    return value;
  }
  return {run,visible,get state(){return sim.state;}};
}

function transition(r,claim){
  const c=claim.condition,t=tableFor(r,claim),calendar=claim.kind!=='quantityBoundary';
  const op=one(t.updates.filter(u=>clean(u.action.name)===clean(c.action)));
  const value=clean(c.action);
  const status=t.column((name,f)=>f.valueType.kind==='bool'?clean(name)===value:stage.test(name));
  const bool=t.columns.find(f=>f.id===status).valueType.kind==='bool';
  const done=v=>bool?v[status]===true:typeof v[status]==='string'&&clean(v[status])===value;
  const measure=calendar?isDate:name=>unitName(name,c.unit);
  const input=one(t.create.fields.filter(f=>measure(f.name)));
  if(calendar&&!clockInput(op.action))stop('manual-clock','failed');
  if(calendar&&!dateControl(t.create.action,input).display)stop('binding');
  if(!calendar&&input.valueType.kind!=='integer')stop('binding');
  if(op.fields.length)stop('binding');
  const column=t.column(measure);
  function create(s,id,age){
    const v=calendar?date(-age):age;
    // Enter different historical dates on ONE day so the entry timestamp
    // cannot silently substitute for the source date.
    const result=s.run(t.create,id,{[input.id]:v});
    check(result[column]===v,'wrong-input');check(!done(result),'automatic');
  }
  function apply(s,id,expected,today=date()){
    const old=s.visible(id);check(!done(old),'automatic');
    const result=s.run(op,id,{},expected,today);
    if(expected==='allowed')check(done(result)&&result[column]===old[column],'wrong-result');
    return expected;
  }
  return {t,op,create,apply,done};
}
function boundary(r,claim,world,row){
  const {t,op,create,apply}=transition(r,claim),{offset,limit}=claim.condition;
  const n=offset??limit;if(n<1)stop('boundary');
  const s=session(r,t,[t.create,op],world,row);
  row.bound=true;row.operationId=op.action.id;
  // Both records exist at the same instant. A guard using “any mature row”
  // instead of the selected one must not pass. Do not present a future date.
  create(s,'B',n);create(s,'A',n-1);create(s,'C',n+1);
  for(const [at,id,status] of [['early','A','denied'],['due','B','allowed'],['later','C','allowed']]){
    row.at=at;row.probes[at]=apply(s,id,status);
  }
  if(offset!==undefined){
    row.at='tomorrow';row.probes.tomorrow=apply(s,'A','allowed',date(1));
  }
}
function carryHistory(r,previous,state){
  try{return r.outcomeBaseline.carry(previous,state);}
  catch(e){if(e.code==='TRIAL_CONTINUATION_INCOMPATIBLE')stop('incompatible','failed');throw e;}
}
function history(r,claim,world,row){
  const c=claim.condition,old=c.previous,n=c.pending==='original'?old.offset:c.offset;
  if(!n||!old.offset||!r.outcomeBaseline)stop('history');
  const previous=r.outcomeBaseline.load();
  const prior=previous&&outcomeClaims(previous.space.sources).find(x=>x.kind==='calendarBoundary');
  if(!prior||prior.uncertain||!same(prior.condition,old))stop('history');
  const a=transition(previous,prior),b=transition(r,claim);
  const before=session(previous,a.t,[a.t.create,a.op],world,row);
  row.at='old';
  a.create(before,'old-done',old.offset);a.create(before,'old-a',n-1);a.create(before,'old-b',n);
  a.apply(before,'old-done','allowed');
  if(n<old.offset)a.apply(before,'old-b','denied');
  const done=before.visible('old-done');
  row.at='carry';
  const initial=carryHistory(r,previous,before.state);
  const after=session(r,b.t,[b.t.create,b.op],world,row,initial);
  row.bound=true;row.operationId=b.op.action.id;
  for(const id of ['old-a','old-b','old-done'])check(same(before.visible(id),after.visible(id)),'history-changed');
  row.at='early';row.probes.early=b.apply(after,'old-a','denied');
  row.at='pending';row.probes.pending=b.apply(after,'old-b','allowed');
  row.at='tomorrow';row.probes.tomorrow=b.apply(after,'old-a','allowed',date(1));
  row.at='completed';check(same(after.visible('old-done'),done)&&b.done(done),'history-changed');
  row.probes.completed='retained';
}

function quantityBinding(r,claim){
  const c=claim.condition,t=tableFor(r,claim);
  const ready=c.stages&&one(t.updates.filter(o=>o.action.name.includes(c.stages[1])));
  const candidates=c.stages?t.updates.filter(o=>o!==ready&&o.action.name.includes(c.stages[2])):[t.create,...t.updates];
  const isQuantity=f=>unitName(f.name,c.unit)&&f.valueType.kind==='integer';
  const billed=one(candidates.filter(o=>o.fields.some(isQuantity)));
  const qty=one(billed.fields.filter(isQuantity));
  const pricing=claim.kind==='unitRate',money=pricing&&t.column(name=>amount.test(name)),quantity=t.column(name=>unitName(name,c.unit));
  const stageColumn=c.stages&&t.column(name=>stage.test(name));
  return {t,c,ready,billed,qty,pricing,money,quantity,stageColumn};
}
function checkQuantity(r,claim,world,row){
  const {t,c,ready,billed,qty,pricing,money,quantity,stageColumn}=quantityBinding(r,claim);
  const s=session(r,t,[t.create,billed,...(ready?[ready]:[])],world,row);
  const extra=Object.fromEntries(t.create.fields.filter(f=>f.valueType.kind==='integer'&&/预估|预计|计划/u.test(f.name)).map(f=>[f.id,11]));
  row.bound=true;row.operationId=billed.action.id;
  if(billed!==t.create)for(const id of ['A','B']){
    const record=s.run(t.create,id,extra);if(ready)check(record[stageColumn]===c.stages[0],'wrong-result');
  }
  const bill=(id,n,result)=>s.run(billed,id,{...(billed===t.create?extra:{}),[qty.id]:n},result);
  const deny=(at,id,n)=>{row.at=at;row.probes[at]=bill(id,n,'denied');};
  const [first,second]=c.samples,once=claim.kind==='singleCompletion';
  if(ready&&pricing)deny('skip','A',first);
  // Each assertion gets a clean simulation. A rejection must preserve both
  // storage and the authorized read, so no failed attempt advances readiness.
  const inputs=once?[first,second??first]:c.samples;
  for(const [i,n] of inputs.entries()){
    const id=i?'B':'A',at=i?once?'another':'second':'first';
    if(ready){row.at='prepare';check(s.run(ready,id)[stageColumn]===c.stages[1],'wrong-result');}
    if(!i){
      if(c.positive)deny('zero',id,0);
      if(c.min!==undefined)deny('below',id,c.min-1);
      if(c.max!==undefined)deny('above',id,c.max+1);
    }
    row.at=at;
    let result;
    try{result=bill(id,n,'allowed');}
    catch(e){
      // Only the range check can diagnose a missing legal boundary. A
      // blocked control cannot prove a pricing or repeat-policy defect.
      if(e.reason==='unexpected-denial'&&c.bounded&&claim.kind!=='quantityRange')stop('quantity-blocked');
      throw e;
    }
    if(ready)check(result[stageColumn]===c.stages[2],'wrong-result');
    check(result[quantity]===n,'wrong-input');row.probes[at]=pricing?result[money]:'allowed';
    if(pricing)check(result[money]===expectedOutcomes(claim.kind,c)[at],'amount');
    if(!i&&once){
      deny('repeat',id,n);
      if(second!==undefined)deny('changed',id,second);
    }
  }
}

function reservationBinding(r,claim){
  const c=claim.condition,t=tableFor(r,claim),booking=t.create;
  const leave=one(t.updates.filter(u=>/离场|离开|结算|结账|check.?out/iu.test(u.action.name)));
  const start=one(booking.fields.filter(f=>/开始|start/iu.test(f.name)));
  const end=one(booking.fields.filter(f=>/结束|end/iu.test(f.name)));
  const when=one(booking.fields.filter(f=>isDate(f.name)));
  const clock=one(leave.fields),duration=/实际使用|时长|实际分钟|duration/iu.test(clock.name);
  if(!duration&&!/离场|离开|实际结束|departure/iu.test(clock.name))stop('binding');
  if(duration&&c.recorded)stop('manual-duration','failed');
  const begin=!duration&&one(t.updates.filter(u=>u.fields.some(f=>/实际开始|actual start/iu.test(f.name))));
  const actual=begin&&one(begin.fields);
  if(![start,end,clock,...(actual?[actual]:[])].every(f=>f.valueType.kind==='integer'&&/分钟|min/iu.test(f.name)))stop('binding');
  return {t,booking,leave,start,end,when,clock,duration,begin,actual};
}
function reservationSession(r,claim,world,row,initial){
  const c=claim.condition,{t,booking,leave,start,end,when,clock,duration,begin,actual}=reservationBinding(r,claim);
  const s=session(r,t,[booking,leave,...(begin?[begin]:[])],world,row,initial);
  row.bound=true;row.operationId=leave.action.id;
  const caption=name=>name.split(/[（(]/u)[0].trim();
  const column=input=>t.column(name=>caption(name)===caption(input.name));
  const from=column(start),until=column(end),on=t.column(isDate);
  const actualStart=c.recorded?.start&&column(actual),actualEnd=c.recorded?.end&&column(clock);
  function book(id,day,a,b,expected='allowed'){
    const result=s.run(booking,id,{[when.id]:day,[start.id]:a,[end.id]:b},expected);
    if(expected==='allowed')check(result[from]===a&&result[until]===b&&result[on]===day,'wrong-input');
    return expected;
  }
  function arrive(id,a){if(begin)s.run(begin,id,{[actual.id]:a});}
  function finish(id,a,minutes,started=false){
    if(!started)arrive(id,a);
    const result=s.run(leave,id,{[clock.id]:duration?minutes:a+minutes});
    if(actualStart)check(result[actualStart]===a,'wrong-input');
    if(actualEnd)check(result[actualEnd]===a+minutes,'wrong-input');
    return result;
  }
  return {s,t,book,finish,arrive,begin};
}
function reservation(r,claim,world,row){
  const {t,book,finish,begin}=reservationSession(r,claim,world,row),c=claim.condition;
  if(claim.kind==='timeCharge'){
    const money=t.column(name=>amount.test(name));
    book('A',date(),720,900);book('B',date(1),720,900);
    for(const [at,id,n] of [['first','A',c.block],['second','B',c.block+1]]){
      row.at=at;row.probes[at]=finish(id,begin?727:720,n)[money];
    }
    return;
  }
  // Same reservation, 14:00–15:30, actual departure at 14:31. When the
  // original slot is kept, do not assume when cleaning starts unless stated.
  book('A',date(),840,930);book('B',date(1),840,930);finish('A',840,31);
  const edge=871+c.gap,held=930+c.gap;
  row.at='before';row.probes.before=book('C',date(),edge-1,edge+30,'denied');
  row.at='after';row.probes.after=book('C',date(),edge,edge+30,c.policy==='keep'?'denied':'allowed');
  if(c.policy==='keep'){
    row.at='beforeEnd';row.probes.beforeEnd=book('D',date(),929,held+30,'denied');
    if(c.afterEnd){row.at='cleaning';row.probes.cleaning=book('D',date(),held-1,held+30,'denied');}
  }
  row.at='available';const free=c.policy==='keep'?held:held+60;
  row.probes.available=book('D',date(),free,free+30);
}

// Construct three old records through the previous commands. Carry this
// isolated world through the real version change, then bill the two open
// records. The current user's own data is never used as an experiment.
function chargeHistory(r,claim,world,row){
  const c=claim.condition,previous=r.outcomeBaseline?.load();
  const prior=previous&&outcomeClaims(previous.space.sources).find(x=>x.kind==='timeCharge');
  if(!prior||prior.uncertain||!same(prior.condition,c.previous))stop('history');
  row.at='old';
  const a=reservationSession(previous,prior,world,row);
  const oldFee=a.t.column(name=>amount.test(name));
  const ids=['done','active','waiting'];
  for(const [i,id] of ids.entries())a.book(id,date(i),720,900);
  const start=a.begin?727:720;
  const done=a.finish('done',start,c.block+1);
  row.probes.completed=done[oldFee];
  if(row.probes.completed!==2*c.previous.rate)stop('old-price');
  a.arrive('active',start);
  row.at='carry';
  const initial=carryHistory(r,previous,a.s.state);
  const b=reservationSession(r,claim,world,row,initial);
  if(Boolean(a.begin)!==Boolean(b.begin))stop('history');
  const fee=b.t.column(name=>amount.test(name));
  for(const id of ids)check(same(a.s.visible(id),b.s.visible(id)),'history-changed');
  for(const [key,id,duration,started] of [['pending','active',c.block+1,true],['waiting','waiting',c.block,false]]){
    row.at=key;
    row.probes[key]=b.finish(id,start,duration,started)[fee];
    check(row.probes[key]===expectedOutcomes(claim.kind,c)[key],'amount');
  }
  row.at='completed';
  check(same(b.s.visible('done'),done),'history-changed');
}
// Reuse the probe's binding without running it or inspecting any examples.
// An unbound claim must not turn into a requirement on an unrelated action.
export function outcomeOperation(r,claim){
  try{
    switch(claim.kind){
      case 'calendarBoundary':case 'calendarHistory':case 'quantityBoundary':return transition(r,claim).op.action;
      case 'quantityRange':case 'singleCompletion':case 'unitRate':return quantityBinding(r,claim).billed.action;
      case 'releaseWindow':case 'timeCharge':case 'timeChargeHistory':return reservationBinding(r,claim).leave.action;
    }
  }catch(error){if(!error.reason)throw error;}
}
export function runOutcome(r,claim,world,row){
  row.condition=claim.condition;
  if(claim.uncertain)stop('undetermined');
  row.probes={};
  switch(claim.kind){
    case 'stageAccess':stageAccessProbe(r,claim,operationTables(r),world,row);break;
    case 'calendarBoundary':case 'quantityBoundary':boundary(r,claim,world,row);break;
    case 'calendarHistory':history(r,claim,world,row);break;
    case 'timeChargeHistory':chargeHistory(r,claim,world,row);break;
    case 'quantityRange':case 'singleCompletion':case 'unitRate':checkQuantity(r,claim,world,row);break;
    case 'releaseWindow':case 'timeCharge':reservation(r,claim,world,row);break;
    default:stop('binding');
  }
  const target=expectedOutcomes(claim.kind,claim.condition);
  for(const [at,value] of Object.entries(target))if(row.probes[at]!==value){row.at=at;stop('amount','failed');}
  delete row.at;
}

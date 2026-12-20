import {registerFieldIssue,computedRegisterValue,projectRegister,registerRole,registerUnits} from '../register.mjs';
import {isolatedReadback} from './isolated-readback.mjs';

// Construct data from the public fields, not from a generated example. An
// unevaluable sample is unverified, never a claim that the user's math is wrong.
function sample(plan){
  for(const seed of [3,7,1,0]){
    const data={};
    for(const [i,f] of plan.fields.entries()){
      if(f.type==='date')data[f.key]=19200+i;
      else if(f.type==='choice')data[f.key]=f.options.at(plan.progression?.level===f.key?0:-1);
      else if(f.type==='text')data[f.key]=f.flag?f.flag:String.fromCharCode(74+i);
      else{
        const n=Math.max(f.min??-Infinity,Math.min(f.max??Infinity,seed+i));
        data[f.key]=f.type==='decimal'?registerUnits(f,n):n;
      }
    }
    for(const {field,maxField} of plan.bounds??[])if(data[field]>data[maxField]){
      const other=plan.fields.find(f=>f.key===maxField);
      if(other.max===undefined||data[field]<=(other.type==='decimal'?registerUnits(other,other.max):other.max))data[maxField]=data[field];
    }
    if(plan.bounds?.some(b=>data[b.field]>data[b.maxField]))continue;
    if(!plan.calculation||computedRegisterValue(plan,data)!==null)return data;
  }
}
// Exercise the projection used by the UI using one row read from an isolated
// query. Extra rows are hypothetical inputs to this pure function only. They
// are not submitted as commands and do not assert that a browser rendered them.
export function registerProjectionChecks({plan:p,rows,events=[]},project=projectRegister){
  const source=rows[0],checks=[];
  if(!source)return checks;
  const check=(stage,ok)=>checks.push({stage,matchesExpected:!!ok});
  const show=(records,day=19235)=>project({plan:p,rows:records,events},{day,archives:true});
  const row={...source};
  if(p.elapsed){
    const {date,days,comparison}=p.elapsed;
    // The reference day moves, leaving the stored day untouched.
    row[date]=19200;
    const first=19200+days+Number(comparison==='gt');
    check('elapsedEdge',[first-1,first].every(day=>{
      const view=show([row],day);
      return view.rows[0]?.stale===(day===first)&&view.stale===Number(day===first)&&view.rows[0].elapsed===day-row[date];
    }));
  }
  if(p.latest){
    const {date}=p.latest;
    const older={...row,id:'sample.older',[date]:row[date]-1};
    const tie={...row,id:'sample.tie'};
    const latest=records=>{const v=show(records);return v.latest?.length===1?v.latest[0].row.id:null;};
    check('latestRow',latest([row,older])===row.id&&latest([row,tie])===tie.id);
  }
  if(p.share){
    const {field,value}=p.share;
    const other=(field==='stage'?p.stages:p.fields.find(f=>f.key===field).options).find(v=>v!==value);
    if(other!==undefined){
      const yes={...row,[field]:value},no={...row,id:'sample.other',[field]:other};
      const first=show([yes,no]).share,next=show([yes,{...no,[field]:value}]).share;
      check('shareCount',first?.count===1&&first.total===2&&first.percent===50&&next?.count===2&&next.total===2&&next.percent===100);
    }
  }
  if(p.log&&events.length>=2){
    const expected=events.at(-1),actual=show([row]).rows[0]?.events;
    check('eventOrder',actual?.length===events.length&&actual[0].id===expected.id&&actual[0].actor===expected.actor&&actual[0].day===expected.day);
  }
  const c=p.calculation;
  if(c?.op){
    const amount=key=>row[key]/10**(p.fields.find(f=>f.key===key).digits??0);
    const a=amount(c.left),b=amount(c.right);
    const reference=({add:a+b,subtract:a-b,multiply:a*b,divide:a/b})[c.op];
    const actual=show([row]).rows[0]?.computed,rounding=0.5/10**(c.digits??6);
    if(Number.isFinite(reference))check('computedValue',Number.isFinite(actual)&&Math.abs(reference-actual)<=rounding+Number.EPSILON*Math.abs(reference)*2);
  }
  return checks;
}
export function checkRegisterReadback(resolved,execute,identity){
  const {space}=resolved,p=space.presentation.surface;
  const zh=/\p{Script=Han}/u.test(space.title);
  const name=p.log?(zh?'按对象核对登记人、日期和次数':'Event owner, date and count per record'):
    (zh?'保存后读回字段和修改结果':'Read back saved fields and changes');
  const report={id:'trial.register.readback',independent:true,name,steps:[],status:'failed'};
  const {run,read,observed}=isolatedReadback(resolved,execute,report);
  const person=(role,second=false)=>{
    const roleId=registerRole(p.roles.indexOf(role));
    const number=second&&resolved.participants.some(v=>v.roleId===roleId&&v.number===2)?2:1;
    return {roleId,number,id:identity(roleId,number)};
  };
  try{
    const fields=sample(p);
    if(!fields)return {...report,status:'unchecked',reason:'example'};
    const author=person(p.create[0]),reader=person(p.roles.at(-1),true);
    const id='test.record.17',row={id,...fields,stage:p.stages[0],archived:false};
    const history=[];
    function stamp(actor){
      if(!p.history)return {};
      const at=27000000+history.length,event='sample.revision.'+history.length;
      history.push({id:event,record:id,actor:actor.id,at,...fields,...(p.move.length?{stage:row.stage}:{})});
      return {event,at};
    }
    if(!run(author,'createRow','create',{id,...fields,...stamp(author)},'allowed')||!read(reader,'savedRow',[row]))return report;
    if(p.log){
      const first=person(p.log.roles[0]),other=person(p.log.roles.at(-1),true);
      const by=value=>p.log.performer?{performer:value}:{};
      const firstLog={...by('A'),id:'test.event.1',actor:first.id,record:id,day:19205,at:27656012};
      const add=(who,stage,event,ok=true)=>run(who,stage,'log',{id,event:event.id,day:event.day,at:event.at,...by(event.performer)},ok?'allowed':'denied');
      if(!add(first,'logOnce',firstLog)||!read(other,'firstLog',[firstLog],'events'))return report;
      const next={...firstLog,...by('B'),id:'test.event.2',actor:other.id,at:firstLog.at+1};
      if(!add(other,'logAgain',next,!p.log.oncePerDay))return report;
      if(p.log.oncePerDay){next.day++;if(!add(other,'logLater',next))return report;}
      if(!read(first,'readLog',[firstLog,next],'events')||!read(reader,'parentIntact',[row]))return report;
    }
    if(p.progression){
      const g=p.progression,editor=person(p.edit[0],true),reviewer=person(p.move[0]);
      const threshold=(total,success)=>{
        fields[g.total]=row[g.total]=total;fields[g.success]=row[g.success]=success;
        return run(editor,'setCounts','edit',{id,...fields,...stamp(editor)},'allowed')&&read(reader,'readCounts',[row]);
      };
      const deny={id,stage:p.stages[1],...(p.history?{at:27000103,event:'sample.locked'}:{})};
      if(!threshold(g.min-1,g.min-1)||!run(reviewer,'belowMinimum','stage',deny,'denied')||!read(reader,'stillOpen',[row]))return report;
      fields[g.total]=row[g.total]=fields[g.success]=row[g.success]=g.min;
      if(!run(editor,'addAttempt','attempt',{id,outcome:'pass',...stamp(editor)},'allowed')||!read(reader,'updatedCounts',[row]))return report;
    }else if(p.edit?.length){
      const actor=person(p.edit[0],true);
      // Change one admissible field on the original ID, including numeric-only records.
      let changed=false;
      for(const f of [...p.fields].sort((a,b)=>Number(p.unique?.includes(a.key)??false)-Number(p.unique?.includes(b.key)??false))){
        const key=f.key,old=fields[key];
        const options=f.type==='choice'?f.options:f.type==='text'?(f.flag?['',f.flag]:['B','C']):[old+1,old-1];
        for(const value of options){
          if(value===old||registerFieldIssue(f,value,19235))continue;
          if(['integer','decimal'].includes(f.type)){
            const amount=value/10**(f.digits??0);
            if(amount<f.min||amount>f.max)continue;
          }
          const patch={...fields,[key]:value};
          if(p.bounds?.some(b=>patch[b.field]>patch[b.maxField])||p.calculation&&computedRegisterValue(p,patch)===null)continue;
          fields[key]=row[key]=value;changed=true;break;
        }
        if(changed)break;
      }
      if(changed||p.history){
        if(!run(actor,'editRow','edit',{id,...fields,...stamp(actor)},'allowed')||!read(author,'updatedRow',[row]))return report;
      }
    }
    for(const [i,signal] of (p.signals??[]).entries())if(signal.adjustable){
      const actor=person((p.edit?.length?p.edit:p.create)[0]),op='threshold'+(i+1);
      const value=signal.value===0?1:signal.value-1;
      if(!run(actor,'setThreshold',op,{value},'allowed')||!read(reader,'thresholdIntact',[row]))return report;
    }
    if(p.elapsed?.action){
      const actor=person(p.edit[0],true),day=19229;
      fields[p.elapsed.date]=row[p.elapsed.date]=day;
      if(!run(actor,'setDay','touch',{id,day,...stamp(actor)},'allowed')||!read(author,'updatedDay',[row]))return report;
    }
    if(p.move.length){
      const excluded=p.roles.find(role=>!p.move.includes(role));
      if(excluded){
        const attempt={id,stage:p.stages[1],...(p.history?{at:27000101,event:'sample.rejected'}:{})};
        if(!run(person(excluded),'restrictedStage','stage',attempt,'denied')||!read(author,'stageIntact',[row]))return report;
      }
      const actor=person(p.move[0],true);row.stage=p.stages[1];
      if(p.zero&&row.stage===p.stages.at(-1))fields[p.zero]=row[p.zero]=0;
      if(!run(actor,'setStage','stage',{id,stage:row.stage,...stamp(actor)},'allowed')||!read(author,'updatedStage',[row]))return report;
    }
    if(p.history&&!read(reader,'snapshots',history,'changes'))return report;
    for(const result of registerProjectionChecks({plan:p,...observed})){
      const step={...result,id:'trial.projection.'+result.stage,kind:'projection',roleId:reader.roleId,number:reader.number,
        expected:'match',status:result.matchesExpected?'match':'different'};
      report.steps.push(step);
      if(!result.matchesExpected){step.reason='projection';return report;}
    }
    if(p.remove?.length){
      if(!run(person(p.remove[0]),'removeRow','remove',{id},'allowed')||!read(reader,'removedRow',[]))return report;
      if(p.history&&!read(reader,'removedHistory',[],'changes'))return report;
      if(p.log&&!read(reader,'removedLog',[],'events'))return report;
    }
    report.status='passed';
  }catch{report.reason='execution';}
  return report;
}

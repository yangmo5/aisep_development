import {label,requireShape as check,table,col,input,fields,insert,update,match,unique,compare,int,str,draftFor} from './process-kit.mjs';
import {gridActions} from './grid-actions.mjs';
import {validSurface} from '../requirements/space/surface.mjs';

const bool=value=>({literal:{type:'bool',value}});
const key='field.allocation.rows', entityId='entity.allocation.records',role='role.owner';
const get=fieldId=>({get:{record:{var:'existing'},fieldId}});
const value=name=>input('reserve',name);
const same=name=>compare('eq',get(name),value(name));
const between=(name,low,high)=>({and:[compare('gte',value(name),int(low)),compare('lte',value(name),int(high))]});
export function releaseAction(zh,locking=false,movable=false){
  const position=movable?[col('row',zh?'原排':'Row','integer'),col('column',zh?'原列':'Column','integer')]:[];
  const ref=match(key,{id:input('release','id')});
  return {id:'action.allocation.release',entityId,name:zh?'取消并释放':'Cancel and release',allowedRoles:[role],
    inputFields:fields('release',[col('id',zh?'记录编号':'Record ID'),...position]),
    guard:{and:[{hasKey:ref},unique(key,ref.key),...position.map(({id})=>compare('eq',{readByKey:{...ref,fieldId:id}},input('release',id))),{not:{readByKey:{...ref,fieldId:'cancelled'}}},...(locking?[{not:{readByKey:{...ref,fieldId:'locked'}}}]:[])]},
    effects:[update(ref,{cancelled:bool(true)})]};
}
export const groupGuard=groups=>({or:groups.map(group=>compare('eq',value('group'),str(group)))});
export function durationStep(text){
  const m=/(?:按|每|改为|改成|以)\s*(半小时|一刻钟|\d+\s*分钟)(?=\s*(?:预约|一档|为单位|一格|一段|起约|的倍数|一?次|[，。]|$))|(?:时长|时间)\s*(?:必须是|为)?\s*(\d+)\s*分钟的(?:整数)?倍|\b(\d+)[ -]minute (?:steps|increments|slots)\b/iu.exec(text);
  return m?.[1]==='半小时'?30:m?.[1]==='一刻钟'?15:m?parseInt(m[1]??m[2]??m[3],10):undefined;
}
// The occupied interval ends at end + gap. This is distinct from a duration
// increment and applies whether the earlier or the later slot is entered first.
export function gapMinutes(text){
  const m=/(?:空出|空开|留出|间隔|间隙|缓冲|清场)(?:的|时间|至少|为|要|必须|需|有|出|够|留|是|改为|改成|\s)*(?:\d+\s*分钟\s*(?:改成|改为|调整为)\s*)?(\d+)\s*分钟|留(?:出|足|够)?\s*(\d+)\s*分钟.{0,6}(?:打扫|清扫|清理|消毒|清场|缓冲|间隔|整理)|\b(\d+)[ -]minute (?:gap|buffer|turnaround)\b/iu.exec(text);
  if(m)return Number(m[1]??m[2]??m[3]);
  if(/(?:取消|不再需要|去掉).{0,4}(?:间隔|缓冲)|(?:无需|不用)间隔|no (?:gap|buffer)/iu.test(text))return 0;
}
// The trial supplies the number of complete blocks. RDL checks the exact
// product itself, so a partial block or an inconsistent count cannot pass.
export function compileAllocation(text,design,{replay=false}={}){
  const {title,...plan}=design,zh=/\p{Script=Han}/u.test(text),tr=(cn,en)=>zh?cn:en;
  const grid=plan.kind==='grid',clip=plan.kind==='clip';
  plan.release??=false;if(clip)plan.union??=false;
  const columns=[col('id',tr('记录编号','Record ID')),col('group',grid?tr('场次','Session'):clip?tr('音源标识','Source ID'):tr('日期','Date'))];
  const number=(id,cn,en)=>col(id,tr(cn,en),'integer');
  const active=[same('group'),{not:get('cancelled')}];
  const checks=[{not:{hasKey:match(key,{id:value('id')})}}];
  const sample={id:'r1',group:grid?plan.groups?.[0]:clip?'media-1':'2026-01-01'};
  if(grid){
    // A single arrangement needs no session name. Explicit session separation
    // must come from the design and cannot collapse to this display default.
    if(plan.swap&&plan.groups===undefined)plan.groups=[tr('默认','Default')];
    check(Array.isArray(plan.groups)&&plan.groups.length,'Missing position groups');
    if(plan.groups.length===1){
      check(!/上下午|上午.*下午|早班.*晚班|多个班|每个班|不同场次|分场次|分开场次|多场次|分组|\b(?:sessions|shifts|groups|morning.*afternoon)\b/iu.test(text),'Missing grid sessions');
    }
    sample.group=plan.groups[0];
    columns.push(number('row','排','Row'),number('column','列','Column'),col('subject',label(plan.subject)));
    checks.push(groupGuard(plan.groups),between('row',1,plan.rows),between('column',1,plan.columns));
    active.push(same('row'),same('column'));Object.assign(sample,{row:1,column:1,subject:tr('示例','Example')});
  }else{
    if(clip){
      columns.push(col('subject',label(plan.subject)),number('limit','媒体时长（毫秒）','Duration (ms)'));
      Object.assign(sample,{subject:tr('示例','Example'),limit:10000});
      checks.push(compare('lte',value('end'),value('limit')),{not:{some:{from:{field:key},as:'existing',where:{and:[same('group'),{not:same('limit')}]}}}});
    }else{
      const resources=plan.secondary?['resource','secondary']:['resource'];
      for(const id of resources){columns.push(col(id,label(plan[id])));sample[id]=plan[id]+' 1';}
      const gap=replay?plan.gapMinutes:gapMinutes(text);
      if(gap!==undefined)plan.gapMinutes=gap;
      const plusGap=v=>plan.gapMinutes?{add:[v,int(plan.gapMinutes)]}:v;
      active.push({or:resources.map(same)},compare('lt',get('start'),plusGap(value('end'))),compare('lt',value('start'),plusGap(get('end'))));
      if(plan.capacity!==undefined){
        check(Number.isInteger(plan.capacity)&&plan.capacity>0&&plan.capacity<=64,'Invalid resource count');
        checks.push({or:Array.from({length:plan.capacity},(_,i)=>compare('eq',value('resource'),str(String(i+1))))});sample.resource='1';
      }
      checks.push(compare('lte',value('end'),int(1440)));
      const step=replay?plan.stepMinutes:durationStep(text);
      if(step!==undefined)plan.stepMinutes=step;
      if(plan.stepMinutes!==undefined){
        check(Number.isSafeInteger(plan.stepMinutes)&&plan.stepMinutes>=1&&plan.stepMinutes<=1440,'Invalid time increment');
        checks.push(compare('eq',{sub:[value('end'),value('start')]},{mul:[value('blocks'),int(plan.stepMinutes)]}));
        sample.blocks=1;
      }
    }
    columns.push(number('start',clip?'开始（毫秒）':'开始（分钟）',clip?'Start (ms)':'Start (min)'),number('end',clip?'结束（毫秒）':'结束（分钟）',clip?'End (ms)':'End (min)'));
    checks.push(compare('gte',value('start'),int(0)),compare('lt',value('start'),value('end')));Object.assign(sample,plan.stepMinutes?{start:0,end:plan.stepMinutes}:{start:10,end:50});
  }
  for(const f of columns)if(f.type==='text')checks.push({nonBlank:value(f.id)});
  if(!clip)checks.push({not:{some:{from:{field:key},as:'existing',where:{and:active}}}});
  const name=tr(clip?'保存片段':'登记占用',clip?'Save segment':'Reserve');
  const actions=[{id:'action.allocation.reserve',entityId,name,allowedRoles:[role],inputFields:fields('reserve',plan.stepMinutes?[...columns,number('blocks','完整时段数','Whole intervals')]:columns),guard:{and:checks},
    effects:[insert(key,{...Object.fromEntries(columns.map(f=>[f.id,value(f.id)])),cancelled:bool(false),...(plan.locking?{locked:bool(false)}:{})})]}];
  if(plan.release)actions.push(releaseAction(zh,plan.locking,plan.swap));
  if(grid)gridActions(plan,text,actions,{key,role,entityId,tr});
  check(validSurface(plan,{actions}),'Invalid allocation contract');
  const rows=[],steps=[];
  function exercise(op,data,deny=false){
    if(!deny){
      const item=id=>rows.find(r=>r.id===id);
      if(op==='reserve')rows.push({...Object.fromEntries(columns.map(f=>[f.id,data[f.id]])),cancelled:false,...(plan.locking?{locked:false}:{})});
      else if(op==='release')item(data.id).cancelled=true;
      else if(op==='swap'||op==='move'){
        if(op==='swap')Object.assign(item(data.other),{row:data.row,column:data.column});
        Object.assign(item(data.id),{row:data.toRow,column:data.toColumn});
      }else item(data.id).locked=op==='lock';
    }
    steps.push({id:`step.allocation.s${steps.length+1}`,actionId:`action.allocation.${op}`,actorRoles:[role],input:Object.fromEntries(Object.entries(data).map(([k,v])=>[`${op}.${k}`,v])),
      expect:deny?{status:'denied',worldUnchanged:true}:{status:'allowed',state:{[key]:structuredClone(rows)}}});
  }
  exercise('reserve',sample);exercise('reserve',{...sample,id:'r2',...(clip?{start:30,end:80}:{})},!clip);
  if(clip)exercise('reserve',{...sample,id:'r3',end:sample.limit+1},true);
  if(plan.release){const original=plan.swap?{id:'r1',row:1,column:1}:{id:'r1'};exercise('release',original);exercise('release',original,true);exercise('reserve',{...sample,id:'r4'});}
  const reservationSteps=steps.splice(0);rows.length=0;
  if(grid&&plan.swap){
    exercise('reserve',sample);
    const id='r1',toRow=plan.rows>1?2:1,toColumn=plan.columns>1?2:1;
    const src={id,row:1,column:1},pair={...src,other:'r5',toRow,toColumn};
    exercise('move',{...src,toRow,toColumn});
    exercise('move',{id,row:toRow,column:toColumn,toRow:1,toColumn:1});
    exercise('reserve',{...sample,id:'r5',row:toRow,column:toColumn,subject:tr('另一位','Another')});
    if(plan.locking){exercise('lock',src);exercise('swap',pair,true);exercise('unlock',src);}
    exercise('swap',pair);if(!plan.locking)exercise('swap',pair,true);
  }
  const summary=grid&&plan.swap?tr(`选择两处互换，也能移到空位。${plan.locking?'锁定后须先解锁。':''}`,`Swap positions or move to a vacancy.${plan.locking?' Unlock a position before moving it.':''}`):grid?tr(`每场 ${plan.rows} 排、每排 ${plan.columns} 个位置。点选空位登记，已占位置不可覆盖。`,`Select an available position in a ${plan.rows} × ${plan.columns} grid. Reservations stay separate by session.`):
    clip?tr('在同一媒体上标记片段，允许重叠，按起止点试听。','Save overlapping segments and play each within its own boundaries.'):
    plan.gapMinutes?tr(`同一天使用相同资源，前后须间隔至少 ${plan.gapMinutes} 分钟。`,`Leave at least ${plan.gapMinutes} minutes between bookings for the same resource on the same day.`):
    tr(`同日${[plan.resource,plan.secondary].filter(Boolean).join('或')}冲突时拒绝，首尾相接可排。`,`Do not double-book ${[plan.resource,plan.secondary].filter(Boolean).join(' or ')}. Adjacent times are allowed.`);
  const draft=draftFor(text,{title},{summary,roles:[{id:role,name:tr('使用者','Owner')}],
    entities:[{id:entityId,name:plan.resource,fields:[table(key,plan.resource,[...columns,col('cancelled',tr('已取消','Cancelled'),'bool'),...(plan.locking?[col('locked',tr('已锁定','Locked'),'bool')]:[])])]}],
    queries:[{id:'query.allocation.list',name:plan.resource,sourceFieldId:key,allowedRoles:[role],businessKey:{scope:entityId,columns:['id']}}],
    actions,scenarios:[{id:'scenario.allocation.range',name:grid?tr('按场次选位与检查占用','Select a position and check availability by session'):clip?tr('试听重叠片段并检查边界','Audition overlapping segments and check boundaries'):tr('排期与时段冲突检查','Schedule and check overlaps'),steps:reservationSteps},
      ...(steps.length?[{id:'scenario.allocation.exchange',name:tr('移动和互换位置','Move and exchange positions'),steps:steps.map((s,i)=>({...s,id:'step.allocation.x'+(i+1)}))}]:[])],presentation:{surface:plan}});
  draft.domain='allocation';return {draft,meta:{surface:plan}};
}

import {withStructuredIntake} from './collection-intake.mjs';
import {requireShape,draftFor,col,int,compare} from './process-kit.mjs';

function threshold(text){
  const times=[...text.matchAll(/(\d+)\s*(分钟|小时|秒|seconds?|minutes?|hours?|mins?)/giu)];
  if(times.length!==1||text.match(/\d+/gu)?.length!==1)return null;
  const [,n,unit]=times[0];const seconds=Number(n)*(/^(?:时|小时|h)/iu.test(unit)?3600:/^(?:分|m)/iu.test(unit)?60:1);
  return seconds>0&&seconds<=86400?seconds:null;
}
export function canStartTimer(b){
  const s=b?.text;
  return !!(b?.quickPrototype===true&&(b.intent??'requirements')==='requirements'&&!b.reference&&!b.intakeRequestId&&!b.images?.length&&!b.materials?.length&&
    typeof s==='string'&&s.length<=180&&/暂停|\bpause\b/iu.test(s)&&/继续|恢复|\bresume\b/iu.test(s)&&/提醒|提示|alert|notify|remind/iu.test(s)&&
    !/每|间隔|定时|多人|结束后|导入|导出|重复|后台|关闭|关掉|计费|并行|多个|不同|声音|短信|邮件|历史|统计|每天|不提醒|无需|不需要|不累计|不停|自动暂停|倒计时|[.,]\d|every|repeat|multiple|export|history|background|closed|email|charge|notification service|countdown|without|don't/iu.test(s)&&threshold(s));
}
export function withTimerIntake(workflow){
  return withStructuredIntake(workflow,{kind:'timer',prompt:()=>({promptVersion:'timer/1',instructions:`Extract only one personal foreground elapsed-time session: manual start, pause excludes paused time, resume adds active time, end, one on-page reminder at the explicit accumulated duration. Return one JSON object {"title":"short title in the user's language","seconds":integer target in seconds}. If the pause rule, interval, subject or any required behavior differs, return {"unsupported":true}.`}),
    compile:(text,response)=>({draft:compileTimer(text,response),meta:{}})});
}
export function compileTimer(text,response){
  requireShape(canStartTimer({text,quickPrototype:true})&&response?.seconds===threshold(text)&&Object.keys(response).length===2);
  const tr=(zh,en)=>/\p{Script=Han}/u.test(text)?zh:en;
  const target=response.seconds,id='entity.timer',role='role.owner';
  const field=k=>'field.timer.'+k,ref=k=>({field:field(k)}),eq=(key,n)=>compare('eq',ref(key),int(n));
  const initial={phase:0,last:0,elapsed:0,target,enabled:1,notified:0};
  const labels=tr(['状态','最近一次时间（秒）','有效时长（秒）','提醒时长（秒）','开启提醒','本次已提醒'],['Status','Last clock (s)','Active time (s)','Target (s)','Enabled','Notified']);
  const entities=[{id,name:response.title,fields:Object.entries(initial).map(([k,v],i)=>({...col(field(k),labels[i],'integer'),default:v}))}];
  const actions=[];
  function command(op,name,define){
    const clock=op+'.at',at={input:clock};const spent={if:[eq('phase',1),{add:[ref('elapsed'),{sub:[at,ref('last')]}]},ref('elapsed')]};
    const [conditions,updates]=define(spent);const inputs=[col(clock,tr('系统时间（秒）','System time (s)'),'integer')];
    if(op==='change')inputs.push(col('change.seconds',labels[3],'integer'));
    actions.push({id:'action.timer.'+op,name,entityId:id,inputFields:inputs,allowedRoles:[role],
      guard:{and:[compare('gte',at,ref('last')),...conditions]},effects:Object.entries({elapsed:spent,last:at,...updates}).map(([k,expr])=>({fieldId:field(k),expr:typeof expr==='number'?int(expr):expr}))});
  }
  const active={or:[eq('phase',1),eq('phase',2)]};
  command('start',tr('开始','Start'),()=>[[eq('phase',0)],{phase:1,elapsed:0,notified:0}]);
  command('pause',tr('暂停','Pause'),()=>[[eq('phase',1)],{phase:2}]);
  command('resume',tr('继续','Resume'),()=>[[eq('phase',2)],{phase:1}]);
  command('end',tr('结束','End'),()=>[[active],{phase:0}]);
  const duration={input:'change.seconds'};
  command('change',tr('调整提醒','Change reminder'),()=>[[compare('gte',duration,int(1)),compare('lte',duration,int(86400))],{target:duration,enabled:1}]);
  command('cancel',tr('取消提醒','Cancel reminder'),()=>[[eq('enabled',1)],{enabled:0}]);
  command('notify',tr('达到提醒时长','Reminder reached'),spent=>[[active,eq('enabled',1),eq('notified',0),compare('gte',spent,ref('target'))],{notified:1}]);
  const step=(op,at,n,deny=false)=>({id:`step.timer.${op}.${at}${deny?'d':''}`,actionId:'action.timer.'+op,input:{[op+'.at']:at},
    expect:deny?{status:'denied',worldUnchanged:true}:{status:'allowed',state:{[field('elapsed')]:n}}});
  const total=target+20,part=Math.floor(target/2);
  const summary=tr(`只计运行时长。暂停停表，继续累计。达到 ${target} 秒在打开的页面提醒一次，结束后可开始下一次。`,
    `Count active time only. Pause freezes the clock. Resume adds active time. One in-page reminder at ${target} seconds per session.`);
  return {...draftFor(text,response,{summary,entities,actions,roles:[{id:role,name:tr('使用者','Owner')}],queries:[],scenarios:[{
    id:'scenario.timer.pause',name:tr('暂停期间不计时，每次只提醒一次','Exclude pauses and notify once'),steps:[step('start',10,0),step('pause',10+part,part),step('resume',20+part,part),step('notify',total,target),step('notify',total,target,true),step('end',total,target)]}]}),domain:'session-timer'};
}

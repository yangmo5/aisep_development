import {publicTrial,guestRole} from '../shared/trial-roles.js';
// Presentation vocabulary only. Permissions, links and fields come from the trial.
const names=new Map(Object.entries({
  'community pet clinic vaccination':'社区宠物诊所接种管理','shared 3d print material and rep':'共享 3D 打印确认',
  id:'编号',nurse:'护士','unit price per dose':'每剂单价','remaining doses':'剩余剂数','receivable amount':'应收金额','dose count':'剂次','must be positive':'操作前须大于 0',cny:'元',
  'batch number':'批号',vaccine:'疫苗',pet:'宠物','vaccination date':'接种日期','order status':'订单状态','order key':'单号',
  'vaccine batch stock and prices':'批次库存','read vaccination orders':'接种单','read confirmed vaccination receivables':'应收明细',
  'receive vaccine batch':'批次入库','register vaccination order':'登记接种单','confirm vaccination order':'确认接种','cancel unconfirmed vaccination order':'取消未确认单',
  'community pet clinic vaccination orders and batch dose accounting':'社区宠物诊所接种与库存管理','simple network forum message board':'社区留言板','recorded credential':'试用凭据',
  'shared 3d print material and reprint confirmation':'共享 3D 打印 · 耗材与重印确认',submitter:'提交人',printer:'打印员','filament spool manager':'耗材管理员',
  'read shared print tasks':'共享打印任务','task key':'任务编号','material sufficient':'耗材充足','print started':'已开始打印','create shared print task':'新建打印任务','start shared print task':'开始打印',
  'registered member':'注册用户','registered user':'注册用户',member:'成员',user:'用户',administrator:'管理员',admin:'管理员',reviewer:'评审员',operator:'操作员',manager:'负责人',customer:'客户',clerk:'经办人',staff:'员工',reader:'读者',author:'作者',owner:'所有者',
  'sign in':'登录',login:'登录','log in':'登录','sign out':'退出登录','log out':'退出登录','register account':'注册','create account':'注册',register:'注册','login name':'用户名',username:'用户名',password:'试用密码',credential:'试用密码',
  'start a topic':'发布主题','post a reply':'回复','hide a reply':'隐藏回复','author name':'作者','topic list':'主题','moderator':'版主','visible replies of a topic':'可见回复','all user accounts':'用户管理','all messages':'全部留言',users:'用户',accounts:'账号',records:'记录',messages:'留言',tickets:'工单',orders:'订单','review history':'评审记录','record opinion':'提交意见',opinion:'意见',
  'topic title':'标题',title:'标题',name:'名称',subject:'主题',description:'描述',content:'内容',body:'正文',note:'备注',notes:'备注',detail:'详情',status:'状态','message body':'正文','reply body':'回复内容','account disabled':'禁用账号','message removed':'移除留言',
  'account identifier':'账号编号','message identifier':'记录编号','parent message identifier':'原记录编号','author account identifier':'作者编号',
  'disable or re-enable account':'停用或启用账号','mark or unmark message removed':'隐藏或恢复留言',
  'publish topic message':'发布主题', 'publish message':'发布留言','new ticket':'新建工单','create ticket':'新建工单','add comment':'添加评论', 'add note':'添加备注','add reply':'回复',
}));
const english=new Map(Object.entries({学生:'Student',同学:'Classmate',老师:'Teacher',教师:'Teacher',成员:'Member',审核通过:'Approve',已通过:'Approved',待审核:'Pending review',
  留言:'Post',发布留言:'Post a message',回复:'Reply',内容:'Content',正文:'Body',标题:'Title',创建人:'Author',作者:'Author',编号:'Number',换班申请:'Shift exchange request',组长:'Team lead',组员:'Team member'}));
export function trialCaption(name,t,{exact=false}={}){
  const value=String(name??'').trim();
  if(t.locale!=='zh-CN')return english.get(value)??value;
  const text=value.toLowerCase();
  if(names.has(text))return names.get(text);
  if(exact)return t.narrative?.(value)||value;
  const confirm=/^(submitter|printer|spool manager) (confirms|confirmed) (material and reprint|material|reprint)$/.exec(text);
  if(confirm){const subject=confirm[1]==='spool manager'?'耗材管理员':names.get(confirm[1]);
    return (confirm[2]==='confirmed'?subject+'已':'')+'确认'+({material:'耗材',reprint:'重印','material and reprint':'耗材与重印'})[confirm[3]];}
  if(/\badministrator$/.test(text))return '管理员';
  if(/^reply to /.test(text))return '回复';
  if(/^browse .*messages$/.test(text))return '留言';
  const pair=/^(all|add|create|edit|update|delete|remove|view|browse|submit|approve|reject|open|close|publish) (.+)$/.exec(text);
  if(pair && names.has(pair[2]))return ({all:'全部',add:'添加',create:'新建',edit:'编辑',update:'更新',delete:'删除',remove:'移除',view:'查看',browse:'浏览',submit:'提交',approve:'同意',reject:'拒绝',open:'打开',close:'关闭',publish:'发布'})[pair[1]]+names.get(pair[2]);
  return t.narrative?.(value)||value;
}
export function participantName(data,roleId,number,t){
  if(roleId===null&&(!publicTrial(data)||data.roles?.some(guestRole)))return t.locale==='zh-CN'?'未分配角色':'No role assigned';
  if(roleId===null)return t.locale==='zh-CN'?'游客':'Guest';
  const role=data.roles.find(r=>r.id===roleId);
  const name=trialCaption(role?.name??roleId,t);
  if(data.surface?.plan?.kind==='flow'){
    const person=data.surface.people.find(p=>p.roleId===roleId&&p.number===number);
    if(person)return data.roles.length===1?person.display:`${name} · ${person.display}`;
  }
  if(!data.participants?.some(p=>p.roleId===roleId&&p.number>1))return name;
  if(data.surface?.plan?.mode==='duty'&&roleId==='role.member'){
    const id=number===1?'trial.actor.role.member':`trial.person.${number}.role.member`;
    const person=data.surface.members?.find(m=>m.id===id);
    if(person)return `${name} · ${person.name} #${number}`;
  }
  const letter=number<=26?String.fromCharCode(64+number):number;
  return name+' '+(t.locale==='zh-CN'?(['','甲','乙','丙','丁','戊','己','庚','辛','壬','癸'][number]??number):letter);
}
export function renderFlowCheck(data,{el,t,tr,open}){
  const check=data.flowCheck;
  if(!check || !check.scenarios.length)return null;
  const failed=check.status==='failed',count=check.scenarios.filter(s=>s.status==='passed').length;
  const block=el('details','lr-check'+(failed?' has-issue':''));block.dataset.testid='flow-check';
  const rules=check.business??[],conflicts=rules.filter(b=>b.status==='conflict'),unknown=rules.filter(b=>b.status==='unverified');
  const label=conflicts.length?tr(`有 ${conflicts.length} 条规则与需求不符`,`Rule conflicts · ${conflicts.length}`):failed?tr('有流程未跑通，查看原因','Some steps failed. Review details'):check.status==='passed'
    ?tr(`已回放 ${count} 个场景`,`Replayed ${count} scenarios`):tr('部分场景需手动核对','Some scenarios need review');
  block.append(el('summary','',label),el('p','',tr('使用场景自带的试用数据。不会改变当前记录，也不代表用户验收。','Uses separate example data. Current records stay unchanged. User acceptance remains open.')));
  if(conflicts.length)block.open=true;
  for(const b of conflicts){
    const display=v=>b.path!=='share.scope'?v:v==='all'?tr('全部可见记录','all authorized entries'):tr('筛选后的记录','filtered entries');
    block.append(el('p','lr-issue',tr(`「${b.label}」按需求应为 ${display(b.expected)}，当前为 ${display(b.actual)}。请在对话中说明要改的规则。`,
      `“${b.label}” should use ${display(b.expected)}. The prototype uses ${display(b.actual)}. Describe the correction in chat.`)));
  }
  if(unknown.length)block.append(el('p','',tr(`原话依据尚未核实 · ${[...new Set(unknown.map(b=>b.label))].join('、')}`,`Please verify against the request · ${[...new Set(unknown.map(b=>b.label))].join(', ')}`)));
  if(!data.businessCheck&&check.status==='passed'&&!check.scenarios.some(s=>s.independent))block.append(el('p','',tr('这里只回放了示例，未独立核对业务结果。请试一组你知道答案的数据。','These samples have no independent result check. Try an example with a known outcome.')));
  for(const scenario of [...check.scenarios].sort((a,b)=>Number(b.status==='failed')-Number(a.status==='failed'))){
    const section=el('section');
    const seq=scenario.steps.map(s=>trialCaption([...data.commands,...data.queries].find(o=>o.id===s.operationId)?.name??s.operationId,t));
    const heading=el('strong','',t.locale==='zh-CN'&&seq.length&&!scenario.independent?[...new Set(seq)].join(' → '):t.narrative(scenario.name));
    section.append(heading);
    if(scenario.seeded)section.append(el('span','lr-seed',tr('独立样例','Separate seed')));
    if(scenario.reason)section.append(el('p','lr-issue',scenario.reason==='example'?tr('未找到合适的示例输入，请在原型中核对。','No suitable example input. Please check in the prototype.'):scenario.reason==='incompatible-roles'?tr('同一人需要多个角色，当前无法切换。','A person needs multiple roles that cannot be selected together.'):tr('场景未能执行。','The scenario could not run.')));
    for(const [i,step] of scenario.steps.entries()){
      const line=el('div',step.reason?'lr-issue':'');
      const person=participantName(data,step.roleId,step.number,t);
      const result=step.kind==='projection'?(step.matchesExpected?tr('结果符合样例预期','Matches the sample'):tr('结果与样例预期不符','Sample result mismatch')):
        step.reason==='participant'?tr('缺少可选的试用身份','No matching trial identity'):
        step.reason==='readback'?tr('换人读回的内容或范围不符','Readback or visibility mismatch'):
        step.reason==='no-change'?tr('操作完成但数据未变','The action left data unchanged'):
        step.reason==='operation'?tr('缺少这项操作','Operation unavailable'):
        step.reason==='denied-write'?tr('拒绝后数据发生变化','Records changed on denial'):
        step.reason && step.expected==='denied' && step.status==='allowed'?tr('预期拒绝，实际已执行','Expected denial, but the operation ran'):
        step.reason && step.expected==='allowed' && step.status==='denied'?tr('预期通过，实际被拒绝','Expected success, but the operation was denied'):
        step.reason?tr('结果与预期不符','Result differed from expectation'):
        !step.expected?tr('未声明预期结果，需核对','No expected result specified. Review manually'):

        step.status==='denied'?tr('已拒绝，记录未改动','Denied, no change'):
        step.status==='allowed'?tr('已执行','Ran'):tr('待核对','Review');
      const action=step.distinctField?tr(`只改变${step.distinctField}后再确认`,`Decide with only ${step.distinctField} changed`):readbackLabel(step.stage,tr)??seq[i];
      line.textContent=`${i+1}. ${step.kind==='projection'?tr('本地试算','Local example'):person} · ${action} · ${result}`;
      if(step.reason && step.reason!=='operation' && step.operationId){const b=el('button','btn ghost small',tr('查看操作','Inspect'));b.type='button';b.onclick=()=>open(step.operationId);line.append(b);}
      section.append(line);
    }
    block.append(section);
  }
  return block;
}

function readbackLabel(stage,tr){
  if(!stage)return;
  const label={
    setThreshold:['修改试用阈值','Adjust the trial threshold'],thresholdIntact:['核对原记录未改变','Check the record stayed unchanged'],
    removeRow:['删除示例记录','Remove sample entry'],removedRow:['核对记录已移除','Check removal'],removedHistory:['核对修改历史已移除','Check history removal'],removedLog:['核对事件记录已移除','Check event removal'],
    elapsedEdge:['核对提醒前一天和当天','Check both sides of the reminder date'],latestRow:['核对补录旧日期和同日追加的顺序','Check earlier entries and same-day ties'],
    shareCount:['检查两条记录中的占比从 50% 变为 100%','Check a share changing from 50% to 100% on two records'],computedValue:['按输入单位核算单步结果','Check the single operation in display units'],
    eventOrder:['核对次数与最近一次的操作人','Check the count and most recent operator'],
    createRow:['保存一条示例记录','Save a sample entry'],savedRow:['逐列核对保存结果','Read back the saved fields'],
    logOnce:['登记一次操作','Record the first event'],firstLog:['换人核对日期和操作人','Check the date and operator as another user'],
    logAgain:['另一人尝试在同一天登记','Another user tries the same day'],logLater:['改在次日登记','Record the following day'],
    readLog:['核对两次登记的对象、日期和操作人','Verify both records, dates and operators'],parentIntact:['核对原记录未被改写','Check the parent stayed intact'],
    setDay:['更新记录日期','Update the date'],updatedDay:['核对新日期与其他字段','Read back the date and other fields'],
    editRow:['修改指定记录','Update the selected entry'],updatedRow:['检查修改后的记录','Read back the change'],
    restrictedStage:['尝试用没有权限的身份修改状态','Try a status change as a restricted role'],stageIntact:['核对拒绝后状态未变','Check the original status after refusal'],
    setStage:['变更状态','Change status'],updatedStage:['核对新状态','Read back status'],snapshots:['核对历史版本和修改人','Check past versions and their authors'],
    receive:['接收方查看原记录','Recipient reads the original'],isolated:['其他人看不到该记录','Another user cannot see this record'],
    reply:['回复发起人','Reply to sender'],returned:['对方查看结果','Other participant sees the result'],other:['另选一人发送','Send to a different person'],
    separate:['只看到自己的会话','Only their own thread is visible'],retained:['原会话未混入其他内容','Original thread stays separate'],
    unassigned:['非接收人尝试操作','Unassigned person attempts action'],repeat:['再次操作同一条','Repeat the action'],
    invited:['成员看到自己的小组','Member finds own group'],closed:['未加入的人看不到小组','Uninvited user sees no group'],
    groupRead:['成员读到小组内容','Member reads post'],groupReturned:['其他成员读到回复','Another member reads reply'],
    private:['非成员读不到内容','Outsider cannot read posts'],notInvited:['非成员尝试发言','Outsider attempts to post'],
    directOnly:['小组内容与个人对话分开','Group and direct notes stay separate'],
    otherAfter:['处理后未分配人仍看不到','Other user still sees no record'],pending:['查看两人的记录','Inspect both submissions'],
    original:['原申请人的结果不变','Check original decision'],resubmit:['改变单个条件再提交','Submit one different value'],decision:['查看新结果','Inspect new decision'],
    duplicate:['提交相同条件','Submit the same combination'],conflict:['确认冲突项','Try the conflicting decision'],unchanged:['核对原记录未改动','Check the original stayed unchanged']}[stage];
  if(label)return tr(...label);
}
export function populateParticipants(select,data,pending,t,change){
  const chosen=pending??data;
  const board=data.surface?.plan?.kind==='roster'?data.surface:null;
  const capacity=board?.plan.mode==='duty'?Math.max(2,board.members.length+1):board&&Math.max(2,...[null,...board.rows].map(row=>board.plan.slots.reduce((sum,s,i)=>sum+(row?.['cap'+(i+1)]??s.capacity),0)));
  const people=(chosen.roleId===null || publicTrial(data)?[{roleId:null,number:1},...data.participants]:data.participants).filter(({roleId,number})=>
    !capacity||roleId!=='role.member'||number<=capacity+1||number===chosen.participant);
  for(const {roleId,number} of people){
    const key=number===1?(roleId??''):`${roleId}#${number}`;
    select.append(new Option(participantName(data,roleId,number,t),key,false,chosen.roleId===roleId && (chosen.participant??1)===number));
  }
  select.addEventListener('change',()=>{
    const {roleId,number}=people[select.selectedIndex];change({kind:'role',roleId,participant:number});
  });
}

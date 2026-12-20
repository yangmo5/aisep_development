import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../agent-v1/server/store.mjs';
import {createTempDir,removeTempDir} from '../agent-v1/tests/helpers.mjs';
import {createSpaceRecord,readSpaceRecord} from '../agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {validateDraft} from '../agent-v1/server/requirements/space/drafting/draft-schema.mjs';
import {compileDraft} from '../agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../agent-v1/server/requirements/space/drafting/draft-gate.mjs';
import {compileProcess,canStartProcess} from '../agent-v1/server/core/process-draft.mjs';
import {approvalChange} from '../agent-v1/server/core/approval-change.mjs';
import {parseApprovalRequest} from '../agent-v1/ui/shared/approval-request.js';

const text='员工填写金额、用途和日期提交报销。达到1000元需要主管审批，否则直接待付款。主管驳回必须写明原因。财务负责付款，按月统计报销。';
const plan={kind:'approval',title:'费用报销',record:'报销单',fields:[{name:'金额',type:'money'},{name:'用途',type:'text',example:'差旅'},{name:'日期',type:'date'}],
  submit:{role:'员工',name:'申请报销'},review:{role:'主管',name:'批准',pending:'待审批',field:'金额',at:1000},
  reject:{name:'驳回',state:'已驳回',reason:'驳回原因'},finish:{role:'财务',name:'付款',ready:'待付款',done:'已付款'},monthly:{date:'日期',measure:'金额'}};
function install(t,request=text,answer=plan){
  const draft=compileProcess(request,answer);
  const validation=validateDraft(draft,{inputText:request});assert.equal(validation.valid,true,JSON.stringify(validation.diagnostics.slice(0,4)));
  const {space}=compileDraft(draft);
  const gate=validateCompiledSpace(space,{trajectoryId:space.trajectories[0]?.id});assert.equal(gate.ok,true,JSON.stringify(gate.diagnostics.slice(0,4)));
  const root=createTempDir('aisep-process-');t.after(()=>removeTempDir(root));
  const store=new Store({dataRoot:root}),dir=store.projectDir(store.createProject({title:answer.title}).id);
  createSpaceRecord(dir,space);
  let trial=readPrototypeTrial(dir,{});
  const send=payload=>trial=updatePrototypeTrial(dir,{}, {...payload,requestId:`submit-${trial.revision}`,version:trial.version,expectedRevision:trial.revision,working:trial.working});
  const as=role=>send({kind:'role',roleId:trial.roles.find(r=>r.name===role).id});
  function doAction(name,args,expected='allowed'){
    const cmd=trial.commands.find(a=>a.name===name);assert.ok(cmd,name);
    assert.equal(cmd.inputs.length,args.length,name);
    const old=trial.worldHash;
    const input=Object.fromEntries(cmd.inputs.map((field,i)=>[field.id,args[i]]));
    const {last}=send({kind:'command',roleId:trial.roleId,actionId:cmd.id,input});
    assert.equal(last.status,expected,JSON.stringify(last));if(expected==='denied')assert.equal(trial.worldHash,old);
    return trial.recordBoard;
  }
  return {dir,as,doAction,read:()=>trial=readPrototypeTrial(dir,{})};
}
test('a typed approval process compiles to native actions, guarded handoffs and monthly results',t=>{
  const {read,as,doAction:run}=install(t);
  assert.deepEqual(read().roles.map(r=>r.name),['员工','主管','财务']);
  assert.equal(read().recordBoard.approval.unit,'cent');assert.equal(read().recordBoard.approval.threshold,100000);
  const submit=(key,cents,date='2026-06-15')=>run('申请报销',[key,cents,'差旅',date]);
  assert.equal(submit('R1',99999).rows[0].status,'待付款');
  assert.equal(submit('R2',100000).rows[1].status,'待审批');
  submit('R3',280000,'2026-07-01');
  run('批准',['R2'],'denied');as('财务');run('付款',['R2'],'denied');as('主管');
  run('驳回',['R3','   '],'denied');run('驳回',['R3','收据不全']);run('批准',['R2']);
  as('财务');run('付款',['R2']);run('付款',['R2'],'denied');
  const board=read().recordBoard;
  assert.deepEqual(board.rows.map(r=>r.status),['待付款','已付款','已驳回']);
  assert.deepEqual(board.monthly.rows.map(({month,count,total,completed})=>[month,count,total,completed]),[['2026-07',1,280000,0],['2026-06',2,199999,100000]]);
});
test('do not simplify unsupported or contradictory policies, including an exclusive threshold',()=>{
  assert.equal(canStartProcess({text,quickPrototype:true}),true);
  for(const extra of [{quickPrototype:false},{materials:[{}]},{images:[{}]},{text:text+'需要对接真实银行和发票接口。'},{text:text+'每个员工只能查看自己的单据。'}])assert.equal(canStartProcess({text,quickPrototype:true,...extra}),false);
  for(const changed of [{review:{...plan.review,at:2000}},{reject:null},{monthly:null},{finish:{...plan.finish,role:'主管'}},{fields:plan.fields.slice(0,2)}])assert.throws(()=>compileProcess(text,{...plan,...changed}));
  assert.throws(()=>compileProcess(text.replace('达到','超过'),plan));
});
test('money threshold preview can be adopted without mutating previous submissions or other fields',t=>{
  const {read,dir,doAction:run}=install(t);
  run('申请报销',['R1',150000,'差旅','2026-06-15']);
  const {working:{revision,hash},worldHash}=read();const working={revision,hash};const selection=parseApprovalRequest('1000元有点低，把主管审批门槛改成2000元吧。');
  assert.equal(selection?.threshold,200000);assert.equal(selection.unit,'cent');
  const request={mode:'preview',working,selection};const preview=approvalChange(dir,request);
  assert.equal(read().worldHash,worldHash);assert.equal(readSpaceRecord(dir).revision,working.revision);
  assert.ok(preview.checks.some(row=>row.quantity===150000 && row.before==='待审批' && row.after==='待付款'));
  assert.deepEqual(preview.impact,{visible:1,different:1,examples:[{id:'R1',quantity:150000,before:'待审批',after:'待付款'}]});
  assert.deepEqual(read().recordBoard.basis,{original:text,changes:[]});
  approvalChange(dir,{...request,mode:'adopt',requestId:'change-scenario',receipt:preview.receipt});
  assert.deepEqual(read().recordBoard.basis,{original:text,changes:[{revision:working.revision+1,text:selection.request}]});
  assert.equal(read().worldHash,worldHash);
  assert.deepEqual(run('申请报销',['R2',150000,'差旅','2026-06-15']).rows.map(r=>r.status),['待审批','待付款']);
});

test('smart intake installs an untouched user message and process via the normal Studio route',async t=>{
  const {startServer}=await import('../agent-v1/server/index.mjs');
  const dataRoot=createTempDir('aisep-process-http-');t.after(()=>removeTempDir(dataRoot));
  const calls=[];
  const modelClient={defaultSelection:{},async chat(messages,tools){
    calls.push(messages);if(calls.length>1)throw Error('Unexpected fallback');
    return {content:JSON.stringify(plan)};
  }};
  const server=await startServer({host:'127.0.0.1',port:0,dataRoot,modelClient,enableTitleGeneration:false,engine:'v2',env:{},loadEnv:false,
    canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
  try{
    const post=async(route,body)=>{const r=await fetch(server.baseUrl+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const json=await r.json();assert.ok(r.ok,JSON.stringify(json).slice(0,360));return json;};
    const {project}=await post('/api/projects',{title:'Smoke'});
    const {turn}=await post(`/api/projects/${project.id}/requirement-space/conversation`,{requestId:'process-intake-test',intent:'requirements',quickPrototype:true,text,materials:[]});
    assert.equal(turn.status,'prototype',turn.result?.code);assert.equal(turn.result.meta.promptVersion,'process/1');
    assert.equal(calls.length,1);assert.equal(calls[0].at(-1).content,text);
    const dir=server.store.projectDir(project.id);const trial=readPrototypeTrial(dir,{});
    assert.equal(trial.recordBoard.approval.threshold,100000);assert.equal(trial.recordBoard.rows.length,0);
    assert.equal(server.store.listRuns(project.id).filter(r=>r.scope!=='requirements_candidate_only').length,0);
  }finally{await server.close();}
});

const loanText='管理员登记工具名称、编号和可用数量。工人选择工具，填写借用人和数量后提交借用。管理员确认借出才扣可用数量，库存不足不能借出。管理员确认归还加回原数量，不可重复归还。双方都可以查借用单和工具余量。';
const loanPlan={kind:'loan',title:'工具借用',resource:'工具',record:'借用单',itemId:'编号',itemName:'工具名称',available:'可用数量',
  borrower:'借用人',quantity:'数量',register:{role:'管理员',name:'登记工具'},submit:{role:'工人',name:'申请借用',pending:'待借出'},
  issue:{role:'管理员',name:'借出',state:'借出中'},receive:{role:'管理员',name:'归还',state:'已归还'}};
test('resource checkout reserves nothing at submission, debits once on issue and credits exactly once on return',t=>{
  assert.equal(canStartProcess({text:loanText,quickPrototype:true}),true);
  const {read,as,doAction:run}=install(t,loanText,loanPlan);
  assert.equal(read().roles[0].name,'管理员');
  const stock=()=>read().recordBoard.related[0].rows.map(r=>r.available);
  run('登记工具',['A','卡尺',3]);run('登记工具',['B','扳手',2]);
  run('登记工具',['A','重复',20],'denied');run('登记工具',['D',' ',2],'denied');run('登记工具',['E','工具',-1],'denied');
  as('工人');run('申请借用',['R0','Z','李和',1],'denied');run('申请借用',['R1','A','小林',2]);
  run('申请借用',['R2','A','林二',2]);run('借出',['R1'],'denied');run('归还',['R1'],'denied');assert.deepEqual(stock(),[3,2]);
  as('管理员');run('借出',['R8'],'denied');run('归还',['R1'],'denied');run('借出',['R1']);
  assert.deepEqual(stock(),[1,2]);run('借出',['R1'],'denied');run('借出',['R2'],'denied');assert.deepEqual(stock(),[1,2]);
  run('归还',['R1']);run('归还',['R1'],'denied');assert.deepEqual(stock(),[3,2]);run('借出',['R2']);assert.deepEqual(stock(),[1,2]);
  assert.deepEqual(read().recordBoard.rows.map(r=>r.status),['已归还','借出中']);
});
test('do not impose whole-return or delayed issue rules when the user asks for a different policy',()=>{
  for(const extra of ['分批归还。','提交时即扣库存。','有逾期罚款。','只看自己的借用单。','申请后自动发邮件。'])assert.throws(()=>compileProcess(loanText+extra,loanPlan));
  assert.throws(()=>compileProcess(loanText,{...loanPlan,issue:{...loanPlan.issue,role:'工人'}}));
});

const receiveText='采购员按组织、订单号、物料、批准数量登记已批准订单行。仓管员收货，待检和放行量合计不得超订，待检不增加可用库存。同一组织回执号重发同一收货要返回第一次的结果，不改变数量。检验员一次性质检，放行量和拒收量之和等于收货量。拒收释放采购占用，只有放行部分入可用库存，不得重复质检。所有角色可查订单、收货、采购累计和库存。';
const receivePlan={kind:'receiving',title:'来料管理',record:'收货记录',orders:'采购行',inventory:'可用库存',organization:'组织',orderId:'订单号',material:'物料',limit:'批准数量',
  receiptId:'回执号',quantity:'收货数量',released:'放行数',rejected:'拒收数',pendingQty:'待检数',occupied:'采购累计',available:'可用库存',
  order:{role:'采购员',name:'登记订单'},receive:{role:'仓管员',name:'登记收货',pending:'待检'},inspect:{role:'检验员',name:'质检',done:'已质检'}};
test('receiving keeps organization, receipt, order line and stock identities separate across retries, splits and replenishment',t=>{
  assert.ok(canStartProcess({text:receiveText,quickPrototype:true}));
  const {read,doAction:run,as}=install(t,receiveText,receivePlan);
  const orders=()=>read().recordBoard.related.find(r=>r.queryId.endsWith('.orders')).rows;
  const inventory=()=>read().recordBoard.related.find(r=>r.queryId.endsWith('.stock')).rows;
  const check=(held,released,available)=>{
    const line=orders().find(r=>r.organization==='X'&&r.orderId==='PO1'&&r.material==='P');
    assert.deepEqual([line.pendingQty,line.released,line.occupied],[held,released,held+released]);
    assert.equal(inventory().find(r=>r.organization==='X'&&r.material==='P').available,available);
  };
  run('登记订单',['X','PO1','P',100]);run('登记订单',['X','PO1','Q',10]);run('登记订单',['X','PO2','P',40]);run('登记订单',['Y','PO1','P',80]);
  assert.equal(inventory().length,3);run('登记订单',['X','PO1','P',100],'denied');
  const line=['X','R1','PO1','P',60];run('登记收货',line,'denied');as('仓管员');
  run('登记收货',['X','R1','PO2','Q',1],'denied');run('登记收货',line);check(60,0,0);
  const original=read().last;assert.deepEqual(original.receipt,{organization:'X',receiptId:'R1',orderId:'PO1',material:'P',quantity:60,status:'待检'});
  run('登记收货',line);assert.deepEqual(read().last.receipt,original.receipt);assert.equal(read().worldHash,original.after);check(60,0,0);
  run('登记收货',['X','R1','PO1','P',59],'denied');run('登记收货',['Y','R1','PO1','P',70]);check(60,0,0);
  run('质检',['X','R1',54,6],'denied');as('检验员');run('质检',['X','R1',55,6],'denied');run('质检',['X','R1',61,-1],'denied');
  run('质检',['X','R1',54,6]);check(0,54,54);run('质检',['X','R1',54,6],'denied');check(0,54,54);
  as('仓管员');run('登记收货',['X','R2','PO1','P',47],'denied');run('登记收货',['X','R2','PO1','P',46]);check(46,54,54);
  const afterInspection=read().worldHash;run('登记收货',line);assert.deepEqual(read().last.receipt,original.receipt);assert.equal(read().worldHash,afterInspection);
  run('登记收货',['X','R3','PO2','P',40]);as('检验员');run('质检',['X','R3',10,30]);check(46,54,64);
  assert.equal(inventory().find(r=>r.organization==='Y').available,0);
  assert.equal(read().recordBoard.rows.length,4);
});
test('receipt retry policy distinguishes a resend from two independent receipts',async()=>{
  const {retryPolicy}=await import('../agent-v1/server/knowledge/practices.mjs');
  assert.equal(retryPolicy([{kind:'user_stated',text:receiveText}],'receipt'),'original');
  for(const extra of ['允许超订10%。','分批质检。','重复回执应当拒绝。','按仓库区分库存。'])assert.throws(()=>compileProcess(receiveText+extra,receivePlan));
});

for(const [name,request,answer] of [['approval',text,plan],['loan',loanText,loanPlan],['receiving',receiveText,receivePlan]]){
  test(`${name} examples explicitly run in an empty trial only and local checks never change the stored world`, async t=>{
    const {read,dir}=install(t,request,answer);
    const {checkPrototypeProcess}=await import('../agent-v1/server/requirements/space/hci/prototype-trials.mjs');
    const initial=read();assert.equal(initial.recordBoard.samples?.available,true);
    const send=(kind,tag,other={})=>{
      const trial=read();return updatePrototypeTrial(dir,{}, {kind,working:trial.working,version:trial.version,expectedRevision:trial.revision,requestId:`sample-${tag}`,...other});
    };
    const checks=checkPrototypeProcess(dir);assert.equal(checks.checks.length>=5,true);assert.ok(checks.checks.every(c=>c.passed===true),JSON.stringify(checks));
    assert.deepEqual(read(),initial);
    assert.throws(()=>send('examples','custom',{input:{}}),/sample|example|trial/i);
    const filled=send('examples','first');assert.notEqual(filled.worldHash,initial.worldHash);
    assert.equal(filled.history.length,0);assert.equal(filled.last,null);assert.deepEqual(filled.inputs,{});
    assert.equal(filled.recordBoard.samples.available,false);assert.equal(filled.recordBoard.samples.count,filled.recordBoard.rows.length);
    assert.ok(filled.recordBoard.rows.length>=2);assert.ok(filled.recordBoard.links.some(l=>filled.recordBoard.rows.some(r=>r.status===l.when)));
    if(name==='approval'){
      assert.deepEqual([...new Set(filled.recordBoard.rows.map(r=>r.status))].sort(),['待审批','待付款','已付款','已驳回'].sort());
      assert.equal(filled.recordBoard.monthly.rows.length,2);
    }
    assert.throws(()=>send('examples','refill'),e=>e.code==='TRIAL_EXAMPLES_UNAVAILABLE');
    assert.deepEqual(checkPrototypeProcess(dir),checks);assert.deepEqual(read(),filled);
    const reset=send('reset','reset');assert.equal(reset.worldHash,initial.worldHash);assert.equal(reset.recordBoard.samples.available,true);
  });
}

test('a multi-role submission can change a text bound and threshold in either order while previous rows remain intact',async t=>{
  const {textRuleChange}=await import('../agent-v1/server/core/text-rule-change.mjs');
  const {dir,read,doAction:run}=install(t);
  const current=()=>{const {hash,revision}=read().working;return {hash,revision};};
  run('申请报销',['A',150000,'出差交通及住宿预付款','2026-05-08']);
  const before=read();assert.deepEqual(before.recordBoard.textFields.map(f=>f.label),['用途']);
  function change(command,selection,tag){const preview={mode:'preview',locale:'zh-CN',working:current(),selection};const response=command(dir,preview);
    const preserved=read().worldHash;command(dir,{...preview,mode:'adopt',receipt:response.receipt,requestId:`apply-${tag}`});assert.equal(read().worldHash,preserved);return response;}
  const edits=change(textRuleChange,{field:'f2',max:5,request:'把用途上限改成5字'},'purpose');
  assert.equal(edits.actions[0].after.max,5);assert.equal(read().recordBoard.textFields[0].max,5);
  run('申请报销',['B',150000,'这是六个字啊','2026-05-09'],'denied');
  change(approvalChange,parseApprovalRequest('审批门槛改成2000元'),'money');
  run('申请报销',['B',150000,'这是六个字啊','2026-05-09'],'denied');
  change(textRuleChange,{field:'f2',max:8,request:'把用途上限改成8字'},'more');
  const board=run('申请报销',['B',150000,'这是六个字啊','2026-05-09']);
  assert.equal(board.rows[0].f2,'出差交通及住宿预付款');assert.deepEqual(board.rows.map(r=>r.status),['待审批','待付款']);
  for(const bad of ['requestId','f3','f1','reason','submit.f2'])assert.throws(()=>textRuleChange(dir,{mode:'preview',locale:'zh-CN',working:current(),selection:{field:bad,max:7}}));
});

const workflowText='住户提交工单，填写房号和报修日期。工程师接单后才能完工，完工必须填写处理说明。住户能确认结单或填写退回原因要求重修，重修回到处理中状态。';
const workflowPlan={kind:'workflow',title:'房屋报修',record:'工单',fields:[{name:'房号',type:'text',example:'3幢502'},{name:'报修日期',type:'date'}],
  submit:{name:'提交工单',role:'住户',state:'待接单',quote:'住户提交工单'},
  transitions:[{role:'工程师',name:'接单',from:'待接单',to:'处理中',quote:'工程师接单'},
  {role:'工程师',name:'完工',from:'处理中',to:'已完工',quote:'完工必须填写处理说明',fields:[{name:'处理说明',example:'已检查所有管线并重新封堵，复测无漏水。'.repeat(4)}]},
  {role:'住户',name:'结单',from:'已完工',to:'已结单',quote:'住户能确认结单'},
  {role:'住户',name:'要求重修',from:'已完工',to:'处理中',quote:'填写退回原因要求重修',fields:[{name:'退回原因',example:'问题仍在'}]}]};
test('a role and transition graph supports a return cycle, distinct mandatory fields and a terminal outcome',async t=>{
  assert.equal(canStartProcess({text:workflowText,quickPrototype:true}),true);
  const {read,dir,as,doAction:run}=install(t,workflowText,workflowPlan);
  assert.equal(read().recordBoard.links.length,4);run('提交工单',['X1','501','2026-07-15']);
  run('接单',['X1'],'denied');as('工程师');run('完工',['X1','已解决'],'denied');run('接单',['X1']);run('完工',['X1','   '],'denied');run('完工',['X1','已抹灰']);
  as('住户');run('要求重修',['X1',' '],'denied');run('要求重修',['X1','再补涂料']);
  as('工程师');run('完工',['X1','已补涂料']);as('住户');run('结单',['X1']);run('要求重修',['X1','重做'],'denied');
  assert.ok(Object.values(read().recordBoard.rows[0]).includes('已补涂料'));assert.equal(read().recordBoard.rows[0].status,'已结单');
  const {checkPrototypeProcess}=await import('../agent-v1/server/requirements/space/hci/prototype-trials.mjs');
  const checks=checkPrototypeProcess(dir);assert.ok(checks.checks.length>=6 && checks.checks.every(c=>c.passed));
});
test('incomplete or ungrounded workflow graphs are left for the full dialogue',()=>{
  assert.throws(()=>compileProcess(workflowText,{...workflowPlan,transitions:[...workflowPlan.transitions,{name:'转派',role:'总监',from:'待接单',to:'解决',quote:'转派'}]}));
  assert.throws(()=>compileProcess(workflowText,{...workflowPlan,transitions:workflowPlan.transitions.slice(1)}));
  for(const text of [workflowText+'只有本人能看。',workflowText+'还要按天统计。',workflowText+'保修期30天。',workflowText+'推送到手机。'])assert.throws(()=>compileProcess(text,workflowPlan));
  assert.equal(canStartProcess({quickPrototype:true,text:'做个打卡记录表，可以提交和删除。'}),false);
});

test('a user quantity unit stays distinct from an unrelated count when displaying and changing a threshold',async t=>{
  const {approvalAmount}=await import('../agent-v1/ui/shared/approval-request.js');
  const source='组长提交加班申请，填写时长和日期。达到8小时需要经理审批，否则直接待登记。人事登记。';
  const input={kind:'approval',title:'加班',record:'申请',fields:[{name:'时长',type:'integer'},{name:'日期',type:'date'}],submit:{role:'组长',name:'提交'},review:{role:'经理',name:'同意',pending:'待审批',field:'时长',at:8},finish:{role:'人事',name:'登记',ready:'待登记',done:'已登记'}};
  const {dir,read}=install(t,source,input);
  const {recordBoard:{approval},working:{hash,revision}}=read();assert.equal(approvalAmount(approval,8,c=>c),'8 小时');
  const preview=text=>approvalChange(dir,{working:{hash,revision},selection:parseApprovalRequest(text),mode:'preview'});
  for(const text of ['审批门槛改为6件','审批门槛从8小时改为6天'])assert.throws(()=>preview(text));
  assert.equal(preview('审批门槛从8小时改为6小时').next,6);
  assert.equal(preview('Change the approval threshold from 8 hours to 6 hours').next,6);
});

test('process input metadata carries exact units into detailed mode and rejects impossible dates without writes',t=>{
  const {read,doAction:run}=install(t);
  const fields=read().commands.find(c=>c.name==='申请报销').inputs;
  assert.equal(fields[1].display,'money');assert.equal(fields[3].display,'date');
  run('申请报销',['A',10000,'用车','2026-02-29'],'denied');
  assert.equal(read().recordBoard.rows.length,0);
  run('申请报销',['A',10000,'用车','2028-02-29']);
  assert.equal(read().recordBoard.monthly.rows[0].month,'2028-02');
});

test('visible activity attaches to the current role and exact business key without copying submitted fields',t=>{
  const {read,as,doAction:run}=install(t);
  run('申请报销',['申01',100000,'不可放进操作摘要','2026-08-01']);
  run('申请报销',['申02',150000,'另一次','2026-08-01']);
  const own=read().recordBoard.activity;
  assert.deepEqual(own.map(a=>a.key),['申01','申02']);assert.ok(!JSON.stringify(own).includes('不可放进操作摘要'));
  as('主管');assert.deepEqual(read().recordBoard.activity,[]);
  run('驳回',['申01',' '],'denied');run('批准',['申01']);
  assert.deepEqual(read().recordBoard.activity.map(a=>[a.key,a.status]),[['申01','denied'],['申01','allowed']]);
  as('员工');assert.deepEqual(read().recordBoard.activity,own);
});

test('sample records vary by field, and a missing requested field cannot be compiled as a successful approval',t=>{
  assert.throws(()=>compileProcess(text,{...plan,fields:plan.fields.filter(f=>f.name!=='用途')}));
  const {read,dir}=install(t),before=read();
  const trial=updatePrototypeTrial(dir,{}, {kind:'examples',working:before.working,version:before.version,expectedRevision:before.revision,requestId:'varied-examples'});
  assert.ok(new Set(trial.recordBoard.rows.map(r=>r.f2)).size>2);
  assert.equal(trial.recordBoard.activity.length,0);
});

test('raising a threshold beyond the original synthetic amount and shortening a text example keep every expected outcome and all trial entries',async t=>{
  const {textRuleChange}=await import('../agent-v1/server/core/text-rule-change.mjs');
  const {read,doAction:run,dir}=install(t);run('申请报销',['E1',270000,'交通费','2026-07-14']);
  const original=read(),initial=readSpaceRecord(dir).space.trajectories;
  for(const [i,[command,selection]] of [
    [approvalChange,parseApprovalRequest('把审批门槛改成5000元')],
    [textRuleChange,{field:'f2',max:1,request:'把用途上限改成1字'}],
    [approvalChange,parseApprovalRequest('审批门槛改为9000元')],
  ].entries()){
    const {hash,revision}=read().working;
    const body={mode:'preview',locale:'zh-CN',selection,working:{hash,revision}};
    const result=command(dir,body);assert.equal(read().working.hash,hash);assert.ok(result.sampleEdits.length>0);
    assert.throws(()=>command(dir,{...body,mode:'adopt',requestId:'bad-preview-'+i,receipt:{...result.receipt,reviewedChanges:result.receipt.reviewedChanges.slice(0,1)}}));
    command(dir,{...body,mode:'adopt',requestId:'adopt-sample-'+i,receipt:result.receipt});
    assert.equal(read().worldHash,original.worldHash);
  }
  const revised=readSpaceRecord(dir).space.trajectories;
  assert.equal(read().recordBoard.basis.changes.length,3);
  const omitInput=rows=>rows.map(r=>({...r,steps:r.steps.map(({input,...rest})=>rest)}));
  assert.deepEqual(omitInput(revised),omitInput(initial));
  assert.equal(revised[0].steps[0].input['submit.f1'],900000);
  assert.equal(revised[0].steps[0].input['submit.f2'],'差');
  run('申请报销',['E2',850000,'差旅','2026-07-15'],'denied');
  const board=run('申请报销',['E2',850000,'车','2026-07-15']);
  assert.deepEqual(board.rows.map(r=>r.status),['待审批','待付款']);
});

test('a state-dependent handoff with no approval keyword is a workflow, including when it is called a tracker',()=>{
  const ready=text=>canStartProcess({quickPrototype:true,text});
  assert.ok(ready('接待员提交预约。前台可以拒绝或确认预约，工作人员给已经确认的预约登记入场。'));
  assert.ok(ready('客户提交订单。店员只能对已经付款的订单登记取货。'));
  assert.ok(ready('Authors submit a request. Managers can return it or mark it ready. Operators handle ready requests.'));
  assert.ok(!ready('客户提交订单。店员登记取货，客户只能查看本人提交的订单。'));
  assert.ok(!ready('做个记录清单，登记借阅人和借阅日期，可以随时编辑或删除。'));
});

// End-to-end projection using the same process compiler, contract compiler,
// emitted JS and SQLite as a fresh desktop delivery. No recorded project files.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {chooseWorkingCandidate} from '../agent-v1/server/requirements/space/hci/projection.mjs';
import {buildCandidates} from '../agent-v1/server/requirements/space/materialize.mjs';
import {compileApplicationContractDraft} from '../agent-v1/server/requirements/space/hci/application-contract-compiler.mjs';
import {buildApplicationScaffold,seedApplicationScaffold} from '../agent-v1/server/harness/application-scaffold-seeder.mjs';
import {buildHarnessInstructions} from '../agent-v1/server/harness/task-package.mjs';

function processPackage(t,source,description){
  const {space}=compileDraft(compileProcess(source,description));
  const {model,queryModule}=chooseWorkingCandidate(buildCandidates(space),space);
  const specification={model,queryModule};
  const operations=[...model.actions.map(({id})=>({id,kind:'command'})),...queryModule.queries.map(({id})=>({id,kind:'query'}))];
  const semantics={operations,entities:model.entities,presentationBindings:operations.map(({id})=>({id:'bind.'+id,targetObjectId:id}))};
  const {contract}=compileApplicationContractDraft({specification,semantics},{libraries:[],verification:{}});
  const profile={schema:contract.profile,contract},root=createTempDir('aisep-process-app-');
  t.after(()=>removeTempDir(root));
  const prepare=(baseManifest=[])=>{
    const scaffold=buildApplicationScaffold({profile,specification,baseManifest});
    const seeded=seedApplicationScaffold({workspaceDir:root,scaffold,baseManifest,seedFile:(dir,file,bytes)=>{
      const dst=path.join(dir,file);fs.mkdirSync(path.dirname(dst),{recursive:true});fs.writeFileSync(dst,bytes);
    }});
    return {scaffold,seeded};
  };
  const load=file=>import(pathToFileURL(path.join(root,'application/lib',file+'.mjs')).href);
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec(contract.database.schemaSql);
  return {root,load,model,db,prepare,...prepare()};
}
test('the adopted process prefill keeps cents, dates, monthly results and the language of an edited application',async t=>{
  const {root,load,model,db,prepare,scaffold,seeded}=processPackage(t,text,plan);
  assert.equal(scaffold.prefilled,true);
  assert.ok(scaffold.modelFiles.every(file=>seeded.seeded.includes(file)&&!scaffold.sealedPaths.includes(file)));
  const {validateOperationInput:validate}=await load('validation');
  const {executeCommand,loadWorld}=await load('repository');
  const create=model.actions[0],input=(...values)=>Object.fromEntries(create.inputFields.map((f,i)=>[f.id,values[i]]));
  const enter=(id,amount,date)=>input(id,amount,'差旅',date);
  assert.equal(validate(create.id,enter('A',999.99,'2028-02-29')).ok,false);
  assert.equal(validate(create.id,enter('A',99999,'2027-02-29')).ok,false);
  for(const [id,amount] of [['A',99999],['B',100000]]){
    const data=enter(id,amount,'2028-02-29');
    assert.equal(validate(create.id,data).ok,true);
    assert.equal(executeCommand(db,create.id,data,{roles:create.allowedRoles}).status,'allowed');
  }
  const rows=Object.values(loadWorld(db))[0];
  assert.deepEqual(rows.map(r=>r.status),['待付款','待审批']);
  const file='application/public/app.js',browser=fs.readFileSync(path.join(root,file),'utf8');
  assert.match(browser,/groupByMonth\(/u);assert.match(browser,/toCents\(/u);
  fs.appendFileSync(path.join(root,file),'\n// hand edited\n');
  const next=prepare(seeded.seeded);
  assert.equal(next.scaffold.prefilled,false);
  assert.equal(fs.readFileSync(path.join(root,file),'utf8'),browser+'\n// hand edited\n');
  assert.equal(next.seeded.skipped.filter(f=>f===file).length,1);
  const prompt=buildHarnessInstructions({scaffold:next.scaffold,application:{paths:next.scaffold.packagePaths},developmentInput:{}});
  assert.doesNotMatch(prompt,/stay exactly as they are|Author these three files cleanly|interface text must use English|You write four/u);
  assert.match(prompt,/update them incrementally/u);
});
test('first SQLite write initializes both lists and refused inventory operations leave both untouched',async t=>{
  const {load,model,db}=processPackage(t,loanText,loanPlan);
  const {executeCommand,loadWorld}=await load('repository');
  const run=(index,values,expected='allowed')=>{
    const action=model.actions[index],input=Object.fromEntries(action.inputFields.map((f,i)=>[f.id,values[i]]));
    const before=loadWorld(db);
    assert.equal(executeCommand(db,action.id,input,{roles:action.allowedRoles}).status,expected);
    if(expected==='denied')assert.deepEqual(loadWorld(db),before);
    return Object.values(loadWorld(db));
  };
  assert.deepEqual(run(0,['A','扳手',3]).map(r=>r.length),[1,0]);
  run(1,['L1','A','甲',2]);run(1,['L2','A','乙',2]);
  assert.equal(run(2,['L1'])[0][0].available,1);
  run(2,['L2'],'denied');assert.equal(run(3,['L1'])[0][0].available,3);
  run(3,['L1'],'denied');
});

test('a single unanswered equality case asks only about the boundary and preserves both sources through native confirmation',async t=>{
  const {startServer}=await import('../agent-v1/server/index.mjs');
  const dataRoot=createTempDir('aisep-approval-gap-');t.after(()=>removeTempDir(dataRoot));
  const calls=[];
  const modelClient={defaultSelection:{},async chat(messages){
    calls.push(messages);if(calls.length>2)throw Error('unexpected full analysis');
    return {content:JSON.stringify(plan)};
  }};
  const server=await startServer({host:'127.0.0.1',port:0,dataRoot,modelClient,enableTitleGeneration:false,engine:'v2',env:{},loadEnv:false,
    canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
  t.after(()=>server.close());
  const request=text.replace('达到1000元需要主管审批，否则','超过1000元需要主管审批，低于1000元');
  const post=async(path,body)=>{const r=await fetch(server.baseUrl+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const json=await r.json();assert.ok(r.ok,JSON.stringify(json).slice(0,420));return json;};
  for(const [i,expected] of [100000,100001].entries()){
    const {project}=await post('/api/projects',{title:'Threshold'}),base=`/api/projects/${project.id}/requirement-space/conversation`;
    const {turn}=await post(base,{requestId:'ask-equality',intent:'requirements',quickPrototype:true,text:request,materials:[]});
    assert.equal(turn.status,'intake-clarification',turn.result?.message);assert.equal(calls.length,i);
    const {intake}=turn.result;assert.equal(intake.questions.length,1);
    const [question]=intake.questions;assert.equal(question.id,'approval-equality');
    const answer=question.options[i].text;
    const reply={requestId:'decide-equality',intent:'confirm-intake',intakeRequestId:intake.requestId,intakeHash:intake.hash,answers:[{questionId:question.id,text:answer}]};
    const {turn:ready}=await post(base,reply);
    assert.equal(ready.status,'prototype',JSON.stringify(ready.result).slice(0,600));assert.equal(calls.length,i+1);
    const dir=server.store.projectDir(project.id),trial=readPrototypeTrial(dir,{});
    assert.equal(trial.recordBoard.approval.threshold,expected);
    assert.equal(trial.recordBoard.basis.original,request);assert.equal(trial.recordBoard.basis.answer,answer);
    const stored=readSpaceRecord(dir).space.sources.filter(s=>s.kind==='user_stated');
    assert.deepEqual(stored.map(s=>s.text),[request,answer]);assert.equal(trial.recordBoard.rows.length,0);
    assert.equal((await post(base,reply)).turn.status,'prototype');assert.equal(calls.length,i+1);
  }
});

test('strict monetary thresholds keep the original value, add one cent for the first eligible amount and reject inconsistent routes',t=>{
  const strict={...plan,review:{...plan.review,comparison:'gt'}};
  const source=text.replace('达到','超过');
  const {read,doAction:run}=install(t,source,strict);
  assert.equal(read().recordBoard.approval.threshold,100001);
  assert.equal(run('申请报销',['I1',100000,'出行','2026-07-01']).rows[0].status,'待付款');
  assert.equal(run('申请报销',['I2',100001,'出行','2026-07-01']).rows[1].status,'待审批');
  assert.throws(()=>compileProcess(text,strict));
  for(const alternative of ['低于1000元需要主管审批，否则直接待付款','超过1000元需要主管审批，低于1000元直接待付款',
      '超过1000元不需要主管审批，否则直接待付款','超过1000元需要主管审批，不超过1000元也需要主管审批',
      '超过1000元需要主管审批，低于1000人直接待付款','高于1000元需要主管审批，不满1000元直接待付款']){
    const modified=text.replace('达到1000元需要主管审批，否则直接待付款',alternative);
    assert.throws(()=>compileProcess(modified,strict),alternative);
    assert.throws(()=>compileProcess(modified,plan),alternative);
  }
});

import {suggestProcessReview} from '../agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
import {readReleaseReview,actReleaseReview} from '../agent-v1/server/requirements/space/hci/release-workbench.mjs';
import {parseConversationEnvironment,proposeConversationEnvironment,adoptConversationEnvironment,verifyProcessAttachment} from '../agent-v1/server/requirements/space/hci/application-environment-conversation.mjs';
const pin=({revision,hash})=>({workingRevision:revision,workingHash:hash});
test('a local process draft keeps the simulated records and never authorizes a release or an environment',async t=>{
  const {dir,read,doAction}=install(t);
  doAction('申请报销',['EX-7',150000,'差旅','2026-07-01']);
  const initial=readReleaseReview(dir),trial=read(),start=initial.working;
  assert.throws(()=>suggestProcessReview(dir,{...pin(start),workingHash:'outdated'}),{code:'REQUIREMENTS_WORK_STALE'});
  assert.deepEqual(readReleaseReview(dir).working,start);
  const result=suggestProcessReview(dir,pin(start)),current=readReleaseReview(dir);
  assert.equal(current.suggestion.model.calls,0);assert.equal(current.suggestion.hash,result.suggestion.hash);
  assert.equal(current.contract,null);assert.equal(current.versions.length,0);
  assert.equal(read().worldHash,trial.worldHash);assert.equal(read().recordBoard.rows.length,1);
  const space=readSpaceRecord(dir).space;
  assert.equal(space.base.model.acceptance.length,0);
  assert.equal(space.events.some(event=>event.kind==='space_acceptance_reviewed'),false);
  assert.ok(current.suggestion.contract.acceptance.some(item=>item.text.includes('主管')&&item.text.includes('批准')));
  assert.throws(()=>suggestProcessReview(dir,pin(current.working)),{code:'PROCESS_REVIEW_EXISTS'});
  const contractRequest=({revision,hash})=>({intent:'application-environment',requestId:'demo-process-environment',environmentContract:{expectedWorking:{revision,hash},fromPrototype:true}});
  const early=contractRequest(current.working);
  assert.throws(()=>parseConversationEnvironment({...early,environmentContract:{...early.environmentContract,replaces:{}}}));
  const replaces={sourceId:'source.application-environment.previous',sourceHash:'b'.repeat(64)};
  const replaceRequest=value=>({...early,environmentContract:{...early.environmentContract,replaces:value}});
  for(const invalid of [null,{sourceId:replaces.sourceId},{...replaces,sourceHash:'not an identity'},{...replaces,extra:true}])
    assert.throws(()=>parseConversationEnvironment(replaceRequest(invalid)),{code:'CONVERSATION_REQUEST_INVALID'});
  assert.deepEqual(parseConversationEnvironment(replaceRequest(replaces)).replaces,replaces);
  await assert.rejects(proposeConversationEnvironment(dir,early));
  const {acceptance,...body}=current.suggestion.contract;
  const custom='主管审阅后批准，并且同一张单据只能批准一次。';
  acceptance.find(a=>a.text.includes('批准')).text=custom;
  const saved=actReleaseReview(dir,{action:'set-acceptance',...pin(current.working),acceptance,reviewedAcceptance:true,suggestionHash:result.suggestion.hash});
  const review=(action,extra={})=>actReleaseReview(dir,{action,...pin(saved.working),...body,suggestionHash:result.suggestion.hash,...extra});
  let summary=review('review-summary');assert.ok(summary.ok,JSON.stringify(summary.blockers));
  const access=review('confirm-query-access',{confirmedAccess:true,policyReviewBasisHash:summary.access.basisHash,policyHistoryHash:summary.access.historyHash,
    policyDecisions:summary.access.entries.map(entry=>({operationId:entry.basis.operationId,supersedes:null,decision:'confirm-source-policy'}))});
  assert.ok(access.ok,JSON.stringify(access.blockers));
  summary=review('review-summary');
  const capture=review('capture-review',{sourceReviewBasisHash:summary.basisHash,reviewed:summary.sources.map(item=>({obligationId:item.id,disposition:'confirmed'}))});
  assert.ok(capture.ok,JSON.stringify(capture.blockers));
  const before=readReleaseReview(dir),request=contractRequest(before.working);
  assert.ok(before.contract);assert.deepEqual(parseConversationEnvironment(request),request.environmentContract);
  const comparison={old:readSpaceRecord(dir).space};
  const {space:next,result:preview}=await proposeConversationEnvironment(dir,request);
  assert.equal(preview.authoring.calls,0);assert.equal(preview.proposal.fromPrototype,undefined);
  assert.ok(preview.authoring.verification.checks.some(check=>check.name==='scenarios'&&check.status==='passed'));
  const changed=structuredClone(next);changed.base.model.actions[0].name='unexpected edit';
  assert.throws(()=>verifyProcessAttachment(comparison.old,changed,preview.proposal,null),{code:'APPLICATION_ENVIRONMENT_DELTA_INVALID'});
  assert.deepEqual(readReleaseReview(dir).working,before.working);assert.deepEqual(readSpaceRecord(dir).space,comparison.old);
  const adopt=trustedUser=>adoptConversationEnvironment(dir,{target:{result:preview,requestId:request.requestId},comparison:{...comparison,new:next},current:comparison.old,
    input:{requestId:'synthetic-environment-adoption',reviewedChanges:preview.changes.map(item=>item.id)},context:{trustedUser}});
  assert.throws(()=>adopt(false),{code:'EVOLUTION_HUMAN_REQUIRED'});
  assert.ok(adopt(true).applied);
  const after=readReleaseReview(dir);assert.equal(after.contract,null);assert.equal(after.versions.length,0);
  suggestProcessReview(dir,pin(after.working));
  assert.ok(readReleaseReview(dir).suggestion.contract.acceptance.some(a=>a.text===custom));
  assert.equal(read().worldHash,trial.worldHash);
});

test('each transition keeps its own required reason and completion fields',()=>{
  for(const index of [1,3]){
    const incomplete=structuredClone(workflowPlan);delete incomplete.transitions[index].fields;
    assert.throws(()=>compileProcess(workflowText,incomplete));
  }
});
test('an explicit replacement link must differ from the original and most recent submitted link',t=>{
  const request='Authors submit a title and a draft link. Reviewers can return it with an explanation. Authors submit a new link after a return. Reviewers approve the draft.';
  const description={kind:'workflow',title:'Revision review',record:'Draft',fields:[{name:'Title',example:'Guide'},{name:'Draft link',example:'https://example.org/one'}],
    submit:{name:'Submit',role:'Authors',state:'Pending',quote:'Authors submit a title and a draft link'},transitions:[
      {role:'Reviewers',name:'Return',from:'Pending',to:'Returned',quote:'Reviewers can return it with an explanation',fields:[{name:'Reason',example:'Check the title'}]},
      {role:'Authors',name:'Revise',from:'Returned',to:'Pending',quote:'Authors submit a new link after a return',fields:[{name:'Revised link',example:'https://example.org/two'}]},
      {role:'Reviewers',name:'Approve',from:'Pending',to:'Accepted',quote:'Reviewers approve the draft'}]};
  const {as,doAction:run}=install(t,request,description);
  const first='https://example.org/original',second='https://example.org/changed';
  run('Submit',['A1','A guide',first]);as('Reviewers');run('Return',['A1','Missing section']);as('Authors');
  run('Revise',['A1',first],'denied');run('Revise',['A1',second]);
  as('Reviewers');run('Return',['A1','Check the subtitle']);as('Authors');run('Revise',['A1',second],'denied');
  run('Revise',['A1','https://example.org/final']);as('Reviewers');run('Approve',['A1']);
  const missing=structuredClone(description);missing.transitions[1].fields=[];
  assert.throws(()=>compileProcess(request,missing));
});

test('an explicit inclusive approval rule skips the boundary question and goes straight to the trial',async t=>{
  const {startServer}=await import('../agent-v1/server/index.mjs');
  const dataRoot=createTempDir('aisep-explicit-gap-');t.after(()=>removeTempDir(dataRoot));let calls=0;
  const modelClient={defaultSelection:{},async chat(){calls++;return {content:JSON.stringify(plan)};}};
  const server=await startServer({host:'127.0.0.1',port:0,dataRoot,modelClient,enableTitleGeneration:false,engine:'v2',env:{},loadEnv:false,
    canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});t.after(()=>server.close());
  async function post(path,body){const response=await fetch(server.baseUrl+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});assert.ok(response.ok);return response.json();}
  const {project}=await post('/api/projects',{title:'Inclusive'});
  const {turn}=await post(`/api/projects/${project.id}/requirement-space/conversation`,{requestId:'clear',intent:'requirements',quickPrototype:true,text:text.replace('达到1000元','满1000元'),materials:[]});
  assert.equal(turn.status,'prototype');assert.equal(turn.result.intake,undefined);assert.equal(calls,1);
  assert.equal(readPrototypeTrial(server.store.projectDir(project.id),{}).recordBoard.approval.threshold,100000);
});

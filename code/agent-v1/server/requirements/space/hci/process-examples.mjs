import {sampleValue} from './process-sample-values.mjs';
import {directTextLimits} from '../../text-limits.mjs';
// Run the compiled actions on a private initial world. The saved trial and the
// requirements release are never inputs to these checks. A separate explicit
// trial operation may take a complete, successful sample world as its start.
import {isDeepStrictEqual} from 'node:util';
import {executeRequirementAction} from '../../simulator.mjs';
import {recordRulesFromCandidate} from './record-rules.mjs';
import {approvalBinding,groupByMonth,originalReceipt,planRecordBoard} from './record-board.mjs';
import {moneyText,toCents} from '../../../../ui/shared/approval-request.js';

const id=op=>`action.process.${op}`;
export function processExampleKind({space,context,candidate,record}){
  if(context || space.id!=='space.llm.process' || !space.presentation.recordForm || !record.roleId)return null;
  const plan=planRecordBoard(candidate);
  if(!plan || [plan.query,...plan.related].some(q=>q.allowedRoles.length&&!q.allowedRoles.includes(record.roleId)))return null;
  const actions=new Set(candidate.model.actions.map(a=>a.id));
  if(plan.create.actionId===id('receive') && plan.create.repeatable && actions.has(id('inspect')))return 'receiving';
  if(plan.create.actionId===id('submit') && actions.has(id('issue')) && actions.has(id('return')))return 'loan';
  if(approvalBinding(space,candidate,plan))return 'approval';
  if(plan.create.actionId===id('submit') && plan.links.every(link=>/^action\.process\.move\d+$/u.test(link.actionId)))return 'workflow';
  return null;
}
export function sampleAvailability(resolved){
  const {record,initial}=resolved;
  return {available:!record.examples && isDeepStrictEqual(record.world,initial) && !record.history.some(h=>h.kind==='command'&&h.status==='allowed'),
    count:record.examples?.count??0};
}
export function runProcessChecks(resolved,kind){
  const {space,initial,candidate}=resolved,model=candidate.model;
  const plan=planRecordBoard(candidate),rules=recordRulesFromCandidate(candidate);
  if(!rules.ok || !kind || !plan)throw Error('Unsupported example setup');
  const actions=new Map(model.actions.map(a=>[a.id,a])),steps=space.trajectories.flatMap(t=>t.steps);
  const sample=op=>steps.find(s=>s.actionId===id(op)&&s.expect.status==='allowed')?.input;
  const role=op=>actions.get(id(op)).allowedRoles[0];
  const checks=[];
  let world=structuredClone(initial);
  const rows=()=>world[plan.query.source.id];
  const pinned=new Map((resolved.practices??[]).filter(p=>p.origin==='pinned').map(p=>[p.id,p]));
  const check=(zh,en,expected,actual,reference)=>{
    const practice=pinned.get(reference);
    checks.push({label:[zh,en],expected,actual:actual??null,passed:isDeepStrictEqual(expected,actual),
      ...(practice?{practice:{id:practice.id,version:practice.version,hash:practice.hash,title:practice.title}}:{})});
  };
  function run(op,values={},actor=role(op),denied=false){
    const action=actions.get(id(op));
    const input={...sample(op),...Object.fromEntries(Object.entries(values).map(([k,v])=>[`${op}.${k}`,v]))};
    if(op==='submit' && values.requestId && space.presentation?.recordForm){
      const limits=directTextLimits(action),dates=space.presentation.recordForm.dates;
      for(const field of action.inputFields){
        const key=field.id.split('.').at(-1);
        if(field.valueType.kind!=='text'||['requestId','itemId',...dates].includes(key)||Object.hasOwn(values,key))continue;
        input[field.id]=sampleValue(field.name,input[field.id],rows().length,limits[field.id]?.max);
      }
    }
    const before=world;
    const result=executeRequirementAction(model,{entityId:action.entityId,actionId:action.id,state:structuredClone(before),input,
      actorRoles:[actor],recordRules:rules.rules},{previewActorId:`trial.actor.${actor}`});
    const unchanged=isDeepStrictEqual(result.state,before);
    const receipt=originalReceipt(plan,action,input,result,actor);
    if(!denied && result.status==='allowed')world=result.state;
    return {status:result.status,unchanged,receipt};
  }
  function block(zh,en,op,input,actor,reference){
    const {status,unchanged}=run(op,input,actor,true);
    check(zh,en,['denied',true],[status,unchanged],reference??(actor?'guarded-transitions':undefined));
  }
  if(kind==='workflow'){
    const visited=new Set();
    const first={requestId:'S-001'};
    check('发起一笔新单','Submit a new record','allowed',run('submit',first).status);
    block('同号不能重复提交','Duplicate ID','submit',first);
    let i=1;
    for(const route of space.trajectories){
      const key={requestId:'S-'+String(++i).padStart(3,'0')};
      run('submit',key);
      for(const step of route.steps.slice(1)){
        const action=actions.get(step.actionId),op=action.id.split('.').at(-1);
        const other=model.roles.find(r=>!action.allowedRoles.includes(r.id));
        if(!visited.has(op)){
          if(other)block(`${other.name}不可${action.name}`,`${other.name} cannot ${action.name}`,op,key,other.id);
          const text=action.inputFields.find(f=>f.id!==`${op}.requestId`);
          if(text)block(`缺少${text.name}`,`Missing ${text.name}`,op,{...key,[text.id.slice(op.length+1)]:' '});
          visited.add(op);
        }
        const result=run(op,key);
        check(`${action.name} · 按顺序办理`,`${action.name} in sequence`,'allowed',result.status);
        block(`${action.name} · 立即重做`,`Repeat ${action.name}`,op,key);
      }
    }
  }else if(kind==='approval'){
    const rule=approvalBinding(space,candidate,plan).rule,form=space.presentation.recordForm;
    const quantity=rule.quantityId.slice('submit.'.length),amount=rule.threshold;
    const show=n=>rule.unit==='cent'?`¥${moneyText(n)}`:String(n);
    const submit=(requestId,n,date)=>{
      const input={requestId,[quantity]:n};
      if(form.dates.length)input[form.monthly?.date??form.dates[0]]=date;
      const r=run('submit',input);
      const row=rows().find(item=>item.requestId===requestId);
      return r.status==='allowed'?row?.status:r.status;
    };
    const high=Math.max(amount,Math.ceil(amount*1.4)),day='2026-06-16';
    const money=rule.unit==='cent'?'money-boundaries':undefined;
    if(money && pinned.has(money)){
      check('元换算到分不丢精度','CNY to cents round trip',show(amount),show(toCents(moneyText(amount))),money);
      check('拒绝超过两位的小数','Reject a third decimal place',true,Number.isNaN(toCents('1.001')),money);
      block('零金额不能写入','Zero cannot be submitted','submit',{requestId:'S-ZERO',[quantity]:0},undefined,money);
    }
    const pending=submit('S-001',amount,day);
    check(`${show(amount)} 正好达到门槛`,`${show(amount)} at the threshold`,rule.pending,pending,money);
    const ref={requestId:'S-001'};
    block('发起人不能代审批','Submitter cannot approve','approve',ref,role('submit'));
    block('未批准不能直接办理','Completion before approval','finish',ref);
    check('审批后的下一步','After approval',rule.approved,run('approve',ref).status==='allowed'?rows()[0]?.status:'denied');
    check('办理一次','Complete once','allowed',run('finish',ref).status);
    block('不能重复办理','Repeat completion','finish',ref);
    if(amount>1)check(`${show(amount-1)} 低于门槛`,`${show(amount-1)} below threshold`,rule.approved,submit('S-002',amount-1,day),money);
    if(actions.has(id('reject'))){
      submit('S-003',Math.ceil(amount*1.75),'2026-05-28');
      if(actions.get(id('reject')).inputFields.some(f=>f.id==='reject.reason'))block('空白驳回原因','Blank rejection reason','reject',{requestId:'S-003',reason:'   '});
      check('驳回申请','Reject a request','allowed',run('reject',{requestId:'S-003'}).status);
    }
    check(`${show(high)} 需审批`,`${show(high)} requires review`,rule.pending,submit('S-004',high,'2026-05-29'));
    if(form.monthly && form.monthly.measure===quantity){
      const result=groupByMonth(rows(),plan.statusColumn,form);
      check('按月统计已完成数值（6 月 / 5 月）','Completed totals (June / May)',[show(amount),show(0)],result.rows.map(r=>show(r.completed)));
    }
  }else if(kind==='loan'){
    const resource=()=>world['field.process.items'][0]?.available;
    const original=sample('register')['register.available'],n=sample('submit')['submit.quantity'];
    check('登记可用量','Initial availability',original,run('register').status==='allowed'?resource():null,'stock-consistency');
    const key={requestId:'S-001'};
    check('申请不扣数量','Submission preserves availability',original,run('submit',key).status==='allowed'?resource():null,'stock-consistency');
    block('申请人不能借出','Requester cannot issue','issue',key,role('submit'));
    block('未借出不能归还','Return before issue','return',key);
    check('借出后余量','Available after issue',original-n,run('issue',key).status==='allowed'?resource():null,'stock-consistency');
    block('同一笔不重复扣减','No second debit','issue',key);
    check('归还后恢复','Available after return',original,run('return',key).status==='allowed'?resource():null,'stock-consistency');
    block('重复归还不增加余量','No second credit','return',key);
    const second={requestId:'S-002'};
    run('submit',second);run('issue',second);
    const before=structuredClone(world);
    run('submit',{requestId:'S-003',quantity:original});
    block('余量不足不能借出','Insufficient availability','issue',{requestId:'S-003'});
    world=before;
    if(pinned.has('stock-consistency')){
      const saved=structuredClone(world),other='B-902';
      run('register',{itemId:other,available:3});
      run('submit',{requestId:'S-ALT',itemId:other,quantity:1});
      run('issue',{requestId:'S-ALT'});
      check('借出另一件设备不影响原余量','Independent balances across two items',[original-n,2],
        [resource(),world['field.process.items'].find(row=>row.itemId===other)?.available],'stock-consistency');
      world=saved;
    }
    check('待处理申请不影响余量','Pending loan leaves stock intact',original-n,run('submit',{requestId:'S-004',quantity:1}).status==='allowed'?resource():null,'stock-consistency');
  }else if(kind==='receiving'){
    const order=()=>world['field.process.orders'][0],stock=()=>world['field.process.stock'][0]?.available;
    const q=sample('receive')['receive.quantity'],n=sample('inspect')['inspect.released'],limit=sample('order')['order.limit'];
    run('order');const first=run('receive');
    check('收货后 · 采购累计 / 可用','After receipt · committed / available',[q,0],[order()?.occupied,stock()],'stock-consistency');
    const repeat=()=>{const retry=run('receive');return [retry.status,retry.unchanged,!!first.receipt && isDeepStrictEqual(retry.receipt,first.receipt)];};
    check('相同回执重发','Identical receipt resend',['allowed',true,true],repeat(),'stock-retry');
    block('同号不同数量','Conflicting quantity','receive',{quantity:q+1});
    block('收货人不能代质检','Receiver cannot inspect','inspect',{},role('receive'));
    block('放行与拒收合计有误','Invalid inspection total','inspect',{rejected:q+1});
    const inspected=run('inspect');
    check('放行后 · 采购累计 / 可用','After inspection · committed / available',[n,n],inspected.status==='allowed'?[order()?.occupied,stock()]:null,'stock-consistency');
    block('质检不能重复入库','No duplicate release','inspect',{});
    check('质检后重发仍返回首次结果','Resend after inspection',['allowed',true,true],repeat(),'stock-retry');
    block('超出剩余采购额度','Excess delivery','receive',{receiptId:'R-002',quantity:limit-n+1});
    if(pinned.has('stock-consistency')){
      const saved=structuredClone(world),organization='ORG-B';
      run('order',{organization});run('receive',{organization});
      check('另一组织同号回执独立累计','Same ID across two organizations',[n,q],
        [order()?.occupied,world['field.process.orders'].find(row=>row.organization===organization)?.occupied],'stock-consistency');
      world=saved;
    }
    const extra=run('receive',{receiptId:'R-002',quantity:limit-n});
    check('补足额度 · 采购累计 / 可用','Replenish · committed / available',[limit,n],extra.status==='allowed'?[order()?.occupied,stock()]:null,'stock-consistency');
  }
  return {checks,world,rows:rows(),plan};
}

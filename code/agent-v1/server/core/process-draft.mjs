import {strictBoundary} from './approval-boundary.mjs';
import {sourceUnit} from '../../ui/shared/approval-request.js';
import {isWorkflow,compileWorkflow} from './process-workflow.mjs';
// A short description of a routed request becomes an ordinary RDL draft. All
// write permissions and transitions are enforced by the native action guards.
import {action,col,compare,draftFor,exampleText,ground,input,insert,int,label,match,query,read,requireNamedFields,requireShape,step,str,table,unique,update,when} from './process-kit.mjs';
import {isReceiving,compileReceiving} from './process-receiving.mjs';
import {isLoan,compileLoan} from './process-loan.mjs';

const approval=/审批|审核|批准|复核|\bapprov(?:al|e|es|ing)\b/iu;
const unsupported=/仅限本人|本人可见|只看本人|只能查|只允许看|仅可查看|仅可见|只可见|各自的|本人提交的|仅查看|只看自己|禁止查看|只能访问|不得访问|分级审批|分部门|仅限部门|可选填|选填|非必填|可不填|总预算|自动扣款|自己的|仅本人|本人的|本部门|部门隔离|仅能看到|只能看|多级|二级审批|会签|附件|上传|导出|邮件|通知|接口|扫码|真实银行|第三方|登录|注册|多租户|权限组|批量|自动提醒|撤回|撤销|重提|重新提交|修改后|发票号|币种|税率|百分|折扣|预算|[^a-z]API\b|\b(?:optional|optionally|privately|private|personal records|department only|only the owner)\b|only (?:their|his|her) own|own (?:requests|records)|sign.in|register accounts|attach|notif|emails?|exports?|multi.level|resubmit|reopen|withdraw|integrat/iu;
export function processKind(text){
  if(unsupported.test(text))return null;
  if(isReceiving(text))return 'receiving';
  if(isLoan(text))return 'loan';
  if(isWorkflow(text))return 'workflow';
  return approval.test(text)&&/提交|申请|登记|\b(?:submit|request|apply)\w*\b/iu.test(text)?'approval':null;
}
export function canStartProcess(body) {
  const text=body?.text;
  return typeof text==='string' && body.quickPrototype===true && (body.intent??'requirements')==='requirements' &&
    !body.reference && !body.intakeRequestId && !body.materials?.length && !body.images?.length && text.length<=1000 &&
    processKind(text)!==null;
}
const numeric=f=>['integer','money'].includes(f.type);
function compileApproval(text,plan,answer){
  const {fields:data,record,submit,review,reject,finish,monthly}=plan;
  requireShape(approval.test(text)&&!unsupported.test(text)&&Array.isArray(data)&&data.length>0&&data.length<=8&&review&&finish&&submit);
  const zh=/\p{Script=Han}/u.test(text);
  const roleLabels=[submit.role,review.role,finish.role].map(label);
  requireShape(roleLabels.every(role=>ground(text,role))&&roleLabels[0]!==roleLabels[1]&&roleLabels[1]!==roleLabels[2],'explicit role assignment');
  const roles=[...new Set(roleLabels)].map((name,i)=>({id:`role.process.r${i+1}`,name}));
  const [author,reviewer,operator]=roleLabels.map(name=>roles.find(role=>role.name===name).id);
  const roleIds=roles.map(r=>r.id);
  const states=[review.pending,finish.ready,finish.done,...(reject?[reject.state]:[])].map(label);
  requireShape(new Set(states).size===states.length,'distinct states');
  requireShape(!/驳回|退回|否决|拒绝申请|\breject/iu.test(text)||reject,'missing rejection');
  requireShape(!/(?:驳回|退回|拒绝).{0,16}(?:原因|理由|说明)|reject.{0,28}reason/iu.test(text)||reject?.reason,'missing reason');
  requireShape(!/按月|每个月|每月|月份|月度|monthly|per month|by month/iu.test(text)||monthly,'missing monthly report');
  const fields=data.map((f,i)=>{requireShape(['money','date','text','integer'].includes(f.type));return {...f,id:`f${i+1}`,name:label(f.name)};});
  requireShape(new Set(fields.map(f=>f.name)).size===fields.length);
  requireNamedFields(text,fields);
  const amount=fields.find(f=>f.name===review.field);
  requireShape(amount && numeric(amount)&&typeof review.at==='number'&&review.at>0,'inclusive threshold');
  const boundary=strictBoundary(text);
  requireShape(boundary!=='unsupported','opposite or conflicting approval route');
  const exclusive=boundary==='exclusive'||(boundary==='gap' && answer?.reviewEqual===false);
  requireShape((boundary==='gap')===Boolean(answer),'unresolved approval boundary');
  requireShape(!review.comparison || review.comparison===(exclusive?'gt':'gte'),'wrong boundary');
  requireShape(!exclusive || answer || review.comparison==='gt','strict comparison not preserved');
  const scale=amount.type==='money'?100:1,baseAmount=Math.round(review.at*scale);
  const threshold=baseAmount+(exclusive?1:0);
  requireShape(Number.isSafeInteger(threshold)&&baseAmount/scale===review.at&&threshold<=99999999*scale);
  requireShape(scale===100 || sourceUnit(text)!==null,'mixed units');
  // Lower a strict comparison into the first eligible cent or whole unit.
  const numbers=[...new Set((text.replace(/(?<=\d),(?=\d{3}\b)/gu,'').match(/\d+(?:\.\d+)?/gu)??[]).map(Number))];
  requireShape(numbers.length===1&&numbers[0]===review.at&&(boundary||!/超过|高于|大于(?!等于)|不超过|以下|至多|多于|more than|greater than|\b(?:above|over)\s*[￥$¥]?\d|(?<![<=>])>(?!=)/iu.test(text)),'unsupported threshold');
  requireShape(!/\d\s*元|人民币|[¥￥]|yuan|RMB|CNY/iu.test(text)||scale===100,'wrong currency');
  requireShape(!/美元|欧元|\$|dollars?|euros?|USD|EUR/iu.test(text),'unsupported currency');
  const entity='entity.process',rows='field.process.requests',queryId='query.process.requests';
  const idCol=col('requestId',zh?'单号':'Request ID');
  const inputs=[idCol,...fields.map(f=>col(f.id,f.name,numeric(f)?'integer':'text'))];
  const reason=reject?.reason?col('reason',label(reject.reason)):null;
  const columns=[...inputs,col('status',zh?'状态':'Status'),...(reason?[reason]:[])];
  const id=op=>input(op,'requestId');
  const ref=op=>match(rows,{requestId:id(op)});
  const entry=Object.fromEntries(inputs.map(c=>[c.id,input('submit',c.id)]));
  entry.status={if:[compare('gte',input('submit',amount.id),int(threshold)),str(review.pending),str(finish.ready)]};
  if(reason)entry.reason=str('');
  const dataChecks=fields.map(f=>numeric(f)?compare('gt',entry[f.id],int(0)):{nonBlank:entry[f.id]});
  const actions=[action('submit',submit.name,entity,author,inputs,{and:[{nonBlank:id('submit')},{not:{hasKey:ref('submit')}},...dataChecks]},
    [insert(rows,entry)],zh?'请检查编号是否重复，必填项是否齐全，数值须大于零。':'Check the ID, required fields and positive quantities.')];
  function transition(op,name,role,prior,next,withReason=false){
    const checks=[compare('eq',read(ref(op),'status'),str(prior))];
    const changed={status:str(next)};
    if(withReason){changed.reason=input(op,'reason');checks.push({nonBlank:changed.reason});}
    actions.push(action(op,name,entity,role,withReason?[idCol,reason]:[idCol],when(unique(rows,ref(op).key),{and:checks}),
      [update(ref(op),changed)],withReason?(zh?'请填写原因，并检查单据是否待审批。':'Give a reason and check the current review status.'):
        (zh?'请检查当前状态和操作角色。':'Check the current status and role.')));
  }
  transition('approve',review.name,reviewer,review.pending,finish.ready);
  if(reject)transition('reject',reject.name,reviewer,review.pending,reject.state,!!reason);
  transition('finish',finish.name,operator,finish.ready,finish.done);
  const recordForm={queryId,money:fields.filter(f=>f.type==='money').map(f=>f.id),dates:fields.filter(f=>f.type==='date').map(f=>f.id)};
  if(monthly){
    const date=fields.find(f=>f.name===monthly.date&&f.type==='date'),measure=fields.find(f=>f.name===monthly.measure&&numeric(f));
    requireShape(date&&measure,'invalid monthly report');
    recordForm.monthly={date:date.id,measure:measure.id,completed:finish.done};
  }
  const approvalThreshold={submitId:actions[0].id,approveId:actions[1].id,quantityId:entry[amount.id].input,unit:scale===100?'cent':'piece'};
  const sample={requestId:'R-001'};
  for (const f of fields)sample[f.id]=f===amount?Math.ceil(threshold*2.5):f.type==='date'?'2026-06-15':numeric(f)?1:exampleText(f.example,zh);
  const linked={requestId:sample.requestId};
  const steps=[step('submit',sample),step('approve',linked),step('finish',linked),step('finish',linked,{status:'denied',worldUnchanged:true},'.again')];
  if(reject)steps.push(step('submit',{...sample,requestId:'R-002'},undefined,'.second'),step('reject',{requestId:'R-002',...(reason?{reason:zh?'请补充材料':'More details needed'}:{})}));
  const summary=zh?`${record} · ${roleLabels.join(' → ')}${monthly?' · 按月统计':''}`:`${record} · ${roleLabels.join(' → ')}${monthly?' · Monthly totals':''}`;
  return draftFor(text,plan,{summary,roles,actions,entities:[{id:entity,name:label(record),fields:[table(rows,record,columns)]}],
    queries:[query(queryId,record,rows,entity,roleIds,['requestId'])],presentation:{approvalThreshold,recordForm},
    scenarios:[{id:'scenario.process.request',name:zh?'申请、审核和办理':'Submit, review and complete',steps}]});
}
export function compileProcess(text,plan,answer=null){
  requireShape(plan?.kind && processKind(text)===plan.kind);
  if(plan.kind==='receiving')return compileReceiving(text,plan);
  if(plan.kind==='workflow')return compileWorkflow(text,plan);
  if(plan.kind==='loan')return compileLoan(text,plan);
  const draft=compileApproval(answer?.original??text,plan,answer);
  if(answer){
    requireShape(text===answer.original+'\n'+answer.answer,'missing original approval choice');
    draft.inputText=text;
    draft.sources.push({id:'source.user.intakeAnswers',kind:'user_stated',text:answer.answer});
    draft.clauses.push({text:answer.answer,kind:'behavior',targetStage:'behavior'});
  }
  return draft;
}

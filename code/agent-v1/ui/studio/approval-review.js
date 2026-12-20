import {parseApprovalRequest,approvalAmount,toCents,moneyText} from '../shared/approval-request.js';

// Display only statuses returned by paired native runs. Editing the quantity
// invalidates the receipt even when the first preview is still in flight.
export function openApprovalReview({el,button,api,url,working,rule,suggestion,tr,context,onApplied}) {
  const dialog=el('dialog',{class:'studio-rule-dialog','aria-labelledby':'approval-heading','data-testid':'approval-review'});
  const form=el('form',{class:'rule-form'});
  const currency=rule.unit==='cent',units=n=>approvalAmount(rule,n,tr);
  const display=n=>currency?moneyText(n):String(n);
  const field=el('input',{type:'number',min:currency?0.01:1,max:currency?99999999.99:99999999,required:true,step:currency?0.01:1,
    'data-testid':'approval-number',value:suggestion?display(suggestion.threshold):''});
  const preview=el('div',{class:'rule-preview','data-testid':'approval-checks'});
  const message=el('p',{class:'rule-message',role:'status'});
  const cancel=button(tr('取消','Cancel'),()=>dialog.close());
  const compare=el('button',{type:'submit',class:'btn primary','data-testid':'approval-preview',text:tr('预览变化','Preview change')});
  const apply=button(tr('采用新门槛','Apply threshold'),()=>void run(true),{primary:true,testId:'approval-apply'});
  apply.hidden=true;
  let serial=0,proposal=null,busy=false;
  const requestId='apply.'+crypto.randomUUID();
  function render({prior,next,checks,sampleEdits=[],impact}) {
    const outcome=value=>String(value);
    const table=el('table',{},el('thead',{},el('tr',{},...[tr('新申请','New request'),tr('当前','Current'),tr('采用后','Proposed')]
      .map(text=>el('th',{scope:'col',text})))));
    const body=el('tbody');
    for(const row of checks)body.append(el('tr',{},el('td',{text:units(row.quantity)}),el('td',{text:outcome(row.before)}),
      el('td',{class:row.before===row.after?'':'rule-delta',text:outcome(row.after)})));
    table.append(body);
    const range=`${display(Math.min(prior,next))}–${display(Math.max(prior,next)-1)}`;
    const interval=Math.abs(prior-next)===1?units(Math.min(prior,next)):range+units(0).slice(1);
    preview.replaceChildren(el('div',{class:'rule-impact',role:'status'},el('strong',{text:next<prior?
      tr(`${interval}的新单也要审批。`,`New requests for ${interval} will also need approval.`):
      tr(`${interval}的新单将自动批准。`,`New requests for ${interval} will be auto-approved.`)})),table,
      el('small',{text:tr('每笔都从同一初始数据独立试跑。采用后只更新需求工作版，已有单据和库存不变。',
        'Each run starts with the same initial data. Applying changes only the draft. Existing requests and stock stay unchanged.')}));
    if(impact){
      const records=el('details',{'data-testid':'approval-impact',class:'approval-impact'},
        el('summary',{text:tr(`用现有 ${impact.visible} 笔的数值重新申请，${impact.different} 笔会走不同流程`,
          `Reapplying with these ${impact.visible} values would route ${impact.different} differently`)}));
      for(const row of impact.examples)records.append(el('div',{text:`${row.id} · ${units(row.quantity)}　${row.before} → ${row.after}`}));
      records.append(el('small',{text:tr('最多列出 3 笔，仅比较提交时的去向。已保存的单据不会重新办理。',
        'Up to three examples. Only the initial routing is compared. Existing requests stay unchanged.')}));
      preview.append(records);
    }
    if(sampleEdits.length)preview.append(el('p',{class:'rule-sample',text:tr(
      `同步调整 ${sampleEdits.length} 个自动示例的输入，从 ${units(sampleEdits[0].before)} 调到 ${units(sampleEdits[0].after)}，保留原有审批步骤和预期。`,
      `Also adjust ${sampleEdits.length} generated example inputs from ${units(sampleEdits[0].before)} to ${units(sampleEdits[0].after)}. Their review steps and expected results stay the same.`)}));
  }
  function invalidate(){serial++;proposal=null;busy=false;compare.disabled=false;compare.hidden=false;apply.hidden=true;preview.replaceChildren();message.textContent='';}
  field.addEventListener('input',invalidate);
  form.addEventListener('submit',event=>{event.preventDefault();if(!proposal)void run(false);});
  async function run(adopting) {
    if(!dialog.open || busy || (adopting && !proposal))return;
    if(!field.reportValidity())return;
    const threshold=currency?toCents(field.value):field.valueAsNumber;
    if(!Number.isSafeInteger(threshold)){message.textContent=tr('请填写有效门槛。','Enter a valid threshold.');return;}
    const selection=suggestion?.threshold===threshold?suggestion:parseApprovalRequest(tr(`把审批门槛从 ${units(rule.threshold)}改为 ${units(threshold)}`,
      `Change the approval threshold from ${units(rule.threshold)} to ${units(threshold)}`));
    if(selection?.previous!=null && selection.previous!==rule.threshold){
      message.textContent=tr(`当前门槛为 ${units(rule.threshold)}，和原话不同。请取消后核对。`,`The threshold is now ${units(rule.threshold)}. Cancel and check your request.`);return;
    }
    if(threshold===rule.threshold){message.textContent=tr('和当前门槛相同，请换一个值。','Enter a different threshold.');field.focus();return;}
    const current=++serial;
    busy=compare.disabled=apply.disabled=true;cancel.disabled=field.disabled=adopting;
    message.textContent=adopting?tr('正在复核并采用…','Rechecking and applying…'):tr('正在分别试跑当前和新门槛…','Testing both thresholds…');
    try {
      const result=await api(url,{method:'POST',body:{working,selection,mode:adopting?'adopt':'preview',
        ...(adopting?{receipt:proposal.receipt,requestId}:{})}});
      if(!dialog.open || current!==serial)return;
      if(adopting){dialog.close();await onApplied(result,selection===suggestion);return;}
      proposal=result;message.textContent='';render(result);compare.hidden=true;apply.hidden=false;
    }catch(error){
      if(!dialog.open || current!==serial)return;
      const stale=error.code==='EVOLUTION_WORK_STALE' || error.code==='EVOLUTION_CANDIDATE_INVALID';
      const reason=stale?tr('工作版或预览已变化，请取消并刷新后再试。','The draft or preview changed. Cancel and refresh.'):
        error.code==='APPROVAL_EXAMPLE_FAILED'?tr('初始示例无法提交该数量，请检查库存和数量。','The example cannot submit this quantity. Check available stock.'):
        ['APPROVAL_BASELINE_CONFLICT','EVOLUTION_VALIDATION_FAILED'].includes(error.code)?tr('现有场景与门槛冲突，请核对业务流程后重试。','The threshold conflicts with an existing scenario. Check the workflow.'):
        error.message;
      if(stale){invalidate();field.disabled=cancel.disabled=false;}
      message.textContent=reason;
    }finally{
      if(current===serial)busy=compare.disabled=apply.disabled=cancel.disabled=field.disabled=false;
    }
  }
  dialog.addEventListener('cancel',event=>{if(cancel.disabled)event.preventDefault();});
  dialog.addEventListener('close',()=>{serial++;dialog.remove();},{once:true});
  form.append(el('div',{class:'rule-inputs'},el('label',{},currency?tr('新单满多少元需审批？','Approval starts at (CNY)'):tr(`新单满多少${rule.unitLabel??'件'}需审批？`,`Approval starts at (${units(0).slice(2)})`),field),
    el('p',{class:'approval-current',text:tr(`当前 ${units(rule.threshold)}`,`Now ${units(rule.threshold)}`)})),preview,message,
    el('div',{class:'rule-buttons'},cancel,compare,apply));
  dialog.append(el('h2',{id:'approval-heading',text:tr('修改审批门槛','Change approval threshold')}),
    el('p',{text:context?tr(`参考 ${context.quote}。只影响新申请。`,`Reference · ${context.quote}. Applies to new requests only.`):
      tr('达到门槛需要审批，低于门槛自动批准。','Requests below the threshold are approved automatically.')}),form);
  document.body.append(dialog);dialog.showModal();field.focus();if(suggestion)void run(false);
}

// All observations come from paired runs against the very same scenario inputs.
export function openTextRuleReview({el,button,locale,api,url,working,fields,records,row,suggestion,onApplied}) {
  const zh=locale==='zh-CN', tr=(cn,en)=>zh?cn:en;
  const dialog=el('dialog',{class:'studio-rule-dialog','aria-labelledby':'rule-heading'});
  const title=el('h2',{id:'rule-heading',text:row?tr('核对原文规则','Review the source rule'):tr('修改字数上限','Change a text limit')});
  const intro=el('p',{text:row?tr(`当前工作版 r${working.revision}。预览不会改变原型和试用数据。`,
    `Working version r${working.revision}. Preview leaves the prototype and records unchanged.`):
    tr('输入新上限，自动检查。点「采用」后才生效。','Enter a new limit to check it. Nothing changes until you apply it.')});
  const preview=el('div',{class:'rule-preview'}),status=el('p',{class:'rule-message',role:'status'});
  const form=el('form',{class:'rule-form'});
  const field=el('select',{name:'field'}),max=el('input',{name:'max',type:'number',min:1,max:4000,required:true,step:1});
  const previous=el('p',{});
  function showField() {
    const selected=fields.find(f=>f.id===field.value);
    max.value=selected.max??'';
    previous.textContent=selected.max ? tr(`当前最多 ${selected.max} 字`,`Current maximum of ${selected.max} characters`):tr('当前未设上限','No current maximum');
  }
  if(row)form.append(el('blockquote',{text:row.sourceText}),el('strong',{text:`${row.actionName} · ${row.field} · ${row.requested.min}–${row.requested.max}`}));
  else {
    field.append(...fields.map(f=>new Option(f.label,f.id)));
    if(suggestion)field.value=suggestion.field;
    field.addEventListener('input',showField);showField();
    if(suggestion)max.value=suggestion.max;
    form.append(el('div',{class:'rule-inputs'},el('label',{},tr('文本字段','Text field'),field),el('label',{},tr('新上限','New maximum'),max)),previous);
  }
  const convention=el('small',{text:tr('去掉首尾空白后，按 Unicode 码点计数。','Surrounding whitespace is trimmed before counting Unicode code points.')});
  const cancel=button(tr('取消','Cancel'),()=>dialog.close());
  const submit=el('button',{type:'submit',class:'btn primary','data-testid':'rule-preview',text:tr('预览变化','Preview change')});
  const apply=button(tr('采用','Apply'),()=>void run(true),{primary:true,testId:'rule-apply'});
  let proposal=null,busy=false,timer,sequence=0;
  const requestId='apply.'+crypto.randomUUID();
  function reset() {
    clearTimeout(timer);sequence++;busy=false;
    proposal=null;preview.replaceChildren();apply.hidden=true;submit.hidden=!row;status.textContent='';
  }
  reset();form.addEventListener('input',()=>{
    reset();
    if(!max.value)return;
    if(!max.validity.valid){status.textContent=tr('请输入 1 到 4000 之间的整数。','Use a whole number from 1 to 4000.');return;}
    if(fields.find(f=>f.id===field.value)?.max!==max.valueAsNumber)timer=setTimeout(()=>void run(false),320);
  });
  form.addEventListener('submit',event=>{event.preventDefault();if(!proposal)void run(false);});
  form.append(preview,status,el('div',{class:'rule-buttons'},cancel,submit,apply));
  function render(result) {
    const count=n=>n===0?tr('纯空白','Blank'):tr(`${n} 字`,`${n} chars`);
    const outcome=({status,written})=>({allowed:tr('允许','Allowed'),denied:tr('拒绝','Denied'),blocked:tr('阻断','Blocked')}[status]??status)+
      (written?tr(' · 已写入',' · wrote'):tr(' · 无变化',' · unchanged'));
    const range=l=>`${l.min??0}–${l.max??'∞'}`;
    const table=el('table',{},el('thead',{},el('tr',{},...[tr('边界输入','Input'),tr('当前','Current'),tr('采用后','Proposed')].map(text=>el('th',{scope:'col',text})))));
    for(const action of result.actions) {
      const rows=el('tbody',{},el('tr',{},el('th',{colspan:'3',scope:'rowgroup',text:`${action.name} · ${range(action.before)} → ${range(action.after)}`})));
      for(const check of action.checks)rows.append(el('tr',{},el('td',{text:count(check.length)}),el('td',{text:outcome(check.before)}),
        el('td',{class:check.after.status!==check.before.status?'rule-delta':'',text:outcome(check.after)})));
      table.append(rows);
    }
    if(row)preview.replaceChildren(table,convention);
    else {
      const selected=fields.find(f=>f.id===field.value),limit=max.valueAsNumber;
      const affected=records?.filter(item=>Array.from(item[selected.id].trim()).length>limit).length;
      const impact=affected ? tr(`已有 ${affected} 条超过新上限，原文保留。`,`${affected} saved record(s) exceed this limit. Their full text is kept.`)
        :tr('已保存的记录保持原样。','Saved records stay unchanged.');
      const target=tr(`「${selected.label}」最多 ${limit} 字`,`${selected.label} · ${limit} characters maximum`);
      const checks=result.actions.reduce((sum,action)=>sum+action.checks.length,0);
      preview.replaceChildren(el('div',{class:'rule-impact',role:'status'},el('strong',{text:target}),el('span',{text:impact}),
        affected && result.actions.length>1 ? el('span',{text:tr('再次编辑这些记录时需缩短该字段。','Shorten this field when editing these records again.')}):null),
        el('details',{},el('summary',{text:tr(`查看 ${checks} 项边界检查`,`Show ${checks} boundary checks`)}),
          el('p',{text:result.source}),table,convention,el('small',{text:tr('检查在场景副本上执行。','Checks run on scenario copies.')})));
    }
    if(result.sampleEdits?.length){
      const first=result.sampleEdits[0];
      preview.append(el('p',{class:'rule-sample',text:tr(
        `同步缩短 ${result.sampleEdits.length} 个自动示例（如「${first.before}」改为「${first.after}」）。原有预期和已保存记录不变。`,
        `Also shorten ${result.sampleEdits.length} generated examples, e.g. “${first.before}” to “${first.after}”. Expected results and saved records stay unchanged.`)}));
    }
    apply.hidden=false;submit.hidden=true;
  }
  async function run(adopting) {
    if(busy || !dialog.open || (adopting && !proposal))return;
    clearTimeout(timer);const current=++sequence;
    const selection=row?{clauseId:row.clauseId,field:row.field,actionId:row.actionId}:{field:field.value,max:max.valueAsNumber};
    if(suggestion&&selection.field===suggestion.field&&selection.max===suggestion.max)selection.request=suggestion.request;
    if(!row&&fields.find(f=>f.id===field.value)?.max===selection.max){status.textContent=tr('请填写不同的上限。','Enter a different maximum.');max.focus();return;}
    busy=true;field.disabled=max.disabled=cancel.disabled=adopting;submit.disabled=apply.disabled=true;
    status.textContent=adopting?tr('正在采用并复验…','Applying and rechecking…'):tr('正在回放场景并对照边界…','Replaying scenarios and checking boundaries…');
    try {
      const body={working,locale,selection,mode:adopting?'adopt':'preview',...(adopting?{requestId,receipt:proposal.receipt}:{})};
      const result=await api(url,{method:'POST',body});
      if(!dialog.open||current!==sequence)return;
      if(adopting){dialog.close();await onApplied(result,selection.request);return;}
      status.textContent='';proposal=result;render(result);
    } catch(error) {
      if(current!==sequence||!dialog.open)return;
      if(!adopting)submit.hidden=false;
      const messages={TEXT_RULE_BASELINE_CONFLICT:'现有场景的角色或预期存在冲突。请先核对场景。',TEXT_RULE_UNAVAILABLE:'此规则无法单独修改，请在需求对话中补充说明。',
        TEXT_RULE_CONFLICT:'此上限与现有条件冲突，请核对后再试。',EVOLUTION_VALIDATION_FAILED:'新规则未通过现有场景或规格检查。',
        EVOLUTION_WORK_STALE:'工作版已改变，请关闭并刷新后重试。',TEXT_RULE_LOCKED:'请先开始新一轮需求。',TEXT_RULE_NO_EXAMPLE:'没有可用于对照的成功场景。'};
      status.textContent=(zh&&messages[error.code])||error.message;
    } finally {
      if(current===sequence){busy=false;field.disabled=max.disabled=submit.disabled=apply.disabled=cancel.disabled=false;}
    }
  }
  dialog.addEventListener('cancel',e=>{if(cancel.disabled)e.preventDefault();});
  dialog.addEventListener('close',()=>{clearTimeout(timer);sequence++;dialog.remove();},{once:true});
  dialog.append(title,intro,form);document.body.append(dialog);dialog.showModal();
  if(suggestion)void run(false);
  else if(!row){max.focus();max.select();}
}

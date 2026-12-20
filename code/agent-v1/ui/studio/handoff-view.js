// Both hosts supply only the active person's projection. The form never needs
// a list of open codes on the receiving side. Only drafts are kept locally.
export function createHandoffView({tr,el,submit,storageKey,clearError}){
  let last,drafts={};
  try{drafts=JSON.parse(sessionStorage.getItem(storageKey))??{};}catch{}
  const persist=()=>{try{sessionStorage.setItem(storageKey,JSON.stringify(drafts));}catch{}};
  function reset(){last=null;drafts={};persist();}
  function render({surface:{plan,rows},roleId,participant,actorId,title},busy,error){
    const issue=roleId==='role.owner',op=issue?'issue':'redeem';
    const key=JSON.stringify([roleId,participant??1,actorId,plan.fields,plan.code]);
    const draft=drafts[key]??={};
    const root=el('section','ho-app');root.dataset.testid='handoff';root.dataset.action=op;root.inert=busy;
    const head=el('header','ho-head');head.append(el('h2','',title),el('span','ho-person',plan.roles[issue?0:1]));root.append(head);
    const section=el('section','ho-entry');
    const intro=el('div','ho-intro');intro.append(el('h3','',issue?plan.issue:plan.redeem),el('p','',issue?
      tr(`每个${plan.code}只能使用一次。`,`Each ${plan.code} can be used once.`):
      tr(`输入${plan.roles[0]}提供的${plan.code}，保留开头的零。`,`Enter the ${plan.code} from ${plan.roles[0]}, including any leading zeros.`)));
    const pattern=el('div','ho-pattern');pattern.setAttribute('aria-hidden','true');intro.append(pattern);section.append(intro);
    const form=el('form','ho-form');form.noValidate=true;
    const alert=el('p','ho-message');alert.setAttribute('role','status');
    const say=(message,bad=false)=>{alert.textContent=message;alert.classList.toggle('bad',bad);};
    const fields=[['code',plan.code],...(issue?plan.fields.map((name,i)=>['f'+(i+1),name]):[])];
    for(const [id,text] of fields){
      const label=el('label','ho-label',text),field=el('input','ho-input');field.name=id;field.type='text';field.autocomplete='off';field.value=draft[id]??'';
      field.oninput=()=>{draft[id]=field.value;last=null;clearError?.();say('');persist();};
      label.append(field);form.append(label);
    }
    const send=el('button','ho-submit',plan[op]);send.type='submit';form.append(send);section.append(form,alert);root.append(section);
    if(error)say(error,true);
    else if(last?.key===key)say(last.message);
    form.onsubmit=e=>{
      e.preventDefault();if(root.inert)return;
      const values={};
      for(const [id,text] of fields){
        const value=draft[id]?.trim();if(!value){say(tr(`请填写${text}。`,`Enter ${text}.`),true);form.elements.namedItem(id).focus();return;}
        values[op+'.'+id]=value;
      }
      if(issue)values['issue.id']=crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
      submit({actionId:'action.interaction.'+op,input:values},()=>{
        drafts[key]={};last={key,message:issue?tr(`已登记，当前状态为「${plan.pending}」。`,`Registered · ${plan.pending}`):tr(`办理成功，状态已更新为「${plan.done}」。`,`Success · ${plan.done}`)};persist();
      });
    };
    const list=el('section','ho-list'),pending=rows.filter(r=>!r.claimant).length;
    const heading=el('header','ho-section');heading.append(el('h3','',issue?plan.item:tr('我的记录','My receipts')));
    if(issue)heading.append(el('span','',`${plan.pending} ${pending}  ·  ${plan.done} ${rows.length-pending}`));list.append(heading);
    if(!rows.length)list.append(el('p','ho-empty',issue?tr('登记后可以在这里查看状态。','Register an item to see its status here.'):tr('办理成功后，这里会显示你的记录。','Your receipts will appear here.')));
    for(const r of [...rows].reverse()){
      const card=el('article','ho-record'),detail=el('div','ho-detail');
      detail.append(el('strong','',r.f1));
      for(const [i,label] of plan.fields.entries())if(i)detail.append(el('span','',label+' · '+r['f'+(i+1)]));
      const state=el('span',r.claimant?'ho-done':'ho-pending',r.claimant?plan.done:plan.pending);
      card.append(detail,el('span','ho-code',r.code),state);list.append(card);
    }
    root.append(list);return root;
  }
  // Use only the rejected command and the recipient's own projection.
  // A network error or an edited draft carries no evidence about this code.
  function declined({surface:{plan,rows}},input){
    if(Object.hasOwn(input,'issue.code'))return tr(`登记未完成，请检查${plan.code}是否已登记。`,`Registration refused. Check whether the ${plan.code} is already in use.`);
    if(rows.some(r=>r.code===input['redeem.code']))return tr(`这条记录已${plan.redeem}，不能重复办理。`,'Already redeemed. No changes were made.');
    return tr(`请核对${plan.code}的大小写、开头的零以及是否已使用。`,`Check case and leading zeros. The ${plan.code} may already have been used.`);
  }
  return {render,reset,declined};
}

import {groupContacts,groupForm} from '../../ui/studio/flow-groups.js';
import {createFlowView} from '../../ui/studio/flow-view.js';

// Only address an existing account of the declared recipient role. No global
// directory or trial profile is published. The RDL still controls every read,
// group membership and every state change, including the actor of a write.
export function validDelivery(op,input,recipientRole,lookup){
 const recipients=op==='create'?[input['create.target']]:op==='openGroup'?
  Object.entries(input).filter(([key,value])=>/^openGroup\.member\d+$/.test(key)&&value!=='').map(([,value])=>value):[];
 return recipients.every(id=>typeof id==='string'&&!!id&&lookup(id)?.includes(recipientRole));
}
export function desktopFlow(plan,queryModule,roles){
 const queries=queryModule.queries;
 const required=plan.groups?['rows','groups','posts']:['rows'];
 if(queries.length!==required.length||!required.every(name=>queries.some(q=>q.id==='query.interaction.'+name&&q.visibility&&
  q.allowedRoles?.length===roles.length&&roles.every(r=>q.allowedRoles.includes(r.id)))))return null;
 // Preserve actual roles and the command layout, never a synthetic name list.
 return {...plan,roles:plan.roles.map(({name})=>({name}))};
}
export function deliverySource(plan){
 if(!plan||plan.address!=='person')return '';
 const role=plan.layout==='thread'?'role.owner':'role.receiver';
 return `${validDelivery}
    if (!validDelivery(actionId.split('.').at(-1), input ?? {}, '${role}', id => {
      const person = db.prepare('SELECT role_ids_json FROM aisep_auth_users WHERE user_id = ? AND disabled = 0').get(id);
      return person ? JSON.parse(person.role_ids_json) : null;
    })) return {status:'denied',reasonCodes:['RECIPIENT_UNAVAILABLE']};`;
}
// An address identifies a person, but supplies no authority. Contact labels
// are per-account local browser preferences. The message store is server-only.
function desktopContacts({get,t,redraw,view,me,role,surface}){
 const key='contacts/'+me,receiver=view.roles.at(-1).id,thread=view.surface.layout==='thread';
 let book=new Map();
 try{book=new Map(JSON.parse(localStorage.getItem(key)||'[]'));}catch{}
 const people=new Map();
 const add=(id,roleId)=>{
  if(!id||people.has(id))return;
  const alias=book.get(id),short=String(id).slice(0,8);
  const name=id===me?t('我','Me'):typeof alias==='string'&&alias.trim()?alias:short;
  people.set(id,{id,roleId,name,display:name});
 };
 add(me,role);
 for(const id of book.keys())add(id,receiver);
 for(const row of surface.rows){add(row.author,view.roles[0].id);add(row.target,receiver);}
 for(const group of surface.groups??[]){add(group.owner,receiver);for(const [k,id]of Object.entries(group))if(/^member\d+$/.test(k))add(id,receiver);}
 for(const row of surface.posts??[])add(row.author,receiver);
 const seen=new Set(),duplicates=new Set();for(const p of people.values()){if(seen.has(p.name))duplicates.add(p.name);seen.add(p.name);}
 for(const p of people.values())if(duplicates.has(p.name))p.display=p.name+' · '+p.id.slice(0,8);
 surface.people=[...people.values()];surface.me=me;
 if(view.surface.address!=='person')return;
 const box=get('details',null,'tf-book'),header=get('summary',t('联系码与联系人','Contact codes and names'));
 const share=get('div',null,'tf-book-line'),mine=get('code',me);mine.dataset.testid='my-code';mine.tabIndex=0;
 const copy=get('button',t('复制','Copy'),'secondary');copy.type='button';copy.onclick=async()=>{
  try{await navigator.clipboard.writeText(me);copy.textContent=t('已复制','Copied');}catch{const range=document.createRange();range.selectNodeContents(mine);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);copy.textContent=t('请按 Ctrl+C','Press Ctrl+C');}
 };
 share.append(get('strong',t('我的联系码','My contact code')),mine,copy);box.append(header,share);
 const canSend=thread||role===view.roles[0].id;
 if(canSend){
  const form=get('form',null,'tf-book-line'),code=get('input'),alias=get('input'),save=get('button',t('保存联系人','Save contact'));
  code.name='contact';alias.name='alias';alias.maxLength=30;code.placeholder=t('粘贴对方的联系码','Paste a contact code');alias.placeholder=t('本机备注名','Local display name');
  for(const input of [code,alias]){input.setAttribute('aria-label',input.placeholder);input.required=true;input.autocomplete='off';input.oninput=()=>input.setCustomValidity('');}
  save.type='submit';form.append(code,alias,save);
  const info=get('small',t('备注仅在当前浏览器保存。收件人需在同一应用开通账号，发送时核对联系码。','Names are saved locally in this browser. Recipients must have an account here. Codes are checked on send.'));
  form.onsubmit=event=>{
   event.preventDefault();const id=code.value.trim().toLowerCase(),name=alias.value.trim();
   if(id===me||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)){code.setCustomValidity(t('请输入其他成员的完整联系码。','Enter another member’s full code.'));code.reportValidity();return;}
   if(!name){alias.setCustomValidity(t('请输入备注名。','Enter a local display name.'));alias.reportValidity();return;}
   book.set(id,name);try{localStorage.setItem(key,JSON.stringify([...book]));}catch{info.textContent=t('无法保存，请检查本机存储权限。','Allow local storage and retry.');return;}
   redraw();
  };
  box.append(form,info);
  box.open=people.size===1;
 }
 if(book.size){
  const list=get('div',null,'tf-book-line');
  for(const [id] of book){const person=people.get(id);if(!person)continue;
   const remove=get('button',person.display+' · '+t('移除备注','Remove label'),'secondary');remove.type='button';remove.title=id;
   remove.onclick=()=>{book.delete(id);localStorage.setItem(key,JSON.stringify([...book]));redraw()};list.append(remove);
  }
  box.append(list);
 }
 return box;
}
export function flowSource(){return [groupContacts,groupForm,createFlowView,desktopContacts,'const createBusinessEditor=createFlowView;'];}
export const flowStyles=`
.tf-book{background:white;border:1px solid var(--line);border-radius:12px;margin:0 0 14px;padding:14px 18px}
.tf-book summary{cursor:pointer;font-weight:600}.tf-book-line{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:14px 0 8px}
.tf-book-line code{user-select:all;overflow-wrap:anywhere}.tf-book-line input[name=contact]{width:min(400px,100%)}.tf-book small{color:var(--muted)}
#lists .tf-app button:not(.tf-primary){background:transparent;color:var(--tf-text)}#lists .tf-app button[aria-pressed=true]{background:var(--tf-wash)}
#lists .tf-app .tf-contacts{display:flex;flex-direction:column;align-items:stretch}
#lists .tf-app .tf-compose textarea{min-height:56px}#lists .tf-app .tf-contact{width:100%}
#lists .tf-app button.tf-primary{color:white;background:var(--tf-accent)}#lists .tf-app input[type=checkbox]{width:auto}
`;

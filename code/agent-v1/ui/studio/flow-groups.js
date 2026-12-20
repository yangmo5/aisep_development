// A group form holds only draft values. The accepted participant set and the
// group key used for future writes come from the returned trial projection.
export function groupContacts(groups,people,tr){
  return (groups??[]).map((row,index,all)=>{
    const members=new Set([row.owner,...Object.keys(row).filter(k=>/^member\d+$/.test(k)).map(k=>row[k])]);
    const names=people.filter(p=>members.has(p.id)).map(p=>p.display);
    return {id:row.id,name:row.name,group:true,names,display:all.some((r,i)=>i!==index&&r.name===row.name)?`${row.name} · ${index+1}`:row.name,
      count:tr(`${names.length} 人`,`${names.length} people`)};
  });
}
export function groupForm({el,tr,action,plan,contacts,commands,local,persist,select,write,error}){
  const form=el('form','tf-group-form'),values=local.groupDraft??={name:'',ids:[]};
  const slots=commands.find(op=>op.id==='action.interaction.openGroup').inputs.map(f=>f.id.split('.')[1]).filter(k=>/^member\d+$/.test(k));
  const title=el('h3','',plan.groups.create),field=el('label','tf-field',tr(`${plan.groups.label}名称`,`Name of ${plan.groups.label}`));
  const name=el('input');name.name='name';name.required=true;name.value=values.name;name.autocomplete='off';
  name.addEventListener('input',()=>{values.name=name.value;persist();});field.append(name);
  const choices=el('fieldset'),legend=el('legend','',tr(`选择 2 至 ${slots.length} 位成员`,`Choose 2–${slots.length} people`));choices.append(legend);
  const notice=el('div','tf-form-hint',error||tr('你会自动加入，创建后成员固定。','You will be included. Membership is fixed after creation.'));
  notice.setAttribute('role','status');
  const controls=[];
  function sync(){
    values.ids=controls.filter(c=>c.checked).map(c=>c.value);persist();
    for(const c of controls)c.disabled=!c.checked&&values.ids.length>=slots.length;
  }
  for(const p of contacts){
    const row=el('label','tf-option');const box=el('input');box.type='checkbox';box.value=p.id;box.checked=values.ids.includes(p.id);
    controls.push(box);row.append(box,el('span','',p.display));choices.append(row);box.addEventListener('change',sync);
  }
  sync();const footer=el('div','tf-submit');
  const cancel=()=>select({creating:false},'.tf-new-group');
  footer.append(action(tr('返回','Back'),'tf-back',cancel),action(plan.groups.create,'tf-primary'));
  form.append(title,field,choices,notice,footer);
  form.addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.isComposing){e.preventDefault();e.stopPropagation();cancel();}});
  form.addEventListener('submit',e=>{
    e.preventDefault();sync();
    if(!values.name.trim()||values.ids.length<2){
      notice.textContent=tr('请填写名称并选择至少两位成员。','Enter a name and choose at least two people.');notice.classList.add('is-error');return;
    }
    const id='group.'+crypto.randomUUID();
    write('openGroup',{id,name:values.name.trim(),...Object.fromEntries(slots.map((slot,i)=>[slot,values.ids[i]??'']))},()=>{
      local.creating=false;local.selected=id;delete local.groupDraft;persist();
    });
  });
  return form;
}

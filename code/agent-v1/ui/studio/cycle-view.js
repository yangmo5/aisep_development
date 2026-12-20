// Shared list, per-participant drafts. Authority is decided by the server's
// actor context. A name on a business entry is never an access credential.
export function createCycleView({tr,el,button,submit,redraw,storageKey}){
  const mark=(node,key)=>{node.dataset.testid='cy-'+key;return node;};
  const action=(key,title,run,primary=false)=>mark(button(title,primary?'primary small':'ghost small',run),key);
  const row=(cls,...nodes)=>{const block=el('div','cy-'+cls);block.append(...nodes);return block;};
  let notice=null,selected='',pending='';const keys=new Set();
  function reset(){for(const k of keys)try{sessionStorage.removeItem(k);}catch{}notice=null;selected=pending='';}
  function render({surface,roleId,participant,actorId,last},busy,issue){
    const {plan,groups=[],events=[],rows}=surface,claims=plan.kind==='claim',owner=roleId==='role.owner',worker=roleId==='role.worker';
    const root=mark(el('section','cy-root'),'view');root.inert=busy;
    const storage=storageKey+'/'+roleId+'/'+(participant??1);keys.add(storage);let form={};
    try{form=JSON.parse(sessionStorage.getItem(storage))??{};}catch{}
    const keep=patch=>{Object.assign(form,patch);try{sessionStorage.setItem(storage,JSON.stringify(form));}catch{}};
    const val=k=>String(form[k]??'').trim();
    const error=text=>{notice={storage,bad:true,text};redraw();};
    const missing=()=>error(tr('请填好姓名和需要的内容。','Enter your name and the required details.'));
    function field(k,label,type='text',initial=''){
      const wrap=el('label','cy-field',label),node=el(Array.isArray(type)?'select':'input','cy-input');node.name=k;
      if(Array.isArray(type))for(const v of type)node.add(new Option(v,v));else{node.type=type;node.autocomplete='off';}
      node.value=form[k]??initial;node.oninput=node.onchange=()=>keep({[k]:node.value});wrap.append(node);return wrap;
    }
    function write(op,values,clear,text,reason=''){
      notice=null;pending=reason;
      if(['claim','submit','review'].includes(op))values.event=crypto.randomUUID();
      return submit({actionId:'action.interaction.'+op,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]))},()=>{
        if(op==='group')selected=values.id;keep(clear);pending='';notice={storage,text};
      });
    }
    const label={open:tr('待处理','Open'),working:tr('处理中','In progress'),pending:claims?tr('待复测','Awaiting review'):tr('待复核','Pending'),returned:claims?tr('已重开','Reopened'):tr('已退回','Returned'),closed:tr('已关闭','Closed'),accepted:tr('已确认','Confirmed')};
    const name=field('by',tr('经办人姓名','Handled by'));
    const lastError=issue||(last?.status==='denied'&&pending),text=lastError||(notice?.storage===storage&&notice.text);
    if(text){const msg=el('div',lastError||notice?.bad?'cy-error':'cy-ok',text);msg.setAttribute('role','status');root.append(msg);}
    const note=body=>el('p','cy-note',body);
    function decision(i,item){
      const reason='reason'+i,edition='version'+i;
      function decide(passed){
        if(!val('by')||claims&&!val(edition))return missing();
        if(!passed&&!val(reason))return error(tr('请写明退回原因。','Give a reason for returning it.'));
        return write(claims?'review':'verify',{id:item.id,by:val('by'),reason:val(reason),passed,...(claims?{edition:val(edition)}:{})},
          {[reason]:'',[edition]:''},passed?tr('已确认。','Confirmed.'):tr('已退回。','Returned.'),tr('不能复核本人处理的内容。请检查当前身份和状态。','Check the current stage. A different person must review this entry.'));
      }
      const editor=row('line');if(claims)editor.append(field(edition,tr('复测版本','Reviewed version')));
      editor.append(field(reason,tr('退回时填写原因','Reason if returning')),action('accept'+i,claims?tr('复测通过','Pass review'):tr('确认','Confirm'),()=>decide(true),true),action('reject'+i,tr('退回','Return'),()=>decide(false)));
      return editor;
    }
    if(claims){
      const weight=plan.weights,open=rows.filter(r=>r.status!=='closed');
      const total=weight&&open.reduce((a,r)=>a+weight[plan.levels.indexOf(r.level)],0);
      const heading=row('head',el('h2','',tr(`未关闭 ${open.length} 项`,`${open.length} open`)));
      if(weight)heading.append(row('metric',tr('未关闭总分','Open score'),mark(el('strong','',String(total)),'total')));
      root.append(heading);
      if(owner){
        const now=new Date(),today=new Date(+now-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
        const editor=row('form',name,field('date',tr('日期','Date'),'date',today),field('level',tr('级别','Level'),plan.levels,plan.levels[0]),field('title',plan.item),field('area',plan.area),field('edition',plan.edition),field('detail',plan.detail));
        editor.append(action('report',tr('登记','Register'),()=>{
          const id=plan.prefix+'-'+String(rows.length+1).padStart(4,'0');const data={id,by:val('by'),date:form.date??today,title:val('title'),area:val('area'),edition:val('edition'),detail:val('detail'),level:form.level??plan.levels[0]};
          if(Object.values(data).some(v=>!v))return missing();return write('report',data,{title:'',detail:''},tr(`已登记 ${id}。`,`${id} registered.`));
        },true));root.append(editor);
      }else root.append(row('line',name,note(tr('认领后，只有当前账号能提交处理结果。','Only the claimant can submit a resolution.'))));
      rows.forEach((r,i)=>{
        const block=row('entry',row('head',el('span','cy-code',r.id),el('strong','',r.title),el('span','cy-level',r.level),el('span','cy-stage',label[r.status])),note([r.area,r.edition,r.by,r.date].join(' · ')),el('div','',r.detail));
        if(r.assignee)block.append(note(tr('负责人 ','Assigned to ')+r.assignee+(r.closedBy?tr(' · 关闭人 ',' · Closed by ')+r.closedBy:'')));
        const notes=events.filter(e=>e.record===r.id);if(notes.length){const log=el('details','cy-log');log.append(el('summary','',tr(`处理记录 · ${notes.length}`,`History · ${notes.length}`)));for(const e of notes)log.append(note([label[e.status],e.by,e.edition,e.body].filter(Boolean).join(' · ')));block.append(log);}
        if(worker&&r.status==='open')block.append(action('claim'+i,tr('认领','Claim'),()=>val('by')?write('claim',{id:r.id,by:val('by')},{},tr('已由你认领。','Assigned to you.'),tr('已有负责人，请刷新。','Already assigned. Refresh the list.')):missing(),true));
        if(worker&&['working','returned'].includes(r.status)){
          const self=actorId??((participant??1)===1?'trial.actor.'+roleId:`trial.person.${participant}.${roleId}`);
          if(self===r.holder)block.append(row('line',field('body'+i,tr('处理说明','Resolution')),field('version'+i,plan.edition),action('submit'+i,tr('提交复核','Submit for review'),()=>{
            const body=val('body'+i),edition=val('version'+i);if(!body||!edition)return missing();
            return write('submit',{id:r.id,body,edition},{['body'+i]:'',['version'+i]:''},tr('已提交，等待复核。','Submitted for review.'));
          },true)));
        }
        if(owner&&r.status==='pending'){const e=notes.at(-1);block.append(note([e.edition,e.body].join(' · ')),decision(i,r));}
        root.append(block);
      });
    }else{
      if(owner)root.append(row('line',field('name',plan.group),field('segment',plan.segment),action('group',tr('新建','Create'),()=>{
        const name=val('name'),segment=val('segment');if(!name||!segment)return missing();return write('group',{name,segment,id:crypto.randomUUID()},{segment:''},tr('分组已创建。','Group created.'),tr('同名分组已存在。','That group already exists.'));
      },true)));
      const current=groups.find(g=>g.id===selected)??groups.at(-1);
      if(!current){root.append(note(tr(`请先由${plan.manager}新建${plan.group}和${plan.segment}。`,`Ask ${plan.manager} to create a ${plan.group} and ${plan.segment}.`)));return root;}
      const picker=el('select','cy-input');picker.setAttribute('aria-label',plan.group);for(const g of groups)picker.add(new Option(`${g.name} · ${g.segment}`,g.id,false,g.id===current.id));
      picker.onchange=()=>{selected=picker.value;redraw();};
      const relevant=rows.filter(r=>r.batch===current.id),confirmed=relevant.filter(r=>r.status==='accepted');
      const summary=row('head',picker,row('metric',tr('已确认','Confirmed'),mark(el('strong','',`${confirmed.length} · ${confirmed.reduce((a,r)=>a+r.quantity,0)} ${plan.unit}`),'total')));
      if(current.closed)summary.append(el('span','cy-stage',tr('已截止','Closed')));
      else if(owner&&plan.closeIntake)summary.append(action('close',tr('停止收集','Close intake'),()=>write('close',{id:current.id},{},tr('已停止新增，待复核记录仍可处理。','Intake closed. Pending reviews can continue.'))));
      root.append(summary);
      if(roleId==='role.author'&&!current.closed)root.append(row('form',name,field('title',plan.item),field('at',tr('观察时间','Time'),'time'),field('quantity',plan.unit,'number'),field('note',tr('备注','Notes')),action('observe',tr('提交记录','Submit entry'),()=>{
        const [h,m]=val('at').split(':').map(Number),quantity=Number(form.quantity);if(!val('title')||!val('by')||!Number.isSafeInteger(h*60+m)||!Number.isSafeInteger(quantity)||quantity<1)return error(tr('请填好姓名、对象、时间和正整数数量。','Provide a name, item, time and positive whole count.'));
        return write('observe',{id:crypto.randomUUID(),batch:current.id,title:val('title'),at:h*60+m,quantity,by:val('by'),note:val('note')},{title:'',note:''},tr('已提交。','Submitted.'),tr('该时刻已登记相同对象，或分组已截止。上次提交不变。','Duplicate entry or intake closed. Original entry unchanged.'));
      },true)));
      if(roleId==='role.reviewer'&&relevant.some(r=>r.status==='pending'))root.append(row('line',name));
      for(const [i,r] of rows.entries())if(r.batch===current.id){
        const time=[Math.floor(r.at/60),r.at%60].map(n=>String(n).padStart(2,'0')).join(':');
        const entry=row('entry',row('head',el('span','cy-code',time),el('strong','',r.title),el('span','',r.quantity+' '+plan.unit),el('span','cy-stage',label[r.status])),note([r.by,r.note,r.verifier,r.reason].filter(Boolean).join(' · ')));
        if(roleId==='role.reviewer'&&r.status==='pending')entry.append(decision(i,r));root.append(entry);
      }
    }
    if(!rows.length)root.append(note(tr('暂时没有记录。','No records yet.')));return root;
  }
  return {render,reset};
}

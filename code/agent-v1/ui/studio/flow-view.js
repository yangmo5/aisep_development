import {groupContacts,groupForm} from './flow-groups.js';
// All business rows come from the current actor's server query. Session storage
// holds drafts, view options and the last opened message ID per person and chat.
export function createFlowView({tr,el,redraw,storageKey:baseKey,submit,previewKey}){
  const storageKey=previewKey?baseKey+':'+previewKey:baseKey;
  let memory={},focus,feedback;
  try{memory=JSON.parse(sessionStorage.getItem(storageKey)||'{}')??{};}catch{}
  function persist(){try{sessionStorage.setItem(storageKey,JSON.stringify(memory));}catch{}}
  function reset(){memory={};focus=null;feedback=null;persist();}
  function action(text,cls,handler){
    const b=el('button',cls,text);b.type=handler?'button':'submit';if(handler)b.addEventListener('click',handler);return b;
  }
  function render(data,busy,error){
    const {plan,me,people,rows}=data.surface,thread=plan.layout==='thread';
    const key=JSON.stringify([plan.subject,plan.roles,plan.fields,plan.address,me]);
    if(!memory[key]&&previewKey){
      try{
        const origin=JSON.parse(sessionStorage.getItem(baseKey)||'{}')?.[key];
        // Copy the selected stable identity, never unsent messages.
        if(origin?.selected)memory[key]={drafts:{},selected:origin.selected};
      }catch{}
    }
    const local=memory[key]??={drafts:{}};
    const person=id=>people.find(p=>p.id===id),myself=person(me);
    const isSender=myself.roleId===data.roles[0].id;
    const app=el('section','tf-app tf-'+plan.layout);app.dataset.accent=plan.accent;app.inert=busy;
    app.setAttribute('aria-label',data.title);
    function avatar(p){
      const letters=Array.from(p.name),initial=people.some(other=>other!==p&&Array.from(other.name)[0]===letters[0])?letters.at(-1):letters[0];
      const node=el('span','tf-avatar',p.group?tr('组','G'):initial.toUpperCase());
      node.setAttribute('aria-hidden','true');node.dataset.shade=String(people.indexOf(p)%5);return node;
    }
    const select=(change,where)=>{Object.assign(local,change);persist();feedback=null;focus=where;redraw();};
    const notify=(message,cls='')=>{const node=el('div','tf-note '+cls,message);node.setAttribute('role',cls==='is-error'?'alert':'status');return node;};
    function write(op,values,done){
      if(busy)return;
      const input=Object.fromEntries(Object.entries(values).map(([field,value])=>[op+'.'+field,value]));
      feedback=null;
      return submit({actionId:'action.interaction.'+op,input},()=>{done();persist();});
    }
    function form(draftKey,recipient){
      const draft=local.drafts[draftKey]??={},fields=el('form',thread?'tf-compose':'tf-create');
      const save=(k,v)=>{draft[k]=v;persist()};
      const controls=[];
      function control(key,name,kind,options){
        const box=el('label','tf-field tf-'+kind);box.append(el('span','',name));
        const field=el(kind==='choice'?'select':kind==='longText'?'textarea':'input');
        if(kind==='choice'){
          field.append(new Option(tr('请选择','Choose…'),''));
          for(const [value,text] of options)field.append(new Option(text,value));
        }else if(kind==='longText')field.rows=thread?2:3;
        else if(kind==='integer'){field.type='number';field.step='1';}
        else field.type=kind;
        field.name=key;field.required=true;field.autocomplete='off';field.value=draft[key]??'';
        field.addEventListener('input',()=>{save(key,field.value);field.setCustomValidity('');});
        field.addEventListener('change',()=>save(key,field.value));
        if(thread){
          field.placeholder=tr(`发给${recipient.display}…`,`Write to ${recipient.display}…`);
          field.addEventListener('keydown',e=>{
            if(e.key==='Enter'&&(plan.submitKey!=='ctrlEnter'||e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();fields.requestSubmit();}
          });
        }
        controls.push(field);box.append(field);fields.append(box);
      }
      if(!thread&&plan.address==='person'){
        const role=data.roles.at(-1);
        control('target',role.name,'choice',people.filter(p=>p.roleId===role.id).map(p=>[p.id,p.display]));
      }
      for(const [i,f] of plan.fields.entries())control('f'+(i+1),f.label,f.kind,f.options?.map(s=>[s,s]));
      const bottom=el('div','tf-submit');
      if(thread)bottom.append(el('small','',plan.submitKey==='ctrlEnter'?tr('Ctrl + Enter 发送，Enter 换行','Ctrl + Enter to send · Enter for a new line'):
        tr('Enter 发送，Shift + Enter 换行','Enter to send · Shift + Enter for a new line')));
      const submitButton=action(recipient?.group?plan.groups.post:plan.submit,'tf-primary');bottom.append(submitButton);fields.append(bottom);
      fields.addEventListener('submit',e=>{
        e.preventDefault();if(busy)return;
        const values={id:crypto.randomUUID(),...(recipient?{[recipient.group?'group':'target']:recipient.id}:{})};
        for(const field of controls){
          const raw=field.value;
          if(!raw.trim()||field.type==='number'&&!Number.isSafeInteger(Number(raw))){
            field.setCustomValidity(tr('请填写有效内容。','Enter a valid value.'));field.reportValidity();return;
          }
          values[field.name]=field.type==='number'?Number(raw):thread?raw:raw.trim();
        }
        focus=thread?'.tf-compose textarea':'.tf-create [name]';
        write(recipient?.group?'post':'create',values,()=>{
          delete local.drafts[draftKey];
          if(local.filters)delete local.filters[thread?draftKey:'rows'];
          if(!thread){local.selected=values.id;feedback={key,text:tr(`${plan.subject}已提交 · ${plan.start}`,`${plan.subject} submitted · ${plan.start}`)};}
        });
      });
      return fields;
    }
    function search(host,list,entries,scope,onResults){
      if(!plan.search){onResults(false,entries.length);return;}
      const field=el('input','tf-search');field.type='search';field.autocomplete='off';
      field.placeholder=thread?tr('搜索当前会话','Search this conversation'):tr('搜索可见记录','Search visible records');
      field.setAttribute('aria-label',field.placeholder);field.value=local.filters?.[scope]??'';
      const empty=el('p','tf-no-results',tr('没有匹配内容，清空搜索可查看全部。','No matches. Clear the search to show everything.'));
      empty.setAttribute('role','status');list.append(empty);
      const clean=v=>v.normalize('NFKC').toLocaleLowerCase().trim();
      const apply=()=>{
        const term=clean(field.value);let count=0;
        for(const entry of entries){entry.hidden=!!term&&!clean(entry.textContent).includes(term);if(!entry.hidden)count++;}
        empty.hidden=!term||!!count;
        onResults(!!term,count);
      };
      field.addEventListener('input',()=>{(local.filters??={})[scope]=field.value;persist();apply()});
      host.append(field);apply();
    }
    function exchange(){
      const contacts=people.filter(p=>p.id!==me);
      const groups=groupContacts(data.surface.groups,people,tr);
      const pair=p=>p.group?data.surface.posts.filter(r=>r.group===p.id):rows.filter(r=>(r.author===me&&r.target===p.id)||(r.author===p.id&&r.target===me));
      const latest=rows.at(-1),latestId=latest?.author===me?latest?.target:latest?.author;
      const active=[...contacts,...groups].find(p=>p.id===local.selected)??contacts.find(p=>p.id===latestId)??groups[0]??contacts[0];
      const body=el('div','tf-chat'),nav=el('nav','tf-contacts');nav.setAttribute('aria-label',tr('联系人','Contacts'));
      const title=el('div','tf-nav-head');title.append(el('strong','',data.title),el('small','',tr(`${contacts.length} 位联系人`,`${contacts.length} contacts`)));nav.append(title);
      if(plan.groups&&contacts.length>=2)nav.append(action('＋ '+plan.groups.create,'tf-new-group',()=>select({creating:true},'.tf-group-form input[name=name]')));
      if(!active){
        const empty=el('div','tf-empty',tr('添加联系人后即可发送消息。收到的消息也会出现在这里。','Add a contact to send a message. Incoming messages will appear here.'));
        body.append(nav,empty);app.append(body);return;
      }
      // Never move someone away from a draft when a different person replies.
      if(!busy&&!local.selected){local.selected=active.id;persist();}
      let activeBadge;
      for(const p of [...contacts,...groups]){
        if(p===groups[0])nav.append(el('small','tf-section-label',plan.groups.label));
        const b=action('','tf-contact',()=>select({selected:p.id,creating:false},'.tf-compose textarea'));b.setAttribute('aria-pressed',String(!local.creating&&active.id===p.id));
        const history=pair(p),last=history.at(-1),copy=el('span','tf-person');
        const marker=local.opened?.[p.id];
        const start=marker?history.findIndex(row=>row.id===marker)+1:0;
        const incoming=history.slice(start).filter(row=>row.author!==me).length;
        const icon=avatar(p);
        if(incoming){
          const badge=el('span','tf-new-count',incoming>99?'99+':String(incoming));
          const label=tr(`本窗口有 ${incoming} 条新消息`,`${incoming} new ${incoming===1?'message':'messages'} in this tab`);
          badge.setAttribute('aria-label',label);badge.title=label;
          if(p===active)activeBadge=badge;
          b.append(badge);
        }
        const unfinished=local.drafts[p.id]?.f1?.trim();
        copy.append(el('strong','',p.display),el('small',unfinished?'is-draft':'',unfinished?tr('草稿','Draft'):last?.f1??tr('开始对话','Start a conversation')));
        b.append(icon,copy);nav.append(b);
      }
      if(local.creating&&plan.groups){
        body.append(nav,groupForm({el,tr,action,plan,contacts,commands:data.commands,local,persist,select,write,error}));app.append(body);return;
      }
      const detail=el('div','tf-detail'),head=el('header','tf-thread-head');
      head.append(avatar(active),el('strong','',active.display),el('small','',active.group?active.count:tr('双人对话','Direct conversation')));
      const log=el('div','tf-messages');log.setAttribute('role','log');log.setAttribute('aria-label',active.display);log.tabIndex=0;
      const messages=pair(active);
      if(!messages.length){
        const empty=el('div','tf-empty');empty.append(avatar(active),el('strong','',tr(`和${active.display}说点什么吧`,`Start a conversation with ${active.display}`)),
          el('span','',active.group?active.names.join(' · '):data.desktop?tr('仅你和对方可见。','Only you and the recipient can see this chat.'):tr(`发出后，在上方切换到${active.display}就能回复。`,`Switch to ${active.display} above to reply after sending.`)));log.append(empty);
      }
      for(const row of messages){
        const mine=row.author===me,author=person(row.author);
        const message=el('div','tf-message'+(mine?' is-me':''));
        const content=el('div','tf-content');content.append(el('small','',author.display),el('div','tf-bubble',row.f1));
        message.append(avatar(author),content);log.append(message);
      }
      search(head,log,log.querySelectorAll('.tf-message'),active.id,filtered=>{
        if(busy||filtered||!messages.length)return;
        // This is a local indication of opening the thread, never a delivery receipt.
        const last=messages.at(-1).id;
        if(local.opened?.[active.id]!==last){(local.opened??={})[active.id]=last;persist();}
        activeBadge?.remove();
      });
      detail.append(head);if(active.group)detail.append(el('div','tf-names',active.names.join(' · ')));detail.append(log);if(error)detail.append(notify(error,'is-error'));
      detail.append(form(active.id,active));body.append(nav,detail);app.append(body);
      requestAnimationFrame(()=>{if(log.isConnected)log.scrollTop=log.scrollHeight;});
    }
    function item(row){
      const card=el('article','tf-row');
      const stage=[plan.start,...plan.steps.map(s=>s.state)].indexOf(row.state);
      const move=plan.steps[stage];
      const top=el('div','tf-row-head'),state=el('span','tf-state',row.state);
      top.append(el('strong','',String(row.f1)),state);card.append(top);
      const details=el('dl','tf-row-fields');
      for(const [i,f] of plan.fields.entries())if(i){details.append(el('dt','',f.label),el('dd','',String(row['f'+(i+1)])));}
      if(details.children.length)card.append(details);
      const bottom=el('div','tf-row-foot');
      bottom.append(el('span','',person(row.author)?.display+' → '+(person(row.target)?.display??data.roles.at(-1).name)));
      if(move&&(move.by==='sender'?row.author===me:!isSender&&(!row.target||row.target===me))){
        bottom.append(action(move.action,'tf-primary',()=>write('move'+(stage+1),{id:row.id},()=>{
          feedback={key,text:tr(`已更新为${move.state}`,`Updated to ${move.state}`)};
        })));
      }
      card.append(bottom);if(!move)card.classList.add('is-final');return card;
    }
    function inbox(){
      const head=el('header','tf-inbox-head');
      const heading=el('div');heading.append(el('h2','',data.title),el('span','',isSender?tr('我发起的','My submissions'):
        plan.address==='person'?tr('分配给我的','Assigned to me'):tr('待处理与历史记录','Inbox and history')));
      const total=el('span','tf-total');total.setAttribute('role','status');
      head.append(heading,total);app.append(head);
      if(error)app.append(notify(error,'is-error'));else if(feedback?.key===key)app.append(notify(feedback.text));
      const split=el('div','tf-work'+(isSender?' has-form':''));
      if(isSender)split.append(form('new'));
      const list=el('div','tf-queue');
      if(!rows.length){
        const empty=el('div','tf-empty');empty.append(el('strong','',tr(`还没有${plan.subject}`,`No ${plan.subject} yet`)),el('span','',isSender?
          tr(`填写后点击“${plan.submit}”，在这里查看进度。`,`Choose “${plan.submit}” to track progress here.`):
          data.desktop?tr('收到的记录将显示在这里。','Incoming requests will appear here.'):tr(`切换到${data.roles[0].name}试着发起一条。`,`Switch to ${data.roles[0].name} to create one.`)));list.append(empty);
      }else{
        const recent=rows.slice().reverse();
        if(plan.layout==='board'){
          list.classList.add('is-board');
          for(const state of [plan.start,...plan.steps.map(s=>s.state)]){
            const column=el('section','tf-column'),group=recent.filter(r=>r.state===state);
            column.dataset.state=state;
            column.append(el('h3'),...group.map(item));list.append(column);
          }
        }else list.append(...recent.map(item));
      }
      search(head,list,list.querySelectorAll('.tf-row'),'rows',(filtered,count)=>{
        const amount=filtered?`${count} / ${rows.length}`:String(count);
        total.textContent=tr(`${amount} 条`,`${amount} ${rows.length===1?'record':'records'}`);
        for(const column of list.querySelectorAll('.tf-column')){
          column.querySelector('h3').textContent=column.dataset.state+' · '+column.querySelectorAll('.tf-row:not([hidden])').length;
        }
      });
      split.append(list);app.append(split);
    }
    if(thread)exchange();else inbox();
    const foot=el('div','tf-foot');foot.append(el('span','',data.desktop?tr('自动更新 · 编辑期间保留草稿','Auto-updates · Drafts are kept while editing'):tr('模拟身份 · 项目内试用','Simulated users · Project trial')));
    if(plan.pending.length||plan.excluded?.length){
      const scope=el('details','tf-scope');scope.open=!!local.showScope;
      scope.append(el('summary','',plan.pending.length?tr(`${plan.pending.length} 项尚未开放`,`${plan.pending.length} pending`):tr('试用范围','Scope')));
      const list=el('ul');for(const s of plan.pending)list.append(el('li','',s));scope.append(list);
      if(plan.excluded?.length)scope.append(el('div','',tr('本期不做 · ','Out of scope · ')+plan.excluded.join('、')));
      scope.addEventListener('toggle',()=>{local.showScope=scope.open;persist();});foot.append(scope);
    }
    app.append(foot);
    if(!busy&&focus){const where=focus;focus=null;requestAnimationFrame(()=>{if(app.isConnected)app.querySelector(where)?.focus({preventScroll:true});});}
    return app;
  }
  return {render,reset};
}

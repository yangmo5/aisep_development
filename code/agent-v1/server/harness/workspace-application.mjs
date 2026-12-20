import {lineEditorSource} from '../../ui/shared/line-values.js';
import {summaryEntry,linkedPresentationSource,firstHeading,linkedIllustration,dateBadge} from '../../ui/studio/linked-surface.js';
import {authorUpdate,removedColumn,emptyParentRemoval} from '../requirements/space/hci/record-target.mjs';
// Project a one-level workspace from the adopted specification. The browser
// knows routes and field bindings, never the policy evaluator or trial data.
import {directTextLimits} from '../requirements/text-limits.mjs';
export function describeWorkspaceApplication({model,queryModule,operations,title,effects=[]}){
  if(effects.length||model.presentation?.surface||model.presentation?.recordForm||!model.roles?.length)return null;
  const routes=new Map(operations.map(op=>[op.operationId,op]));
  const lineField=f=>['f2','add0.f2'].includes(f.id)&&f.valueType?.kind==='list'&&
    f.valueType.elementType?.fields?.map(c=>c.id+'.'+c.valueType.kind).join(',')==='name.text,amount.integer';
  const supported=f=>['text','integer','bool'].includes(f.valueType?.kind)||lineField(f);
  const roles=model.roles.map(({id,name})=>({id,name}));
  const valid=op=>op.allowedRoles?.length&&op.allowedRoles.every(id=>roles.some(r=>r.id===id))&&op.inputFields.every(supported);
  const queries=[],commands=[];
  for(const q of queryModule.queries){
    const route=routes.get(q.id),index=/^query\.work\.q(\d+)$/u.exec(q.id)?.[1],child=index!=='0';
    if(!index||route?.method!=='GET'||!valid(q)||q.businessKey?.columns?.join()!=='id'||q.projection?.op!=='record'||
      q.inputFields.length!==Number(child)||child&&(q.inputFields[0].id!==q.id+'.parentId'||q.inputFields[0].valueType.kind!=='text')||
      !q.resultType?.elementType?.fields?.every(supported)||q.source?.id!=='field.work.rows'+index)return null;
    const columns=Object.keys(q.projection.fields),labels=model.presentation?.queryLabels?.[q.id]??{};
    if(!columns.includes('id')||child!==columns.includes('parentId'))return null;
    const review=q.projection.fields.group?.op==='if'&&['f1','f2','flag1','group'].every(k=>columns.includes(k));
    if(!review&&q.resultType.elementType.fields.some(lineField))return null;
    const unit=q.resultType.elementType.fields.find(c=>c.id==='f1')?.valueType?.unit;
    queries.push({id:q.id,index,name:q.name,...(review?{review:true,unit}:{}),roles:q.allowedRoles,path:route.path,columns:columns.filter(c=>!['parentId','id'].includes(c)),
      labels,inputs:q.inputFields.map(f=>({id:f.id,name:f.name,type:'text',min:1}))});
  }
  const root=queries.find(q=>q.index==='0');if(!root||operations.length!==queries.length+model.actions.length)return null;
  const deleted=removedColumn(model,queryModule.queries);
  for(const a of model.actions){
    const emptyOnly=emptyParentRemoval(a,queryModule.queries.find(q=>q.id===root.id),queryModule.queries);
    const match=/^action\.work\.(add|set|reset|remove)(\d+)(flag\d+)?$/u.exec(a.id),route=routes.get(a.id);
    if(!match||!valid(a)||route?.method!=='POST')return null;
    const [,op,index,flag]=match,create=op==='add',q=queries.find(r=>r.index===index);
    if((op==='remove')!==emptyOnly||!q||a.entityId!==`entity.work.r${index}`||a.effects.length!==1||a.effects[0].fieldId!=='field.work.rows'+index||
        !a.allowedRoles.every(role=>root.roles.includes(role)&&q.roles.includes(role))||(!create&&!emptyOnly&&!q.columns.includes(flag)))return null;
    const authorOnly=!create&&JSON.stringify(a.guard).includes('"op":"actorId"');
    if(authorOnly&&(!q.columns.includes('author')||!authorUpdate(a,a.effects[0].fieldId)))return null;
    if(!q.review&&a.inputFields.some(lineField))return null;
    const limits=directTextLimits(a);
    const fields=a.inputFields.map(f=>({id:f.id,name:f.name,type:f.valueType.kind,column:f.id.split('.').at(-1),...limits[f.id]}));
    if(fields.filter(f=>f.column==='id'&&f.type==='text').length!==1||fields.filter(f=>f.column==='parentId').length!==Number(create&&q!==root)||
        (!create&&fields.length!==1)||fields.some(f=>!['id','parentId',...q.columns].includes(f.column)))return null;
    commands.push({id:a.id,name:a.name,roles:a.allowedRoles,path:route.path,method:route.method,fields,index,create,
      ...(emptyOnly?{removal:true,emptyOnly:true}:!create?{flag,value:op==='set'}:{}),...(authorOnly?{authorOnly:true}:{}),
      ...(authorOnly&&q===root&&flag===deleted?{removal:true}:{})});
  }
  if(!queries.every(q=>commands.filter(c=>c.index===q.index&&c.create).length===1))return null;
  if(root.review){
    // Obtain group assignment from the same compiled projection that the
    // service executes. Combined accounts may see more than they can approve.
    const condition=queryModule.queries.find(q=>q.id===root.id).projection.fields.group.condition;
    const approval=commands.find(c=>!c.create&&c.index==='0');
    if(!approval)return null;
    if(approval.roles.length>1){
      const reviewerGroups=approval.roles.map(role=>{
        const term=condition?.args?.find(a=>a.op==='all'&&a.args[0]?.roleId===role);
        const group=roles.find(r=>r.id===term?.args?.[1]?.right?.value);
        return {role,name:group?.name};
      });
      if(reviewerGroups.some(p=>!p.name))return null;
      root.reviewerGroups=reviewerGroups;
    }
  }
  const zh=/\p{Script=Han}/u.test([title,...commands.map(c=>c.name)].join(''));
  return {workspace:true,zh,title,roles,queries,commands,form:{queryId:root.id,money:[],dates:[]}};
}

// Choose the same presentation cues as Studio using public field metadata.
// Only pure display helpers and an inert descriptor go into the application.
export function workspaceSource(){
  return [lineEditorSource(),workspaceBrowser,linkedPresentationSource(),linkedIllustration,firstHeading,dateBadge,summaryEntry,
    'workspaceBrowser(view);'].join('\n');
}
// Emitted into the independent application. Keep imports limited to auth.js.
export function workspaceBrowser(view){
  const $=id=>document.getElementById(id),t=(zh,en)=>view.zh?zh:en;
  const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;};
  const button=(label,fn,cls='secondary')=>{const b=el('button',label,cls);b.type='button';b.onclick=fn;return b;};
  const root=view.queries.find(q=>q.index==='0'),dlg=$('action'),list=$('lists'),notice=$('notice');
  const allowed=op=>op.roles.some(id=>principal?.roles.includes(id));
  const operations=q=>view.commands.filter(c=>c.index===q.index&&allowed(c));
  const canReview=(q,row)=>!q.review||!!row.group&&(!q.reviewerGroups||q.reviewerGroups.some(p=>principal.roles.includes(p.role)&&p.name===row.group));
  const expanded=new Set();
  const detailObserver=new ResizeObserver(entries=>{for(const item of entries)item.target.measureDetail?.();});
  const unavailable=t('读取失败，请刷新后重试。','Could not read records. Refresh to try again.');
  const duplicates=new Map(),forms=$('forms');
  const columns=(view.commands.find(c=>c.index==='0'&&c.create)?.fields??[]).filter(f=>f.column!=='id')
    .map(f=>({id:f.column,type:f.type,name:root.labels[f.column]??f.name}));
  const surface=linkedPresentation({columns,review:root.review});
  document.body.dataset.accent=surface.accent;
  const trRole=()=>view.roles.filter(r=>principal?.roles.includes(r.id)).map(r=>r.name).join(' · ');
  const icon=label=>{
    const node=el('span',Array.from(label.trim())[0]?.toUpperCase()||'·','person-icon');
    node.setAttribute('aria-hidden','true');node.dataset.hue=String(Array.from(label).reduce((n,c)=>n+c.codePointAt(0),0)%4);return node;
  };
  const sign=$('sign');sign.prepend(linkedIllustration(surface.kind));
  sign.querySelector('h2').textContent=t('登录','Sign in')+' · '+view.title;
  const isHidden=(q,k)=>view.commands.some(c=>c.index===q.index&&c.removal&&c.flag===k);
  const isApproval=(q,k)=>/^(?:已通过|审核通过|approved)$/iu.test(q.labels[k]??'')&&view.commands.some(op=>op.index===q.index&&op.flag===k&&op.value&&!op.removal);
  const stateLabel=(q,k,v)=>{
    const label=q.labels[k]||k;
    return isApproval(q,k)?(v?t('已通过','Approved'):t('待审核','Pending review')):label+' · '+value(k,v);
  };
  let filterMode='all',closeDetail=null,timer;
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!dlg.open&&closeDetail&&e.target.type!=='search'){e.preventDefault();closeDetail();}
  });
  let principal,names={},revision=0,selected=null,rows=[],pending=false,search='';
  function notify(text='',bad=false){
    clearTimeout(timer);notice.hidden=!text;notice.textContent=text;notice.classList.toggle('error',bad);
    if(text&&!bad)timer=setTimeout(()=>{notice.hidden=true;},3600);
  }
  function value(k,v){return k==='author'?(names[v]??t('成员','Member')):typeof v==='boolean'?(v?t('是','Yes'):t('否','No')):String(v??'');}
  function edit(op,row){
    const controls=new Map(),form=el('form'),inputs=el('div',null,'inputs'),actions=el('div',null,'buttons');
    const error=el('p',null,'attention'),submit=el('button',op.name),cancel=button(t('取消','Cancel'),()=>dlg.close());
    error.hidden=true;error.setAttribute('role','alert');dlg.querySelector('h2').textContent=op.name;
    const hint=dlg.querySelector('p');hint.textContent=row?Object.keys(row).filter(k=>/^f\d+$/.test(k)||k==='author').map(k=>value(k,row[k])).join(' · '):'';
    if(row&&root.review)hint.replaceChildren(summaryEntry(visibleSummary(row,root.unit),root.labels.f1,view.zh?'zh-CN':'en',duplicates.get(row.id)));
    if(row&&!root.review&&duplicates.has(row.id))hint.textContent+=' · '+duplicates.get(row.id);
    submit.classList.toggle('remove',!!op.removal);
    if(op.emptyOnly)hint.textContent+=t('。仅在没有关联记录时才能删除。',' · Only empty entries can be deleted.');
    else if(op.removal)hint.textContent+=t('。删除后，这条记录和关联内容将一起隐藏。',' · This entry and its related records will be hidden.');
    hint.hidden=!hint.textContent;
    for(const f of op.fields){
      if(['id','parentId'].includes(f.column))continue;
      if(f.type==='list'){
        const editor=lineEditor({unit:root.unit,caption:f.name,locale:view.zh?'zh-CN':'en'});
        controls.set(f.id,editor);inputs.append(editor.frame);continue;
      }
      const label=el('label',f.name),control=el(f.type==='bool'?'select':f.type==='text'?'textarea':'input');
      control.name=f.id;control.required=f.type!=='text'||!!f.min;
      if(f.type==='bool')control.append(new Option(t('请选择','Choose'),''),new Option(value('',true),'true'),new Option(value('',false),'false'));
      else if(f.type==='integer'){control.type='number';control.step=root.review&&root.unit==='hundredths'?'0.01':'1';if(root.review)control.min='0';}else control.rows=op.fields.length>3?2:4;
      controls.set(f.id,control);label.append(control);inputs.append(label);
    }
    actions.append(cancel,submit);form.append(inputs,error,actions);dlg.querySelector('div').replaceChildren(form);
    const fail=text=>{error.textContent=text;error.hidden=false;};
    form.onsubmit=async e=>{
      e.preventDefault();if(pending)return;
      const body={};
      for(const f of op.fields){
        if(f.column==='id'){body[f.id]=op.create?crypto.randomUUID():row.id;continue;}
        if(f.column==='parentId'){body[f.id]=row.id;continue;}
        if(f.type==='list'){
          try{body[f.id]=controls.get(f.id).read();}catch(error){return fail(error.message);}continue;
        }
        const v=controls.get(f.id).value;
        if(root.review&&f.column==='f1'&&root.unit==='hundredths'){
          const amount=toCents(v);if(!Number.isSafeInteger(amount))return fail(t('最多保留两位小数。','Use up to two decimals.'));
          body[f.id]=amount;continue;
        }
        if(f.type==='integer'&&!Number.isSafeInteger(Number(v))||f.type==='text'&&(Array.from(v.trim()).length<(f.min??0)||Array.from(v.trim()).length>(f.max??Infinity)))return fail(t('请检查输入内容 · ','Check the value · ')+f.name);
        body[f.id]=f.type==='bool'?v==='true':f.type==='integer'?Number(v):v;
      }
      pending=submit.disabled=cancel.disabled=true;
      try{
        const result=await request(op.path,{method:op.method,body});
        if(!result.ok&&op.emptyOnly&&(result.data?.error?.code??result.data?.code)==='GUARD_DENIED')return fail(t('未删除。请检查记录是否仍存在，且已没有关联内容。','Not removed. Check that the entry still exists and has no related items.'));
        if(!result.ok)return fail(result.status===401?t('请重新登录。','Sign in again.'):result.data?.error?.notices?.[0]??t('未保存。请核对操作条件或返回刷新。','Not saved. Check the conditions or refresh the records.'));
        dlg.close();notify(op.name+t('成功',' saved'));
        if(op.create&&op.index==='0')search='';
        try{
          await refresh(selected,!!row);
          if(principal&&selected==null)(forms.querySelector('button')??list.querySelector('input[type=search]')??$('refresh')).focus({preventScroll:true});
        }catch{notify(t('已保存，请刷新查看。','Saved. Refresh to see the result.'),true);}
      }catch{fail(t('没有收到结果，请先刷新核对。','No response. Refresh before retrying.'));}
      finally{pending=submit.disabled=cancel.disabled=false;}
    };
    dlg.showModal();const first=controls.values().next().value;(first?.frame?.querySelector('input')??first??cancel).focus();
  }
  dlg.oncancel=e=>{if(pending)e.preventDefault();};dlg.onclose=()=>dlg.querySelector('div').replaceChildren();
  function card(q,row,open){
    const node=el('article',null,'work-row'),meta=el('div',null,'work-meta'),tools=el('div',null,'buttons');
    const content=el('div',null,'work-content');
    const fields=q.columns.filter(k=>k!=='author'&&typeof row[k]!=='boolean');
    const author=q.columns.includes('author')&&value('author',row.author);
    const date=q===root&&surface.date&&dateBadge(row[surface.date.id]);
    if(date){
      const stamp=el('div',null,'date-stamp');stamp.setAttribute('aria-hidden','true');
      stamp.append(el('span',t(date.month+' 月',['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][date.month-1])),el('b',String(date.day)));node.append(stamp);
    }else if(author)node.append(icon(author));
    if(author)meta.append(el('b',author));
    if(q.review){
      const entry=summaryEntry(visibleSummary(row,q.unit),q.labels.f1,view.zh?'zh-CN':'en',duplicates.get(row.id));
      content.append(entry);
      const detail=entry.querySelector('.sr-detail');
      if(detail){
        const expand=t('展开明细','Show details'),collapse=t('收起明细','Hide details');
        const toggle=button(expand,()=>{
          const full=detail.classList.toggle('show-all');
          if(full)expanded.add(row.id);else expanded.delete(row.id);
          toggle.textContent=full?collapse:expand;toggle.setAttribute('aria-expanded',String(full));
        },'toggle-detail');
        toggle.setAttribute('aria-expanded','false');
        // Attach only after layout. Restricted rows have no detail element.
        const measure=()=>{
          if(detail.classList.contains('show-all')||detail.scrollHeight>detail.clientHeight+1){
            if(!toggle.isConnected)detail.after(toggle);
          }else toggle.remove();
        };
        if(expanded.has(row.id))toggle.click();
        detail.measureDetail=measure;detailObserver.observe(detail);
      }
    }
    else for(const k of q.columns){
      if(k==='author'||isHidden(q,k))continue;
      if(typeof row[k]==='boolean'){
        meta.append(el('span',stateLabel(q,k,row[k]),row[k]?'yes':'no'));continue;
      }
      const line=el('div',null,'work-text');if(fields.length>1)line.append(el('small',q.labels[k]||k));
      line.append(el('p',value(k,row[k])));content.append(line);
    }
    if(!q.review&&q===root&&duplicates.has(row.id))meta.append(el('small',duplicates.get(row.id)));
    if(meta.childElementCount)content.prepend(meta);
    for(const op of operations(q).filter(op=>!op.create&&canReview(q,row)&&(op.emptyOnly||row[op.flag]!==op.value)&&(!op.authorOnly||principal?.actorId&&row.author===principal.actorId))){
      const action=button(op.name,()=>edit(op,row));action.classList.add(op.removal?'hide-record':'write-record');tools.append(action);
    }
    if(open){
      const b=button(t('查看详情','Details'),()=>open(row.id));b.classList.add('read-record');
      b.setAttribute('aria-expanded',String(row.id===selected));tools.append(b);
      node.classList.add('can-open');node.classList.toggle('chosen',row.id===selected);
      node.onclick=e=>{if(!e.target.closest('button')&&!window.getSelection()?.toString())b.click();};
    }
    node.append(content);if(tools.childElementCount)node.append(tools);return node;
  }
  function draw(details,focusDetails=false){
    closeDetail=null;detailObserver.disconnect();
    const head=el('div',null,'filters'),find=el('input'),counter=el('output'),items=el('div',null,'work-items'),panel=el('section',null,'panel records');
    const create=operations(root).find(op=>op.create),canAdd=!!create;
    forms.replaceChildren();$('desk').insertBefore(forms,list);list.replaceChildren(panel);
    const heading=el('h2',root.name);heading.append(counter);forms.append(heading);
    if(create){const add=button(create.name,()=>edit(create),'new-record');add.setAttribute('aria-label',create.name);forms.append(add);}
    if(!rows.length){
      search='';filterMode='all';const empty=el('div',null,'work-empty');
      empty.append(linkedIllustration(surface.kind),el('h3',firstHeading({...surface,name:root.name,canAdd,locale:view.zh?'zh-CN':'en'})));
      if(create){heading.remove();empty.append(forms);}else forms.remove();
      panel.append(empty);return;
    }
    const modes=el('div',null,'filter-options');
    find.type='search';find.placeholder=t('搜索','Search ')+root.name;find.setAttribute('aria-label',find.placeholder);find.value=search;
    head.append(modes,find);panel.append(head,items);
    const open=id=>{notify();refresh(id,true).catch(()=>notify(unavailable,true));};
    const mine=principal?.actorId&&root.columns.includes('author');
    const approval=root.columns.find(k=>isApproval(root,k)&&rows.every(r=>typeof r[k]==='boolean')&&!isHidden(root,k));
    const tabs=[['all',t('全部','All'),()=>true]];
    if(mine)tabs.push(['mine',t('我的','Mine'),r=>r.author===principal.actorId]);
    if(root.review&&canAdd)tabs.push(['group',t('本组','My group'),r=>view.roles.some(role=>principal.roles.includes(role.id)&&role.name===r.group)]);
    if(approval&&(!root.review||operations(root).some(op=>op.flag===approval)))tabs.push(['pending',root.review?t('待审批','Pending'):t('待审核','Pending'),r=>!r[approval]&&canReview(root,r)]);
    const filter=()=>{
      const show=tabs.find(tab=>tab[0]===filterMode)?.[2]??tabs[0][2];
      search=find.value;const term=search.trim().toLocaleLowerCase();
      const searchable=row=>{
        if(root.review){
          const entry=visibleSummary(row,root.unit);
          return [entry.f1,entry.f2,row.group,row.group?row.flag1?t('已通过','Approved'):t('待审批','Pending'):
            t(`仅${root.labels.f1}可见`,`${root.labels.f1} only`)];
        }
        return root.columns.filter(k=>!isHidden(root,k)).map(k=>typeof row[k]==='boolean'?stateLabel(root,k,row[k]):value(k,row[k]));
      };
      const matches=rows.filter(row=>show(row)&&(!term||searchable(row).some(x=>x.toLocaleLowerCase().includes(term))));
      // Filtering can hide a record the user was about to act on. Keep
      // focus in the filter and remove the now unrelated detail actions.
      if(selected!=null&&!matches.some(row=>row.id===selected)){
        selected=null;closeDetail=null;list.querySelector('.work-detail')?.remove();
      }
      counter.textContent=matches.length+t(' 条',' records');
      detailObserver.disconnect();
      items.replaceChildren(...matches.map(row=>card(root,row,details.length?open:null)));
      if(!matches.length){
        const blank=el('div',null,'work-none');blank.append(el('p',term?t('没有匹配记录','No matches'):t('这里还没有记录','No records yet')));
        if(term)blank.append(button(t('清空搜索','Clear search'),()=>{find.value='';filter();find.focus();}));
        else if(filterMode!=='all')blank.append(button(t('显示全部','Show all'),()=>{filterMode='all';filter();modes.firstChild.focus();}));
        items.append(blank);
      }
      for(const b of modes.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.mode===filterMode));
    };
    if(tabs.length>1)for(const [key,label] of tabs){
      const tab=button(label,()=>{filterMode=key;filter();});tab.dataset.mode=key;modes.append(tab);
    }else modes.append(el('span',t('全部记录','All records')));
    find.oninput=filter;filter();
    if(selected==null)return;
    const parent=rows.find(r=>r.id===selected);if(!parent)return;
    const side=el('section',null,'panel work-detail'),bar=el('div',null,'work-meta');
    closeDetail=()=>{
      revision++;selected=null;closeDetail=null;side.remove();
      const current=items.querySelector('.chosen');current?.classList.remove('chosen');
      const opener=current?.querySelector('.read-record');opener?.setAttribute('aria-expanded','false');(opener??find).focus();
    };
    bar.append(el('h2',t('详情','Details')),button(t('收起','Close'),closeDetail));
    side.append(bar,card(root,parent));
    for(const [q,children] of details){
      const heading=el('div',null,'work-meta'),create=operations(q).find(o=>o.create);
      heading.append(el('h3',q.name+' · '+children.length));if(create)heading.append(button(create.name,()=>edit(create,parent),''));
      side.append(heading,...children.map(r=>card(q,r)));
      if(!children.length)side.append(el('p',t('还没有','No ')+q.name+t('',' yet'),'child-empty'));
    }
    list.append(side);if(focusDetails)bar.querySelector('button').focus({preventScroll:true});
  }
  async function read(q,parent){
    const result=await request(q.path+(parent?'?'+new URLSearchParams({[q.inputs[0].id]:parent}):''));
    if(!result.ok||!Array.isArray(result.data?.rows))throw Object.assign(Error(unavailable),{status:result.status});return result.data.rows;
  }
  async function refresh(requested=selected,focusDetails=false){
    const ticket=++revision;
    try{
      if(!allowed(root))throw Error(unavailable);
      const [entries,people]=await Promise.all([read(root),request('/auth/users')]);if(revision!==ticket)return;
      const target=entries.some(row=>row.id===requested)?requested:null;
      const details=await Promise.all(view.queries.filter(q=>q!==root&&allowed(q)).map(async q=>[q,target?await read(q,target):[]]));
      if(revision!==ticket)return;
      names=people.data?.users??{};rows=entries.slice().reverse();selected=target;
      // Distinguish equal labels in the list and confirmation. Commands still
      // send the full immutable key, never this display-only ordinal.
      const groups=new Map();duplicates.clear();
      // Use the visible title, never a hidden, author or state field.
      const visible=root.columns.filter(k=>k!=='author'&&!isHidden(root,k)&&typeof entries[0]?.[k]!=='boolean');
      const texts=visible.filter(k=>typeof entries[0]?.[k]==='string');
      const primary=texts.find(k=>/\b(title|subject|name|summary)\b|标题|名称/iu.test(root.labels[k]))??texts[0]??visible[0];
      for(const row of entries.slice().reverse()){
        const key=row[primary];if(key==null||key==='')continue;
        if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row.id);
      }
      for(const ids of groups.values())if(ids.length>1)ids.forEach((id,i)=>duplicates.set(id,t('同名记录 ','Matching entry ')+(i+1)+' / '+ids.length));
      if(root.review)entries.forEach((row,i)=>duplicates.set(row.id,'#'+(i+1)));
      draw(details,focusDetails);
    }catch(e){if(revision!==ticket)return;if(e.status===401)await session(null);else throw e;}
  }
  async function session(result){
    revision++;closeDetail=null;filterMode='all';principal=result?.data?.principal;rows=[];names={};search='';selected=null;dlg.close();$('desk').insertBefore(forms,list);list.replaceChildren();forms.replaceChildren();notify();
    $('sign').hidden=!!principal;$('desk').hidden=$('refresh').hidden=$('exit').hidden=!principal;
    $('role').replaceChildren();
    if(principal)$('role').append(icon(principal.username),el('b',principal.username),el('span',trRole()));
    if(principal)await refresh();
  }
  $('login').onsubmit=async e=>{
    e.preventDefault();const form=e.currentTarget,submit=form.querySelector('button'),data=new FormData(form);submit.disabled=true;
    try{const r=await login(data.get('username'),data.get('password'));if(!r.ok)return notify(t('请核对账号和密码。','Check your username and password.'),true);form.reset();await session(r);}
    catch{notify(unavailable,true);}finally{submit.disabled=false;}
  };
  $('exit').onclick=async()=>{try{const r=await logout();if(r.ok||r.status===401)return session(null);notify(unavailable,true);}catch{notify(unavailable,true);}};
  $('refresh').onclick=async()=>{try{notify();await refresh();if(principal)notify(t('已刷新','Refreshed'));}catch{notify(unavailable,true);}};
  loadSession().then(session).catch(()=>notify(unavailable,true));
}
export const workspaceStyles=`
.line-editor{border:0;min-width:0;margin:0;padding:0;display:grid;gap:10px;grid-column:1/-1}
.line-editor legend{font-size:14px;font-weight:600;padding:0 0 9px}
.line-editor>div:first-of-type{display:grid;gap:10px}
.line-editor .line-item{display:grid;grid-template-columns:minmax(0,1fr) minmax(78px,27%) 32px;gap:9px;align-items:center}
.line-editor .line-item input{min-width:0;box-sizing:border-box;width:100%;padding:11px 12px;line-height:1.4;border-radius:8px;border:1px solid #ccd5e0;font:inherit}
.line-item input[data-column=amount]{text-align:right;font-variant-numeric:tabular-nums}
.line-editor input[aria-invalid=true]{outline:2px solid #c83d3d}
.line-editor .line-item button,.line-editor .line-foot button{background:transparent;border:0;color:var(--lr-ink);padding:5px 7px;cursor:pointer;border-radius:8px;font:inherit;font-weight:590;box-shadow:none}
.line-editor .line-item button{font-size:20px;color:#686f85}
.line-editor .line-item button:disabled{opacity:.35;cursor:default}
.line-editor .line-foot{display:flex;align-items:center;justify-content:space-between;gap:15px;padding:13px 5px 5px 0;border-top:1px solid #dfe3eb}
.line-editor .line-foot button{background:var(--lr-tint);padding:8px 12px}
.line-editor output{font-size:17px;font-weight:650;font-variant-numeric:tabular-nums;color:var(--lr-deep)}

.work-row .toggle-detail{color:var(--accent);background:transparent;font-size:13px;padding:3px 0;border:none;justify-self:start;min-height:auto}
.work-row .sr-detail:not(.show-all){display:-webkit-box;overflow:hidden;-webkit-line-clamp:2;-webkit-box-orient:vertical}
#action .sr-entry{background:#f6f7fb;padding:16px;border-radius:10px}

.sr-entry{display:flex;align-items:center;gap:14px;min-width:0;overflow-wrap:anywhere;text-align:left}
.sr-entry .sr-icon{display:grid;place-items:center;width:40px;height:44px;border-radius:11px;background:var(--lr-tint);color:var(--lr-ink);flex:none}
.sr-icon svg{width:22px;height:22px;stroke:currentColor;stroke-linecap:round;stroke-linejoin:round;stroke-width:1.65;fill:none}
.sr-entry.sr-limited .sr-icon{background:#eef1f7;color:#59677e}
.sr-body{flex:1;display:grid;min-width:0;gap:5px}.sr-by{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.sr-owner{font-weight:630;font-size:15px;line-height:1.5}.sr-limited .sr-owner{font-size:14px;color:#52617a;font-weight:500}
.sr-pass,.sr-wait,.sr-ordinal{font-size:12px;padding:2px 7px;border-radius:6px;font-weight:550;line-height:1.6}
.sr-wait{background:#fff2d9;color:#925318}.sr-pass{background:#def5eb;color:#086249}.sr-ordinal{color:#52617a}
.sr-detail{font-size:14px;line-height:1.55;color:#465976;white-space:pre-wrap}
.sr-value{display:grid;gap:2px;max-width:42%;text-align:right}.sr-caption{font-size:12px;color:#52617a}.sr-total{font-size:19px;line-height:1.3;font-weight:640;letter-spacing:-.015em;font-variant-numeric:tabular-nums;color:var(--lr-deep)}

body{--lr-ink:#086b60;--lr-deep:#134f4f;--lr-tint:#e4f5ef;--se-surface:white;--accent:var(--lr-ink);--accent-strong:var(--lr-deep);--line:#dfe5eb;--muted:#58677b;--ink:#19263c;--paper:#f5f7fa;background:var(--paper);color:var(--ink)}
body[data-accent=indigo]{--lr-ink:#5646a9;--lr-deep:#392d7d;--lr-tint:#eeecfc;--paper:#f6f6fb;--line:#e4e4ef}
main{max-width:1120px;padding-top:34px}main:not(:has(.work-detail)){max-width:888px}
header.app-header{padding:14px max(44px,calc((100% - 1120px)/2));border-color:var(--line)}
header.app-header h1{gap:12px;font-size:20px;overflow-wrap:anywhere}
h1:before{background:var(--lr-ink);width:29px;height:29px;border-radius:10px 10px 10px 2px;box-shadow:inset 0 0 0 6px #ffffff36;flex:none}
header.app-header .who{gap:8px;flex-shrink:0}#role{display:flex;gap:9px;align-items:center;margin-right:16px;font-size:14px}#role b{color:var(--ink);max-width:19ch;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.person-icon{display:grid;place-items:center;flex:none;width:38px;height:38px;background:#ebe9fd;color:#554093;border-radius:50%;font:650 15px system-ui}
.person-icon[data-hue='1']{color:#116857;background:#d8f4ec}.person-icon[data-hue='2']{color:#884216;background:#ffead6}.person-icon[data-hue='3']{color:#245b96;background:#deecff}#role .person-icon{width:32px;height:32px;font-size:14px}
button{background:var(--lr-ink);border-radius:9px;padding:10px 17px}button:hover{background:var(--lr-deep)}button.secondary{color:var(--muted);background:white;border-color:var(--line)}button.secondary:hover{color:var(--lr-deep);background:var(--lr-tint)}
button:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid var(--lr-ink);outline-offset:3px}
section.panel{border-radius:16px;box-shadow:0 4px 20px #24224806;border-color:var(--line)}
section.sign{padding:28px 36px 38px;margin:4vh auto}section.sign h2{font-size:21px;text-align:center;margin-bottom:26px;overflow-wrap:anywhere}.sign .lr-illustration{width:136px;display:block;margin:0 auto 14px}.sign label,dialog label{font-size:14px;color:var(--ink)}
#notice{position:fixed;inset:auto 32px 20px auto;z-index:25;box-shadow:0 4px 16px #22294425;background:#163e38;color:#fff;padding:11px 18px;max-width:470px;pointer-events:none;border:0}#notice.error{background:#972e33}
#forms{margin:0 0 18px;justify-content:space-between}#forms h2{display:flex;align-items:center;gap:12px;font:700 26px/1.45 system-ui;margin:0;color:var(--ink);overflow-wrap:anywhere}#forms output{font-size:14px;color:var(--muted);font-weight:500;white-space:nowrap}
.new-record:before{content:'＋';font-size:17px;line-height:1;margin-right:6px}.new-record{min-width:116px;box-shadow:0 2px 4px #23125218}
#lists{display:grid;grid-template-columns:minmax(0,1fr);align-items:start;gap:20px}#lists:has(.work-detail){grid-template-columns:minmax(0,1.08fr) minmax(0,1fr)}
#lists>.panel{min-width:0;margin:0;padding:0;overflow:clip}.filters{margin:0;padding:17px 22px;gap:12px;border-bottom:1px solid var(--line)}
.filters input[type=search]{min-width:110px;width:min(46%,275px);font-size:14px;background:var(--paper);border:1px solid transparent;padding:9px 13px}.filters input[type=search]:focus{background:white}
.filter-options{display:flex;align-items:center;gap:4px;flex-wrap:wrap}.filter-options button{color:var(--muted);border:0;font-weight:500;padding:8px 13px}.filter-options button[aria-pressed=true]{background:var(--lr-tint);color:var(--lr-deep);font-weight:650}
.work-row{display:flex;align-items:flex-start;gap:14px;padding:23px 24px;overflow-wrap:anywhere}
.work-row+.work-row{border-top:1px solid var(--line)}.work-content{flex:1 1 auto;min-width:0}.work-text p{font:500 16px/1.65 system-ui;white-space:pre-wrap;margin:0;color:var(--ink)}.work-text+.work-text{margin-top:10px}
.work-meta{display:flex;gap:10px;align-items:center;flex-wrap:wrap;color:var(--muted);font-size:14px}.work-meta+.work-text{margin-top:6px}.work-meta b{color:var(--ink);font-weight:650}.work-meta small,.work-text small{font-size:12px;color:var(--muted)}
.work-meta .yes,.work-meta .no{display:inline-flex;align-items:center;gap:6px;font-weight:500;font-size:12px;border-radius:6px;padding:3px 8px;color:#0d624c;background:#e4f6ee}.work-meta .no{color:#864808;background:#fff1d7}.yes:before,.no:before{content:'';width:6px;height:6px;border-radius:50%;background:currentColor}
.work-row.can-open{cursor:pointer}.work-row.can-open:hover{background:var(--paper)}.work-row.chosen,.work-row.chosen:hover{background:color-mix(in srgb,var(--lr-tint) 60%,white);box-shadow:inset 4px 0 var(--lr-ink)}
.work-row .buttons{justify-content:flex-end;gap:5px;max-width:44%;align-self:center;flex:none}.work-row button{font-size:14px;padding:7px 10px;background:transparent;border:0;color:var(--lr-ink)}.work-row .read-record:after{content:'';display:inline-block;width:6px;height:6px;border-top:1.5px solid currentColor;border-right:1.5px solid currentColor;transform:rotate(45deg);margin:0 3px 1px 7px}.work-row button.hide-record{color:#8d3541}.work-row button.hide-record:hover{background:#ffedf0}.work-row button.write-record:hover{background:var(--lr-ink);color:white}.work-row button.write-record{background:var(--lr-tint);color:var(--lr-deep)}
#lists>.work-detail{position:sticky;top:88px;max-height:calc(100vh - 112px);overflow:auto}.work-detail>.work-meta{justify-content:space-between;padding:16px 22px;border-bottom:1px solid var(--line)}.work-detail h2,.work-detail h3{font-size:17px;color:var(--ink);margin:0!important}.work-detail>.work-row+.work-meta{background:var(--paper);border-top:1px solid var(--line)}.work-detail .work-meta button{padding:7px 14px;font-size:14px}.work-detail .child-empty{font-size:14px;text-align:center;padding:22px;color:var(--muted)}
.date-stamp{padding:5px 11px;background:var(--lr-tint);border-radius:9px;color:var(--lr-deep);text-align:center;flex:none;font-size:12px}.date-stamp b{display:block;font-size:21px;line-height:1.3}
.records #forms{margin:0}.work-empty,.work-none{display:grid;justify-items:center;gap:14px;padding:42px 24px 78px}.work-none{padding:56px 24px;color:var(--muted)}.work-none p{margin:0}.work-empty .lr-illustration{width:214px}.work-empty h3{margin:3px 0 8px;font-size:23px}
dialog{width:478px;max-width:80vw;box-shadow:0 24px 62px #14102c25}dialog::backdrop{background:#19163252;backdrop-filter:blur(3px)}dialog form{margin-top:20px}dialog textarea{font:inherit;box-sizing:border-box;width:100%;resize:vertical;border:1px solid var(--line);border-radius:8px;padding:10px;margin-top:6px}dialog h2+p{overflow-wrap:anywhere;max-height:145px;overflow:auto;color:var(--muted);line-height:1.8}dialog .inputs:empty{display:none}dialog .buttons{justify-content:flex-end}dialog button.remove{background:#ab303e}dialog button.remove:hover{background:#8c182d}
`;

import {relationCaption} from './relation-presentation.js';
import {firstLinkedAction,projectUnderstanding,summaryAccessText} from './trial-guide.js';

// There is a single live section, outside the chronological message list. The
// owner is the exact active trial, including a side-by-side candidate or a fork.
export function mountProjectSummary({log,el,tr,readVersion,locate,recheck}) {
  const host=el('section',{class:'project-summary','data-testid':'project-understanding','aria-labelledby':'summary-title'});
  const title=el('strong',{id:'summary-title'});
  const toggle=el('button',{type:'button','aria-controls':'summary-detail'});
  const main=el('dl'),detail=el('div',{id:'summary-detail',hidden:true});
  const evidence=el('div',{class:'summary-recheck',hidden:true,'aria-live':'polite'});
  host.append(el('header',{},title,toggle),main,detail,evidence);
  let owner,revision,prior,baseline,signature;
  function expand(open){
    detail.hidden=!open;
    toggle.setAttribute('aria-expanded',String(open));
    toggle.textContent=open?tr('收起','Less'):tr('展开','More');
  }
  toggle.addEventListener('click',()=>expand(detail.hidden));
  expand(false);
  function attach(){if(host.parentElement!==log||log.lastElementChild!==host)log.append(host);}
  let historyKey;
  function history(project,versions,t){
    const key=JSON.stringify([project,t?.locale,versions]);
    const articles=[...log.querySelectorAll('article[data-message-id]')];
    if(historyKey===key&&log.querySelectorAll('.summary-history').length===Math.max(0,versions.length-1))return;
    historyKey=key;
    log.querySelectorAll('.summary-history').forEach(item=>item.remove());
    for(const entry of versions.slice(0,-1)){
      const target=articles.find(a=>[entry.eventId,entry.turnId].includes(a.dataset.messageId))??
        (entry.id==='V1'&&!entry.migration?articles.find(a=>a.querySelector('.requirement-message')):null);
      const item=el('details',{class:'summary-history','data-testid':'understanding-history'});
      const title=el('summary',{text:tr(`项目理解 ${entry.id}`,`Understanding ${entry.id}`)});
      item.append(title);
      item.addEventListener('keydown',event=>{
        if(event.key!=='Escape'||event.isComposing||event.defaultPrevented||!item.open)return;
        event.preventDefault();item.open=false;title.focus({preventScroll:true});
      });
      if(target)target.append(item);else log.insertBefore(item,host.parentElement===log?host:null);
      let busy=false;
      item.addEventListener('toggle',async()=>{
        if(!item.open||busy||item.querySelector('dl'))return;
        busy=true;const content=el('div',{text:tr('正在读取…','Loading…')});
        // Leave the focused summary mounted while its data arrives.
        if(item.lastElementChild===title)item.append(content);else item.lastElementChild.replaceWith(content);
        try{
          const old=await readVersion(project,entry.id);
          if(!item.isConnected||historyKey!==key||owner!==project)return;
          if(old?.id!==entry.id||old.unavailable)throw Error('unavailable');
          const list=el('dl');const label=name=>relationCaption(name,t);
          const row=(name,text)=>list.append(el('div',{},el('dt',{text:name}),el('dd',{text})));
          const lines=old.lines?.[t?.locale==='zh-CN'?'zh-CN':'en'];
          if(lines?.length)for(const line of lines.filter(x=>!x.detail))row(line.label,line.text);
          else for(const role of old.roles)if(role.actions.length)row(label(role.name),role.actions.map(label).join(tr('、',', ')));
          if(old.summaryAccess)row(tr('可见范围','Visibility'),summaryAccessText(old.summaryAccess,t));
          const p=old.publication;
          if(p){
            const author=label(p.author),reviewer=label(p.reviewer);
            row(tr('可见范围','Visibility'),p.immediate?tr('提交后立即可见。','Visible immediately.'):
              tr(`${author}提交后，经${reviewer}审核通过才对其他人可见。`,`${author} submissions are visible to others after ${reviewer} approval.`));
            if(p.direct||p.reviewedPost)row(reviewer,p.direct?tr('自己发布的内容立即可见。','Own posts are visible immediately.'):tr('自己发布也需审核，允许本人审核。','Own posts also require review. Self-approval is allowed.'));
          }
          for(const rule of old.rules)row(tr('原要求','Requested'),rule);
          if(old.parent&&old.delta.length){
            for(const [kind,caption] of [['added',tr('新增','Added')],['changed',tr('调整','Changed')],['removed',tr('移除','Removed')]]){
              const names=[...new Set(old.delta.filter(x=>x.kind===kind).map(x=>label(x.name)))];
              if(names.length)row(caption,names.join(tr('、',', ')));
            }
          }
          content.replaceChildren(list);
          const details=lines?.filter(x=>x.detail);
          if(details?.length)content.append(el('details',{},el('summary',{text:tr('查看细节','Details')}),
            el('ul',{},details.map(({text})=>el('li',{text})))));
        }catch{if(item.isConnected&&historyKey===key&&owner===project)content.textContent=tr('这版的历史依据暂时不可用。','This version is unavailable.');}
        finally{busy=false;}
      });
    }
  }
  function render({project,trial,working,translator,preview,changedFrom,collection,versions=[],choices=[]}){
    if(project!==owner){host.remove();owner=project;signature=revision=prior=baseline=null;expand(false);}
    history(project,versions,translator);
    const info=projectUnderstanding(trial,working,translator,{collection});
    if(!info){host.remove();return;}
    const available=!preview&&recheck&&missingEvidence(trial.businessCheck);
    const action=!preview&&locate&&firstLinkedAction(trial);
    const selected=preview?[]:choices;
    const first=action && {id:action.id,label:relationCaption(action.name,translator)};
    const next=JSON.stringify([working.hash,working.revision,preview,versions,info,selected,first,translator.locale,available?trial.businessCheck.subjectKey:null]);
    if(signature===next){attach();return;}
    const follow=log.scrollHeight-log.scrollTop-log.clientHeight<76||!signature;
    if(preview)baseline=changedFrom&&projectUnderstanding(changedFrom,changedFrom.working,translator,{collection})?.rows;
    else if(working.hash!==revision){baseline=prior;revision=working.hash;}
    else if(host.dataset.preview==='true')baseline=null;
    else if(prior&&JSON.stringify(prior)!==JSON.stringify(info.rows))baseline=null;
    if(!preview)prior=info.rows;
    host.dataset.preview=String(Boolean(preview));host.dataset.version=working.hash;
    const suffix=versions.length?' '+versions.at(-1).id:'';
    title.textContent=preview?tr(`项目理解 · 试用副本${suffix?`（基于${suffix}）`:''}`,`Project understanding · Preview${suffix?` from${suffix}`:''}`):tr(`项目理解${suffix}`,`Project understanding${suffix}`);
    function row({label,text,target,checkStatus},changed=false){
      const jump=target&&locate&&!preview;
      const textNode=jump?el('button',{type:'button',class:'summary-locate',text,
        title:tr('在原型中查看','Show in prototype'),on:{click:()=>locate(project,working,target)}}):text;
      return el('div',{class:[changed?'summary-change':'',checkStatus?'summary-'+checkStatus:''].filter(Boolean).join(' ')},el('dt',{text:label}),el('dd',{},textNode));
    }
    const limit=4,changed=r=>baseline&&!baseline.some(old=>old.label===r.label&&old.key===r.key&&old.text===r.text);
    const extra=el('dl');main.replaceChildren();detail.replaceChildren(extra);
    if(selected.length){
      const text=selected[0],chars=Array.from(text),compact=chars.length>40||selected.length>1;
      const excerpt=chars.slice(0,40).join('');
      const clause=excerpt.match(/^.{10,}?[。！？.!?](?:\s|$|(?=[^a-zA-Z0-9]))/u)?.[0]??excerpt.match(/^.{12,}[，；,](?![0-9])/u)?.[0];
      const short=chars.length>40?(clause??excerpt).trimEnd().replace(/[，；,]$/u,'')+'…':text;
      const summary=short+(selected.length>1?tr(` 等 ${selected.length} 项`,` · ${selected.length} choices`):'');
      const detail=compact?el('details',{},el('summary',{},el('span',{text:summary}),el('span',{text:tr('收起选择','Collapse choices')})),
        selected.map(text=>el('div',{text}))):text;
      main.append(el('div',{class:'summary-choice'},el('dt',{text:tr('你的选择','Your choice')}),el('dd',{},detail)));
    }
    if(first?.label){
      const jump=el('button',{type:'button',class:'summary-locate','data-first-action':first.id,text:first.label,
        title:tr('在右侧原型中定位','Locate in the prototype'),on:{click:()=>locate(project,working,'rules.'+first.id)}});
      main.append(el('div',{},el('dt',{text:tr('先试试','Try first')}),el('dd',{},jump)));
    }
    info.rows.forEach((r,i)=>{const hot=changed(r);(i<limit||hot||r.key==='publication.result'||r.key.startsWith('rule.')?main:extra).append(row(r,hot));});
    if(info.more.length)detail.append(el('ul',{},info.more.map(text=>el('li',{text}))));
    evidence.hidden=!available;evidence.replaceChildren();
    if(available){
      const note=el('span',{text:tr('当前版本还没有核对结果。','No results for this version yet.')});
      const label=tr('重新核对','Recheck');
      const check=el('button',{type:'button',text:label,'data-testid':'recheck-rules',
        title:tr('用样例核对当前规则，不改试用记录。','Check current rules using samples. Trial records stay unchanged.')});
      check.addEventListener('click',async()=>{
        if(check.disabled)return;
        check.disabled=true;check.textContent=tr('核对中…','Checking…');
        const subjectKey=trial.businessCheck.subjectKey;
        try{
          await recheck(project,working,subjectKey);
          if(!check.isConnected&&host.isConnected&&owner===project&&host.dataset.version===working.hash&&
            host.dataset.preview==='false'&&evidence.hidden&&document.activeElement===document.body){
            title.tabIndex=-1;title.focus({preventScroll:true});
          }
        }catch(error){
          if(check.isConnected)note.textContent=error.code==='TRIAL_STALE'?tr('版本已变，请刷新后再试。','Version changed. Refresh and try again.'):
            tr('未能完成核对，请重试。','Check unavailable. Try again.');
        }finally{check.disabled=false;check.textContent=label;}
      });
      evidence.append(note,check);
    }
    toggle.hidden=!info.more.length&&!extra.children.length;
    if(toggle.hidden)expand(false);
    signature=next;attach();
    if(follow&&!log.querySelector('[data-clarification]'))log.scrollTop=log.scrollHeight;
  }
  return {render};
}

export function missingEvidence(report){
  return Boolean(report?.subjectKey&&report.status==='unmeasured'&&report.checks?.length&&
    report.checks.every(c=>c.reason==='no-receipt')&&
    report.checks.some(c=>!c.uncertain&&c.path!=='unverifiedClause'));
}

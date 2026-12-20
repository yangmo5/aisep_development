import {deskControls} from './desk-controls.js';
import {businessDay} from '../shared/orders.js';
import {registerQualified,registerLevelAvailable,projectRegister,missingRegisterDay,showCalculation,registerFacets,computedRegisterValue,registerRole,registerText as text,registerLabel,registerFieldIssue,registerUnits} from '../shared/register.js';
const dateString=value=>new Date(value*86400000).toISOString().slice(0,10);
const toDay=s=>businessDay(s)?Date.parse(s+'T00:00:00Z')/86400000:null;
const dragType='application/x-aisep-card';
export function createRegisterView(options){
 const {tr,el,act,mark,box,head,note,today,start,reset}=deskControls(options,'reg');
 function render(data,busy,issue){
  const {root,title,roleId,plan:p,saved,keepView,change,send,write,warn,form,feedback,fact}=start(data,busy,issue);
  const {rows,notes=[]}=data.surface,role=p.roles.find((_,i)=>registerRole(i)===roleId);
  const can=op=>p[op]?.includes(role),final=p.stages.at(-1),board=p.layout==='board';
  const label=k=>k==='stage'?tr('状态','Status'):p.fields.find(f=>f.key===k).label;
  const name=r=>text(p.fields[0],r[p.fields[0].key]);
  const actorName=id=>{
   if(!data.participants&&id&&id===data.actorId)return tr('我','Me');
   const person=data.participants?.find(a=>(a.number===1?'trial.actor.':`trial.person.${a.number}.`)+a.roleId===id);
   return person?options.actorName(person.roleId,person.number):tr('成员','Member');
  };
  const facets=registerFacets(p,rows),filterField=p.filterBy||facets.find(f=>f.key===saved.filterKey)?.key;
  let scope=filterField&&saved.filterKey===filterField?saved.scope:'';
  const status=saved.status??'',archives=!!saved.archives;
  const reference=businessDay(saved.day)?saved.day:today();
  const project=current=>projectRegister(data.surface,{day:toDay(reference),status,filterField,scope:current,archives,search:saved.search??'',other:tr('未分组','Ungrouped')});
  let view=project(scope);
  if(scope&&!view.groups.some(g=>g.value===scope)){scope='';view=project('');keepView({scope:''});}
  const calc=p.calculation,g=p.progression,levels=g&&p.fields.find(f=>f.key===g.level).options;
  const nextLevel=g&&levels.find(value=>registerLevelAvailable(p,rows,value)&&!rows.some(r=>r[g.level]===value));
  const locked=r=>g&&!registerLevelAvailable(p,rows,r[g.level]);
  const gateIssue=r=>{
   if(!g)return '';
   if(locked(r))return tr('上一档达标后可继续，已有记录保留。','Read only until the previous level qualifies.');
   if(r.stage===final)return rows.some(x=>levels.indexOf(x[g.level])>levels.indexOf(r[g.level]))?
    tr('下一档已有记录，不能重新打开。','A later level already has records.'):'';
   if(r[g.total]<g.min)return tr(`还差 ${g.min-r[g.total]} 次。`,`${g.min-r[g.total]} more attempts needed.`);
   if(!registerQualified(g,r))return tr(`${calc.label}还未达到 ${g.percent}%。`,`${calc.label} is below ${g.percent}%.`);
   return '';
  };
  const resultText=n=>n==null?(g?tr('尚未计算','Not calculated'):'—'):String(n)+(calc.unit?' '+calc.unit:'');
  const signals=entry=>g?(entry.row.stage===final?[]:[el('span','sv-state',gateIssue(entry.row)||tr('可以达标','Ready to qualify'))]):
   (entry.signals??[]).map(s=>el('span','sv-alert',s));
  const focused=view.rows.find(e=>e.row.id===saved.selected)?.row;
  const adding=can('create')&&(!g||nextLevel!==undefined)&&(saved.new||rows.length===0),editing=!adding&&can('edit')&&focused&&focused.id===saved.editing&&!focused.archived&&!locked(focused);
  const formOpen=adding||editing;
  const tools=box('actions');
  if(!formOpen&&can('create')&&(!g||nextLevel!==undefined))tools.append(act('new',g?tr('开启 ','Start ')+nextLevel:tr('新增','Add ')+p.item,()=>change({new:true,editing:null}),true));
  root.append(box('bar',el('h2','sv-title',title),tools));feedback();
  const rules=box('actions');
  if(g)root.append(mark(note(tr(`每档至少 ${g.min} 次，${calc.label}达到 ${g.percent}% 才能标记为「${final}」，依次开启下一档。`,`Each level needs ${g.min} attempts and ${calc.label} of at least ${g.percent}% to qualify and unlock the next level.`)+
   (g.excluded?tr('另记不计入总次数。',' Separate entries do not count toward the total.'):'')),'rule'));
  if(p.deadline){
   const date=el('input','sv-input');date.type='date';date.name='reference';date.value=reference;
   const title=tr('参考日期','As of');date.setAttribute('aria-label',title);date.onchange=()=>{if(businessDay(date.value))change({day:date.value});};
   rules.append(note(title),mark(date,'day'));if(reference!==today())rules.append(act('today',tr('今天','Today'),()=>change({day:''})));
  }
  if(p.filterBy&&!(p.deadline&&p.filterBy==='stage'&&p.stages.length===2)){const filter=mark(el('select','sv-input'),'filter');filter.setAttribute('aria-label',tr('按','Filter by ')+label(p.filterBy));
   filter.add(new Option(tr('全部','All ')+label(p.filterBy),''));for(const g of view.groups)if(g.value)filter.add(new Option(g.label,g.value));
   filter.value=scope??'';filter.onchange=()=>change({scope:filter.value,filterKey:p.filterBy});rules.append(filter);}
  if(facets.length){
   const select=mark(el('select','sv-input'),'facet');
   const prompt=tr('按字段筛选','Filter by field');select.setAttribute('aria-label',prompt);select.add(new Option(prompt,''));
   for(const f of facets){
    const group=el('optgroup','');group.label=f.label;
    for(const value of f.values)group.append(new Option(f.label+' · '+value,JSON.stringify([f.key,value])));
    select.append(group);
   }
   select.value=scope?JSON.stringify([filterField,scope]):'';
   select.onchange=()=>{const [filterKey,scope]=select.value?JSON.parse(select.value):['',''];change({filterKey,scope,selected:null,search:''});};
   rules.append(select);
  }
  if(p.search?.length&&rows.length){
   const query=mark(el('input','sv-input'),'search');query.type='search';query.value=saved.search??'';
   query.placeholder=tr('查找','Search ')+p.search.map(label).join(' / ');query.setAttribute('aria-label',query.placeholder);
   const search=()=>change({search:query.value.trim(),status:'',selected:null,...(facets.length?{scope:''}:{})});
   query.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter'){e.preventDefault();search();}};
   query.onsearch=()=>{if(!query.value&&saved.search)search();};rules.append(query,act('find',tr('查找','Search'),search));
   if(saved.search)rules.append(act('clear-search',tr('清除筛选','Clear search'),()=>change({search:'',selected:null})));
  }
  if(p.archive?.length||p.hideDone){const toggle=el('label','sv-check'),b=mark(el('input',''),'archives');b.type='checkbox';b.checked=archives;b.onchange=()=>change({archives:b.checked,status:''});toggle.append(b,p.hideDone?tr('显示历史','Show history'):tr('显示已归档','Include archived'));rules.append(toggle);}
  if(rules.childElementCount)root.append(rules);
  const labels={soon:tr('临期','Due soon'),late:tr('已过期','Past due'),done:final,open:p.stages[0]};
  if(p.deadline){
   const filters=box('metrics');
   for(const [id,label,count] of [['',p.group?tr('在用','Active'):tr('全部','All'),p.group?view.active:view.visible],['soon',labels.soon,view.soon],['late',labels.late,view.late],...(!p.hideDone||archives?[['done',final,view.done]]:[])]){
    const b=act('status-'+(id||'all'),'',()=>change({status:id}));b.className='sv-metric';b.dataset.status=id;b.setAttribute('aria-pressed',String(status===id));
    b.append(el('span','',label),el('strong','',String(count)));filters.append(b);
   }root.append(filters);
  }
  if(p.elapsed){
   const {days,comparison,label:message}=p.elapsed;
   const rule=comparison==='gt'?tr(`超过 ${days} 天`,`Over ${days} days`):tr(`满 ${days} 天`,`At least ${days} days`);
   root.append(mark(box('bar',note(`${label(p.elapsed.date)} · ${rule}`),el('span',view.stale?'sv-alert':'sv-state',`${message} · ${view.stale}`+(view.undated?tr(` · ${view.undated} 条缺日期`,` · ${view.undated} undated`):''))),'elapsed'));
  }
  if(view.share){
   const {total,count,percent}=view.share;
   const summary=mark(box('section',box('bar',head(p.share.label),el('strong','',total?`${count} / ${total} · ${percent}%`:tr('还没有记录','No records yet')))), 'share');
   summary.append(note(p.share.scope==='all'?tr('全部可见记录 · 筛选只改变列表','All authorized records · Filters affect the list only'):
    tr('按当前筛选结果计算','Based on the current filter')));
   if(total){
    const meter=el('progress','sv-proportion');meter.max=total;meter.value=count;meter.setAttribute('aria-label',p.share.label);
    summary.append(meter,box('actions',...view.breakdown.map(({value,count})=>el('span','sv-state',`${value} · ${count}`))));
   }
   root.append(summary);
  }
  for(const [i,s] of (p.signals??[]).entries())if(s.adjustable){
   const op='threshold'+(i+1),condition={gte:'≥',gt:'>',lte:'≤',lt:'<',eq:'='}[s.comparison];
   const metric=s.field==='$result'?calc.label:label(s.field),current=String(data.surface.limits?.[i]??s.value);
   const summary=el('summary','',`${s.label} · ${metric} ${condition} ${current}`);
   const panel=mark(el('details','sv-rule'),op);panel.append(summary);
   if(can(p.edit?.length?'edit':'create')){
    const setting=form(op);
    const apply=()=>{
     const raw=setting.val('value',current),value=Number(raw);
     if(!/^\d+$/.test(raw)||!Number.isSafeInteger(value))return warn(tr('阈值需要是非负整数。','Enter a nonnegative integer.'));
     write(op,{value},tr('已更新阈值。','Threshold updated.'),setting.clear);
    };
    panel.append(box('actions',setting.field('value',tr('提醒阈值','Threshold'),'whole',current),act('apply-'+op,tr('更新','Apply'),apply)));
   }else summary.textContent+=' · '+tr('只读','Read only');
   root.append(panel);
  }
  if(view.latest?.length){
   const {by,date}=p.latest;
   const latest=mark(box('section',head(tr('按','Latest by ')+label(by)+tr('查看最新记录',''))),'latest');
   for(const entry of view.latest){
    const r=entry.row;
    const button=act('latest-'+r.id,String(r[by]),()=>change({selected:r.id,new:false,editing:null}));
    latest.append(box('bar',box('actions',button,el('small','',dateString(r[date]))),box('actions',calc?el('strong','',resultText(entry.computed)):null,...signals(entry))));
   }
   root.append(latest,head(tr('全部记录','All entries')));
  }
  if(p.totals&&p.filterBy!=='stage'&&view.groups.length)root.append(mark(box('actions',note(p.group?tr('各组在用','Active by group'):p.deadline?tr('各组临期','Due soon by group'):tr('各组待办','Open by group')),...view.groups.map(g=>el('span','sv-state',`${g.label} · ${p.deadline&&!p.group?g.soon:g.open}`))),'totals'));
  if(p.load)for(const g of view.loads){
   const warning=g.count>=p.load.limit;if(!warning&&!scope)continue;
   const msg=tr(`${g.group}在${dateString(g.date)}有${g.count}项未完成`,`${g.group} has ${g.count} unfinished on ${dateString(g.date)}`);
   root.append(mark(warning?box('caution',msg):note(msg),warning?'warning':'load'));
  }
  const move=(item,stage)=>{
   if(!can('move')||item?.archived||item?.stage===stage)return;
   if(!item)return warn(tr('请选择一条记录。','Choose an entry.'));
   if(gateIssue(item))return warn(gateIssue(item));
   if(p.zero&&item.stage===final)return warn(tr('已完成的记录保留原值。','Completed entries cannot be reopened.'));
   write('stage',{id:item.id,stage},name(item)+' · '+stage,()=>keepView({selected:item.id,editing:null}));
  };
  if(formOpen){
   const current=editing?focused:null,{val,field,clear}=form(current?'edit-'+current.id:'create'),fields=box('grid');
   const initial=f=>current?text(f,current[f.key]):g&&f.key===g.level?nextLevel:g&&[g.total,g.success,g.excluded].includes(f.key)?'0':f.type==='date'&&!f.optional?reference:f.options?.[0]??'';
   for(const f of p.fields){
    const node=field(f.key,f.label+(f.optional&&!f.flag?tr('（选填）',' (optional)'):''),f.flag?'checkbox':f.options??({integer:'whole',date:'date'}[f.type]??'text'),initial(f));
    const control=node.querySelector('input');
    if(g&&f.key===g.level){
     const select=node.querySelector('select');select.value=initial(f);
     for(const option of select.options)option.disabled=option.value!==initial(f);
     select.disabled=!!current;
    }
    if(f.flag)control.checked=val(f.key,initial(f))==='true'||val(f.key,initial(f))===f.flag;
    if(f.type==='decimal')control.inputMode='decimal';
    fields.append(node);
   }
   let preview=null;
   if(calc){
    const answer=mark(el('output',''), 'computed');
    const update=()=>{
     const operands={};
     for(const f of p.fields.filter(f=>['integer','decimal'].includes(f.type))){
      const k=f.key,raw=val(k,initial(f));
      operands[k]=f.type==='decimal'?registerUnits(f,raw):/^-?\d+$/.test(raw)?Number(raw):null;
     }
     answer.textContent=resultText(computedRegisterValue(p,operands));
    };
    fields.addEventListener('input',update);update();
    preview=box('bar',note(`${calc.label} = ${showCalculation(p,label)}`),answer);
   }
   const save=()=>{const id=current?.id??crypto.randomUUID(),values={id};
    for(const f of p.fields){const s=g&&g.level===f.key?initial(f):val(f.key,initial(f)),n=Number(s);
     if(!f.optional&&!s)return warn(tr(`请填写${f.label}。`,`Enter ${f.label}.`));
     if(f.flag)values[f.key]=s==='true'||s===f.flag?f.flag:'';
     else if(f.type==='decimal'){
      const units=registerUnits(f,s);
      if(units===null||n<f.min||n>f.max)return warn([f.label,tr(`请填写最多 ${f.digits} 位小数`,`Use up to ${f.digits} decimal places`),f.min!==undefined?'≥ '+f.min:'',f.max!==undefined?'≤ '+f.max:''].filter(Boolean).join(' '));
      values[f.key]=units;
     }else if(f.type==='integer'){
      if(!/^-?\d+$/.test(s)||!Number.isSafeInteger(n)||n<f.min||n>f.max)return warn([f.label,tr('请输入整数','Enter a whole number'),f.min!==undefined?'≥ '+f.min:'',f.max!==undefined?'≤ '+f.max:''].filter(Boolean).join(' '));
      values[f.key]=n;
     }else if(f.type==='date'){
      const value=f.optional&&!s?missingRegisterDay:toDay(s);
      if(value===null)return warn(tr('请核对日期。','Check the date.'));
      values[f.key]=value;
     }
     else values[f.key]=s;
     const issue=registerFieldIssue(f,values[f.key],toDay(today()));
     if(issue)return warn(f.label+' · '+({future:tr('不能晚于今天。','Cannot be in the future.'),limit:tr(`最多 ${f.limit} 个字。`,`Maximum ${f.limit} characters.`),code:tr('限英文字母、数字和连字符。','Use letters A-Z, numbers and hyphens only.')}[issue]??tr('请核对。','Check this field.')));
    }
    for(const b of p.bounds??[])if(values[b.field]>values[b.maxField])return warn(tr(`${label(b.field)}不能超过${label(b.maxField)}。`,`${label(b.field)} cannot exceed ${label(b.maxField)}.`));
    if(calc?.op==='divide'&&values[calc.right]===0)return warn(tr(`${label(calc.right)}不能为零。`,`${label(calc.right)} cannot be zero.`));
    if(g&&current?.stage===final&&!registerQualified(g,values))return warn(tr('修改后将不再达标，请核对次数。','These counts would make the qualified entry ineligible.'));
    if(calc&&!(g&&values[g.total]===0&&values[g.success]===0)&&computedRegisterValue(p,values)===null)return warn(tr('结果超出可计算范围。','Result outside the numeric range.'));
    if(p.unique&&rows.some(r=>r.id!==id&&p.unique.every(k=>r[k]===values[k])))return warn(tr('已存在相同记录，请核对','Check the matching record')+' · '+p.unique.map(label).join(' / '));
    write(current?'edit':'create',values,tr('已保存','Saved')+' · '+name(values),()=>{clear();keepView({selected:id,new:false,editing:null,status:'',scope:'',search:''});});
   };
   root.append(box('section',head((current?tr('修改','Edit '):tr('新增','Add '))+p.item),fields,preview,
    box('actions',act('save',tr('保存','Save'),save,true),rows.length?act('cancel',tr('取消','Cancel'),()=>change({new:false,editing:null})):null)));
  }
  if(!rows.length){if(!formOpen)root.append(note(tr(`还没有${p.item}，可以切换到${p.create.join(' / ')}试用。`,`No entries. Try the ${p.create.join(' / ')} role.`)));return root;}
  if(p.label)root.append(mark(box('bar',head(tr('标签预览','Label preview')),note(tr(`共 ${view.rows.length} 条`,`Items · ${view.rows.length}`))),'count'));
  const currentIds=view.latest?new Set(view.latest.map(entry=>entry.row.id)):null;
  const card=entry=>{
   const {row:r,state,days,expires,elapsed,stale}=entry;
   const b=act('entry-'+r.id,'',()=>change({selected:r.id,new:false,editing:null}));b.className='sv-tile';b.setAttribute('aria-pressed',String(focused?.id===r.id));
   const cls=['late','soon'].includes(state)?'sv-alert':'sv-state';
   const stateLabel=r.archived?tr('已归档','Archived'):p.deadline&&state!=='open'?(days===0&&state!=='done'?tr('今日到期','Due today'):labels[state]):r.stage;
   b.append(box('bar',el('strong','',p.label?registerLabel(p,r):name(r)),p.move.length||p.deadline?el('span',cls,stateLabel):null));
   if(!p.label)for(const f of p.fields.slice(1))if(r[f.key]!==''&&f.key!==p.deadline?.date)b.append(el('small','',`${f.label} · ${text(f,r[f.key])||'—'}`));
   if(p.deadline)b.append(el('small','',tr('到期 ','Due ')+dateString(expires)+(state==='done'?'':days>=0?tr(` · 距到期 ${days} 天`,` · ${days} days left`):tr(` · 已过期 ${-days} 天`,` · ${-days} days late`))));
   if(p.elapsed){
    const when=elapsed===null?tr('尚无日期，暂不判断','No date, status unknown'):elapsed===0?tr('今天','Today'):elapsed<0?tr(`${-elapsed} 天后`,`In ${-elapsed} days`):tr(`${elapsed} 天前`,`${elapsed} days ago`);
    b.append(el('span',stale?'sv-alert':'sv-state',stale?`${p.elapsed.label} · ${when}`:when));
   }
   if(calc)b.append(el('strong','',`${calc.label} · ${resultText(entry.computed)}`));
   if(currentIds&&!currentIds.has(r.id))b.append(el('small','',tr('历史记录','Previous entry')));
   else b.append(...signals(entry));
   if(p.log){
    const last=entry.events[0];
    b.append(el('small','',`${p.log.item} · ${entry.events.length}`));
    if(last)b.append(el('small','',`${tr('最近','Latest')} · ${last.performer??actorName(last.actor)} · ${dateString(last.day)}`));
   }
   if(p.group&&!r[p.group])b.append(el('small','',tr('未分组','Ungrouped')));
   const count=notes.filter(n=>n.record===r.id).length;if(count)b.append(el('small','',tr(`${count} 条评论`,`${count} comments`)));
   if(board&&can('move')&&!r.archived&&!gateIssue(r)&&!(p.zero&&r.stage===final)){b.draggable=true;b.ondragstart=e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData(dragType,r.id);};}
   return b;
  };
  if(!view.rows.length)root.append(note(tr('当前筛选没有结果。','No matches for these filters.')));
  else if(board){
   const panel=mark(box('lanes'),'board');panel.style.setProperty('--lanes',p.stages.length);
   for(const [i,s] of p.stages.entries()){
    const entries=view.rows.filter(e=>e.row.stage===s),lane=mark(box('lane',box('bar',el('strong','',s),el('small','',String(entries.length))),...entries.map(card)),'lane-'+i);
    lane.ondragover=e=>{if(e.dataTransfer.types.includes(dragType)){e.preventDefault();lane.classList.add('sv-over');}};
    lane.ondragleave=()=>lane.classList.remove('sv-over');lane.ondrop=e=>{e.preventDefault();lane.classList.remove('sv-over');move(rows.find(r=>r.id===e.dataTransfer.getData(dragType)),s);};panel.append(lane);
   }root.append(panel);
  }else root.append(mark(box('list',...view.rows.map(card)),'list'));
  if(!focused||formOpen)return root;
  const r=focused,id=r.id,commands=box('actions');
  if(!r.archived&&!(p.zero&&r.stage===final)){
   if(g&&!locked(r)&&r.stage!==final&&can('edit')){
    const record=(result,title)=>act('attempt-'+result,title,()=>write('attempt',{id,outcome:result},name(r)+' · '+title,()=>form('edit-'+id).clear()),result==='pass');
    commands.append(record('pass',tr('成功 +1','Pass +1')),record('fail',tr('失败 +1','Fail +1')));
    if(g.excluded){const separate=record('excluded',tr('另记 +1','Separate +1'));separate.title=label(g.excluded);commands.append(separate);}
   }
   if(can('move')){
    if(p.stages.length===2){
     const button=act('move',r.stage===final?tr('重新打开','Reopen'):tr('标记为','Mark as ')+final,()=>move(r,p.stages.find(s=>s!==r.stage)),true);
     const reason=gateIssue(r);if(reason){button.disabled=true;button.title=reason;commands.append(note(reason));}
     commands.append(button);
    }
    else {const select=mark(el('select','sv-input'),'stage');select.setAttribute('aria-label',tr('状态','Status'));for(const s of p.stages)select.add(new Option(s,s));select.value=r.stage;select.onchange=()=>move(r,select.value);commands.append(select);}
   }
   if(p.elapsed?.action&&can('edit'))commands.append(act('touch',p.elapsed.action,()=>write('touch',{id},tr('已更新为今天。','Updated to today.'),()=>form('edit-'+id).clear()),true));
   if(can('edit')&&!locked(r))commands.append(act('edit',tr('修改','Edit'),()=>change({editing:id})));
  }
  if(!r.archived&&r.stage===final&&can('archive'))commands.append(act('archive',tr('归档','Archive'),()=>write('archive',{id},tr('已归档。','Archived.'))));
  if(can('remove'))commands.append(act('remove',tr('删除','Delete'),()=>{if(confirm(tr(`确定删除「${name(r)}」及关联记录？`,`Delete “${name(r)}” and its related records?`)))write('remove',{id},tr('已删除。','Deleted.'),()=>keepView({selected:null}));}));
  const details=mark(box('section',box('bar',head(name(r)),commands),box('facts',...p.fields.slice(1).map(f=>fact(f.label,text(f,r[f.key])||(f.flag?tr('普通','Standard'):'—'))))),'detail');
  if(calc){
   const fieldValue=k=>text(p.fields.find(f=>f.key===k),r[k]);
   details.append(box('bar',note(`${calc.label} · ${showCalculation(p,fieldValue)}`),el('strong','',resultText(computedRegisterValue(p,r)))));
  }
  if(p.log){
   const entries=view.rows.find(e=>e.row.id===id).events;
   const history=mark(box('history',head(p.log.item+` · ${entries.length}`)),'log');
   if(p.log.roles.includes(role)&&!r.archived){
    const draft=form('log-'+id);
    const add=()=>{
     const day=toDay(draft.val('day',today()));
     if(day===null||day>toDay(today()))return warn(tr('请选择今天或之前的日期。','Choose today or an earlier date.'));
     if(p.log.oncePerDay&&entries.some(e=>e.day===day))return warn(tr('当天已有记录，次数未变。可更换日期。','This date is already recorded. The count is unchanged. Choose a different day.'));
     const performer=draft.val('performer');
     if(p.log.performer&&!performer)return warn(tr(`请填写${p.log.performer}。`,`Enter ${p.log.performer}.`));
     write('log',{id,day,...(p.log.performer?{performer}:{})},tr(`已记录${p.log.item} · ${name(r)}`,`${p.log.item} saved · ${name(r)}`),draft.clear);
    };
    history.append(box('actions',p.log.performer?draft.field('performer',p.log.performer):null,draft.field('day',tr('日期','Date'),'date',today()),act('log-submit',p.log.action,add,true)));
   }
   for(const entry of entries)history.append(box('bar',el('strong','',entry.performer??actorName(entry.actor)),entry.performer?note(tr('录入人 · ','Recorded by · ')+actorName(entry.actor)):null,note(dateString(entry.day))));
   details.append(history);
  }
  if(p.history){
   const entries=data.surface.changes.filter(n=>n.record===id).reverse();
   const history=mark(box('history',head(tr('修改记录','History')+` · ${entries.length}`)),'history');
   for(const [i,n] of entries.entries()){
    const by=actorName(n.actor);
    const was=entries[i+1],diff=p.fields.filter(f=>!was||was[f.key]!==n[f.key]).map(f=>`${f.label} · ${text(f,n[f.key])||'—'}`);
    if(n.stage&&n.stage!==was?.stage)diff.push(n.stage);
    history.append(box('message',el('strong','',by),el('small','',new Date(n.at*60000).toLocaleString()),note(diff.join(' / ')||tr('内容未变','Unchanged'))));
   }
   details.append(history);
  }
  if(p.comment?.length){
   const thread=notes.filter(n=>n.record===id);details.append(head(tr('评论','Comments')+` · ${thread.length}`));
   for(const n of thread)details.append(box('message',el('strong','',n.by),note(new Date(n.at*60000).toLocaleString()),el('p','',n.body)));
   if(can('comment')&&!r.archived){
    const {field,val,clear}=form('comment-'+id),signature=form('signature'),initial=data.participants?options.actorName(roleId,data.participant):role;
    const sendComment=()=>{const by=signature.val('by',initial),body=val('body');
     if(!by||!body)return warn(tr('请填写署名和评论。','Enter a display name and a comment.'));
     send('comment',{id,by,body},tr('评论已发送。','Comment added.'),clear);};
    details.append(box('comment',signature.field('by',tr('此身份署名','Display name'),'text',initial),field('body',tr('评论内容','Comment')),act('post',tr('发送','Send'),sendComment,true)));
   }
  }
  root.append(details);return root;
 }
 return {render,reset};
}

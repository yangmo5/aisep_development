import {approvalAmount,moneyText} from '../shared/approval-request.js';
// A projection over native trial results. No local ledger or client-side transitions.
const columnsOf=board=>board.keys?.length?board.keys:[board.idColumn];
const rowKey=(board,row)=>board.keys?.length>1?JSON.stringify(board.keys.map(k=>row[k])):row[board.idColumn];
const rowTitle=(board,row)=>columnsOf(board).map(k=>row[k]).join(' · ');
const submittedKey=(binding,input)=>binding.keyInputs?JSON.stringify(binding.keyInputs.map(id=>input[id])):input[binding.inputId];
export function matchesRecord(values,query,onlyMine,actionable){
  if(onlyMine&&!actionable)return false;
  if(!query.trim())return true;
  const normalize=s=>String(s??'').normalize('NFKC').toLocaleLowerCase();
  const text=values.map(normalize).join(' ');
  return normalize(query).trim().split(/\s+/u).every(part=>text.includes(part));
}
export function visibleSelection(board,key) {
  if(key==null || !board?.rows)return null;
  const rows=board.rows.filter(row=>rowKey(board,row)===key);
  return rows.length===1?rows[0]:null;
}
export function previousRow(before,table,row) {
  const previous=before?.find(t=>t.queryId===table.queryId && !t.blocked);
  if(!previous || !table.keys.length || table.keys.some(k=>row[k]==null))return undefined;
  const matches=r=>table.keys.every(k=>r[k]===row[k]);
  if(table.rows.filter(matches).length!==1)return undefined;
  const old=previous.rows.filter(matches);
  return old.length>1?undefined:old[0]??null;
}
function nextExample(value,board) {
  const taken=new Set(board.rows.map(row=>row[board.idColumn]));
  if(!taken.has(value))return value;
  if(Number.isSafeInteger(value)) {
    while(taken.has(value))value++;
    return Number.isSafeInteger(value)?value:'';
  }
  const m=typeof value==='string' && /^(.*?)(\d{1,9})$/.exec(value);
  if(!m)return '';
  let i=Number(m[2]);
  do {value=m[1]+String(++i).padStart(m[2].length,'0');} while(taken.has(value));
  return value;
}

export function createRecordBoard({el,button,t,tr,roleName,canRun,typedFields,submit,switchRole,loadExamples,redraw,root,storageKey,initial}) {
  const name=item=>t.narrative(item?.name) || item?.id;
  const statusText=value=>t.narrative(value)===value ? t.term('businessValue',value) : t.narrative(value);
  const label=value=>value==null || value===''?'—':String(value);
  const amountText=(rule,value)=>approvalAmount(rule,value,tr);
  const cellText=(board,id,value)=>board.form?.money?.includes(id) && Number.isSafeInteger(value)?`¥${moneyText(value)}`:label(value);
  const query=(data,id)=>data.queries.find(item=>item.id===id);
  const command=(data,id)=>data.commands.find(item=>item.id===id);
  const drafts=new Map();
  let selectedId=null,editId=null,loaded=false,sortAscending=false,notice=null,before=null,filter=null;
  let search='',onlyMine=false;
  const draftKey=(data,id,key)=>JSON.stringify([data.roleId,id,key,data.participant??1]);
  const available=(data,id)=>command(data,id) && canRun(data,command(data,id));
  const isBoard=data=>Boolean(data?.recordBoard);
  function scope(data) {
    const approval=data.recordBoard?.approval;
    const base=t.narrative(data.scope);
    if(!approval)return base;
    const roles=approval.roles.map(id=>roleName(data,id)).join(tr('、',', '));
    const threshold=amountText(approval,approval.threshold);
    return tr(`满 ${threshold} 需${roles}审批，未满直接进入「${statusText(approval.approved)}」。`,
      `From ${threshold}, ${roles} approval is required. Below that, requests go directly to ${statusText(approval.approved)}. `)+base;
  }
  function explainSelection(data) {
    const board=data?.recordBoard, rule=board?.approval;
    const row=!editId && visibleSelection(board,selectedId);
    if(!rule || !row || !inView(data,board,query(data,board.queryId),row))return '';
    const amount=row[rule.amountColumn], threshold=rule.threshold;
    if(!Number.isSafeInteger(amount))return '';
    const prior=board.origins?.find(item=>item.key===selectedId);
    const old=prior && prior.revision<board.thresholdRevision;
    const limit=amountText(rule,threshold),actual=amountText(rule,amount);
    const current=tr(`新单满 ${limit} 需审批。`,`New requests from ${limit} need approval.`);
    if(old)return tr(`${selectedId} 在第 ${prior.revision} 版提交，保留了当时的结果。`,`${selectedId} was submitted in revision ${prior.revision} and keeps its earlier result. `)+current;
    const roles=rule.roles.map(id=>roleName(data,id)).join(tr('、',', '));
    return amount>=threshold?tr(`${selectedId} 的 ${actual} 达到审批门槛，提交后需要${roles}审批。`,`${selectedId} meets the threshold at ${actual} and requires ${roles} approval.`):
      tr(`${selectedId} 只有 ${actual}，低于 ${limit} 的审批门槛，提交时自动批准。`,`${selectedId} has ${actual}, below the ${limit} threshold. It was auto-approved on submission.`);
  }
  function feedbackContext(data) {
    const board=data?.recordBoard;
    if(!board?.rows)return null;
    if(editId && available(data,editId))return {objectKind:'action',objectId:editId,quote:name(command(data,editId))};
    const row=visibleSelection(board,selectedId);
    if(!row || !inView(data,board,query(data,board.queryId),row))return null;
    const quantity=board.approval && row[board.approval.amountColumn];
    const quote=[name(query(data,board.queryId)),rowTitle(board,row),Number.isSafeInteger(quantity)?amountText(board.approval,quantity):'',
      statusText(row[board.statusColumn])].filter(Boolean).join(' · ');
    return quote.length<=900?{objectKind:'query',objectId:board.queryId,quote}:null;
  }
  // Show the declared flow only. Trial inputs, balances and decisions stay out
  // of the requirements review and cannot become implicit user approval.
  function summary(data) {
    const board=data?.recordBoard;
    if(!board?.rows)return null;
    const describe=id=>{
      const cmd=command(data,id);
      const roles=cmd.allowedRoles.map(role=>roleName(data,role));
      return [...(roles.length?[roles.join(tr('、',', '))]:[]),name(cmd)].join(' · ');
    };
    const settings=[];
    if(board.basis){
      const main=query(data,board.queryId);
      const caption=id=>name(main.columns.find(c=>c.id===id));
      const create=command(data,board.create.actionId);
      const fields=create.inputs.filter(f=>!board.create.inputId || f.id!==board.create.inputId);
      if(fields.length)settings.push(tr('发起时填写','Fields at submission')+' · '+fields.map(f=>{
        const details=[];
        if(f.display==='money')details.push(tr('人民币，精确到分','CNY, to the cent'));
        if(f.display==='date')details.push(tr('有效日期','calendar date'));
        if(f.textLimits?.max)details.push(tr(`最多 ${f.textLimits.max} 字`,`up to ${f.textLimits.max} characters`));
        return name(f)+(details.length?` (${details.join(', ')})`:'');
      }).join(tr('、',', ')));
      if(board.form.monthly){
        const {date,measure,completed}=board.form.monthly;
        settings.push(tr(`按「${caption(date)}」归月。申请合计包含全部可见单据，完成合计只加总「${statusText(completed)}」的${caption(measure)}。`,
          `Grouped by ${caption(date)}. Submitted totals include all visible requests. Completed totals include only ${caption(measure)} for “${statusText(completed)}”.`));
      }
      if(board.thresholdRevision)settings.push(tr('新门槛从采用后提交的单据起生效，旧单保持原状态。',
        'The latest threshold applies to new submissions. Earlier requests keep their status.'));
    }
    return {scope:scope(data),start:[...board.other,board.create.actionId].map(describe).join(' → '),
      ...(board.samples?{checks:true,shared:data.queries.every(q=>data.roles.every(role=>!q.allowedRoles.length||q.allowedRoles.includes(role.id)))}:{}),
      ...(board.basis?{basis:{...board.basis,answer:board.basis.answer&&t.narrative(board.basis.answer)},settings}:{}),
      transitions:board.links.map(link=>({when:statusText(link.when),action:describe(link.actionId)})),
      visible:[board.queryId,...board.related.filter(table=>!table.blocked).map(table=>table.queryId)].map(id=>name(query(data,id)))};
  }
  const heading=(tag,text)=>el(tag,'rb-title',text);
  const action=(text,cls,fn,test)=>{
    const node=button(text,cls,fn);node.dataset.testid=test;return node;
  };
  function revealSelection() {
    const selected=root.querySelector('.rb-row[aria-pressed=true]');
    if(!selected)return;
    const list=selected.parentElement;
    const a=selected.getBoundingClientRect(),b=list.getBoundingClientRect();
    if(a.top<b.top || a.bottom>b.bottom)list.scrollTop+=(a.top-b.top)-(b.height-a.height)/2;
  }
  function focusNext() {
    const panel=root.querySelector('.rb-detail');
    if(!panel)return;
    const field=panel.querySelector('input:not([readonly]),select,.rb-next,.rb-primary');
    (field??panel).focus({preventScroll:true});
    if(panel.getBoundingClientRect().top>innerHeight-140)panel.scrollIntoView({block:'nearest'});
  }
  function snapshot(data) {
    if(!data?.recordBoard?.rows)return null;
    const mine=[...drafts].filter(([key])=>JSON.parse(key)[0]===data.roleId && (JSON.parse(key)[3]??1)===(data.participant??1));
    return {role:data.roleId,participant:data.participant,revision:data.revision,selectedId,editId,sortAscending,filter,search,onlyMine,drafts:mine};
  }
  function preserve(data) {
    const saved=snapshot(data);
    if(saved)try {sessionStorage.setItem(storageKey,JSON.stringify(saved));}catch{}
  }
  function restore(data) {
    if(loaded)return;
    loaded=true;
    try {
      const saved=initial??JSON.parse(sessionStorage.getItem(storageKey));
      sessionStorage.removeItem(storageKey);
      if(!saved || saved.role!==data.roleId || (saved.participant??1)!==(data.participant??1) || saved.revision!==data.revision)return;
      selectedId=visibleSelection(data.recordBoard,saved.selectedId)?saved.selectedId:null;
      editId=saved.editId;sortAscending=saved.sortAscending;filter=saved.filter;search=typeof saved.search==='string'?saved.search:'';onlyMine=saved.onlyMine===true;
      for(const [key,values] of saved.drafts){
        const [role,action,row,person=1]=JSON.parse(key);
        if(role===data.roleId && person===(data.participant??1))drafts.set(draftKey(data,action,row),values);
      }
    }catch{}
  }
  function clear() {
    search='';onlyMine=false;
    selectedId=editId=filter=before=notice=null;
    drafts.clear();
    try {sessionStorage.removeItem(storageKey);}catch{}
  }
  function changed(prev,data,payload) {
    if(!isBoard(data))return;
    const board=data.recordBoard;
    notice=before=null;
    if(payload.kind==='reset'){clear();return;}
    if(payload.kind==='examples'){
      editId=filter=null;
      selectedId=null;
      const next=board.rows?.find(row=>board.links.some(l=>l.when===row[board.statusColumn]&&available(data,l.actionId)))
        ??board.rows?.findLast(row=>board.links.some(l=>l.when===row[board.statusColumn]));
      if(next)selectedId=rowKey(board,next);
      notice={text:tr('已载入模拟记录。可以切换角色继续操作，原有草稿已保留。','Samples loaded. Switch roles to continue. Your drafts are preserved.')};
      return;
    }
    if(payload.kind==='role' || prev.roleId!==data.roleId || prev.participant!==data.participant){
      search='';onlyMine=false;filter=editId=null;
      if(!visibleSelection(board,selectedId)) {
        if(selectedId!=null)notice={text:tr('该记录在当前角色下不可见，请重新选择。','This record is unavailable to this role. Choose another record.'),warn:true};
        selectedId=null;
      }
      return;
    }
    if(payload.kind!=='command' || !board.rows)return;
    const cmd=command(data,payload.actionId);
    const create=cmd.id===board.create.actionId;
    const link=board.links.find(item=>item.actionId===cmd.id);
    const key=link ? submittedKey(link,payload.input) : null;
    if(data.last?.status!=='allowed') {
      const duplicate=create && visibleSelection(board,submittedKey(board.create,payload.input));
      let text=duplicate ? tr('该编号已存在，请更换编号。','This ID already exists. Choose a different ID.')
        :tr('未通过业务规则，请核对输入、当前状态和关联记录。','Check the inputs, current status and related records.');
      if(data.last?.notices?.length)text=data.last.notices.map(t.narrative).join(' ');
      if(data.last?.before===data.last?.after)text+=tr(' 数据未变。',' No data changed.');
      notice={text,warn:true};return;
    }
    drafts.delete(draftKey(data,cmd.id,key));
    before=prev.recordBoard?.related;
    const target=create?submittedKey(board.create,payload.input):key??selectedId;
    selectedId=visibleSelection(board,target)?target:null;
    editId=filter=null;search='';onlyMine=false;
    if(target!=null && selectedId==null){
      notice={text:tr('已保存。当前角色看不到这条记录，请重新选择。','Saved. This record is no longer visible to this role. Choose another record.'),warn:true};
      return;
    }
    const row=visibleSelection(board,selectedId);
    const result=row && (link || create)?`${rowTitle(board,row)} · ${statusText(row[board.statusColumn])}`:name(cmd);
    const receipt=data.last?.receipt;
    if(create && receipt && data.last.before===data.last.after){
      const fields=query(data,board.queryId).columns.filter(c=>Object.hasOwn(receipt,c.id));
      const original=fields.map(c=>`${name(c)} ${cellText(board,c.id,receipt[c.id])}`).join(' · ');
      notice={text:tr(`已返回首次结果，数据未变。${original}`,`Original receipt returned. Data unchanged. ${original}`)};
    }else notice={text:tr('已保存','Saved')+' · '+result};
  }
  function pick(id,edit=null) {
    selectedId=id;editId=edit;notice=before=null;
    redraw();focusNext();
  }
  function badge(board,status) {
    const index=board.links.findIndex(link=>link.when===status);
    if(index<0 && /驳回|退回|拒绝|rejected|declined/i.test(status))return el('span','rb-status rb-declined',label(statusText(status)));
    return el('span','rb-status '+(index<0?'rb-idle':index===0?'rb-first':'rb-active'),label(statusText(status)));
  }
  function monthlyTable(board,main){
    const {date,measure,completed}=board.form.monthly;
    const caption=id=>name(main.columns.find(c=>c.id===id));
    const wrap=el('section','rb-related rb-monthly');wrap.dataset.testid='record-monthly';
    const bar=el('header','rb-bar');
    bar.append(heading('h3',tr('月度统计','Monthly totals')),el('span','rb-muted',tr(`按${caption(date)}汇总全部可见记录`,`All visible records by ${caption(date)}`)));
    wrap.append(bar);
    const {rows,overflow,skipped}=board.monthly;
    if(overflow || skipped)wrap.append(el('p','rb-message is-warning',overflow?tr('合计超出精确范围。','Total exceeds the exact range.'):
      tr(`${skipped} 笔日期或数值无效，未列入。`,`${skipped} invalid dates or values excluded.`)));
    if(!rows.length)return wrap;
    const scroll=el('div','rb-scroll'),grid=el('table','rb-table');grid.setAttribute('aria-label',tr('月度统计','Monthly totals'));
    const titles=grid.createTHead().insertRow(),body=grid.createTBody();
    for(const title of [tr('月份','Month'),tr('单数','Count'),tr(`申请${caption(measure)}`,`Requested · ${caption(measure)}`),statusText(completed)])titles.append(el('th','',title));
    for(const {month,count,total,completed:done,completedCount} of rows){
      const line=body.insertRow();
      for(const value of [month,String(count),cellText(board,measure,total),cellText(board,measure,done)])line.insertCell().textContent=value;
      line.lastElementChild.title=tr(`${completedCount} 笔`,`${completedCount} completed`);
    }
    scroll.append(grid);wrap.append(scroll);return wrap;
  }
  function relatedTable(data,table) {
    const model=query(data,table.queryId);
    const wrap=el('section','rb-related');
    wrap.dataset.testid='record-related';
    const header=el('header','rb-bar');
    header.append(heading('h3',name(model)));wrap.append(header);
    if(table.blocked){wrap.append(el('p','rb-muted',tr('无法读取当前记录。','Records unavailable.')));return wrap;}
    if(model.columns.length>5)wrap.classList.add('rb-wide');
    const scroller=el('div','rb-scroll');
    const grid=el('table','rb-table');grid.setAttribute('aria-label',name(model));
    const titles=grid.createTHead().insertRow(),body=grid.createTBody();
    for(const field of model.columns)titles.append(el('th','',name(field)));
    for(const row of table.rows){
      const prior=previousRow(before,table,row),line=body.insertRow();
      for(const field of model.columns){
        const v=row[field.id],cell=line.insertCell();
        if(field.type==='integer' && !table.keys.includes(field.id) && Number.isSafeInteger(v) && prior!==undefined && prior?.[field.id]!==v){
          const was=prior?.[field.id];
          const delta=Number.isSafeInteger(was)?v-was:null;
          cell.append(el('span','rb-was',(prior===null?tr('新增','New'):label(was))+' → '),el('strong','',label(v)));
          if(delta!==null)cell.append(el('span','rb-delta '+(delta>0?'up':'down'),(delta>0?'+':'−')+Math.abs(delta)));
        }else cell.textContent=label(v);
      }
    }
    scroller.append(grid);wrap.append(scroller);
    if(!table.rows.length)wrap.append(el('p','rb-muted',tr('暂无记录','No records yet')));
    return wrap;
  }
  function actionable(data,board,item){
    return board.links.some(link=>link.when===item[board.statusColumn]&&available(data,link.actionId));
  }
  function inView(data,board,main,item){
    if(filter!==null&&item[board.statusColumn]!==filter)return false;
    const values=main.columns.map(col=>col.id===board.statusColumn?statusText(item[col.id]):cellText(board,col.id,item[col.id]));
    return matchesRecord(values,search,onlyMine,actionable(data,board,item));
  }
  function renderList(data,board,main,row) {
    const pane=el('section','rb-list');
    const bar=el('header','rb-bar');
    const title=heading('h3',name(main)),count=el('span','rb-count',String(board.rows.length));title.append(count);bar.append(title);
    const order=action(sortAscending?tr('编号 ↑','ID ↑'):tr('编号 ↓','ID ↓'),'ghost small rb-link',()=>{
      sortAscending=!sortAscending;redraw();root.querySelector('[data-testid=record-sort]')?.focus();
    },'record-sort');
    order.setAttribute('aria-label',tr('按编号切换排序','Reverse ID order'));
    const states=[...new Set(board.rows.map(r=>r[board.statusColumn]))];
    if(!states.includes(filter))filter=null;
    if(states.length>1){
      const select=el('select','rb-filter');select.setAttribute('aria-label',tr('筛选状态','Filter status'));
      select.append(new Option(tr('全部状态','All statuses'),''));
      for(const value of states)select.append(new Option(statusText(value),value,false,filter===value));
      select.onchange=()=>{
        filter=select.value||null;
        if(filter && row && !editId && row[board.statusColumn]!==filter){
          selectedId=null;notice={text:tr('请从筛选结果中选择一条记录。','Select a record from the filtered list.'),select:true};before=null;
        }
        redraw();root.querySelector('.rb-filter')?.focus();
      };
      bar.append(select);
    }
    if(board.rows.length>1)bar.append(order);
    pane.append(bar);
    const indexed=[];
    let controls;
    const listEmpty=el('p','rb-empty',tr('没有符合条件的记录。','No matching records.'));
    const update=()=>{
      let found=0;
      for(const {open,item} of indexed){
        open.hidden=!inView(data,board,main,item);
        if(!open.hidden)found++;
      }
      listEmpty.hidden=found>0||!board.rows.length;
      count.textContent=found===board.rows.length?String(found):`${found} / ${board.rows.length}`;
      // Keep the search input mounted for IME and preserve any open draft.
      // Hide the detail for a filtered-out selection, so no invisible record is acted on.
      const detail=pane.closest('.rb-body')?.querySelector('.rb-detail');
      if(detail&&row&&!editId){
        detail.hidden=!inView(data,board,main,row);
        detail.parentElement.querySelector('.rb-selection-hint').hidden=!detail.hidden;
      }
    };
    if(board.rows.length>1){
      controls=el('div','rb-filters');
      const input=el('input','rb-search');input.type='search';input.value=search;input.dataset.testid='record-search';
      input.placeholder=tr('搜索编号或内容','Search IDs or details');input.setAttribute('aria-label',input.placeholder);
      input.oninput=()=>{search=input.value;update();};
      input.onkeydown=event=>{
        if(event.isComposing || event.key!=='Enter')return;
        event.preventDefault();
        const match=indexed.find(entry=>!entry.open.hidden);if(match)pick(rowKey(board,match.item));
      };
      controls.append(input);
      if(board.links.some(link=>available(data,link.actionId))){
        const mine=el('label','rb-only-mine'),box=el('input');box.type='checkbox';box.checked=onlyMine;box.dataset.testid='record-mine';
        box.onchange=()=>{onlyMine=box.checked;update();};
        mine.append(box,el('span','',tr('我能办理','My actions')));controls.append(mine);
      }
      pane.append(controls);
    }
    const rows=board.rows.slice();
    rows.sort((a,b)=>rowTitle(board,a).localeCompare(rowTitle(board,b),'en',{numeric:true})*(sortAscending?1:-1));
    const list=el('div','rb-items');
    const summary=main.columns.filter(c=>![...columnsOf(board),board.statusColumn].includes(c.id)).slice(0,4);
    for(const item of rows){
      const id=rowKey(board,item);
      const open=action('','rb-row',()=>pick(id),'record-open');
      open.dataset.record=String(id);open.setAttribute('aria-pressed',String(item===row && !editId));
      const top=el('span','rb-line');top.append(el('strong','',rowTitle(board,item)),badge(board,item[board.statusColumn]));
      const sub=el('span','rb-sub');
      for(const col of summary)if(item[col.id]!=null && item[col.id]!=='')sub.append(el('span','',`${name(col)} ${cellText(board,col.id,item[col.id])}`));
      open.append(top,sub);list.append(open);indexed.push({open,item});
    }
    if(board.samples?.available && loadExamples){
      const start=el('div','rb-starter');
      start.append(heading('h4',tr('想先看一笔业务怎么走？','Want to try a workflow first?')),
        el('p','rb-muted',tr('载入不同状态的模拟记录，选一笔继续办理。记录只保存在试用中。','Load sample records at different stages and continue from any one. They stay in this trial.')),
        action(tr('使用模拟数据','Load sample data'),'rb-secondary',loadExamples,'record-samples'));
      list.append(start);
    }else if(!rows.length)list.append(el('p','rb-empty',available(data,board.create.actionId)?
      tr('还没有记录。填写第一笔业务，或先填入示例。','No records yet. Fill in the form or try an example.'):
      tr('当前没有可见记录。','There are no visible records for this role.')));
    if(board.rows.length)list.append(listEmpty);
    pane.append(list);update();return pane;
  }
  function relatedPicker(data,table,values,onSelect){
    const model=query(data,table.queryId);
    const box=el('label','studio-bp-field rb-lookup');
    box.append(el('span','',tr(`选择${name(model)}`,`Select ${name(model)}`)));
    const select=el('select');select.dataset.testid='record-lookup';select.required=true;
    select.append(new Option(tr('请选择…','Choose…'),''));
    const rows=table.rows;
    rows.forEach((row,i)=>{
      const desc=model.columns.filter(c=>row[c.id]!=null && row[c.id]!=='').map(c=>table.keys.includes(c.id)?row[c.id]:`${name(c)} ${row[c.id]}`).join(' · ');
      const selected=table.lookup.every(({column,inputId})=>values[inputId]===row[column]);
      select.append(new Option(desc,String(i),false,selected));
    });
    select.onchange=()=>{
      const row=rows[select.value];
      for(const {column,inputId} of table.lookup)values[inputId]=row?.[column];
      onSelect?.(row);
    };
    box.append(select);
    if(!rows.length)box.append(el('small','rb-muted',tr('还没有可选记录，请先登记。','Register a record first.')));
    return box;
  }
  function renderForm(data,cmd,link,row) {
    const board=data.recordBoard;
    const key=link?rowKey(board,row):null;
    const token=draftKey(data,cmd.id,key);
    const values=drafts.get(token)??{};
    drafts.set(token,values);
    const form=el('form','rb-form');form.dataset.testid='record-form';form.dataset.operation=cmd.id;
    const bar=el('header','rb-bar');
    bar.append(heading('h3',name(cmd)));
    const example=board.examples[cmd.id];
    const create=cmd.id===board.create.actionId;
    const fields=cmd.inputs.filter(field=>!(link?.keyInputs??[link?.inputId]).includes(field.id)).map(field=>{
      if(!board.form)return field;
      const key=field.id.split('.').at(-1);
      const display=!create?null:board.form.money.includes(key)?'money':board.form.dates.includes(key)?'date':null;
      const requiredText=field.textLimits?.min===1 && field.textLimits.max==null;
      return {...field,display,requiredText,...(requiredText?{textLimits:null}:{})};
    });
    const pickers=create?board.related.filter(r=>r.lookup?.length):[];
    const id=board.create.inputId;
    if(create && board.form && values[id]==null && example?.[id])values[id]=nextExample(example[id],board);
    if(example && fields.some(f=>Object.hasOwn(example,f.id))){
      bar.append(action(tr('填入示例','Fill example'),'ghost small rb-link',()=>{
        for(const field of fields){
          if(values[field.id]!=null && values[field.id]!=='')continue;
          if(pickers.some(table=>table.lookup.some(b=>b.inputId===field.id)))continue;
          const v=example[field.id];
          if(v!=null)values[field.id]=field.id===board.create.inputId?nextExample(v,board):v;
        }
        for(const {rows,lookup} of pickers){
          if(!rows.length || lookup.some(({inputId})=>values[inputId]!=null))continue;
          for(const {column,inputId} of lookup)values[inputId]=rows[0][column];
        }
        redraw();focusNext();
      },'record-example'));
    }
    const editors=typedFields(data),grid=el('div','rb-editors');
    for(const field of fields){
      const table=pickers.find(t=>t.lookup.some(b=>b.inputId===field.id));
      if(table){
        if(table.lookup[0].inputId===field.id)grid.append(relatedPicker(data,table,values));
        continue;
      }
      const control=editors.editor(field,values[field.id],value=>{values[field.id]=value;});
      grid.append(control);
    }
    const err=el('p','rb-message is-warning');err.setAttribute('role','alert');err.hidden=true;
    const actions=el('div','rb-form-actions');
    if(!link && board.rows.length)actions.append(action(tr('取消','Cancel'),'ghost small',()=>pick(selectedId),'record-cancel'));
    const send=el('button','btn rb-primary',name(cmd));send.type='submit';send.dataset.testid='record-submit';actions.append(send);
    form.append(bar,grid,err,actions);
    form.onsubmit=event=>{
      event.preventDefault();
      const input={};
      if(link){
        const keys=columnsOf(board);
        (link.keyInputs??[link.inputId]).forEach((id,i)=>{input[id]=row[keys[i]];});
      }
      for(const field of fields){
        try{input[field.id]=editors.inputValue(field,values[field.id]);}
        catch{err.hidden=false;err.textContent=tr(`请检查「${name(field)}」的值。`,`Check ${name(field)}.`);form.elements.namedItem(field.id)?.focus();return;}
      }
      submit(cmd.id,input);
    };
    return form;
  }
  function detail(data,board,main,row) {
    const panel=el('section','rb-detail');panel.tabIndex=-1;panel.dataset.testid='record-detail';
    if(editId && available(data,editId)){
      panel.append(renderForm(data,command(data,editId)));return panel;
    }
    if(!row){
      const create=command(data,board.create.actionId);
      if(board.form && !board.rows.length && !canRun(data,create) && board.related.some(r=>r.rows?.length)){
        const box=el('div','rb-handoff');
        box.append(el('span','rb-muted',tr('下一步','Next step')),heading('h4',name(create)));
        for(const role of create.allowedRoles.filter(r=>!main.allowedRoles.length||main.allowedRoles.includes(r))){
          box.append(action(tr(`切换为${roleName(data,role)} →`,`Switch to ${roleName(data,role)} →`),'rb-primary rb-next',()=>switchRole(role),'record-start-handoff'));
        }
        panel.append(box);
      }else panel.append(el('p','rb-empty',tr('选择一条可见记录继续。','Select a visible record to continue.')));
      return panel;
    }
    const head=el('header','rb-bar');
    const id=heading('h3',rowTitle(board,row));id.dataset.testid='record-id';
    head.append(id,badge(board,row[board.statusColumn]));panel.append(head);
    const fields=el('dl','rb-values');
    for(const col of main.columns){
      if([...columnsOf(board),board.statusColumn].includes(col.id) || row[col.id]==null || row[col.id]==='')continue;
      const cell=el('div');
      let value=row[col.id];
      const actor=data.roles.find(role=>`trial.actor.${role.id}`===value);
      if(actor)value=roleName(data,actor.id)+tr('（模拟）',' (simulated)');
      cell.append(el('dt','',name(col)),el('dd','',cellText(board,col.id,value)));fields.append(cell);
    }
    panel.append(fields);
    const origin=board.origins?.find(item=>item.key===row[board.idColumn]);
    if(origin && origin.revision<board.thresholdRevision) {
      const prior=el('p','rb-prior',tr(`此单在第 ${origin.revision} 版提交，新门槛不追溯。`,`Submitted in revision ${origin.revision}. The earlier approval result is retained.`));
      prior.dataset.testid='record-origin';panel.append(prior);
    }
    const activity=board.activity?.filter(entry=>entry.key===rowKey(board,row));
    if(activity?.length){
      const detail=el('details','rb-activity');detail.dataset.testid='record-activity';
      detail.append(el('summary','',tr(`当前角色的试用记录 · ${activity.length}`,`Trial activity for this role · ${activity.length}`)));
      const list=el('ol');
      for(const entry of activity.slice().reverse()){
        const line=el('li'),time=el('time','',new Date(entry.at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}));
        time.dateTime=entry.at;
        const status=entry.status==='allowed'?(entry.changed?tr('已完成','Completed'):tr('数据未变','Unchanged')):tr('未通过，数据未变','Refused, unchanged');
        line.append(time,el('span','',name({name:entry.label})),el('small','',status));list.append(line);
      }
      detail.append(list);panel.append(detail);
    }
    const links=board.links.filter(link=>link.when===row[board.statusColumn]);
    if(!links.length)panel.append(el('p','rb-end',tr('当前状态下没有后续操作，可选择其他记录。','No actions in this status. Select another record.')));
    const handoffs=new Map();
    for(const link of links){
      const cmd=command(data,link.actionId);
      if(canRun(data,cmd))panel.append(renderForm(data,cmd,link,row));
      else for(const role of cmd.allowedRoles.filter(r=>!main.allowedRoles.length || main.allowedRoles.includes(r))){
        if(!handoffs.has(role))handoffs.set(role,[]);
        handoffs.get(role).push(name(cmd));
      }
    }
    for(const [role,actions] of handoffs){
      const box=el('div','rb-handoff');
      box.append(el('span','rb-muted',tr('下一步','Next step')),heading('h4',actions.join(tr('或',' or '))));
      const text=tr(`切换为${roleName(data,role)}`,`Switch to ${roleName(data,role)}`);
      box.append(action(text+' →','rb-primary rb-next',()=>switchRole(role),'record-handoff'));
      panel.append(box);
    }
    if(links.length && !handoffs.size && !panel.querySelector('form'))panel.append(el('p','rb-muted',tr('需由其他角色处理。','Another role needs to act.')));
    return panel;
  }
  function render({data,busy,pending,error}){
    const board=data.recordBoard;
    restore(data);
    const app=el('section','rb-app');app.dataset.testid='record-board';
    app.inert=busy;
    if(pending){app.append(el('p','rb-empty',tr('正在切换角色…','Switching roles…')));return app;}
    const header=el('header','rb-header');
    const title=el('div');title.append(heading('h2',t.narrative(data.title)));
    if(data.scope)title.append(el('p','rb-muted',scope(data)));
    if(board.samples?.count){
      const mark=el('span','rb-sample-mark',tr(`含 ${board.samples.count} 笔模拟数据`,`Includes ${board.samples.count} sample records`));
      mark.dataset.testid='record-sample-mark';title.querySelector('h2').append(mark);
    }
    header.append(title);app.append(header);
    if(error || notice){
      const alert=el('div','rb-message'+(error || notice?.warn?' is-warning':''),error || notice.text);
      alert.setAttribute('role',error || notice?.warn?'alert':'status');alert.dataset.testid='record-notice';app.append(alert);
    }
    if(board.unavailable){
      const message=board.unavailable==='identity'?tr('记录编号缺失或重复，无法安全定位。','A record key is missing or duplicated.'):
        board.unavailable==='blocked'?tr('暂时无法读取记录，请在详细试用中检查数据和业务规则。','Could not load these records. Check data and rules in the detailed trial.'):
        tr('当前角色无法查看这些记录。请切换试用角色。','This role cannot view these records. Switch the trial role.');
      app.append(el('p','rb-empty',message));return app;
    }
    const main=query(data,board.queryId);
    if(!board.rows.length && !editId){
      if(available(data,board.create.actionId))editId=board.create.actionId;
      else if(board.form && board.related.every(r=>r.rows?.length===0) && board.other.length===1 && available(data,board.other[0]))editId=board.other[0];
    }
    if(selectedId==null && board.rows.length && !editId && !notice?.warn && !notice?.select)selectedId=rowKey(board,board.rows.at(-1));
    const row=visibleSelection(board,selectedId);
    const tools=el('div','rb-tools');
    if(board.thresholdRevision && board.approval){
      const {quantityId,threshold}=board.approval;
      const limit=amountText(board.approval,threshold);
      const {actionId,inputId}=board.create;
      const example=board.examples[actionId];
      const reminder=el('div','rb-retest');reminder.dataset.testid='record-retest';
      const newKeys=new Set(board.origins.filter(o=>o.revision>=board.thresholdRevision).map(o=>o.key));
      const checked=board.rows.some(r=>newKeys.has(r[board.idColumn]) && r[board.approval.amountColumn]===threshold);
      reminder.append(el('span','',checked?tr(`已试过 ${limit}的新单。`,`A new ${limit} request has been tried.`):
        tr('新门槛只用于新单，已有单据保持原样。','The threshold applies to new requests. Existing records are unchanged.')));
      if(!checked && example && available(data,actionId)){
        reminder.append(action(tr(`试一笔 ${limit}`,`Try ${limit}`),'ghost small rb-link',()=>{
          const token=draftKey(data,actionId,null), values=drafts.get(token)??{};
          for(const [id,v] of Object.entries(example))if(values[id]==null || values[id]==='')
            values[id]=id===inputId?nextExample(v,board):id===quantityId?threshold:v;
          drafts.set(token,values);editId=actionId;before=notice=null;
          if(Number(values[quantityId])!==threshold)notice={text:tr(`已保留草稿，请改成 ${limit}再提交。`,`Your draft is kept. Change the value to ${limit} to retest.`)};
          redraw();focusNext();
        },'record-try-threshold'));
      }else if(!checked && !available(data,actionId)){
        const roles=command(data,actionId).allowedRoles.map(id=>roleName(data,id)).join(tr('、',', '));
        reminder.append(el('span','',tr(`切换为${roles}复试。`,`Switch to ${roles} to retest.`)));
      }
      app.append(reminder);
    }
    for(const id of board.other.filter(id=>available(data,id)))tools.append(action(name(command(data,id)),'ghost small rb-secondary',()=>pick(selectedId,id),'record-other'));
    if(available(data,board.create.actionId))tools.append(action(tr('＋ 新建','＋ New'),'rb-primary',()=>pick(selectedId,board.create.actionId),'record-new'));
    header.append(tools);
    const body=el('div','rb-body');
    const left=el('div','rb-left');
    left.append(renderList(data,board,main,row));
    if(board.monthly && board.rows.length)left.append(monthlyTable(board,main));
    const tables=board.related.map(table=>relatedTable(data,table));
    if(tables.length<2)left.append(...tables);
    const info=detail(data,board,main,row);
    const hint=el('p','rb-selection-hint',tr('从左侧选择记录查看详情。','Choose a matching record to view its details.'));
    info.hidden=!!row&&!editId&&!inView(data,board,main,row);hint.hidden=!info.hidden;
    body.append(left,info,hint);app.append(body);
    if(tables.length>1){const grid=el('div','rb-linked');grid.append(...tables);app.append(grid);}
    if(busy)app.append(el('div','rb-saving',tr('正在保存…','Saving…')));
    return app;
  }
  return {render,changed,preserve,snapshot,feedbackContext,explainSelection,focusNext,revealSelection,summary};
}


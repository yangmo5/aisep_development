import {weekOptions} from './record-time.js';
import {temporalLayout,extraNumber,recordName,linkedCaptions,pickerDetails} from './record-captions.js';
import {clockText,clockField,clockLabel} from './prototype-fields.js';
import {amountLabel,lineText,visibleSummary,lineEditor} from '../shared/line-values.js';
import {sensitive,showLinkedAction,summaryEntry,linkedSymbol,visibleCategories,firstHeading,linkedPresentation,exampleInput,dateBadge,linkedIllustration} from './linked-surface.js';
import {prototypeLocatorToken} from './prototype-presentation.js?v=20261217trial';
import {pointPlot} from './workspace-plot.js';
import {displayTable} from '../shared/linked-display.js';
import {participantName} from './trial-caption.js';
import {indexHierarchy,parentOptions,renderHierarchy,revealInsertion} from './linked-hierarchy.js';
import {relationCaption,relationValue,resultTable} from './relation-presentation.js';
import {searchText,recordMatch,captionAllowed} from '../shared/record-search.js';
import {matchesRecord} from './record-board.js?v=20261215linked';


const multiline=field=>field.type==='text' && /\b(body|content|comment|notes?|details?|description|reason|opinion)\b|正文|内容|说明|备注/iu.test(field.name);
const identity=data=>JSON.stringify([data.roleId,data.participant??1]);
const display=v=>typeof v==='object'?JSON.stringify(v):String(v??'');
const pageSize=20;
const searchColumns=table=>table.columns.filter(c=>c!==table.parent && (c!==table.actorColumn||table.peopleColumns?.includes(c)&&table.caption) && !(table.autoKey && c===table.key));
const generatedId=value=>/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(String(value));
const searchValue=(table,row,column)=>column===table.key&&table.preserveManualKeys&&generatedId(row[column])?'':display(table.caption?.(column,row[column])??row[column]);
// Locators contain typed business keys and query identities, never row indices.
// Resolve only against the fresh projection for this actor, rejecting ambiguity.
const token=value=>value==null?'none':prototypeLocatorToken(JSON.stringify(value));
export const linkedPage=(table,key,task,source,target)=>['linked',token(table.queryId),token(key),token(task),token(source),token(target)].join('.');
const one=items=>items.length===1?items[0]:null;
export function linkedTarget(tables,page){
  const [prefix,q,k,task,source,target,...extra]=page.split('.');
  const table=one(tables.filter(t=>token(t.queryId)===q));
  if(prefix!=='linked'||!table||!target||extra.length)return null;
  const row=k==='none'?null:one(table.rows.filter(r=>token(r[table.key])===k));
  if(k!=='none'&&!row)return null;
  return {table:table.queryId,detail:row?.[table.key]??null,task,source,target};
}
const elementId=(kind,id)=>`linked.${kind}.${token(id)}`;
export function linkedActions(tables){
  // An output inserted with a source row's exact input is a result of that
  // action. Show it at the source instead of asking for the ID a second time.
  const sources=tables.flatMap(table=>table.links.filter(l=>!l.child&&!l.related).map(link=>({table,link})));
  const writes=(t,a)=>sources.filter(({table,link})=>table!==t && a.actionId===link.actionId && a.inputId===link.inputId);
  function available(link,row){
    if(link.capability)return link.capability.allowed.includes(row[link.capability.key]);
    return (link.conditions??[]).every(({column,operator,value})=>{
      if(!Object.hasOwn(row,column))return true;
      const v=row[column];
      switch(operator){
        case 'eq':return v===value;
        case 'ne':return v!==value;
        case 'gt':return v>value;
        case 'gte':return v>=value;
        case 'lt':return v<value;
        case 'lte':return v<=value;
        default:return true;
      }
    });
  }
  function blocker(link,record){
    for(const condition of link.dependencies??[]){
      const table=tables.find(t=>t.queryId===condition.queryId);
      const row=table?.rows.find(r=>r[table.key]===record[condition.from]);
      if(row && !available({conditions:[condition]},row))return {table,row,condition};
    }
    return null;
  }
  return {available,blocker,creates:t=>t.create.filter(c=>!writes(t,c).length),
    receipts:(table,row)=>tables.filter(t=>t.create.some(a=>writes(t,a).some(s=>s.table===table)) &&
      t.rows.some(r=>r[t.key]===row[table.key]))};
}
export function linkedGroups(table,search='',page=0){
  const {key,parent,rows}=table;
  const children=new Map(),roots=[];
  for(const row of rows){
    const ref=parent?row[parent]:null;
    if(table.hierarchy?ref===table.hierarchy.root:ref==null || ref===''){roots.push(row);continue;}
    if(!children.has(ref))children.set(ref,[]);
    children.get(ref).push(row);
  }
  // Compute this before paging or searching. A filtered-out parent still exists.
  const fields=searchColumns(table);
  const matches=row=>matchesRecord(table.review?table.searchValues?.(row)??[row.f1,row.f2,row.group]:[...fields.map(c=>searchValue(table,row,c)),table.slot?.(row)??''],search,false,false);
  const tree=table.hierarchy?indexHierarchy(table,roots,children,matches):null;
  const unlinked=tree?.unlinked??(rows.length-roots.length-roots.reduce((sum,r)=>sum+(children.get(r[key])?.length??0),0));
  const filtered=roots.filter(r=>tree?tree.included.has(r[key]):matches(r) || children.get(r[key])?.some(matches));
  if(!table.ordered){
    filtered.reverse();
    // Relevance must be computed before the page cut. Keep explicit orders,
    // tree structure and special summary projections intact.
    const term=searchText(search);
    if(term&&!tree&&!table.review&&!parent){
      const meta=fields.map(c=>table.searchFields?.find(f=>f.id===c));
      const scores=new Map(filtered.map(row=>[row,recordMatch(fields.map(c=>searchValue(table,row,c)),term,meta).rank]));
      filtered.sort((a,b)=>scores.get(a)-scores.get(b));
    }
  }
  const pages=Math.max(1,Math.ceil(filtered.length/pageSize));
  const current=Math.min(pages-1,Math.max(0,page));
  return {...tree,rows:filtered.slice(current*pageSize,current*pageSize+pageSize),children,unlinked,total:filtered.length,pages,current};
}
// Stable IDs keep two same-name entries distinct. Validate the visible
// options only. Hidden data and complex rules remain server decisions.
export function linkedChoiceIssue(menus,shown,distinct,tr){
  for(const [id,{name,allowed,table}] of menus){
    if(!allowed.size)return table
      ?tr(`「${name}」暂无可选记录，请先在「${table}」中添加或调整。`,`No available ${name}. Add or update a record in ${table}.`)
      :tr(`「${name}」没有符合规则的选项，请核对规则。`,`No choices match the rules for ${name}. Review the rules.`);
    const value=shown[id];
    if(value!=null&&value!==''&&!allowed.has(value))return tr(`「${name}」原选择已不可用，请重选。`,`The previous ${name} is unavailable. Choose again.`);
  }
  for(const [a,b] of distinct??[]){
    const left=menus.get(a),right=menus.get(b);if(!left||!right)continue;
    if(left.allowed.size===1&&right.allowed.size===1&&right.allowed.has(left.allowed.values().next().value)){
      return tr(`「${left.name}」和「${right.name}」至少需要两条不同的可选记录，请先在「${left.table}」中添加或调整。`,
        `${left.name} and ${right.name} require two different records. Add or update a record in ${left.table}.`);
    }
    if(shown[a]!=null&&shown[a]!==''&&shown[a]===shown[b])return tr(`「${left.name}」和「${right.name}」请选择不同的记录。`,`Choose different records for ${left.name} and ${right.name}.`);
  }
  return '';
}

export function createLinkedView({el,button,t,tr,displayRule,showVisual,redraw,canRun,typedFields,submit,storageKey,root,readDetail,clearError,selectable}){
  let state,notice='',who,detail;
  function invalidate(){detail=null;}
  const detailToken=(data,table,key)=>JSON.stringify([data.version,data.revision,who,table.queryId,key]);
  function inspect(data,table,key){
    if(!table.related.length || key==null)return;
    const token=detailToken(data,table,key);
    if(detail?.token===token)return detail;
    const current=detail={token,pending:true};
    readDetail({table:table.queryId,key:JSON.stringify(key),revision:data.revision,version:data.version}).then(result=>{
      if(current!==detail)return;
      if(result.revision!==data.revision || result.version!==data.version || result.working.hash!==data.working.hash)throw Error();
      current.tables=result.related;
    }).catch(()=>{current.error=true;}).finally(()=>{if(detail===current){current.pending=false;redraw();}});
    return current;
  }
  const drafts=new Map();
  const empty=()=>({table:null,detail:null,task:null,target:null,search:'',page:0,forms:{}});
  function select(data){
    const key=identity(data);
    if(key===who && state)return;
    invalidate();who=key;notice='';
    if(!drafts.has(key)){
      let value;
      try{value=JSON.parse(sessionStorage.getItem(storageKey)||'{}')[key];}catch{}
      drafts.set(key,{...empty(),...value});
    }
    state=drafts.get(key);
  }
  function save(data){
    if(!state || who!==identity(data))return;
    try{
      const all=JSON.parse(sessionStorage.getItem(storageKey)||'{}');
      const privateFields=new Set(data.commands.flatMap(c=>c.inputs.filter(sensitive).map(f=>f.id)));
      all[who]={...state,forms:Object.fromEntries(Object.entries(state.forms).map(([k,values])=>[k,
        Object.fromEntries(Object.entries(values).filter(([id])=>!privateFields.has(id)))]))};
      sessionStorage.setItem(storageKey,JSON.stringify(all));
    }catch{/* Keep this tab's in-memory drafts if browser persistence is unavailable. */}
  }
  function reset(){invalidate();drafts.clear();state=null;who=null;notice='';try{sessionStorage.removeItem(storageKey);}catch{}}
  function locate(data,presentation){
    if(!data.linkedRecords)return false;
    select(data);
    const {tables}=data.linkedRecords;
    const next=linkedTarget(tables,presentation.pageId);
    if(!next)return false;
    const table=tables.find(t=>t.queryId===next.table);
    const task=next.task==='none'?null:one(data.commands.filter(c=>token(c.id)===next.task && canRun(data,c)));
    if(next.task!=='none'&&!task)return false;
    const source=next.source==='none'?null:one([table,...table.related].filter(t=>token(t.queryId)===next.source));
    if(next.source!=='none'&&!source)return false;
    const target=next.target==='none'?null:one((source?.rows??[]).filter(row=>token(row[source.key])===next.target));
    if(next.target!=='none'&&!target)return false;
    const display=displayTable(table,data,displayRule);
    const hidden=next.detail!=null&&!display.rows.some(r=>r[table.key]===next.detail);
    if(task && target){
      const link=source.links.find(l=>l.actionId===task.id);
      if(!link||!linkedActions(tables).available(link,target)||linkedActions(tables).blocker(link,target))return false;
    }
    if(next.detail!=null && table.parent && !table.hierarchy){
      const row=table.rows.find(r=>r[table.key]===next.detail);
      if(row[table.parent]!=null&&row[table.parent]!=='')next.detail=row[table.parent];
    }
    clearError();notice='';
    Object.assign(state,{shortcut:false,table:next.table,detail:next.detail,task:task?.id??null,source:source?.queryId??null,target:target?.[source.key]??null,
      showAll:hidden||state.table===next.table&&state.showAll,search:state.table===next.table?state.search:'',page:state.table===next.table?state.page:0});
    save(data);return true;
  }
  function render(data,busy,error){
    select(data);
    const {tables}=data.linkedRecords;
    const rules=linkedActions(tables);
    const original=tables.find(p=>p.queryId===state.table)??tables[0];
    const filtered=displayTable(original,data,displayRule);
    const table=state.showAll?original:filtered;
    // A hidden or removed selection cannot reopen later just because its key reappears.
    if(state.detail!=null && !table.rows.some(row=>row[table.key]===state.detail)){
      if(state.target!=null){
        Object.assign(state,{task:null,source:null,target:null,example:null});
        notice=tr('原记录已变化，请重新选择。','The record changed. Choose an item again.');
      }else if(data.contract?.version==='rdl/2'){
        notice=tr('当前列表中已无法查看这条记录。','This entry is no longer available in the current list.');
      }
      state.detail=null;invalidate();save(data);
    }
    // A form on the parent row needs no child read. A slow child response
    // must not redraw the editor under the user and lose keyboard focus.
    const parentForm=state.task && (!state.source || state.source===table.queryId);
    // Keep an already loaded, authorized discussion beside a short reply.
    // Finish any necessary read before mounting the editor. Reuse only this actor's detail.
    const reply=parentForm&&state.target===state.detail&&state.detail!=null&&
      table.links.some(l=>l.actionId===state.task)&&table.related.some(q=>q.create.some(c=>c.actionId===state.task&&c.auto))&&
      data.commands.find(op=>op.id===state.task)?.inputs.some(f=>multiline(f)&&!sensitive(f));
    const retained=reply?inspect(data,table,state.detail):null;
    if((parentForm&&!retained)||state.detail==null)invalidate();
    const detailResult=parentForm?retained:inspect(data,table,state.detail);
    const query=id=>data.queries.find(q=>q.id===id);
    const op=id=>data.commands.find(o=>o.id===id);
    const label=item=>data.composableRules&&weekOptions(item,tr)?tr('星期','Day'):relationCaption(data.composableRules&&item.type==='integer'
      ?clockLabel(item.name):item.name,t);
    const page=(row,action)=>linkedPage(table,row?.[table.key],action,action?state.source:null,action?state.target:null);
    const current=()=>table.rows.find(r=>r[table.key]===state.detail);
    function bind(node,kind,identifier,caption,{row,action,task,section=table,queryId=section.queryId}={}){
      const operation=action?{...op(action),kind:'command'}:{...query(queryId),kind:'query'};
      const location=kind==='shortcut'?page(null):section===table?page(row,task):linkedPage(section);
      const suffix=recordName(section===table?original:section,row,query(section.queryId),data.composableRules?tr:null);
      const quote=[label(query(section.queryId)),suffix,caption].filter(Boolean).join(' · ').slice(0,500);
      return selectable(node,elementId(kind,[section.queryId,row?.[section.key],identifier]),quote,operation,kind,location);
    }
    const actionButton=(id,handler,cls='ghost small',row,kind='action')=>{
      const control=button(label(op(id)),cls,handler);control.disabled=busy;control.dataset.opId=id;
      return bind(control,kind,id,label(op(id)),{action:id,row});
    };
    const children=table.links.filter(link=>link.child);
    const childAction=table.childActions?.length===1?op(table.childActions[0]):children.length===1?op(children[0].actionId):null;
    const childLabel=childAction?label(childAction):'';
    const requirements=data.businessRules?.find(r=>r.kind==='handoff'&&r.queryId===table.queryId);
    const calendarRules=(data.businessRules??[]).filter(f=>f.kind==='calendarGate' && f.queryId===table.queryId && table.columns.includes(f.column) &&
      table.links.some(l=>l.actionId===f.actionId && l.inputId===f.target));
    function showDates(host,row,id){
      for(const gate of calendarRules){
        if(id && gate.actionId!==id)continue;
        const link=table.links.find(l=>l.actionId===gate.actionId);
        if(!rules.available(link,row))continue;
        const start=Date.parse(row[gate.column]);
        if(!Number.isFinite(start))continue;
        const limit=new Date(start+gate.offset*86400000).toISOString().split('T')[0];
        if(limit.length!==10)continue;
        const name=label(op(gate.actionId));
        const due=data.businessDate>=limit;
        host.append(el('span','lr-eligibility'+(due?' is-due':''),
          tr(`最早${name}：${limit}`,`Earliest ${name}: ${limit}`)));
      }
    }
    const checkFields=new Set(requirements?.requirements.map(f=>f.id));
    function pendingFor(row){
      if(!requirements||!requirements.requirements.every(f=>typeof row[f.id]==='boolean'))return null;
      return requirements.requirements.filter(f=>!row[f.id]);
    }
    const groupName=t.locale==='zh-CN' && childLabel && childLabel.length<=4?childLabel:tr('相关记录','Related records');
    const byKey=value=>table.rows.find(r=>r[table.key]===value);
    const columns=query(table.queryId).columns.filter(c=>table.columns.includes(c.id)&&![table.key,table.parent,table.actorColumn].includes(c.id));
    const scoped=table.related.some(q=>q.scoped);
    const design=displayRule?.queryId===table.queryId?displayRule.view:null;
    const ordinary=columns.filter(c=>!table.references?.some(r=>r.column===c.id)&&!table.peopleColumns?.includes(c.id));
    const primary=columns.find(c=>c.id===design?.title)??ordinary.find(c=>c.type==='text' && /\b(title|subject|name|summary)\b|标题|名称/iu.test(c.name))??ordinary.find(c=>c.type==='text')??(scoped?null:columns.find(c=>c.type!=='bool'));
    const author=row=>{
      const v=row[table.actorColumn];
      const p=Object.hasOwn(table.owners,v)?table.owners[v]:null;
      return p?participantName(data,p.roleId,p.number,t):v?tr('当前不可见','Not available'):'';
    };
    const caption=linkedCaptions(tables,query,p=>participantName(data,p.roleId,p.number,t),tr('当前不可见','Not available'),tr);
    const text=(field,value,origin=table)=>caption(origin,field?.id,value)??(field && clockField(field)?clockText(value):field&&data.composableRules&&weekOptions(field,tr)?
      weekOptions(field,tr).find(v=>v.value===value)?.label??String(value):typeof value==='boolean'?(value?tr('是','Yes'):tr('否','No')):display(field?relationValue(field,value,t):value));
    const moneyUnit=c=>c.unit==='CNY'||c.unit?.startsWith('CNY/')?tr(' 元',' CNY'):'';
    const summary=table.review&&columns.find(c=>c.id==='f1');
    const limited=row=>summary&&!row.group;
    const summaryRow=row=>visibleSummary(row,summary?.unit);
    const findSummary=row=>{
      const view=summaryRow(row);return [view.f1,view.f2,view.group,limited(row)?tr(`仅${label(summary)}可见`,`${label(summary)} only`):row.flag1?tr('已通过','Approved'):tr('待审批','Pending')];
    };
    const timing=data.composableRules&&!summary&&!design&&temporalLayout(original,query(table.queryId),tr);
    const slot=row=>timing?.slot?.(row)||'';
    const deferred=new Map(original.pendingValues?.map(r=>[r.key,new Set(r.columns)]));
    const pendingCell=(row,column)=>deferred.get(row[table.key])?.has(column.id);
    const searchable=rows=>summary?{...rows,searchValues:findSummary}:{...rows,caption:(column,value)=>caption(rows,column,value),searchFields:query(rows.queryId).columns,...(timing?{slot}:{})};
    const uuid=/^[a-f0-9]{8}-[a-f0-9-]{27}$/iu;
    const rowOrdinal=row=>original.rows.findIndex(r=>r[table.key]===row[table.key])+1;
    const baseTitle=row=>summary?[row.group,label(summary)+' '+amountLabel(row.f1,summary.unit)].filter(Boolean).join(' · '):primary?.type==='integer'&&Number.isFinite(row[primary.id])?`${label(primary)} ${text(primary,row[primary.id])}`:primary && row[primary.id]!=null && row[primary.id]!==''?text(primary,row[primary.id]):`${label(query(table.queryId))} ${rowOrdinal(row)}`;
    const ordinal=row=>'#'+rowOrdinal(row);
    const groups=linkedGroups(searchable(table),state.search,state.page);
    // Display ordinals are local to the authorized result. Selection and
    // references continue to use the real key, including after filtering.
    const headingFor=row=>{
      const base=baseTitle(row),when=slot(row);
      const name=when?timing.title(row):base;
      if(summary)return `${ordinal(row)} · ${name}`;
      const key=String(row[table.key]);
      if(!table.autoKey&&!uuid.test(key)&&key!==name)return `${key} · ${name}`;
      const secondary=!when&&primary&&extraNumber(original,row,query(table.queryId),primary);
      return secondary?`${name} · ${secondary.value}`:name;
    };
    const names=new Map(),matches=new Map();
    for(const row of (table.ordered?original.rows:[...original.rows].reverse())){
      const name=headingFor(row);
      if(!names.has(name))names.set(name,[]);
      names.get(name).push(row[table.key]);
    }
    for(const keys of names.values())if(keys.length>1)keys.forEach((key,i)=>{
      matches.set(key,tr('同名记录 ','Matching entry ')+(i+1)+' / '+keys.length);
    });
    const title=row=>[headingFor(row),matches.get(row[table.key])].filter(Boolean).join(' · ');
    const markMatch=(host,row)=>{
      const match=matches.get(row[table.key]);
      if(match)host.append(el('small','lr-same',match));
    };
    const counts=displayRule?.kind==='count'&&displayRule.queryId===table.queryId&&table.related.some(q=>q.queryId===displayRule.child)
      ?new Map(original.rows.map((r,i)=>[r[table.key],original.counts?.[i]])):null;
    const panel=el('section','lr-app');panel.dataset.testid='linked-records';
    const capacity=table.capacity;
    const usage=new Map(capacity?.rows.map(r=>[r.key,r]));
    const itemName=capacity&&label(query(capacity.child));
    const unit=capacity?.sum?query(capacity.child).columns.find(f=>f.id===capacity.sum)?.name:itemName;
    bind(panel,'page',table.queryId,'');
    const surface=linkedPresentation({columns,capacity,design,counted:!!counts,review:!!summary});
    panel.dataset.surface=surface.kind;panel.dataset.accent=surface.accent;panel.dataset.density=design?.density??'regular';
    panel.dataset.screen=state.task?'form':state.detail!=null?'detail':'list';
    const avatar=(name,cls='')=>{
      const badge=el('span','lr-avatar '+cls,Array.from(name.trim()).slice(-1)[0]??'');
      badge.setAttribute('aria-hidden','true');badge.dataset.tone=String(Array.from(name).reduce((s,c)=>s+c.codePointAt(0),0)%4);return badge;
    };
    function calendar(row){
      const date=surface.date&&dateBadge(row[surface.date.id]);if(!date)return null;
      const m=tr(`${date.month}月`,['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][date.month-1]);
      const badge=el('span','lr-date');badge.setAttribute('aria-hidden','true');badge.append(el('small','',m),el('b','',String(date.day)));return badge;
    }
    function meter(row){
      const reading=usage.get(row[table.key]);if(!reading)return null;
      const {used,limit}=reading,remain=limit-used;
      const bar=el('div','lr-capacity'+(remain<0?' lr-over':remain===0?' lr-full':''));
      const caption=el('span','lr-measure');
      const value=tr(remain>0?`剩余 ${remain}`:remain===0?'已满':`已超出 ${-remain} · 保留原记录`,remain>0?`${remain} left`:remain===0?'Full':`${-remain} over · records retained`);
      caption.append(el('span','',`${unit}  ${used} / ${limit}`),el('strong','',value));
      const progress=el('progress');progress.max=limit;progress.value=used;progress.setAttribute('aria-label',`${title(row)} · ${unit}`);
      bar.append(caption,progress);return bar;
    }
    function go(patch,focus=''){
      if(busy)return;
      clearError();Object.assign(state,patch);notice='';save(data);redraw();
      if(focus)root.querySelector('.lr-app '+focus)?.focus();
    }
    const close=()=>go({task:null,target:null,example:null,...(state.shortcut?{detail:null}:{}),shortcut:false},'.lr-title');
    const list=()=>go({detail:null,target:null,task:null},'.lr-title');
    const start=(id,row,source=table,example=null)=>go({task:id,example,shortcut:false,target:row?.[source.key]??null,source:source.queryId},'form :is(input,textarea,select,button[type=submit])');
    const tools=el('header','lr-bar');panel.append(tools);
    const visit=tab=>go({table:tab.queryId,detail:null,task:null,target:null,search:'',page:0,collapsed:[],listFilter:'all',showAll:false});
    if(tables.length>1){
      for(const tab of tables){
        const b=button(label(query(tab.queryId)),'ghost small',()=>visit(tab));
        b.dataset.queryId=tab.queryId;b.setAttribute('aria-pressed',String(tab===original));b.disabled=busy;tools.append(bind(b,'navigation',tab.queryId,'',{section:tab}));
      }
    }else{const heading=el('h2','lr-title',label(query(table.queryId)));heading.tabIndex=-1;heading.prepend(linkedSymbol(surface.kind));tools.append(heading);}
    if(data.businessDate)tools.append(el('span','lr-business-date',tr('今天 ','Today ')+data.businessDate));
    const allBound=new Set(tables.flatMap(p=>[...p.links,...p.create,...p.related.flatMap(child=>child.links)].map(a=>a.actionId)));
    const show=c=>showLinkedAction(data,c);
    const extra=data.commands.filter(a=>canRun(data,a)&&show(a)&&!allBound.has(a.id));
    const actions=el('div','lr-actions');tools.append(actions);
    for(const operation of extra)actions.append(actionButton(operation.id,()=>start(operation.id)));
    const creators=rules.creates(table).filter(c=>show(op(c.actionId))&&c.actionId!==state.task&&
      !(data.composableRules?tables:[table]).some(t=>t.links.some(l=>l.actionId===c.actionId)));
    for(const item of creators){
      const control=actionButton(item.actionId,()=>start(item.actionId),'primary small');
      if(data.composableRules && table.queryId===tables[0].queryId)control.dataset.trialRule='rules.'+item.actionId;
      actions.append(control);
    }
    const formKey=(source,id,target)=>JSON.stringify([table.queryId,source.queryId,id,target]);
    const peer=data.contract?.peerCheck;
    const release=peer?.status==='passed'&&!peer.immediate&&peer.query===table.queryId?peer:null;
    // Only the actor's own receipt is evidence of a submission. An empty
    // authorized list does not tell us whether review is pending or final.
    const creator=one(creators);
    const hiddenReceipt=release?.ownVisible===false&&release.peerRole===data.roleId&&creator&&
      data.history?.findLast(e=>e.kind==='command'&&e.operationId===creator.actionId&&e.status==='allowed'&&
        e.roleId===data.roleId&&(e.participant??1)===(data.participant??1)&&
        (e.workingRevision===data.working.revision||Number.isInteger(data.contract.sameRulesRevision)&&e.workingRevision===data.contract.sameRulesRevision)&&
        e.before&&e.before!==e.after);
    const feedback=el('div',error?'lr-feedback has-issue':'lr-feedback',error||notice);
    feedback.setAttribute('role',error?'alert':'status');feedback.hidden=!error&&!notice;panel.append(feedback);
    const body=el('div','lr-body');panel.append(body);
    if(!error&&notice){feedback.classList.add('lr-confirmed');tools.insertBefore(feedback,actions);}
    const task=op(state.task);let composer=null;
    if(task && canRun(data,task) && show(task)){
      const source=state.source && state.source!==table.queryId?detailResult?.tables?.find(t=>t.queryId===state.source&&!t.unavailable):table;
      const target=source?.rows.find(r=>r[source.key]===state.target),link=source?.links.find(c=>c.actionId===task.id);
      const add=[...table.create,...table.related.flatMap(q=>q.create)].find(c=>c.actionId===task.id)
        ?? (data.composableRules?tables.flatMap(t=>t.create).find(c=>c.auto&&c.actionId===task.id):null);
      const back=button(tr('← 返回','← Back'),'ghost small',close);body.append(back);
      if((!source||reply) && detailResult?.pending){body.append(el('p','lr-muted',tr('读取相关记录…','Loading related records…')));return panel;}
      if(!source || link && (!target || !rules.available(link,target) || rules.blocker(link,target)) || !link && state.target!=null || !allBound.has(task.id)&&!extra.includes(task)){
        body.append(el('p','lr-feedback has-issue',tr('原记录已变化。请返回列表重新选择。','The original record changed. Return to the list and select it again.')));return panel;
      }
      const form=el('form','lr-form');form.dataset.opId=task.id;
      if(reply&&retained?.error)form.append(el('p','lr-issue',tr('相关内容读取失败。可取消并重新打开。','Related entries could not be read. Cancel and reopen.')));
      form.append(el('h3','lr-title',label(task)));
      const context={row:current(),action:task.id,task:task.id};
      bind(form,'form',task.id,label(task),context);
      if(target&&summary&&source===table)form.append(summaryEntry(summaryRow(target),label(summary),t.locale,ordinal(target)));
      else if(target){
        const name=data.composableRules?recordName(source===table?original:source,target,query(source.queryId),tr):'';
        const context=source===table?title(target):query(source.queryId).columns
          .filter(c=>source.columns.includes(c.id)&&![source.key,source.parent,source.actorColumn].includes(c.id)&&
            c.type==='text'&&!sensitive(c)&&captionAllowed(c)).map(c=>text(c,target[c.id],source)).filter(Boolean).join(' · ');
        form.append(el('p','lr-context',name&&!name.startsWith('#')?name:context));
      }
      if(target&&source===table)showDates(form,target,task.id);
      if(link?.emptyOnly)form.append(el('p','lr-muted',tr('只有在没有关联记录时才能删除。','Only an empty entry can be deleted.')));
      if(target&&source===table&&capacity&&table.related.find(c=>c.queryId===capacity.child)?.create.some(c=>c.actionId===task.id))form.append(meter(target));
      const k=formKey(source,task.id,state.target);
      const changes=link?.changes??[];
      const values=state.forms[k]??=Object.fromEntries(changes.filter(c=>target&&target[c.column]!=null&&
        (!data.composableRules||changes.filter(x=>x.inputId===c.inputId).length===1)).map(c=>[c.inputId,target[c.column]]));
      const controls=typedFields(data);let editorLines;
      const hierarchy=add && table.hierarchy;
      const choices=hierarchy?parentOptions(table,groups,title,tr):null;
      if(hierarchy && !Object.hasOwn(values,hierarchy.inputId) && !table.rows.length)values[hierarchy.inputId]=hierarchy.root;
      const expiry=data.businessRules?.find(r=>r.kind==='window'&&r.actionId===task.id);
      const fields=task.inputs.filter(f=>f.id!==link?.inputId && !(add?.auto && f.id===add.inputId)).map(f=>
        summary&&f.id==='add0.f1'&&summary.unit==='hundredths'?{...f,display:'hundredths'}:expiry&&['Start','End'].some(s=>f.id===`input.${task.id}.window${s}`)?{...f,display:'datetime-local'}:f);
      if(expiry){
        const duration=expiry.minutes%60?tr(`${expiry.minutes} 分钟`,`${expiry.minutes} minutes`):tr(`${expiry.minutes/60} 小时`,`${expiry.minutes/60} hours`);
        form.append(el('p','lr-muted',tr(`操作时间不能早于${expiry.start}时间，满 ${duration} 失效。`,`Use a time less than ${duration} from the start.`)));
      }
      // Examples overlay the editor only. Draft storage and ordinary creation
      // contain exclusively the fields the user actually edited.
      const demo=state.example?.key===k?state.example:null;
      const shown=demo?exampleInput(fields.filter(f=>demo.fields.includes(f.id)),values,{locale:t.locale,today:new Date(demo.at)}):values;
      if(demo&&demo.fields.length)form.append(el('p','lr-muted lr-example-info',tr('示例可改，提交后才会保存到试用数据。','Edit the example. It only enters trial data when submitted.')));
      const hints=data.linkedRecords?.choices;
      const menus=new Map(),explained=new Set();
      const fixed=link&&target?{id:link.inputId,value:target[source.key]}:null;
      const blockReason=(entry,section)=>{
        const {used,limit,comparison}=entry;
        if(!comparison)return tr(`已达上限 ${used}/${limit}`,`Limit reached ${used}/${limit}`);
        const columns=query(section.queryId).columns;
        const left=columns.find(c=>c.id===comparison.left),right=columns.find(c=>c.id===comparison.right);
        if(!left||!right)return tr('条件不符','Unavailable');
        const rule=`${label(left)} ${comparison.operator==='lt'?'<':'≤'} ${label(right)}`;
        return tr(`需满足 ${rule}（当前 ${used} 和 ${limit}）`,`Requires ${rule} (currently ${used} and ${limit})`);
      };
      let checkChoices;
      for(const field of fields){
        if(summary&&field.id==='add0.f2'&&field.type==='list'){
          editorLines=lineEditor({items:shown[field.id],unit:summary.unit,caption:label(field),locale:t.locale,
            change:value=>{shown[field.id]=values[field.id]=value;save(data);}});
          bind(editorLines.frame,'field',[task.id,field.id],label(task)+' · '+label(field),context);
          form.append(editorLines.frame);continue;
        }
        const privateField=sensitive(field);
        const picker=field.id===hierarchy?.inputId;
        const pickerQueryId=data.linkedRecords?.pickers?.[field.id];
        const refTable=pickerQueryId?tables.find(t=>t.queryId===pickerQueryId):null;
        const weekdays=data.composableRules&&!privateField&&!picker&&!refTable&&weekOptions(field,tr);
        const refTimes=refTable&&data.composableRules&&temporalLayout(refTable,query(refTable.queryId),tr);
        const domain=!refTable&&!privateField&&!picker&&!weekdays&&hints?.options?.[field.id];
        const blocked=new Map((hints?.blocked?.[field.id]??[]).map(row=>[row.key,row]));
        const names=[];
        const excludesFixed=fixed&&hints?.distinct?.some(pair=>pair.includes(fixed.id)&&pair.includes(field.id));
        const refOptions=refTable?refTable.rows.map(r=>{
          const caption=recordName(refTable,r,query(refTable.queryId),refTimes?tr:null);
          const details=refTimes&&refTimes.caption(r)===caption?refTimes.details(r):query(refTable.queryId).columns;
          const available=details
            .filter(c=>refTable.columns.includes(c.id)&&c.id!==refTable.key&&c.id!==refTable.actorColumn&&!sensitive(c)&&captionAllowed(c)&&!refTimes?.deferred?.(r,c)&&r[c.id]!=null&&r[c.id]!==''&&String(r[c.id])!==caption&&!(c.type==='text'&&caption.startsWith(String(r[c.id])+' · ')));
          const value=r[refTable.key],unavailable=blocked.get(value);
          if(excludesFixed&&fixed.value===value)return {value,label:caption+' · '+tr('当前记录','Current record'),disabled:true};
          if(unavailable){
            const reason=blockReason(unavailable,refTable);
            names.push(`${caption} · ${reason}`);
            return {value,label:`${caption} · ${reason}`,disabled:true};
          }
          return {value,label:[caption,...pickerDetails(available).map(c=>`${label(c).replace(/[（(][^）)]*[）)]$/u,'')} ${text(c,r[c.id],refTable).slice(0,32)}`)].join(' · ')};
        }):null;
        if(refOptions||domain){
          const allowed=new Set(refOptions?refOptions.filter(o=>!o.disabled).map(o=>o.value):domain);
          menus.set(field.id,{name:label(field),allowed,table:refTable&&label(query(refTable.queryId))});
        }
        const editor=controls.editor({...field,name:label(field),...(clockField(field)?{clock:true}:{}),...(weekdays?{options:weekdays}:picker?{options:choices}:refOptions?{options:refOptions,reference:true}:domain?.length?{options:domain.map(value=>({value})),nonEmpty:true}:{}),
          display:privateField?'secret':multiline(field)?'multiline':field.display},shown[field.id],value=>{
          if(demo)demo.fields=demo.fields.filter(id=>id!==field.id);
          shown[field.id]=values[field.id]=weekdays?(value==null?null:Number(value)):picker?choices.find(option=>String(option.value)===value)?.value:refOptions?refOptions.find(option=>String(option.value)===value)?.value:value;
          if(!privateField)save(data);
          if(menus.has(field.id))checkChoices?.();
        });
        if(names.length&&menus.get(field.id).allowed.size&&!explained.has(refTable.queryId)){
          const same=fields.filter(f=>data.linkedRecords?.pickers?.[f.id]===refTable.queryId);
          const shared=same.every(f=>JSON.stringify(hints.blocked[f.id])===JSON.stringify(hints.blocked[field.id]));
          if(shared)explained.add(refTable.queryId);
          const text=names.length===1?names[0]:tr(`${names.length} 条记录当前不可选`,`${names.length} records are unavailable`);
          editor.append(el('small','lr-muted',text));
        }
        if(privateField)editor.append(el('small','lr-muted',tr('仅用虚构的试用值，请勿输入真实密码。','Use a made-up value for this trial. Never enter a real password.')));
        bind(editor,'field',[task.id,field.id],label(task)+' · '+label(field),context);
        form.append(editor);
      }
      const row=el('div','lr-actions');
      const confirm=state.shortcut&&link&&fields.length===0&&link.capability;
      const send=el('button','btn primary',confirm?tr(`确认${label(task)}`,`Confirm · ${label(task)}`):label(task));send.type='submit';send.disabled=busy;
      row.append(bind(send,'submit',task.id,label(task),context),button(tr('取消','Cancel'),'ghost small',close));
      const local=el('p','lr-issue');local.setAttribute('role','alert');local.id='lr-error';
      form.append(local,row);body.append(form);
      // Let both selectors change freely, including during a swap. Only block
      // submission for a proven conflict; the server still applies all rules.
      checkChoices=()=>{
        const blocked=fixed&&hints?.blocked?.[fixed.id]?.find(row=>row.key===fixed.value);
        const message=blocked?blockReason(blocked,source)+tr('，请返回重选。','. Go back and choose another record.')
          :linkedChoiceIssue(menus,shown,hints?.distinct,tr);
        local.textContent=message;send.disabled=busy||Boolean(message);return !message;
      };
      checkChoices();
      form.addEventListener('submit',event=>{
        event.preventDefault();if(busy||!checkChoices())return;
        const input={};
        for(const field of fields){
          const queryId=data.linkedRecords?.pickers?.[field.id];
          if(queryId){
            const ref=tables.find(x=>x.queryId===queryId);
            if(!ref?.rows.some(r=>r[ref.key]===shown[field.id])){
              local.textContent=tr(`请从当前可见的记录中选择「${label(field)}」。`,`Select an available record for ${label(field)}.`);
              controls.markError(JSON.stringify([field.id]),local.id);return;
            }
          }
          if(field.id===hierarchy?.inputId && !choices.some(option=>option.value===values[field.id])){
            local.textContent=tr('请重新选择可见的上级，或选择顶层。','Choose a visible parent or the top level.');
            controls.markError(JSON.stringify([field.id]),local.id);return;
          }
          if(editorLines&&field.id==='add0.f2'){
            try{input[field.id]=editorLines.read();}catch(error){local.textContent=error.message;return;}continue;
          }
          try{input[field.id]=controls.inputValue(field,shown[field.id]);}
          catch(err){local.textContent=tr(`请检查「${label(field)}」的值。`,`Check the value of ${label(field)}.`);controls.markError(err.fieldPath,local.id);return;}
        }
        if(link)input[link.inputId]=target[source.key];
        if(add?.auto)input[add.inputId]=crypto.randomUUID();
        submit(task.id,input,next=>{
          if(state.shortcut&&(summary||data.composableRules||calendarRules.some(g=>g.actionId===task.id)))state.detail=null;
          delete state.forms[k];state.shortcut=false;state.task=null;state.target=null;state.example=null;
          const active=next.linkedRecords?.tables.find(q=>q.queryId===table.queryId);
          if(add&&!link){
            state.detail=scoped?input[add.inputId]:null;state.page=0;state.search='';state.listFilter='all';
            if(hierarchy && active?.hierarchy)Object.assign(state,revealInsertion(table,active,state.collapsed,pageSize));
          }
          if(!active?.rows.some(r=>r[table.key]===state.detail))state.detail=null;
          const receipt=next.last;
          const unchanged=receipt?.operationId===task.id && receipt.before && receipt.before===receipt.after;
          notice=unchanged?tr('记录没有变化','No records changed'):tr(`已完成「${label(task)}」`,`Completed · ${label(task)}`);
          if(!unchanged&&add?.auto&&!link&&release?.ownVisible===false&&release.peerRole===data.roleId&&active&&
            !active.rows.some(r=>r[table.key]===input[add.inputId])){
            notice=active.rows.length?tr('已提交，通过后可见','Submitted. Visible once approved.'):'';
          }
          save(next);
        });
      });
      const related=link&&table.related.find(c=>c.create.some(a=>a.actionId===task.id));
      const thread=related&&retained?.tables?.find(r=>r.queryId===related.queryId);
      if(!thread||thread.unavailable||thread.scoped||!target||target!==current()||table.hierarchy||!add?.auto||
         expiry||fields.length!==1||fields[0].type!=='text'||sensitive(fields[0])||!multiline(fields[0]))return panel;
      composer=form;back.remove();form.remove();form.classList.add('lr-composer');
      form.querySelector('.lr-context')?.remove();
      form.querySelector('h3').classList.add('lr-composer-label');
      panel.dataset.screen='compose';actions.remove();
    }
    const approval=summary?columns.find(c=>c.id==='flag1'):data.businessCheck?.publication&&one(columns.filter(c=>c.type==='bool'&&c.name==='已通过'));
    const reviewState=passed=>el('span','lr-review '+(passed?'lr-passed':'lr-pending'),
      passed?tr('已通过','Approved'):tr('待审核','Pending review'));
    function renderRecord(row,child=false){
      const content=el('article','lr-detail'+(child?' lr-child':''));
      bind(content,'record',table.queryId,'',{row});
      const h=el('h3','lr-title',headingFor(row));h.tabIndex=-1;
      const date=!child&&calendar(row);
      if(date){
        const head=el('div','lr-event-heading');head.append(date,h);content.append(head);
      }else if(!child || row[primary?.id])content.append(h);
      if(!child)markMatch(content,row);
      if(limited(row))content.append(el('p','lr-muted',tr(`当前身份只能查看${label(summary)}。`,`You can only view the ${label(summary)}.`)));
      if(capacity&&!child)content.append(meter(row));
      if(table.actorColumn&&author(row)){
        const name=String(author(row)),by=el('div','lr-by');by.append(avatar(name),el('span','',name));content.append(by);
      }
      for(const c of columns.filter(c=>summary?(!limited(row)&&['f2','flag1'].includes(c.id)):(c!==primary||slot(row)&&!timing.inTitle(row,c)) && row[c.id]!=null && row[c.id]!=='')){
        const field=(cls,value)=>bind(el('p',cls,value),'column',c.id,label(c),{row});
        if(c===approval&&typeof row[c.id]==='boolean')content.append(bind(reviewState(row[c.id]),'column',c.id,label(c),{row}));
        else if(summary&&c.id==='f2')content.append(field('lr-content',lineText(row[c.id],summary.unit)));
        else if(pendingCell(row,c))content.append(field('lr-info lr-pending',`${label(c)} · —`));
        else if(multiline(c))content.append(field('lr-content',text(c,row[c.id])));
        else if(data.composableRules||c.type!=='bool'||row[c.id]||checkFields.has(c.id)||table.links.some(l=>l.changes?.some(change=>change.column===c.id)))
          content.append(field('lr-info',`${label(c)} · ${text(c,row[c.id])}${moneyUnit(c)}`));
      }
      if(!child)showDates(content,row);
      const links=el('div','lr-actions');
      for(const link of table.links.filter(l=>(!child || !l.child)&&(!summary||!limited(row)&&!row.flag1)&&rules.available(l,row))){
        const blocked=rules.blocker(link,row);
        const control=actionButton(link.actionId,blocked?null:()=>start(link.actionId,row),link.child?'primary small':'ghost small',row);
        if(blocked){
          const {table:other,row:item,condition}=blocked;
          const field=query(other.queryId).columns.find(c=>c.id===condition.column);
          const operator={gt:'>',gte:'≥',lt:'<',lte:'≤',eq:'=',ne:'≠'}[condition.operator];
          const threshold=({gt:'大于',gte:'不小于',lt:'小于',lte:'不大于',eq:'等于',ne:'不等于'})[condition.operator];
          const reason=el('p','lr-prerequisite',tr(
            `${recordName(other,item,query(other.queryId),data.composableRules?tr:null)} 的${label(field)}为 ${item[field.id]}，需${threshold} ${condition.value} 才能${label(op(link.actionId))}。`,
            `${recordName(other,item,query(other.queryId),data.composableRules?tr:null)} · ${label(field)} is ${item[field.id]}. ${label(op(link.actionId))} requires ${operator} ${condition.value}.`));
          reason.id='lr-limit-'+token([table.queryId,row[table.key],link.actionId]);
          control.setAttribute('aria-disabled','true');control.setAttribute('aria-describedby',reason.id);
          content.append(reason);
        }
        links.append(control);
      }
      const pending=pendingFor(row);
      if(pending?.length && table.links.some(l=>l.actionId===requirements.actionId))content.append(el('p','lr-muted',
        tr(`还需${pending.map(label).join('、')}，满足后可${label(op(requirements.actionId))}。`,`Waiting for ${pending.map(label).join(', ')} before ${label(op(requirements.actionId))}.`)));
      for(const dest of rules.receipts(table,row)){
        const jump=button(tr('查看','View ')+label(query(dest.queryId)),'primary small',()=>go({table:dest.queryId,detail:row[table.key],task:null,target:null,page:0,search:'',showAll:true},'article .lr-title'));
        links.append(bind(jump,'result',dest.queryId,jump.textContent,{row}));
      }
      if(!child&&childAction&&!children.length&&childAction.allowedRoles.length){
        const names=data.roles.filter(r=>childAction.allowedRoles.includes(r.id)).map(label);
        if(names.length)content.append(el('p','lr-muted',tr(`切换到${names.join('或')}身份可${childLabel}。`,`Switch to ${names.join(' or ')} to use “${childLabel}”.`)));
      }
      if(!composer&&links.childElementCount)content.append(links);
      return content;
    }
    const selected=byKey(state.detail);
    if(selected){
      body.append(button(tr('← 返回列表','← Back to list'),'ghost small',list),renderRecord(selected));
      if(table.parent){
        const rows=groups.children.get(state.detail)??[];
        body.append(el('h4','lr-sub',`${groupName} · ${rows.length}`));
        for(const row of rows)body.append(renderRecord(row,true));
        if(!rows.length)body.append(el('p','lr-muted',tr(`还没有${groupName}。`,'No related records yet.')));
      }
      if(detailResult?.pending)body.append(el('p','lr-muted',tr('读取相关记录…','Loading related records…')));
      if(detailResult?.error)body.append(el('p','lr-issue',tr('未能读取相关记录，请刷新项目重试。','Refresh the project to load related records.')));
      for(const related of detailResult?.tables??[]){
        const q=query(related.queryId);
        if(related.unavailable){body.append(el('p','lr-issue',tr('当前无法查看相关记录。','Related records unavailable.')));continue;}
        const valueFields=q.columns.filter(c=>related.columns.includes(c.id)&&c.id!==related.key&&c.id!==related.parent&&c.id!==related.actorColumn);
        const compactFlag=Boolean(related.actorColumn)&&valueFields.every(c=>c.type==='bool');
        const activeCount=compactFlag?related.rows.filter(r=>valueFields.every(f=>/取消|撤回|关闭|cancel|withdraw|closed/iu.test(label(f))?!r[f.id]:r[f.id]!==false)).length:related.rows.length;
        body.append(el('h4','lr-sub',`${label(q)} · ${compactFlag?activeCount:related.rows.length}`));
        if(!related.rows.length&&!related.scoped)body.append(el('p','lr-muted',tr(`当前没有可查看的${label(q)}。`,'No entries visible.')));
        if(related.scoped){body.append(resultTable({related,query:q,label,el,text,tr}));continue;}
        const tally=counts&&displayRule.child===related.queryId&&visibleCategories(valueFields,related.rows);
        if(tally){
          const chart=el('section','lr-tally');
          const name=label(valueFields[0]);
          chart.append(el('h5','',tr(`按${name}统计可见${label(q)}`,`Visible ${label(q)} by ${name}`)));
          for(const [answer,total] of tally){
            const entry=el('div','lr-tally-row'),bar=el('progress');bar.max=related.rows.length;bar.value=total;
            bar.setAttribute('aria-label',answer);entry.append(el('span','',answer),bar,el('b','',String(total)));chart.append(entry);
          }
          body.append(bind(chart,'result',related.queryId,name,{row:selected,queryId:related.queryId}));
        }
        const compactWrap=compactFlag?el('div','lr-actions lr-people'):null;
        for(const row of related.rows){
          if(compactFlag){
            const owner=Object.hasOwn(related.owners??{},row[related.actorColumn])?related.owners[row[related.actorColumn]]:null;
            const who=owner?participantName(data,owner.roleId,owner.number,t):label(q);
            const links=related.links.filter(l=>rules.available(l,row));
            const chip=el('span','lr-info');chip.append(avatar(String(who)),el('span','',who));
            const box=el('span','lr-actions');box.append(chip);
            for(const link of links)box.append(actionButton(link.actionId,()=>start(link.actionId,row,related)));
            compactWrap.append(box);
            continue;
          }
          const item=el('article','lr-detail lr-child');
          if(related.actorColumn&&row[related.actorColumn]){
            const owner=Object.hasOwn(related.owners??{},row[related.actorColumn])?related.owners[row[related.actorColumn]]:null;
            const who=owner?participantName(data,owner.roleId,owner.number,t):tr('当前不可见','Not available');
            const by=el('div','lr-by');by.append(avatar(String(who)),el('span','',who));item.append(by);
          }
          for(const field of valueFields){
            if(row[field.id]==null||row[field.id]==='')continue;
            const value=text(field,row[field.id],related);
            item.append(el('p',multiline(field)?'lr-content':'lr-info',multiline(field)?value:`${label(field)} · ${value}`));
          }
          const links=el('div','lr-actions');
          for(const link of related.links.filter(l=>rules.available(l,row)))links.append(actionButton(link.actionId,()=>start(link.actionId,row,related)));
          if(!composer&&links.childElementCount)item.append(links);
          body.append(item);
        }
        if(compactWrap&&compactWrap.childElementCount)body.append(compactWrap);
      }
      if(composer)body.append(composer);
      return panel;
    }
    // A filtered-out list still needs its controls. Treat an empty authorized
    // query as empty only for this actor, never as proof of a blank database.
    if(!original.rows.length&&!state.search&&!groups.unlinked&&tables.length===1&&!table.hierarchy&&!displayRule?.plot&&!displayRule?.visualPlan&&!design?.metrics?.length){
      panel.dataset.screen='welcome';
      const first=one(creators),opener=first&&op(first.actionId),name=label(query(table.queryId));
      const welcome=el('div','lr-welcome'),intro=el('div','lr-intro');
      const hint=opener?.inputs.filter(f=>!f.managed&&!sensitive(f)&&!(first.auto&&f.id===first.inputId))??[];
      const heading=hiddenReceipt?tr('已提交','Submitted'):firstHeading({kind:surface.kind,name,canAdd:!!opener,locale:t.locale});
      const subtitle=opener&&hint.length?tr(`填写${hint.slice(0,3).map(label).join('、')}`,`Enter ${hint.slice(0,3).map(label).join(', ')}`):'';
      const follow=opener&&childLabel?tr(`打开${name}即可${childLabel}`,`Open a record to use “${childLabel}”`):'';
      const copy=[subtitle,summary&&opener?tr(`审批前，其他组只能看${label(summary)}`,`Before approval, other groups see only the ${label(summary)}`):follow].filter(Boolean).join(tr('。','. '));
      intro.append(el('h3','lr-welcome-title',heading));
      if(hiddenReceipt){
        intro.setAttribute('role','status');
        intro.append(el('p','lr-intro-note',tr('这里只显示审核通过的记录。','Only approved entries appear here.')));
      }else if(copy)intro.append(el('p','lr-intro-note',copy+tr('。','.')));
      if(!opener&&!actions.childElementCount)intro.append(el('p','lr-intro-note',tr('切换试用身份，查看其他人的操作。','Switch trial users to see their available actions.')));
      if(!hiddenReceipt&&opener&&first.auto&&hint.length&&!opener.inputs.some(sensitive)){
        const k=formKey(table,opener.id,null),prior=state.forms[k]??{};
        const at=Date.now(),sample=exampleInput(hint,prior,{locale:t.locale,today:new Date(at)});
        const fields=Object.keys(sample).filter(id=>sample[id]!==prior[id]);
        if(fields.length){
          const fill=button(tr('用示例试填','Try an example'),'ghost small lr-example',()=>{
            if(busy)return;
            start(opener.id,null,table,{key:k,fields,at});
          });
          fill.disabled=busy;actions.append(bind(fill,'example',opener.id,fill.textContent,{action:opener.id}));
        }
      }
      intro.append(actions);welcome.append(intro,linkedIllustration(surface.kind));body.append(welcome);return panel;
    }
    const search=el('input','lr-search');search.type='search';search.value=state.search;
    const keyField=query(table.queryId).columns.find(c=>c.id===table.key);
    search.placeholder=!table.autoKey&&keyField?tr(`搜索${label(keyField)}或内容`,`Search ${label(keyField)} or contents`):tr('搜索内容','Search records');
    if(table.autoKey)search.placeholder=tr(`搜索${label(query(table.queryId))}`,`Search ${label(query(table.queryId))}`);
    search.setAttribute('aria-label',search.placeholder);bind(search,'search',table.queryId,search.placeholder);
    const count=el('span','lr-muted');const bar=el('div','lr-filter');bar.append(search,count);
    // These tabs only narrow the already visible rows. Do not mix them
    // with a configured default, a chart, a hierarchy, or server policies.
    const facets=tables.length===1&&!table.parent&&!table.hierarchy&&!scoped&&!capacity&&!design&&
      filtered===original&&!displayRule?.plot&&!displayRule?.visualPlan&&(surface.kind==='conversation'||summary);
    const choices=[['all',tr('全部','All'),()=>true]];
    if(facets&&table.actorColumn&&data.roleId&&creators.length)choices.push(['mine',tr('我的','Mine'),row=>{
      const id=row[table.actorColumn],person=Object.hasOwn(table.owners,id)?table.owners[id]:null;
      return person?.roleId===data.roleId&&person.number===(data.participant??1);
    }]);
    if(facets&&summary&&creators.length)choices.push(['group',tr('本组','My group'),row=>row.group===data.roles.find(r=>r.id===data.roleId)?.name]);
    if(facets&&data.roleId&&approval&&(!summary||table.links.some(l=>l.actionId==='action.work.set0flag1'))&&table.rows.every(row=>typeof row[approval.id]==='boolean'))choices.push(['pending',summary?tr('待审批','Pending'):tr('待审核','Pending'),row=>row[approval.id]===false&&(!summary||!limited(row))]);
    const choice=choices.find(([id])=>id===state.listFilter)??choices[0];
    const shownTable=choice===choices[0]?table:{...table,rows:table.rows.filter(choice[2])};
    // Leave room for the primary action when the list is small. An active
    // query always stays visible, including when a later edit leaves zero rows.
    const sparse=original.rows.length>0&&original.rows.length<=3&&!table.hierarchy&&!table.parent&&tables.length===1;
    if(sparse){
      panel.dataset.density='sparse';
      const toggle=button(tr('搜索','Search'),'ghost small lr-search-toggle',()=>{
        const opened=search.hidden;
        if(!opened&&search.value)return search.focus();
        search.hidden=!opened;toggle.setAttribute('aria-expanded',String(opened));
        if(opened)search.focus();
      });
      toggle.disabled=busy;search.hidden=!state.search;toggle.setAttribute('aria-expanded',String(!search.hidden));
      search.addEventListener('keydown',event=>{
        if(event.key==='Escape'&&!search.value){event.preventDefault();search.hidden=true;toggle.setAttribute('aria-expanded','false');toggle.focus();}
      });
      bar.append(bind(toggle,'search-toggle',table.queryId,toggle.textContent));
    }
    if(choices.length>1){
      const tabs=el('div','lr-tabs');bar.prepend(tabs);
      for(const [id,name] of choices){
        const control=button(name,'ghost small',()=>go({listFilter:id,page:0},`[data-filter="${id}"]`));
        control.dataset.filter=id;control.disabled=busy;control.setAttribute('aria-pressed',String(id===choice[0]));
        tabs.append(bind(control,'filter',id,name));
      }
    }
    if(counts&&displayRule.order){
      const order=displayRule.order==='desc'?tr('从多到少','high to low'):tr('从少到多','low to high');
      bar.append(el('span','lr-muted',`${label(query(displayRule.child))} · ${order}`));
    }
    for(const rule of displayRule?.restrictions??[]){
      if(rule.queryId!==table.queryId||rule.roleId!==data.roleId)continue;
      const value=rule.value?tr('是','Yes'):tr('否','No');
      bar.append(el('span','lr-muted',tr(`可见范围 · ${rule.fieldName}为${value}`,`Visible · ${rule.fieldName} is ${value}`)));
    }
    if(filtered!==original){
      const rule=displayRule?.filters?.find(r=>r.roleId===data.roleId)??displayRule;
      const toggle=button(state.showAll?tr('恢复默认筛选','Restore default filter'):tr('查看全部','Show all'),'ghost small',()=>go({showAll:!state.showAll,page:0}));
      toggle.dataset.testid='list-filter-toggle';
      if(!state.showAll)bar.append(el('span','lr-muted',`${rule.fieldName} · ${rule.value?tr('是','Yes'):tr('否','No')}`));
      bar.append(toggle);
    }
    if(groups.unlinked){
      const hint=el('p','lr-issue',tr(`查询还返回了 ${groups.unlinked} 条无法归入当前列表的记录。请核对关联和可见范围。`,
        `The query returned ${groups.unlinked} more records without a visible top-level parent. Review links and visibility.`));
      hint.dataset.testid='unlinked-records';hint.setAttribute('role','status');body.append(hint);
    }
    const cards=displayRule?.layout==='cards'||(capacity&&!displayRule?.layout&&!design&&!displayRule?.order);
    const results=el('div',cards?'lr-rows lr-cards':'lr-rows');
    if(cards)results.style.setProperty('--lr-columns',String(design?.columns??2));
    const overview=el('div','lr-overview'),visual=el('div','lr-visual');body.append(overview,bar,visual,results);
    const category=columns.find(c=>c.id===design?.groupBy);
    function drawSummary(filtered){
      overview.replaceChildren();
      const stats=filtered.map(r=>usage.get(r[table.key])).filter(Boolean);
      const item=(name,val)=>{const box=el('div');box.append(el('span','',name),el('strong','',String(val)));overview.append(box);};
      for(const metric of design?.metrics?.length?design.metrics:capacity?['records','used','remaining']:[]){
        if(metric==='records')item(label(query(table.queryId)),filtered.length);
        else if(capacity){
          if(metric==='used')item(capacity.sum?tr('已累计','Used'):itemName,stats.reduce((n,c)=>n+c.used,0));
          if(metric==='remaining')item(tr('剩余额度','Available'),stats.reduce((n,c)=>n+Math.max(0,c.limit-c.used),0));
          if(metric==='full')item(tr('已满','Full'),stats.filter(c=>c.used>=c.limit).length);
        }
      }
      const plot=displayRule?.queryId===table.queryId&&displayRule.plot;
      if(plot||showVisual&&!busy&&data.roleId===displayRule.visualPlan.roleId){
        const visible=(table.ordered?filtered:[...filtered].reverse()).map(r=>{const cap=usage.get(r[table.key]);return {...r,
          ...(counts&&(plot||displayRule.visualPlan.fields.find(f=>f.id==='relatedCount')?.label?.includes(query(displayRule.child).name))?{relatedCount:counts.get(r[table.key])}:{}),
          ...(cap?{used:cap.used,remaining:Math.max(0,cap.limit-cap.used),limit:cap.limit}:{})};});
        if(plot){
          const names={used:tr('已用','Used'),remaining:tr('剩余','Remaining'),limit:tr('上限','Limit'),relatedCount:tr(`${query(displayRule.child)?.name}数量`,`${query(displayRule.child)?.name} count`)};
          const fieldName=id=>columns.find(c=>c.id===id)?.name??names[id];
          pointPlot({host:visual,plot,rows:visible,fieldName,title,open:r=>go({detail:r[table.key]},'article .lr-title'),tr,el,busy});
        }else showVisual(visual,visible);
      }
    }
    function paint(model){
      results.replaceChildren();count.textContent=tr(`共 ${model.total} 条`,`${model.total} records`);
      if(!model.total){
        const blank=el('div','lr-empty');
        blank.append(el('strong','',state.search?tr('没有匹配的记录','No matches'):groups.unlinked?tr('没有可见的主记录','No visible parent records'):tr('还没有记录','No records yet')));
        if(state.search)blank.append(button(tr('清除搜索','Clear search'),'ghost small',()=>go({search:'',page:0},sparse?'.lr-search-toggle':'input')));
        else if(choice!==choices[0])blank.append(button(tr('显示全部','Show all'),'ghost small',()=>go({listFilter:'all',page:0},'[data-filter=all]')));
        else if(!groups.unlinked && !actions.childElementCount){
          // A derived list is filled from a particular record, not by
          // changing roles. Navigate to that table without selecting a row.
          const source=one(tables.filter(t=>t.queryId!==table.queryId&&t.links.some(link=>table.create.some(c=>c.actionId===link.actionId))));
          if(source){
            const name=label(query(source.queryId));
            const jump=button(tr(`前往「${name}」`,`Go to ${name}`),'ghost small',()=>visit(source));
            blank.append(bind(jump,'navigation',source.queryId,'',{section:source}));
          }else if(data.roles.length>1)blank.append(el('p','lr-muted',tr('切换试用身份，查看其他人的操作。','Switch trial users to see their available actions.')));
        }
        else if(!groups.unlinked && actions.lastElementChild)blank.append(el('p','lr-muted',tr(`从上方「${actions.lastElementChild.textContent}」开始试用。`,`Start with “${actions.lastElementChild.textContent}” above.`)));
        results.append(blank);
      }
      if(table.hierarchy && model.total){
        count.textContent=tr(`共 ${model.included.size} 条`,`${model.included.size} records`);
        results.append(renderHierarchy({model,table,title,el,tr,busy,search:state.search.trim(),collapsed:state.collapsed,
          save:ids=>{state.collapsed=ids;save(data);}}));
      }
      const visible=shownTable.rows.filter(r=>!state.search||matchesRecord([...searchColumns(table).map(c=>searchValue(table,r,c)),slot(r)],state.search,false,false));
      drawSummary(visible);
      const largest=counts&&displayRule?.bars?Math.max(1,...visible.map(row=>counts.get(row[table.key])??0)):1;
      const group=row=>category?text(category,row[category.id])||tr('未分组','Ungrouped'):'';
      const pageRows=category?[...model.rows].sort((a,b)=>group(a).localeCompare(group(b))):model.rows;
      let previousGroup=null;
      if(!table.hierarchy)for(const row of pageRows){
        if(category&&group(row)!==previousGroup){previousGroup=group(row);results.append(el('h3','lr-group',previousGroup));}
        const key=row[table.key],line=el('button','lr-row');line.type='button';line.disabled=busy;line.dataset.rowKey=String(key);
        bind(line,'record',table.queryId,'',{row});
        if(summary){
          const card=summaryEntry(summaryRow(row),label(summary),t.locale,ordinal(row));
          const attach=(selector,key)=>{
            const part=card.querySelector(selector),field=columns.find(c=>c.id===key);
            if(part&&field)bind(part,'column',key,label(field),{row});
          };
          attach('.sr-value','f1');
          if(!limited(row)){attach('.sr-owner','group');attach('.sr-detail','f2');attach('.sr-pass,.sr-wait','flag1');}
          line.append(card);
        }
        else {
        const when=slot(row);
        const date=when?null:calendar(row);
        const person=author(row);
        const mark=date??(surface.kind==='conversation'&&person?avatar(String(person)):null);
        if(mark){line.classList.add('lr-marked');line.append(mark);}
        const by=el('span','lr-by');
        if(person)by.append(el('span','lr-author',String(person)));
        if(approval&&typeof row[approval.id]==='boolean')by.append(reviewState(row[approval.id]));
        const headline=el('span','lr-headline');
        const heading=headingFor(row),strong=el('strong','',heading);
        if(when&&heading.includes(when)){
          line.classList.add('lr-timed');
          const index=heading.indexOf(when),[day,interval]=when.split(' · ');
          strong.replaceChildren(heading.slice(0,index),el('span','lr-day',day),' · ',el('span','lr-hour',interval),heading.slice(index+when.length));
        }
        headline.append(strong);markMatch(headline,row);line.append(headline);
        const stateField=columns.find(c=>c.type==='text' && c!==primary && (table.links.some(l=>l.conditions?.some(t=>t.column===c.id))||/status|state|状态/iu.test(c.name)));
        if(stateField&&row[stateField.id]!=null)headline.append(el('span',table.links.some(l=>l.conditions?.length&&rules.available(l,row)&&!rules.blocker(l,row))?'lr-state actionable':'lr-state',text(stateField,row[stateField.id])));
        const secondary=!when&&primary&&table.autoKey&&extraNumber(original,row,query(table.queryId),primary);
        const inTitle=c=>when?timing.inTitle(row,c):c===primary||c.id===secondary?.field;
        const desc=columns.find(c=>!inTitle(c)&&c!==stateField&&c.type==='text'&&row[c.id]);
        if(design?.subtitle?.length){for(const id of design.subtitle){const f=columns.find(c=>c.id===id);if(f&&f!==primary&&f!==category&&!pendingCell(row,f))line.append(el('span','lr-excerpt',`${label(f)} · ${text(f,row[id])}`));}}
        else if(desc&&desc!==category){
          const brief=columns.filter(c=>!inTitle(c)&&c!==category&&c!==stateField&&c.type==='text'&&String(row[c.id]??'').trim()&&(c===desc||(!multiline(desc)&&!multiline(c)&&String(row[c.id]).length<=40))).slice(0,3);
          if(brief.length)line.append(el('span','lr-excerpt',brief.map(c=>c===desc?text(c,row[c.id]):`${label(c)} ${text(c,row[c.id])}`).join('　')));
        }
        else if(scoped && columns.length)line.append(el('span','lr-excerpt',columns.filter(c=>c!==primary).map(c=>label(c)+' · '+text(c,row[c.id])).join('　')));
        showDates(line,row);
        const numbers=columns.filter(c=>!inTitle(c)&&!pendingCell(row,c)&&c.type==='integer'&&Number.isFinite(row[c.id])&&!design?.subtitle?.includes(c.id));
        if(!scoped&&numbers.length){
          const metrics=el('span','lr-numbers');
          for(const c of numbers){
            const item=el('span','lr-metric',label(c)+' ');
            item.append(el('b','',text(c,row[c.id])+moneyUnit(c)));metrics.append(item);
          }
          line.append(metrics);
        }
        const pending=pendingFor(row);
        if(pending&&checkFields.size>1){
          const done=checkFields.size-pending.length;
          const status=pending.length?tr(`还需${pending.map(label).join('、')}`,`Waiting for ${pending.map(label).join(', ')}`):tr('条件已满足','Ready');
          line.append(el('span','lr-numbers',`${relationCaption(requirements.label,t)} · ${done}/${checkFields.size}　${status}`));
        }
        const meta=columns.filter(c=>c!==approval&&c.type==='bool'&&!pendingCell(row,c)&&
          (row[c.id]||data.composableRules&&row[c.id]===false)&&(!pending||checkFields.size<2||!checkFields.has(c.id)))
          .map(c=>row[c.id]?label(c):`${label(c)} · ${text(c,false)}`);
        const n=model.children.get(key)?.length;
        if(capacity)line.append(meter(row));
        if(counts&&(!capacity||capacity.child!==displayRule.child||displayRule.bars)){
          const n=counts.get(key);
          if(displayRule.bars&&Number.isInteger(n)){
            const bar=el('progress','lr-bar-chart');bar.max=largest;bar.value=n;bar.setAttribute('aria-label',title(row));line.append(bar);
          }
          by.append(el('span','lr-count',Number.isInteger(n)?`${label(query(displayRule.child))} · ${n}`:tr('数量暂不可用','Count unavailable')));
        }
        if(n)meta.push(tr(`${n} 条${groupName}`,`${n} related`));
        if(meta.some(Boolean))by.append(el('span','',meta.filter(Boolean).join(' · ')));
        if(by.childElementCount)line.append(by);
        }
        const arrow=el('span','lr-forward');arrow.setAttribute('aria-hidden','true');line.append(arrow);
        line.onclick=()=>go({detail:key},'article .lr-title');
        // The same bound command as in the detail. Open the existing editor
        // with this exact key, never write from a shortcut or the picker.
        const simpleStages=data.composableRules&&!table.parent&&!table.related.length;
        const eligible=(sparse||summary||simpleStages)&&!scoped&&!table.hierarchy&&table.links.filter(link=>{
          const operation=op(link.actionId);
          if(!operation||!canRun(data,operation)||!show(operation)||!rules.available(link,row)||rules.blocker(link,row))return false;
          const related=table.related.some(q=>q.create.some(c=>c.actionId===operation.id));
          const approve=approval&&row[approval.id]===false&&operation.id==='action.work.set0'+approval.id&&(summary?!limited(row):link.conditions?.some(c=>c.column===approval.id&&c.operator==='ne'&&c.value===true));
          // Prefer the one current transition only when it is identified by
          // a mandatory equality against a visible field of this exact row.
          const stage=simpleStages&&!link.emptyOnly&&!link.child&&!link.related&&link.conditions?.some(c=>
            c.operator==='eq'&&typeof c.value==='string'&&row[c.column]===c.value&&columns.some(f=>f.id===c.column&&f.type==='text'));
          const result=simpleStages&&tables.some(t=>t!==original&&t.create.some(c=>c.actionId===operation.id));
          const exact=simpleStages&&link.capability&&!link.child&&!link.related&&!link.emptyOnly;
          return exact||result||related||approve||stage||calendarRules.some(g=>g.actionId===operation.id);
        });
        // For two decisions on the same record, keep both visible. Each opens
        // the existing confirmation form with the record's stable key.
        const pair=release&&eligible?.length===2&&eligible.some(l=>l.actionId===release.operation)&&
          eligible.every(l=>l.capability&&op(l.actionId).inputs.length===1);
        if(eligible?.length===1||pair){
          const box=el('div','lr-object');box.append(line);
          const controls=pair?el('div','lr-decisions'):box;
          if(pair)box.append(controls);
          for(const shortcut of eligible){
            const enter=()=>go({detail:key,shortcut:true,task:shortcut.actionId,target:key,source:table.queryId,example:null},
              'form :is(input,textarea,select,button[type=submit])');
            const action=actionButton(shortcut.actionId,enter,'ghost small lr-shortcut',row,'shortcut');
            if(shortcut.capability){
              action.setAttribute('aria-description',tr('打开确认页','Open confirmation'));
              if(pair)action.append(el('span','lr-next','…'));
            }
            controls.append(action);
          }
          results.append(box);
        }else results.append(line);
      }
      if(model.pages>1){
        const nav=el('nav','lr-pages');
        const prev=button(tr('上一页','Previous'),'ghost small',()=>go({page:model.current-1},'input'));
        const next=button(tr('下一页','Next'),'ghost small',()=>go({page:model.current+1},'input'));
        prev.disabled=busy||model.current===0;next.disabled=busy||model.current===model.pages-1;
        nav.append(prev,el('span','lr-muted',`${model.current+1} / ${model.pages}`),next);results.append(nav);
      }
    }
    paint(shownTable===table?groups:linkedGroups(searchable(shownTable),state.search,state.page));
    search.addEventListener('input',()=>{state.search=search.value;state.page=0;save(data);paint(linkedGroups(searchable(shownTable),state.search,0));});
    return panel;
  }
  function feedbackContext(data){
    if(!data.linkedRecords || !state || identity(data)!==who)return null;
    const table=data.linkedRecords.tables.find(q=>q.queryId===state.table)??data.linkedRecords.tables[0];
    const task=data.commands.find(c=>c.id===state.task && canRun(data,c));
    const row=table.rows.find(row=>row[table.key]===state.detail);
    if(!task&&!row)return null;
    const query=data.queries.find(q=>q.id===table.queryId);
    const kind=task?'form':'record',id=task?.id??table.queryId;
    const label=[relationCaption(query.name,t),recordName(table,row,query,data.composableRules?tr:null),task&&relationCaption(task.name,t)].filter(Boolean).join(' · ').slice(0,500);
    const pageId=linkedPage(table,row?.[table.key],task?.id,task?state.source:null,task?state.target:null);
    return {objectKind:task?'action':'query',objectId:id,quote:label,presentation:{kind,pageId,elementId:elementId(kind,[table.queryId,row?.[table.key],id]),label}};
  }
  return {render,reset,invalidate,locate,feedbackContext};
}

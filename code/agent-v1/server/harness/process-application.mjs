import {canonicalHash} from '../requirements/identity-core.mjs';
import {describeWorkspaceApplication,workspaceSource} from './workspace-application.mjs';
import {desktopFlow} from './flow-application.mjs';
import {desktopActivity,activitySource} from './activity-application.mjs';
import {linkedBrowser,handoffStatus} from './linked-browser.mjs';
import {describeLinkedApplication} from './linked-application.mjs';
import {registerOperationInput} from '../requirements/space/register.mjs';
import {effectiveRegister} from '../requirements/space/register-business.mjs';
import {portableKind,editorSource} from './process-editors.mjs';
import {validSurface} from '../requirements/space/surface.mjs';
import {minutes,clock,cell,dateToday,coveredDuration,createAllocationView} from '../../ui/studio/allocation-view.js';
import {calendarDate,processDisplay} from '../requirements/space/hci/process-fields.mjs';
import {toCents} from '../../ui/shared/approval-request.js';
import {csvText,publicAddress,saveTextFile,bindPreviews,validSwatch,buildMarkdown,renderCard,coordinate,plotLocations,subtitleCue,srtText} from '../../ui/studio/prototype-effects.js';
import {formatMoney} from '../../ui/studio/collection-prototype.js';
import {rateValue} from '../../ui/shared/rate-column.js';
import {effectFormats} from '../engine2/presentation-effects.mjs';
// Projection of an adopted process into the existing V3 application package.
// The browser only renders authorized query results and submits command inputs.
// All decisions and state changes still go through the generated RDL service.
import {approvalBinding,groupByMonth,planRecordBoard} from '../requirements/space/hci/record-board.mjs';
import {directTextLimits} from '../requirements/text-limits.mjs';

export function describeProcessApplication({model,queryModule,operations,title,effects=[]}) {
  // The collection contract also covers personal lists with no export, chart or rate.
  const collection=model?.id?.startsWith('space.llm.collection.') && !model.presentation?.activity;
  if(!queryModule?.queries?.length || effects.some(e=>!e.templateSupported))return null;
  if(model?.id?.startsWith('space.llm.workspace.'))return describeWorkspaceApplication({model,queryModule,operations,title,effects});
  const activity=desktopActivity(model,queryModule);
  if(model?.presentation?.activity&&(!activity||effects.length))return null;
  const interactive=model?.id?.startsWith('space.llm.interaction.')&&portableKind(model.presentation?.surface?.kind);
  const surface=(interactive||model?.id?.startsWith('space.llm.allocation.'))?model.presentation?.surface:null;
  if(surface&&(!validSurface(surface,model,interactive?'interaction':'allocation')||effects.length))return null;
  const formats=effectFormats(effects);
  const form=surface?{queryId:interactive?'query.interaction.rows':'query.allocation.list',money:[],dates:[]}:collection||activity?{queryId:'query.collection.list',money:formats.filter(f=>f.kind==='money').map(f=>f.fieldId),
    ...(model.presentation?.collectionForm?.hideWhen?{hideWhen:model.presentation.collectionForm.hideWhen}:{}),
    scales:Object.fromEntries(formats.map(f=>[f.fieldId,f.scale])),
    decimal:formats.filter(f=>f.kind==='decimal').map(f=>f.fieldId),dates:[]}:model?.presentation?.recordForm;
  if(!collection && !activity && !surface && (!model?.id?.startsWith('space.llm.process.') || !form))return describeLinkedApplication({model,queryModule,operations,title,effects});
  const candidate={model,queryModule},plan=collection||activity||surface?null:planRecordBoard(candidate);
  if(!collection && !activity && !surface && (!plan || plan.query.id!==form.queryId))return null;
  const routes=new Map(operations.map(op=>[op.operationId,op]));
  if(![...model.actions,...queryModule.queries].every(op=>routes.has(op.id)))return null;
  if(queryModule.queries.some(q=>q.inputFields.length || !q.businessKey || q.projection?.op!=='record' || routes.get(q.id).method!=='GET'))return null;
  const queries=queryModule.queries.map(q=>({id:q.id,name:q.name,roles:q.allowedRoles,path:routes.get(q.id).path,
    columns:Object.keys(q.projection.fields),labels:model.presentation.queryLabels?.[q.id]??{},keys:q.businessKey.columns}));
  const main=queries.find(q=>q.id===form.queryId);
  if((collection||activity) && (!main || queries.length!==1 || main.keys.length!==1 || main.keys[0]!=='rowId'))return null;
  const commands=model.actions.map(a=>{
    const link=plan?.links.find(l=>l.actionId===a.id);
    const limits=directTextLimits(a),keys=link?.keyInputs??(link?[link.inputId]:[]);
    const fields=a.inputFields.map(f=>{
      // The process draft emitter names each input <operation>.<column>.
      const column=f.id.slice(f.id.indexOf('.')+1);
      const type=activity&&column==='date'?'date':form.decimal?.includes(column)?'decimal':processDisplay(form,f.id)??f.valueType.kind;
      if(collection && column==='rowId')return {id:f.id,name:f.name,column,type,bound:column};
      const rule=collection?model.presentation?.collectionForm?.rules?.[column]:null;
      const required=type==='bool'?false:type==='text'&&collection?Boolean(f.nonEmpty||limits[f.id]?.min||column==='status'):true;
      return {id:f.id,name:f.name,column,type,...limits[f.id],...(collection?{required,...rule}:{}),...(keys.includes(f.id)?{bound:main.keys[keys.indexOf(f.id)]}:{})};
    });
    const route=routes.get(a.id);
    return {id:a.id,name:a.name,roles:a.allowedRoles,method:route.method,path:route.path,fields,...(link?{when:link.when}:{})};
  });
  if(commands.some(c=>c.fields.some(f=>!['integer','text','date','money','decimal',...(interactive||collection||activity?['bool']:[])].includes(f.type))))return null;
  const zh=/\p{Script=Han}/u.test([title,...commands.map(c=>c.name)].join(''));
  const roles=model.roles.map(({id,name})=>({id,name}));
  if(activity)return {zh,title,roles,queries,commands,form,activity};
  if(interactive){
    if(!main||queries.some(q=>!q.id.startsWith('query.interaction.')||!q.columns.includes('id'))||commands.some(c=>!c.id.startsWith('action.interaction.')))return null;
    if(surface.kind==='pulse')return {zh,title,roles,queries,commands,form,surface,interactive:true,project:model.id,basis:canonicalHash({model,queryModule})};
    if(surface.kind==='flow'){
      const desk=desktopFlow(surface,queryModule,roles);
      return desk?{zh,title,roles,queries,commands,form,surface:desk,interactive:true}:null;
    }
    if(surface.kind==='register'){
      // Adjustable thresholds live outside the list projection. Do not ship a
      // readout that would fall back to old defaults after a successful edit.
      if(surface.signals?.some(s=>s.adjustable))return null;
      const available=part=>queries.some(q=>q.id==='query.interaction.'+part&&main.roles.every(r=>q.roles.includes(r)));
      if(surface.history&&!available('changes')||surface.log&&!available('events')||surface.comment?.length&&!available('notes'))return null;
    }
    return {zh,title,roles,queries,commands,form,surface:effectiveRegister(surface,model.sources??[]),interactive:true};
  }
  if(surface){
    const expected=['reserve',...(surface.release?['release']:[]),...(surface.swap?['swap','move']:[]),...(surface.locking?['lock','unlock']:[])];
    if(!main||queries.length!==1||main.keys.length!==1||main.keys[0]!=='id'||commands.length!==expected.length||
      !expected.every(id=>commands.some(c=>c.id==='action.allocation.'+id))||surface.locking&&!main.columns.includes('locked'))return null;
    const reserve=commands.find(c=>c.id==='action.allocation.reserve');
    if(!reserve || !main.columns.includes('cancelled') || !reserve.fields.every(f=>main.columns.includes(f.column)))return null;
    return {zh,title,roles,queries,commands,form,surface};
  }
  if(collection){
    main.columns=main.columns.filter(id=>id!=='rowId');
    // The public client needs the rendering parameters only, never raw source quotes.
    main.effects=effects.map(({id,kind,fieldIds,rate})=>({id,kind,fieldIds,...(rate?{rate}:{})}));
    return {zh,title,roles,queries,commands,form,collection:true,status:main.columns.includes('status')?'status':null};
  }
  const create=commands.find(c=>c.id===plan.create.actionId);
  // A foreign selection is offered only for an entire declared key, never for
  // one component of an organization-scoped order line.
  const parent=queries.filter(q=>q!==main && q.keys.every(id=>create.fields.some(f=>f.column===id)))
    .sort((a,b)=>b.keys.length-a.keys.length)[0];
  if(parent)create.parent=parent.id;
  if(!plan.create.keyInputs && plan.idColumn==='requestId')create.number=plan.create.inputId;
  if(plan.create.repeatable){
    const effect=model.actions.find(a=>a.id===create.id).effects.find(e=>e.fieldId===plan.query.source.id);
    const initial=effect?.value?.else?.right?.items?.[0]?.fields?.[plan.statusColumn];
    if(initial?.op==='literal')create.firstStatus=initial.value;
  }
  const approval=approvalBinding({...model,id:'space.llm.process'},candidate,plan)?.rule;
  return {zh,title,roles,commands,queries,form,status:plan.statusColumn,approval};
}

// These pure functions are also emitted into the standalone package. Keep all
// dependencies explicit, so no Studio service or trial store is needed at run time.
export function validateProcessInput(declarations,operationId,rawInput){
  const op=declarations.find(entry=>entry.id===operationId);
  const invalid=message=>({ok:false,code:'INVALID_INPUT',message});
  if(!op || !rawInput || typeof rawInput!=='object' || Array.isArray(rawInput))return invalid('Invalid input');
  if(Object.keys(rawInput).some(key=>!op.fields.some(field=>field.id===key)))return invalid('Unknown field');
  for(const f of op.fields){
    const v=rawInput[f.id];
    if(f.type==='list'){
      if(!Array.isArray(v)||v.length>256||!v.every(line=>line&&typeof line==='object'&&Object.keys(line).length===2&&
         typeof line.name==='string'&&Number.isSafeInteger(line.amount)))return invalid(f.name);
    }else if(f.type==='bool'){
      if(typeof v!=='boolean')return invalid(f.name);
    }else if(f.type==='integer'||f.type==='money'||f.type==='decimal'){
      if(!Number.isSafeInteger(v))return invalid(f.name);
    }else{
      if(typeof v!=='string')return invalid(f.name);
      const length=Array.from(v.trim()).length;
      if(length<(f.min??0)||length>(f.max??Infinity))return invalid(f.name);
      if(f.type==='date'&&(!calendarDate(v)||v.startsWith('0000')))return invalid(f.name);
    }
  }
  if(op.effects?.length){
    const row=Object.fromEntries(op.fields.map(f=>[f.column,rawInput[f.id]]));
    for(const e of op.effects){
      if(!e.fieldIds.every(id=>Object.hasOwn(row,id)))continue;
      if(e.kind==='preview.color' && !validSwatch(row[e.fieldIds[0]]))return invalid('Invalid color');
      if(e.kind==='plot.location' && e.fieldIds.some((k,i)=>coordinate(row[k],i)===null))return invalid('Invalid coordinates');
      if(e.kind==='download.srt')try{subtitleCue(row,e.fieldIds);}catch(err){return invalid(err.message);}
    }
  }
  return {ok:true,value:rawInput};
}

const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export function processApplicationFiles(view){
  const t=(zh,en)=>view.zh?zh:en;
  const title=escape(view.title);
  const effects=view.queries.flatMap(q=>q.effects??[]),uses=kind=>effects.some(e=>e.kind===kind);
  const fieldsToCheck=effects.filter(e=>['preview.color','plot.location','download.srt'].includes(e.kind));
  const extras=view.activity?activitySource():view.interactive?editorSource(view.surface.kind):view.surface?[minutes,clock,cell,dateToday,coveredDuration,createAllocationView]:[];
  if(uses('preview.color')||uses('preview.markdown'))extras.push(bindPreviews);
  if(uses('preview.color'))extras.push(validSwatch);
  if(uses('preview.markdown'))extras.push(buildMarkdown);
  if(uses('plot.location'))extras.push(coordinate,plotLocations);
  if(uses('reveal.card'))extras.push(renderCard);
  if(uses('download.srt'))extras.push(subtitleCue,srtText);
  const register=view.surface?.kind==='register';
  const prepare=register?`if(id.startsWith('action.interaction.')&&input&&typeof input==='object'&&!Array.isArray(input))input=registerOperationInput(id.split('.').at(-1),input,${!!view.surface.history});`:'';
  const declarations=[...view.commands.map(({id,fields})=>({id,fields,...(fieldsToCheck.length?{effects:fieldsToCheck}:{})})),...view.queries.map(({id,inputs})=>({id,fields:inputs??[]}))];
  return {
    'lib/validation.mjs':`const declarations=${JSON.stringify(declarations)};\n${calendarDate}\n${fieldsToCheck.length?[validSwatch,coordinate,subtitleCue].join('\n'):''}\n${validateProcessInput}\n${register?registerOperationInput:''}\nexport function validateOperationInput(id,input){${prepare}return validateProcessInput(declarations,id,input);}\n`,
    'public/index.html':`<!doctype html>
<html lang="${t('zh-CN','en')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><link rel="stylesheet" href="./styles.css"><script type="module" src="./app.js"></script></head>
<body><header class="app-header"><h1>${title}</h1><div class="who"><span id="role"></span><button class="secondary" id="refresh" hidden>${t('刷新数据','Refresh data')}</button> <button class="secondary" id="exit" hidden>${t('退出','Sign out')}</button></div></header>
<main><section class="panel sign" id="sign"><h2>${t('登录工作台','Sign in')}</h2>
<form id="login"><label>${t('账号','Username')}<input name="username" autocomplete="username" required autofocus></label>
<label>${t('密码','Password')}<input name="password" type="password" autocomplete="current-password" required></label><button>${t('登录','Sign in')}</button></form></section>
<p class="state" role="status" id="notice" hidden></p><div id="desk" hidden><div id="forms"></div><div id="lists"></div></div>
<dialog id="action"><h2></h2><p></p><div></div></dialog></main></body></html>\n`,
    'public/app.js':view.workspace?`import {request,loadSession,login,logout} from './auth.js';\nconst view=${JSON.stringify(view,null,2)};\n${workspaceSource()}\n`:view.linked?`import {request,loadSession,login,logout} from './auth.js';\nconst view=${JSON.stringify(view,null,2)};\n${handoffStatus}\n${linkedBrowser}\nlinkedBrowser(view);\n`:`import {request,loadSession,login,logout} from './auth.js';\nconst view=${JSON.stringify(view,null,2)};\n${groupByMonth}\n${toCents}\n${view.collection?[csvText,publicAddress,saveTextFile,formatMoney,rateValue,...extras].join('\n'):extras.join('\n')}\n${processBrowser}\nprocessBrowser(view);\n`,
  };
}

export const processStyles=`
:root{--paper:#f2f5f8;--surface:#fff;--ink:#142840;--muted:#50637b;--line:#dae2eb;--accent:#1457b8;--accent-strong:#0b418e;font-family:system-ui,'Microsoft YaHei',sans-serif}
main{width:min(1376px,calc(100% - 88px));padding-top:26px}header.app-header h1{font:700 21px/1.5 system-ui}header.app-header .who{display:flex;gap:18px;align-items:center}
section.panel{border-radius:12px;padding:22px 24px}.panel.sign{width:400px;margin:10vh auto}.sign form,dialog form{display:grid;gap:16px}
form.inline{grid-template-columns:repeat(auto-fit,minmax(145px,1fr))}label,th{font-size:14px}input,select,textarea{font-size:15px}input:focus,select:focus,button:focus-visible{outline:3px solid #a4c5fc;outline-offset:2px}
button{font-size:14px}button.secondary{padding:7px 14px}button.secondary:hover{background:#edf4ff}.state{background:#e3f2ec;color:#105943}.hint{font-size:14px;color:var(--muted)}
.grid{overflow-x:auto}th{white-space:nowrap;background:var(--paper);text-transform:none;letter-spacing:0}td{vertical-align:middle;max-width:320px;overflow-wrap:anywhere}td.actions{white-space:nowrap;text-align:right}td.actions button+button{margin-left:8px}tbody tr:hover{background:#f7fbff}.badge{color:#174780;background:#eef5ff;border:0;font-size:13px;white-space:nowrap;padding:4px 10px}
.filters{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:4px 0 14px}.filters input[type=search]{width:285px}.filters select{width:auto}.filters label{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;font-weight:500}.filters input[type=checkbox]{margin:0;width:16px;height:16px;accent-color:var(--accent)}.filters output{margin-left:auto;color:var(--muted);font-size:14px}
.cp-wide{grid-column:1/-1;min-width:0}.cp-write{display:grid;grid-template-columns:1fr 1fr;gap:16px;min-width:0}.cp-write textarea,.cp-render{min-height:145px;min-width:0;overflow-wrap:anywhere}.cp-render{padding:10px 14px;border:1px solid var(--line);border-radius:8px;background:var(--paper);font-weight:400;color:var(--ink)}.cp-render>:first-child,.note>:first-child{margin-top:0}.cp-render>:last-child,.note>:last-child{margin-bottom:0}.cp-swatch:not([hidden]){height:24px;border-radius:6px;display:block;border:1px solid var(--line)}.cp-dot{display:inline-block;vertical-align:middle;margin-right:8px;border-radius:6px;width:26px;height:26px;border:1px solid var(--line)}.cp-flip{min-width:160px;max-width:100%;display:grid;gap:8px;text-align:left;overflow-wrap:anywhere}.cp-flip small{font-weight:400}.cp-chart{position:relative;height:230px;margin:12px 0 20px;border:1px solid var(--line);border-radius:10px;background:repeating-linear-gradient(0deg,transparent 0 31px,#dee9ee 31px 32px),repeating-linear-gradient(90deg,#f4f9fa 0 31px,#dee9ee 31px 32px)}.cp-chart span{font-size:12px;color:var(--muted);margin-left:10px}.cp-pin{position:absolute;transform:translate(-50%,-50%);max-width:22%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-radius:20px}.grid tr:focus{outline:2px solid var(--accent);outline-offset:-3px}dialog:has(.cp-write){width:75vw;max-width:1000px}
#notice{position:sticky;top:8px;z-index:1}dialog{border:0;border-radius:16px;min-width:420px;max-width:600px;padding:28px;color:var(--ink)}dialog::backdrop{background:#122a4655}dialog h2{margin:0;font-size:20px}
`;

function processBrowser(view){
  const $=id=>document.getElementById(id),t=(zh,en)=>view.zh?zh:en;
  const {queries,commands,form,status,approval}=view;
  const main=queries.find(q=>q.id===form.queryId);
  const effect=kind=>main.effects?.find(e=>e.kind===kind);
  const color=effect('preview.color'),note=effect('preview.markdown'),card=effect('reveal.card'),plot=effect('plot.location'),subtitle=effect('download.srt');
  const get=(tag,text,style)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(style)e.className=style;return e;};
  const money=v=>'¥'+Math.trunc(v/100).toLocaleString('en-US')+'.'+String(v%100).padStart(2,'0');
  const format=(id,value)=>view.collection&&typeof value==='boolean'?(value?t('是','Yes'):t('否','No')):view.collection && Object.hasOwn(form.scales,id) ? formatMoney(value,form.scales[id]) :
    form.money.includes(id)&&Number.isSafeInteger(value)?money(value):String(value??'');
  const dialog=$('action'),desk=$('desk');
  let principal=null,records=new Map(),generation=0;
  // Drafts and filters are held only for this signed-in view. Rebind a selected
  // parent by the complete business key even if its row position changed.
  const filters=new Map();
  function snapshot(forms){
    const drafts=new Map();
    for(const form of forms.querySelectorAll('form')){
      const selected=form.querySelector('select')?.selectedOptions[0];
      drafts.set(form.dataset.operation,{values:new FormData(form),key:selected?.dataset.key});
    }
    return drafts;
  }
  const allowed=op=>!op.roles.length||op.roles.some(r=>principal?.roles.includes(r));
  const retry=t('连接中断。请先刷新核对记录，再决定是否重试。','Connection interrupted. Refresh and check the records before retrying.');
  function notice(text,error=false){
    const target=dialog.open?dialog.querySelector('p'):$('notice');
    target.className=error?'state error':'state';target.hidden=!text;target.textContent=text??'';
    if(text&&error)target.scrollIntoView({block:'nearest'});
  }
  function button(text,click,style='secondary'){
    const b=get('button',text,style);b.type='button';b.onclick=click;return b;
  }
  function renderTable(labels,rows,values,actions){
    if(!rows.length)return get('p',t('暂无记录','No records yet'),'hint');
    const wrap=get('div',null,'grid'),table=get('table'),head=table.createTHead().insertRow(),body=table.createTBody();
    for(const text of labels)head.append(get('th',text));
    if(actions)head.append(get('th',t('操作','Actions')));
    for(const row of rows){
      const tr=body.insertRow();
      for(const value of values(row))tr.insertCell().append(value);
      if(actions){const cell=tr.insertCell();cell.className='actions';actions(row,cell);}
    }
    wrap.append(table);return wrap;
  }
  function editor(op,row,draft){
    const node=get('form',null,row?'':'inline'),bound={},parent=queries.find(q=>q.id===op.parent);
    node.dataset.operation=op.id;const controls=new Map();
    let select;
    if(parent&&records.has(parent.id)){
      const label=get('label',parent.name);select=get('select');select.required=true;
      select.append(new Option(t('请选择','Choose a record'),''));
      records.get(parent.id).forEach((item,i)=>{
        const option=new Option(parent.columns.map(k=>item[k]).join(' · '),String(i));
        option.dataset.key=JSON.stringify(parent.keys.map(k=>item[k]));
        option.selected=option.dataset.key===draft?.key;
        select.append(option);
      });
      label.append(select);node.append(label);
    }
    for(const f of op.fields){
      if(f.bound){bound[f.id]=row[f.bound];continue;}
      if(select&&parent.keys.includes(f.column))continue;
      const label=get('label',f.name+(f.type==='money'&&!/[（(](元|CNY)[）)]$/iu.test(f.name)?t('（元）',' (CNY)'):''));
      const input=get(note?.fieldIds[0]===f.column||subtitle?.fieldIds[2]===f.column?'textarea':'input');
      controls.set(f.column,{input});
      if(subtitle?.fieldIds.slice(0,2).includes(f.column))input.placeholder='00:00:00,000';
      input.name=f.id;input.required=f.required!==false;
      if(f.type==='bool')input.type='checkbox';
      if(f.required===false&&f.type!=='bool')label.append(t('（选填）',' (optional)'));
      if(f.initial!==undefined&&!row)input.defaultValue=String(f.initial);
      if(f.atMost)label.append(' ≤ '+main.labels[f.atMost]);
      if(f.type==='date')input.type='date';
      if(f.type==='integer')input.inputMode='numeric';
      if(f.type==='money'||f.type==='decimal'){input.inputMode='decimal';input.placeholder='0.'+'0'.repeat(form.scales?.[f.column]??2);}
      if(view.collection && row && Object.hasOwn(row,f.column)&&f.type!=='bool')input.value=format(f.column,row[f.column]);
      if(f.id===op.number)input.value='R-'+crypto.randomUUID().slice(0,8).toUpperCase();
      if(draft?.values.has(f.id)&&(f.id!==op.number||draft.values.get(f.id)))input.value=draft.values.get(f.id);
      if(f.type==='bool'){input.value='on';input.checked=draft?draft.values.has(f.id):!!row?.[f.column];}
      if(f.type==='text'&&f.max)input.placeholder=t('最多 '+f.max+' 字','Up to '+f.max+' characters');
      label.append(input);node.append(label);
    }
    if(color || note)bindPreviews(main.effects,controls,t);
    const submit=get('button',op.name);submit.type='submit';node.append(submit);
    if(row)node.append(button(t('取消','Cancel'),()=>dialog.close()));
    node.onsubmit=async event=>{
      event.preventDefault();if(submit.disabled)return;
      const data=new FormData(node),body={...bound};
      for(const f of op.fields){
        if(f.bound)continue;
        if(select&&parent.keys.includes(f.column)){body[f.id]=records.get(parent.id)[Number(select.value)][f.column];continue;}
        if(f.type==='bool'){body[f.id]=data.has(f.id);continue;}
        const s=String(data.get(f.id)??'').trim();
        let value=s;
        if(view.collection && ['money','decimal'].includes(f.type)){
          const scale=form.scales[f.column];
          const parts=/^(-?\d+)(?:\.(\d+))?$/u.exec(s);
          const fraction=parts?.[2]??'';
          const units=parts && fraction.length<=scale?Number(parts[1]+fraction.padEnd(scale,'0')):NaN;
          value=Number.isSafeInteger(units)?units:null;
        }else if(f.type==='money')value=Number.isSafeInteger(toCents(s))?toCents(s):null;
        if(f.type==='integer')value=(view.collection?/^[+-]?\d+$/:/^\d+$/).test(s)&&Number.isSafeInteger(Number(s))?Number(s):null;
        if(main.effects?.some(e=>e.kind==='navigate.url'&&e.fieldIds[1]===f.column)&&!publicAddress(s)){
          notice(t('请输入完整的 HTTP 或 HTTPS 地址','Enter a complete HTTP or HTTPS URL'),true);node.elements.namedItem(f.id).focus();return;
        }
        if(!s&&f.required!==false || value===null || (f.type==='text'&&f.max&&Array.from(s).length>f.max)){
          const scale=form.scales?.[f.column];
          const hint=scale?t(`请输入最多 ${scale} 位小数的数值`,`Enter a number with at most ${scale} decimal places`):
            f.type==='money'?t('请输入最多两位小数的金额','Enter an amount with up to two decimals'):t('请核对','Check');
          notice(hint+' · '+f.name,true);node.elements.namedItem(f.id).focus();return;
        }
        body[f.id]=value;
      }
      const invalid=(key,message)=>{notice(message,true);controls.get(key)?.input.focus();};
      if(view.collection)for(const f of op.fields){
        if(f.type!=='integer'||f.bound)continue;
        const number=body[f.id],bound=f.atMost&&op.fields.find(other=>other.column===f.atMost);
        if(number<f.min)return invalid(f.column,t(`${f.name}不能小于 ${f.min}`,`${f.name} must be at least ${f.min}`));
        if(number>f.max)return invalid(f.column,t(`${f.name}不能超过 ${f.max}`,`${f.name} cannot exceed ${f.max}`));
        if(bound&&number>body[bound.id])return invalid(f.column,t(`${f.name}不能超过${bound.name}（${body[bound.id]}）`,`${f.name} cannot exceed ${bound.name} (${body[bound.id]})`));
      }
      const value=key=>controls.get(key)?.input.value.trim();
      if(color && controls.has(color.fieldIds[0]) && !validSwatch(value(color.fieldIds[0])))return invalid(color.fieldIds[0],t('请输入十六进制色号，如 #2255CC','Enter a hex code such as #2255CC'));
      if(plot)for(const [axis,key] of plot.fieldIds.entries())if(controls.has(key)&&coordinate(value(key),axis)===null)return invalid(key,t('请检查坐标范围','Check coordinate range'));
      if(subtitle && subtitle.fieldIds.every(k=>controls.has(k))){
        try{subtitleCue(Object.fromEntries(subtitle.fieldIds.map(k=>[k,value(k)])),subtitle.fieldIds,view.zh);}
        catch(e){return invalid(e.fieldId,e.message);}
      }
      submit.disabled=true;desk.inert=true;$('refresh').disabled=true;
      const start=generation;
      try{
        const result=await request(op.path,{method:op.method,body});
        if(start!==generation)return;
        if(!result.ok){notice(result.status===401?t('登录已过期，请重新登录','Sign in again'):result.data?.error?.message||retry,true);return;}
        if(dialog.open)dialog.close();
        node.reset();
        const message=op.firstStatus
          ? t('原始收货回执','Original receipt')+' · '+[...op.fields.map(f=>body[f.id]),op.firstStatus].join(' / ')
          : op.name+t('成功',' saved');
        notice(message);
        await refresh();
      }catch{notice(retry,true);}finally{submit.disabled=false;desk.inert=false;$('refresh').disabled=false;}
    };
    return node;
  }
  function openAction(op,row){
    dialog.querySelector('h2').textContent=op.name;
    dialog.querySelector('p').textContent=main.keys.map(k=>row[k]).join(' · ')+(status?' / '+row[status]:'');
    dialog.querySelector('p').className='hint';
    dialog.querySelector('div').replaceChildren(editor(op,row));dialog.showModal();
  }
  function panel(name){const block=get('section',null,'panel');block.append(get('h2',name));return block;}
  function recordList(q,block,rows,actions,moves){
    const saved=filters.get(q.id)??{text:'',status:'',pending:false};filters.set(q.id,saved);
    const tools=get('div',null,'filters'),search=get('input'),result=get('div'),count=get('output');
    search.type='search';search.placeholder=t('搜索单号或内容','Search by ID or content');
    search.setAttribute('aria-label',q.name+' · '+search.placeholder);search.value=saved.text;
    tools.append(search);search.oninput=()=>{saved.text=search.value;render();};
    const states=get('select'),pending=get('input');
    if(q===main&&status){
      states.setAttribute('aria-label',t('按状态筛选','Filter by status'));
      states.append(new Option(t('全部状态','All statuses'),''));
      for(const value of new Set(rows.map(row=>row[status])))states.append(new Option(value,value));
      states.value=saved.status;if(states.selectedIndex<0)states.selectedIndex=0;saved.status=states.value;
      states.onchange=()=>{saved.status=states.value;render();};tools.append(states);
    }
    if(actions&&!view.collection){
      const label=get('label');pending.type='checkbox';pending.dataset.pending='';pending.checked=saved.pending;
      pending.onchange=()=>{saved.pending=pending.checked;render();};
      label.append(pending,t('仅待我办理','Ready for my role'));tools.append(label);
    }
    const include=get('input'),hide=q===main&&view.collection&&form.hideWhen;
    if(hide){
      const label=get('label');include.type='checkbox';include.checked=!!saved.showAll;
      include.onchange=()=>{saved.showAll=include.checked;render();};
      label.append(include,t(`显示已${q.labels[hide]}`,`Include ${q.labels[hide]}`));tools.append(label);
    }
    const clear=button(t('清除筛选','Clear filters'),()=>{
      search.value=saved.text='';states.value=saved.status='';pending.checked=saved.pending=false;if(hide)include.checked=saved.showAll=true;render();search.focus();
    });
    const downloads=q.effects?.filter(e=>e.kind==='download.csv')??[];
    const rates=q.effects?.filter(e=>e.kind==='derive.rate')??[];
    const extra=rates.filter(e=>e.rate.exported);
    for(const effect of downloads){
      const columns=effect.fieldIds.map(id=>({id,label:q.labels[id]??id}));
      for(const {id,rate} of extra)columns.push({id,label:rate.label,derived:true});
      const title=t('导出 CSV','Export CSV')+(downloads.length>1?' · '+columns.map(c=>c.label).join(', '):'');
      const download=button(title,async()=>{
        const current=generation;download.disabled=true;
        try{
          const response=await request(q.path);
          if(current!==generation)return;
          if(!response.ok||!Array.isArray(response.data?.rows))throw Error('Query unavailable');
          const selected=matching(response.data.rows).map(row=>{
            const values={...row};
            for(const {id,rate} of extra)values[id]=rateValue(rate,row[rate.fieldId]);
            return values;
          });
          if(selected.some(row=>extra.some(e=>row[e.id]===null))){
            notice(t('有价格不足整分，请明确舍入规则后再导出。','Decide how to round fractional cents before exporting.'),true);return;
          }
          if(selected.some(row=>columns.some(c=>!Object.hasOwn(row,c.id))))throw Error('Missing column');
          saveTextFile(view.title+'.csv',csvText(columns,selected,(c,v)=>c.derived?formatMoney(v):format(c.id,v)),'text/csv');
          notice(t('已请求下载','Download requested')+' · '+selected.length);
        }catch{notice(t('无法导出，请刷新并核对访问权限。','Cannot export. Refresh and check access.'),true);}
        finally{download.disabled=false;}
      });
      download.dataset.effect=effect.kind;tools.append(download);
    }
    function cell(row,id){
      if(view.collection&&row[id]===null)return get('span',t('待补','Not set'),'hint');
      const bound=view.collection&&commands.find(op=>op.id==='action.collection.add')?.fields.find(f=>f.column===id)?.atMost;
      if(bound&&row[bound]>0){
        const meter=get('progress');meter.max=row[bound];meter.value=row[id];meter.style.width='100%';meter.style.height='6px';
        meter.setAttribute('aria-label',q.labels[id]);const group=get('div',format(id,row[id]));group.append(get('br'),meter);return group;
      }
      if(id===color?.fieldIds[0]){
        const label=get('span',row[id]);
        if(validSwatch(row[id])){const chip=get('i',null,'cp-dot');chip.style.backgroundColor=row[id];label.prepend(chip);}
        return label;
      }
      if(id===note?.fieldIds[0]){const preview=get('div',null,'note');buildMarkdown(preview,row[id]);return preview;}
      if(id===card?.fieldIds[0]){const face=get('div');renderCard(face,row,card,t);return face;}
      const links=q.effects?.filter(e=>e.kind==='navigate.url'&&e.fieldIds[0]===id)??[];
      if(!links.length)return id===status?get('span',row[id],'badge'):format(id,row[id]);
      const group=get('span');
      for(const {fieldIds:[label,target]} of links){
        const href=publicAddress(row[target]);
        if(!href){group.append(get('span',format(label,row[label])+t('（网址无效）',' (invalid URL)')));continue;}
        const a=get('a',format(label,row[label])+(links.length>1?' · '+(q.labels[target]??target):''));
        a.href=href;a.rel='noopener noreferrer';group.append(a);
      }
      return group;
    }
    if(subtitle){
      const download=button(t('导出 SRT','Export SRT'),async()=>{
        const current=generation;download.disabled=true;
        try{
          const response=await request(q.path);
          if(current!==generation)return;
          if(!response.ok||!Array.isArray(response.data?.rows))throw Error(retry);
          const chosen=matching(response.data.rows);
          if(!chosen.length)throw Error(t('请先添加或选出字幕','Add or select captions first'));
          saveTextFile(view.title+'.srt',srtText(chosen,subtitle.fieldIds,view.zh),'application/x-subrip');
          notice(t('已请求下载','Download requested')+' · '+chosen.length);
        }catch(e){notice(e.message,true);}finally{download.disabled=false;}
      });
      download.dataset.effect=subtitle.kind;tools.append(download);
    }
    const columns=q.columns.filter(k=>k!==card?.fieldIds[1]);
    const chart=plot?get('div',null,'cp-chart'):null;
    tools.append(clear,count);block.append(tools);if(chart)block.append(chart);block.append(result);
    function matching(records){
      const text=saved.text.trim().toLocaleLowerCase().replaceAll(',','');
      return records.filter(row=>(!hide||saved.showAll||!row[hide])&&(!saved.status||row[status]===saved.status)&&(!saved.pending||moves.some(op=>op.when===row[status]))&&
        (!text||q.columns.some(id=>format(id,row[id]).toLocaleLowerCase().replaceAll(',','').includes(text))));
    }
    function render(){
      const shown=matching(rows);
      clear.hidden=!saved.text&&!saved.status&&!saved.pending&&(!hide||saved.showAll||!rows.some(row=>row[hide]));
      count.textContent=shown.length+' / '+rows.length;
      result.replaceChildren(!shown.length&&rows.length ? get('p',t('未找到符合条件的记录，请清除筛选再试。','No matches. Try clearing the filters.'),'hint') :
        renderTable([...columns.map(k=>q.labels[k]??k),...rates.map(e=>e.rate.label)],shown,row=>[
          ...columns.map(k=>cell(row,k)),...rates.map(({rate})=>{
            const value=rateValue(rate,row[rate.fieldId]);
            return value===null?t('不足整分，待确定','Fractional cents pending'):formatMoney(value);
          })],actions));
      if(chart){
        const name=columns.find(k=>!plot.fieldIds.includes(k)&&k!==status);
        plotLocations(chart,shown,plot.fieldIds,name,t,id=>{
          const entry=result.querySelectorAll('tbody tr')[shown.findIndex(r=>r.rowId===id)];
          if(entry){entry.tabIndex=-1;entry.focus();}
        });
      }
    }
    render();
  }
  let allocation=null,submitting=false,interactive=null,selectedRole=null,awaitingRead=false;
  function projected(){
    const surface={plan:view.surface};
    for(const q of queries)if(records.has(q.id)&&(!q.roles.length||q.roles.includes(selectedRole)))surface[q.id.slice('query.interaction.'.length)]=records.get(q.id);
    const data={title:view.title,surface,roleId:selectedRole,actorId:principal.actorId};
    if(view.surface.kind==='pulse')Object.assign(data,{
      generation,mode:'role',working:{hash:view.basis},
      queries:queries.filter(q=>records.has(q.id)&&allowed(q)).map(q=>({id:q.id,allowedRoles:q.roles,columns:q.columns.map(id=>({id}))})),
      commands:(awaitingRead?[]:commands.filter(allowed)).map(c=>({id:c.id,allowedRoles:c.roles,inputs:c.fields}))
    });
    return data;
  }
  function showInteraction(error=''){
    const host=$('lists'),roles=view.roles.filter(r=>principal?.roles.includes(r.id));
    if(!roles.some(r=>r.id===selectedRole))selectedRole=roles[0]?.id;
    if(!selectedRole||!projected().surface.rows){host.replaceChildren();return;}
    const nodes=[];
    if(roles.length>1){
      const label=get('label',t('当前岗位','Working as')),role=get('select');
      for(const r of roles)role.add(new Option(r.name,r.id));role.value=selectedRole;
      role.onchange=()=>{interactive?.dispose?.();selectedRole=role.value;interactive=null;showInteraction();};label.append(role);nodes.push(label);
    }
    const data=projected();
    if(view.surface.kind==='flow'){
      data.desktop=true;data.roles=view.roles;data.commands=commands.map(op=>({id:op.id,inputs:op.fields}));
      const panel=desktopContacts({get,t,redraw:()=>showInteraction(),view,me:principal.actorId,role:selectedRole,surface:data.surface});
      if(panel)nodes.push(panel);
    }
    interactive??=createBusinessEditor({tr:t,el:(tag,style,text)=>get(tag,text,style),button:(label,style,click)=>button(label,click,'btn '+style),
      project:view.project,basis:view.basis,isCurrent:s=>s.generation===generation&&s.actorId===principal?.actorId&&s.roleId===selectedRole,
      storageKey:'business/'+view.title+'/'+principal.actorId+'/'+selectedRole,redraw:()=>showInteraction(),
      async submit({actionId,input},accepted){
        const op=commands.find(c=>c.id===actionId);
        if(!op||!allowed(op)||submitting||!input)return;
        const current=generation;submitting=true;desk.inert=true;$('refresh').disabled=true;notice('');
        try{
          const result=await request(op.path,{method:op.method,body:input});
          if(current!==generation)return;
          if(!result.ok){
            if(result.status===401){await session(null);notice(t('登录已过期，请重新登录。','Sign in again.'),true);return;}
            if(view.surface.kind==='handoff'&&(result.data?.error?.code??result.data?.code)==='GUARD_DENIED'){showInteraction(interactive.declined(data,input));return;}
            if(view.surface.kind==='flow'&&view.surface.address==='person'&&['action.interaction.create','action.interaction.openGroup'].includes(op.id)){
              showInteraction(t('未能送达。请核对联系码、收件人的岗位和内容，草稿已保留。','Not delivered. Check the contact code, recipient role and message. Your draft was kept.'));return;
            }
            showInteraction(t('未能保存，请刷新并检查当前状态或输入。已保留草稿。','Check current data and inputs. Your draft was kept.'));return;
          }
          await refresh(accepted);
        }catch{if(principal)notice(retry,true);}
        finally{submitting=false;desk.inert=false;$('refresh').disabled=false;}
      }});
    const panel=interactive.render(data,false,error);panel.classList.add('business-surface');panel.dataset.query=main.id;host.replaceChildren(...nodes,panel);
  }
  function showSurface(error=''){
    const lists=$('lists');
    if(!principal||!records.has(main.id)||!commands.every(allowed)){lists.replaceChildren();return;}
    allocation??=createAllocationView({tr:t,el:(tag,style,text)=>get(tag,text,style),
      button:(label,style,click)=>button(label,click,'btn '+style),redraw:showSurface,
      async submit(name,body,accepted){
        const op=commands.find(c=>c.id==='action.allocation.'+name);
        if(!op||!allowed(op)||submitting)return;
        const current=generation;submitting=true;desk.inert=true;$('refresh').disabled=true;notice('');
        try{
          const result=await request(op.path,{method:op.method,body});
          if(current!==generation)return;
          if(!result.ok){
            const message=result.status===401?t('登录已过期，请重新登录','Sign in again'):
              t('无法登记，请刷新核对占用情况。已保留输入。','Unavailable. Refresh to check current bookings. Your input is preserved.');
            showSurface(message);return;
          }
          accepted();await refresh();
        }catch{if(principal)notice(retry,true);}
        finally{submitting=false;desk.inert=false;$('refresh').disabled=false;}
      }});
    const block=allocation.render({title:view.title,surface:{plan:view.surface,rows:records.get(main.id)}},false,error);
    block.dataset.query=main.id;lists.replaceChildren(block);
  }
  let activityEditor=null;
  function showActivity(data,error=''){
    const activity=activityView(view.activity,data.rows,data.settings);
    activityEditor??=createActivityView({el:(tag,style,text)=>get(tag,text,style),tr:t,locale:view.zh?'zh-CN':'en',standalone:true,
      formKey:'ledger/'+principal.actorId,redraw:()=>refresh().catch(()=>notice(retry,true)),
      async readCurrent(){
        const result=await request(main.path);
        if(!result.ok||!result.data?.settings)throw Error('Unavailable');
        return activityView(view.activity,result.data.rows,result.data.settings);
      },
      async submit(action,input,accepted){
        const op=commands.find(c=>c.id===action);
        if(!op||!allowed(op)||submitting)return;
        const current=generation;submitting=true;desk.inert=true;$('refresh').disabled=true;notice('');
        try{
          const result=await request(op.path,{method:op.method,body:activityInput(view.activity,action,input)});
          if(current!==generation)return;
          if(!result.ok){
            if(result.status===401){await session(null);notice(t('请重新登录。','Sign in again.'),true);return;}
            notice(t('未能保存，请检查输入或刷新后重试。','Not saved. Check your input or refresh.'),true);return;
          }
          accepted();await refresh();
        }catch{if(principal)notice(retry,true);}
        finally{submitting=false;desk.inert=false;$('refresh').disabled=false;}
      }});
    const block=activityEditor.render({activity,busy:false,error});block.dataset.query=main.id;$('lists').replaceChildren(block);
  }
  async function refresh(accepted){
    interactive?.stop?.();
    const current=++generation;
    // Rebind a local player even when a refresh fails. If a save was already
    // accepted, do not offer a second submission until we read it back.
    const results=await Promise.all(queries.filter(allowed).map(async q=>{
      try{return [q,await request(q.path)];}catch{return [q,{ok:false,status:0}];}
    }));
    if(current!==generation)return;
    if(results.some(([,r])=>r.status===401)){
      await session(null);notice(t('登录已过期，请重新登录。','Sign in again.'),true);return;
    }
    if(results.some(([,r])=>!r.ok||!Array.isArray(r.data?.rows))){
      if(view.surface?.kind==='pulse'&&interactive){
        if(typeof accepted==='function'){accepted(projected());awaitingRead=true;}
        showInteraction();
      }
      notice(awaitingRead?t('已保存，请刷新查看最新组合。','Saved. Refresh to load the latest patterns.'):
        t('查询失败，请刷新核对最新数据。','Could not load records. Refresh to check current data.'),true);return;
    }
    awaitingRead=false;
    records=new Map(results.map(([q,r])=>[q.id,r.data.rows]));
    const forms=$('forms'),lists=$('lists'),drafts=snapshot(forms);forms.replaceChildren();lists.replaceChildren();
    if(view.activity){
      const data=results.find(([q])=>q.id===main.id)?.[1].data;
      if(!data?.settings){notice(t('无法读取当前设置，请刷新。','Cannot read settings. Refresh and try again.'),true);return;}
      showActivity(data);return;
    }
    if(view.interactive){if(typeof accepted==='function')accepted(projected());showInteraction();return;}
    if(view.surface){showSurface();return;}
    const ops=commands.filter(allowed),moves=ops.filter(o=>o.when||view.collection&&o.fields.some(f=>f.bound));
    for(const op of ops.filter(o=>!moves.includes(o))){
      const block=panel(op.name);
      if(approval&&op.fields.some(f=>f.id===approval.quantityId)){
        const at=format(approval.amountColumn,approval.threshold)+(approval.unitLabel??'');
        block.append(get('p',`${main.labels[approval.amountColumn]} ≥ ${at} → ${approval.pending} · < ${at} → ${approval.approved}`,'hint'));
      }
      block.append(editor(op,null,drafts.get(op.id)));forms.append(block);
    }
    for(const [q] of results){
      const rows=records.get(q.id),block=panel(q.name+' · '+rows.length);block.dataset.query=q.id;
      const actions=q===main&&moves.length?(row,cell)=>{
        for(const op of moves.filter(o=>view.collection||o.when===row[status]))cell.append(button(op.name,()=>openAction(op,row)));
      }:null;
      recordList(q,block,rows,actions,moves);
      lists.append(block);
    }
    if(form.monthly&&records.has(main.id)){
      const {measure,date,completed}=form.monthly,summary=groupByMonth(records.get(main.id),status,form);
      const block=panel(t('月度统计','Monthly totals')+' · '+main.labels[date]);block.id='monthly';
      block.append(get('p',t('按全部可见记录统计，不受列表筛选影响。','Totals use all visible records, regardless of list filters.'),'hint'));
      const unit=main.labels[measure];
      if(summary.overflow||summary.skipped)block.append(get('p',t('部分数据无法汇总，请核对日期和数值','Check dates and values before using totals'),'state error'));
      if(!summary.overflow)block.append(renderTable([t('月份','Month'),t('申请数','Requests'),t('申请','Submitted ')+unit,completed+t('单数',' count'),completed+' · '+unit],summary.rows,
        r=>[r.month,r.count,format(measure,r.total),r.completedCount,format(measure,r.completed)]));
      lists.append(block);
    }
  }
  // Only refresh the declared projections. Abandon a background response when
  // a command, navigation or manual refresh has since taken precedence.
  if(view.surface?.kind==='flow'){
    let polling=false;
    const typing=()=>desk.querySelector('.tf-book[open] form:focus-within,.tf-group-form,.tf-search:focus,.tf-create:focus-within');
    const poll=async()=>{
      if(!principal||document.hidden||submitting||polling||desk.inert||typing())return;
      const stamp=generation;polling=true;
      try{
        const replies=await Promise.all(queries.filter(allowed).map(async q=>[q,await request(q.path)]));
        if(stamp!==generation||submitting||typing()||desk.inert)return;
        if(replies.some(([,r])=>r.status===401)){await session(null);notice(t('请重新登录。','Sign in again.'),true);return;}
        if(replies.some(([,r])=>!r.ok||!Array.isArray(r.data?.rows)))return;
        if(replies.every(([q,r])=>JSON.stringify(records.get(q.id))===JSON.stringify(r.data.rows)))return;
        const input=desk.querySelector('.tf-compose textarea:focus');
        if(input?.value.trim())return;
        records=new Map(replies.map(([q,r])=>[q.id,r.data.rows]));showInteraction();
        if(input)desk.querySelector('.tf-compose textarea')?.focus({preventScroll:true});
      }catch{ /* Leave drafts and the last successful read visible. */ }
      finally{polling=false;}
    };
    setInterval(poll,3500);document.addEventListener('visibilitychange',poll);
  }
  async function session(result){
    activityEditor?.reset();activityEditor=null;
    allocation?.reset();allocation=null;interactive?.reset();interactive=null;selectedRole=null;awaitingRead=false;
    ++generation;principal=result?.data?.principal??null;records.clear();filters.clear();dialog.close();dialog.querySelector('div').replaceChildren();notice('');
    $('forms').replaceChildren();$('lists').replaceChildren();
    $('sign').hidden=!!principal;desk.hidden=$('exit').hidden=$('refresh').hidden=!principal;
    $('role').textContent=view.roles.filter(r=>principal?.roles.includes(r.id)).map(r=>r.name).join(' · ');
    if(principal)await refresh();
  }
  $('login').onsubmit=async event=>{
    event.preventDefault();const node=event.currentTarget,fields=new FormData(node);
    try{
      const result=await login(fields.get('username'),fields.get('password'));
      if(!result.ok){notice(t('请核对账号和密码','Check your username and password'),true);return;}
      node.reset();await session(result);
    }catch{notice(retry,true);}
  };
  $('refresh').onclick=async()=>{
    $('refresh').disabled=true;desk.inert=true;notice('');
    try{await refresh();if($('notice').hidden)notice(t('已刷新数据，保留未提交的内容。','Records refreshed. Your unsent edits are preserved.'));}
    catch{notice(retry,true);}finally{$('refresh').disabled=false;desk.inert=false;}
  };
  $('exit').onclick=async()=>{
    interactive?.stop?.();
    try{const result=await logout();if(result.ok||result.status===401)await session(null);else notice(retry,true);}catch{notice(retry,true);}
  };
  loadSession().then(session).catch(()=>notice(retry,true));
}

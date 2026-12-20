import {searchText,businessNumberField,recordMatch,captionAllowed} from '../shared/record-search.js';
import {rateValue} from '../shared/rate-column.js';
import {srtText,subtitleCue,csvText,publicAddress,saveTextFile,coordinate,validSwatch,bindPreviews,plotLocations,renderCard} from './prototype-effects.js';
import {calculatedValue,calculationText} from '../shared/calculation.js';
export {calculatedValue};
// Only display a collection when the trial actually exposes its schema. The
// domain model remains the sole owner of writes, record IDs and authorization.
export function collectionMatches(plan,data) {
  if(!plan || data?.queries?.length!==1 || data.queries[0].id!=='query.collection.list')return false;
  const commands=['add',...(plan.edit?['edit']:[]),...(plan.remove?['remove']:[]),...(plan.states.length?['stage']:[])];
  if(data.commands.length!==commands.length || commands.some(id=>!data.commands.some(c=>c.id===`action.collection.${id}`)))return false;
  const columns=data.queries[0].columns.map(c=>c.id);
  const expected=['rowId',...plan.fields.map(f=>f.id),...(plan.calculation?['result']:[]),...(plan.states.length?['status']:[])];
  if(columns.length!==expected.length||!expected.every(k=>columns.includes(k)))return false;
  return data.commands.filter(c=>/\.(add|edit)$/u.test(c.id)).every(command=>{
    const op=command.id.split('.').at(-1);
    return command.inputs.length===plan.fields.length+Number(op==='edit') && plan.fields.every(f=>{
      const input=command.inputs.find(i=>i.id===op+'.'+f.id);
      return input?.type===(['money','integer','decimal'].includes(f.kind)?'integer':f.kind==='bool'?'bool':'text') &&
        (f.kind!=='text'||(input.textLimits?.max===f.max && !!input.textLimits?.min===f.required));
    });
  });
}
export function formatMoney(value,scale=2) {
  const n=BigInt(value),digits=String(n<0n?-n:n).padStart(scale+1,'0');
  return `${n<0n?'-':''}${digits.slice(0,-scale)}.${digits.slice(-scale)}`;
}
export function totalsFor(rows,field) {return rows.reduce((sum,row)=>sum+BigInt(row[field.id]??0),0n);}
const display=(field,value)=>['money','decimal'].includes(field.kind)?formatMoney(value,field.scale):String(value??'');
export function visibleRows(rows,fields,search,status,field,selected=[]) {
  const token=searchText(search);
  return rows.filter(row=>(!status||row.status===status)&&(!field||!selected.length||selected.includes(row[field.id]))&&
    (!token||fields.some(f=>searchText(display(f,row[f.id])).includes(token))));
}
// Ranking is presentation-only. Keep totals, exports, calculations and charts
// on their original filtered population, in the original sequence.
export function collectionSearchResults(rows,fields,search) {
  const token=searchText(search),ordered=[...rows].reverse();
  if(!token)return ordered.map(row=>({row}));
  return ordered.map(row=>({row,...recordMatch(fields.map(f=>display(f,row[f.id])),token,fields)}))
    .sort((a,b)=>a.rank-b.rank);
}
export function collectionCaptions(rows,fields,hidden,noun) {
  const safe=fields.filter(f=>['text','integer'].includes(f.kind)&&!hidden.includes(f.id)&&captionAllowed(f));
  const candidates=safe.filter(businessNumberField);
  const groups=new Map(),labels=new Map();
  for(const row of rows){
    const number=candidates.map(f=>display(f,row[f.id]).trim()).filter(Boolean);
    const first=safe.find(f=>f.kind==='text'&&display(f,row[f.id]).trim());
    const caption=(number.length?number.slice(0,2):[first?display(first,row[first.id]):noun])
      .map(v=>{const chars=Array.from(v.trim().replace(/\s+/gu,' '));return chars.length>40?chars.slice(0,39).join('')+'…':chars.join('');}).join(' · ');
    if(!groups.has(caption))groups.set(caption,[]);
    groups.get(caption).push(row.rowId);
  }
  for(const [caption,ids] of groups)ids.forEach((id,i)=>labels.set(id,ids.length===1?caption:`${caption} · #${i+1}/${ids.length}`));
  return labels;
}
// A display value for a trial form only. Normal validation and submission still apply.
export function collectionExample(field,today=new Date()) {
  if(field.kind==='date')return [today.getFullYear(),today.getMonth()+1,today.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
  if(field.kind==='choice')return field.options[0];
  if(field.kind==='text') {
    const sample=/\p{Script=Han}/u.test(field.label)?`示例${field.label}`:`Sample ${field.label}`;
    return Array.from(sample).slice(0,field.max).join('').trimEnd();
  }
  const value=field.kind==='money'?1250:2;
  return display(field,Math.max(field.min??0,Math.min(field.max??value,value)));
}
export function readCollectionValue(field,raw,zh=false) {
  const value=String(raw??'').trim();
  const fail=(cn,en)=>{throw new Error(zh?cn:en);};
  if(field.kind==='bool'){
    if(/^(?:1|true|yes|是|开)$/iu.test(value))return true;
    if(/^(?:0|false|no|否|关)?$/iu.test(value))return false;
    fail('请填写是或否','Enter yes or no');
  }
  if(!value && field.required)fail('请填写此项','This field is required');
  if(field.kind==='choice' && raw!=='' && !field.options.includes(raw))fail('请选择一项','Select an option');
  if(field.kind==='date' && value){
    const time=Date.parse(value+'T00:00:00Z');
    if(!Number.isFinite(time)||new Date(time).toISOString().slice(0,10)!==value)fail('请填写有效日期','Enter a valid date');
  }
  if(['integer','money','decimal'].includes(field.kind)) {
    const scale=field.kind==='money'?2:field.kind==='decimal'?field.scale:0;
    if(scale?!/^-?\d+(?:\.\d+)?$/u.test(value):!/^[-+]?\d+$/u.test(value))
      fail(scale?'请输入数值':'请输入整数',scale?'Enter a number':'Enter an integer');
    const [whole,fraction='']=value.split('.');
    if(fraction.length>scale)fail(field.kind==='money'?'金额最多保留两位小数':`最多 ${scale} 位小数`,scale===2?'Use at most two decimal places':`Use at most ${scale} decimal places`);
    const number=Number(whole+fraction.padEnd(scale,'0'));
    if(!Number.isSafeInteger(number))fail('数值超出范围','Number out of range');
    if(number<field.min)fail(`不能小于 ${display(field,field.min)}`,`Minimum ${display(field,field.min)}`);
    if(number>field.max)fail(`不能大于 ${display(field,field.max)}`,`Maximum ${display(field,field.max)}`);
    return number;
  }
  if(Array.from(value).length>field.max)fail(`最多 ${field.max} 个字符`,`Limit ${field.max} characters`);
  return raw;
}

// Plain spreadsheet cells are tab-delimited. Never infer comma-separated
// columns from free text, or silently discard a column that does not fit.
export function readCollectionRows(text,fields,zh=false,capacity=256) {
  const lines=text.replace(/\r\n?/gu,'\n').split('\n');
  while(lines.at(-1)==='')lines.pop();
  const tr=(cn,en)=>zh?cn:en;
  const header=lines.length>1 && lines[0]===fields.map(f=>f.label).join('\t');
  const source=header?lines.slice(1):lines;
  if(!source.length)throw new Error(tr('请先粘贴内容','Paste some rows first'));
  if(source.length>capacity)throw new Error(tr(`还可添加 ${capacity} 条，粘贴了 ${source.length} 条。`,`Room for ${capacity} records. You pasted ${source.length}.`));
  return source.map((line,i)=>{
    const cells=line.split('\t');
    const row=tr(`第 ${i+1+Number(header)} 行`,`Row ${i+1+Number(header)}`);
    if(cells.length!==fields.length)throw new Error(tr(`${row}需要 ${fields.length} 列，当前有 ${cells.length} 列。`,`${row} needs ${fields.length} columns, found ${cells.length}.`));
    const values=Object.fromEntries(fields.map((f,j)=>{
      try {return ['add.'+f.id,readCollectionValue(f,cells[j],zh)];}
      catch(error){throw new Error(`${row} · ${f.label} · ${error.message}`);}
    }));
    for(const f of fields)if(f.atMost && values['add.'+f.id]>values['add.'+f.atMost]){
      const other=fields.find(k=>k.id===f.atMost).label;
      throw Error(`${row} · ${f.label} `+tr(`不能超过${other}`,`cannot exceed ${other}`));
    }
    return values;
  });
}

const icons={
  paste:'M9 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3M9 3h6v4H9zM8 12h8M8 16h5', 
  pin:'M9 3h6l-1 2 1 6 3 2v2H6v-2l3-2 1-6-1-2M12 15v6',
  board:'M3 4h18v16H3zM9 4v16M15 4v16M5.5 8h1M11.5 8h1M17.5 8h1M11.5 11h1',
  calc:'M6 2.5h12a1 1 0 0 1 1 1v17a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-17a1 1 0 0 1 1-1zM8 7h8M8 11h.5m3.2 0h.5m3.2 0h.5M8 14.5h.5m3.2 0h.5m3.2 0h.5M8 18h4m3.4 0h.5',
  calendar:'M4 5h16v15H4zM8 3v4m8-4v4M4 10h16',
  plus:'M12 5v14M5 12h14', search:'M20 20l-4.4-4.4M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0',
  edit:'M15 5l4 4M4 20l4-1L20 7a1.5 1.5 0 0 0 0-2l-1-1a1.5 1.5 0 0 0-2 0L5 16z',
  remove:'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5',
  list:'M4 6l1.6 1.8L9 4.5M12 6.5h8M4 13l1.6 1.8L9 11.5M12 13.5h8M5 20h15',
  wallet:'M20 8H5a2 2 0 0 1 0-4h12v4M3 6v12a2 2 0 0 0 2 2h15V8m1 5h-6v3h6z',
  book:'M12 6C9 4 5 4 3 5v13c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1zm0 0v13',
  check:'M5 12l4 4L19 6',refresh:'M4 11a8 8 0 1 1 2 6M4 5v6h6',
};
function icon(id) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',icons[id]);svg.append(path);return svg;
}
// These choices only affect the projection. A ledger needs aligned amounts,
// a reading view needs space for paragraphs, a board needs the full width.
export function collectionLook(plan){
  const {appearance={},fields,states,calculation,effects=[]}=plan;
  const longText=fields.filter(f=>f.kind==='text'&&appearance.longText?.includes(f.id)).map(f=>f.id);
  const mode=calculation?'math':plan.layout==='board'?'board':states.length||effects.some(e=>e.kind!=='format.number')?'rows':
    fields.some(f=>f.kind==='money')?'ledger':appearance.layout??(longText.length?'journal':fields.length>1?'catalog':'rows');
  const palette={ledger:'#086655',journal:'#9f442c',catalog:'#4253a1',board:'#4b429a',rows:'#2450a4',math:'#136759'};
  const tint=/^#[a-f\d]{6}$/iu.test(appearance.accent)?appearance.accent:palette[mode];
  const channels=tint.slice(1).match(/../gu).map(v=>parseInt(v,16));
  // Keep even a very light chosen accent readable against white.
  const luminance=()=>channels.reduce((sum,v,i)=>sum+([.2126,.7152,.0722][i])*(v<=10?v/3294.6:((v/255+.055)/1.055)**2.4),0);
  while(luminance()>.17)for(let i=0;i<3;i++)channels[i]=Math.floor(channels[i]*.94);
  return {mode,longText,tint,accent:'#'+channels.map(n=>n.toString(16).padStart(2,'0')).join('')};
}
function collectionDrawing(mode){
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 176 84');svg.setAttribute('aria-hidden','true');svg.classList.add('cp-picture');
  function add(tag,attrs,parent=svg){
    const n=document.createElementNS(ns,tag);for(const [key,v] of Object.entries(attrs))n.setAttribute(key,v);parent.append(n);return n;
  }
  const accent='var(--cp-accent)',soft='var(--cp-picture-soft)',gold='#efb34e',ink='#1b3242',white='#fffefa';
  const rect=(x,y,width,height,rx,fill,parent)=>add('rect',{x,y,width,height,rx,fill},parent);
  const path=(d,stroke,parent,width=2)=>add('path',{d,fill:'none',stroke,'stroke-width':width,'stroke-linecap':'round','stroke-linejoin':'round'},parent);
  const group=transform=>add('g',{transform});
  add('ellipse',{cx:92,cy:73,rx:74,ry:5,fill:accent,opacity:.1});
  if(mode==='compare'){
    rect(29,8,118,62,9,white);
    for(const [i,h] of [19,38,28,46].entries()){
      rect(45+i*23,60-h,8,h,3,accent);rect(55+i*23,60-(43-h/2),8,43-h/2,3,gold);
    }
    path('M40 61h96',ink,svg,2);
  }else if(mode==='ledger'){
    const receipt=group('rotate(-10 90 44)');
    rect(46,16,80,55,8,accent,receipt);rect(73,6,44,56,3,white,receipt);
    for(let i=0;i<3;i++)path(`M80 ${15+6*i}h${i===2?14:26}`,soft,receipt,2.5);
    rect(43,32,86,40,8,accent,receipt);path('M51 35h68',soft,receipt,1.3);rect(106,43,28,17,5,soft,receipt);rect(111,49,5,5,2.5,accent,receipt);
    for(let i=0;i<3;i++){rect(24,65-i*5,27,6,3,gold);path(`M27 ${68-i*5}h21`,'#d88b26',svg,1);}
    add('circle',{cx:135,cy:55,r:15,fill:gold});path('M130 48l5 6 5-6M135 54v8M130 55h10m-10 4h10',ink,svg,1.9);
  }else if(mode==='catalog'){
    for(const [x,w,h,c,angle] of [[30,17,53,accent,0],[48,13,44,gold,0],[63,21,61,soft,0],[86,13,55,ink,0],[117,17,51,accent,-20]]){
      const book=group(`rotate(${angle} ${x+w/2} 71)`);rect(x,71-h,w,h,3,c,book);rect(x+3,77-h,w-6,13,1,white,book);
      path(`M${x+3} 63h${w-6}m-${w-6} 3h${w-6}`,white,book,1);
    }
    rect(18,71,137,3,1.5,ink);
  }else if(mode==='board'){
    for(const [x,y,c] of [[24,20,accent],[67,9,gold],[110,21,soft]]){
      rect(x,y,37,53,6,white);rect(x+4,y+5,29,5,2.5,c);
      rect(x+4,y+14,29,15,3,c);path(`M${x+9} ${y+20}h16m-16 4h10`,white,svg,1.5);
      rect(x+4,y+33,20,4,2,soft);
    }
    add('path',{d:'M93 46l23 10-10 3-3 10z',fill:ink,stroke:white,'stroke-width':1.8});
  }else{
    const book=group('rotate(-8 83 41)');rect(40,13,95,60,6,accent,book);rect(46,8,84,59,4,white,book);
    for(let i=0;i<5;i++){path(`M62 ${21+i*8}h${i===4?28:52}`,soft,book,2);path(`M41 ${16+i*10}h9`,ink,book,2.5);}
    const pen=group('rotate(35 123 42)');rect(117,8,12,50,3,gold,pen);rect(117,13,12,4,1,ink,pen);add('path',{d:'M117 58h12l-6 11z',fill:ink},pen);
  }
  path('M148 11v11m-5-5.5h10M18 36v6m-3-3h6',gold,svg,2.2);return svg;
}
export function createCollectionView({plan,locale,el,selectable,submit,refresh,redraw,formKey,initial,standalone=false}) {
  const zh=locale==='zh-CN',tr=(cn,en)=>zh?cn:en;
  const look=collectionLook(plan);
  const {fields,states,title,record,calculation,effects=[]}=plan;
  const findEffect=kind=>effects.find(e=>e.kind===kind);
  const link=findEffect('navigate.url'),csv=findEffect('download.csv'),card=findEffect('reveal.card');
  const srt=findEffect('download.srt');
  const rate=findEffect('derive.rate')?.rate;
  const plot=findEffect('plot.location'),color=findEffect('preview.color'),note=findEffect('preview.markdown');
  const noun=zh===/\p{Script=Han}/u.test(record)?record:tr('记录','record');
  const primary=fields.find(f=>f.id===(srt?.fieldIds[2]??(link??card)?.fieldIds[0]))??fields.find(f=>f.kind==='text'&&!plot?.fieldIds.includes(f.id))??fields[0];
  const numeric=fields.filter(f=>['money','integer','decimal'].includes(f.kind));
  const money=numeric.find(f=>f.kind==='money');
  const simple=fields.length===1;
  const mode=calculation?'calc':plan.layout==='board'?'board':money?'wallet':simple?'list':'book';
  const fieldFilter=fields.find(f=>f.id===plan.filterBy);
  const hide=fields.find(f=>f.id===plan.hideWhen);
  const gauge=fields.find(f=>f.atMost&&f.min>=0);
  // Multi-field reading tools start with a form, then give the saved work
  // the page. Keep the new-entry draft separate while editing an older row.
  const compare=Number.isSafeInteger(plan.compareLimit)&&plan.compareLimit>0?plan.compareLimit:0;
  const readable=compare>0||look.mode==='journal'||look.mode==='catalog';
  const ui={comparing:[],adding:false,parked:null,reading:null,showAll:false,paste:null,selected:[],layout:plan.layout??'list',pin:null,draft:{},examples:{},edit:null,removing:null,search:'',filter:'',notice:'',focus:null,...initial};
  if(formKey)try {
    const saved=JSON.parse(sessionStorage.getItem(formKey));sessionStorage.removeItem(formKey);
    if(saved?.draft && typeof saved.draft==='object')Object.assign(ui,{comparing:Array.isArray(saved.comparing)?saved.comparing:[],adding:!!saved.adding,reading:saved.reading??null,parked:saved.parked??null,showAll:!!saved.showAll,paste:saved.paste??null,draft:saved.draft,examples:saved.examples??{},edit:saved.edit,search:saved.search,filter:saved.filter,selected:Array.isArray(saved.selected)?saved.selected:[],layout:saved.layout??ui.layout,pin:saved.pin??null});
  }catch { /* Storage may be disabled. */ }
  // Remember only stable IDs, scoped to this tab, project and working version.
  // An explicitly empty selection means the user chose to see no chart.
  const selectionKey=compare&&formKey?formKey+':comparison':null;
  let choseComparison=false,showNumbers=false;
  if(selectionKey)try{
    const ids=JSON.parse(sessionStorage.getItem(selectionKey));
    if(Array.isArray(ids)){ui.comparing=ids;choseComparison=true;}
    showNumbers=sessionStorage.getItem(selectionKey+':numbers')==='true';
  }catch{ /* The current tab can still compare items without storage. */ }
  function rememberComparison(){
    choseComparison=true;
    if(selectionKey)try{sessionStorage.setItem(selectionKey,JSON.stringify(ui.comparing));}catch{}
  }
  function snapshot(){
    const {draft,edit,search,filter,pin,layout}=ui;
    return {comparing:[...ui.comparing],adding:ui.adding,reading:ui.reading,parked:ui.parked,draft:{...draft},examples:{...ui.examples},edit,search,filter,showAll:ui.showAll,selected:[...ui.selected],pin,layout,paste:ui.paste};
  }
  function preserveForm({keepFilters=true}={}){
    if(!formKey)return;
    const saved=snapshot();
    if(!keepFilters){saved.comparing=[];saved.showAll=false;saved.search=saved.filter='';saved.selected=[];}
    sessionStorage.setItem(formKey,JSON.stringify(saved));
  }
  const control=(text,cls,handler,symbol,onlyIcon=false)=>{
    const btn=el('button','cp-btn '+cls);btn.type='button';btn.setAttribute('aria-label',text);
    if(symbol)btn.append(icon(symbol));
    if(onlyIcon)btn.title=text;else btn.append(document.createTextNode(text));
    if(handler)btn.addEventListener('click',handler);return btn;
  };
  function checkField(f,value){
    if(link?.fieldIds[1]===f.id&&!publicAddress(value))throw Error(tr('请输入完整的 http 或 https 地址','Enter a complete http or https URL'));
    if(color?.fieldIds[0]===f.id&&!validSwatch(value))throw Error(tr('请使用十六进制色号，如 #2255CC','Enter a hex color such as #2255CC'));
    if(plot?.fieldIds.includes(f.id)&&coordinate(value,plot.fieldIds.indexOf(f.id))===null)throw Error(tr('请检查坐标范围','Check the coordinate range'));
  }
  function cancelEdit() {
    ui.returnTo=readable?ui.edit:null;
    ui.paste=null;ui.edit=null;ui.adding=false;
    ui.draft=ui.parked?.draft??{};ui.examples=ui.parked?.examples??{};ui.parked=null;ui.notice='';
  }
  function reset() {
    if(selectionKey)try{sessionStorage.removeItem(selectionKey);sessionStorage.removeItem(selectionKey+':numbers');}catch{}
    choseComparison=false;showNumbers=false;ui.comparing=[];ui.parked=null;ui.reading=null;cancelEdit();ui.showAll=false;ui.selected=[];ui.pin=null;ui.removing=null;ui.filter='';ui.search='';}
  function focusForm(){ui.focus='form';redraw();}
  function commit(op,values) {
    const input=Object.fromEntries(Object.entries(values).map(([key,value])=>[op+'.'+key,value]));
    submit(op,input,()=>{
      if(op==='add'||op==='edit') {ui.reading=ui.edit;cancelEdit();ui.focus='form';if(op==='add'){ui.search=ui.filter='';ui.selected=[];}}
      if(op==='remove'&&ui.edit===values.rowId)cancelEdit();
      ui.removing=null;
      ui.notice=({add:tr('已添加','Added'),edit:tr('已保存修改','Changes saved'),remove:tr('已删除','Deleted'),stage:tr('状态已更新','Status updated')})[op];
    });
  }
  const amount=value=>calculation.kind==='money'?'¥'+formatMoney(value):String(value);
  const inputField=id=>fields.find(f=>f.id===id);
  const expressionFor=values=>calculationText(calculation.expression,id=>display(inputField(id),values[id]));

  // Preview does not change the trial. Saving sends only the original inputs,
  // so the business action independently recomputes the stored result.
  function calculator(form,inputs,busy) {
    const pane=el('aside','cp-calculator');
    const label=el('div','cp-output-label',calculation.label);
    const value=el('output','cp-outcome');value.setAttribute('aria-live','polite');
    const equation=el('div','cp-equation',calculation.display);
    const example=el('div','cp-substitution');
    const comparison=el('div','cp-comparison');
    const delta=el('span','cp-delta');
    let current;
    const pin=control('','cp-pin',()=>{ui.pin=ui.pin===null?current:null;update();},'pin');
    const update=()=>{
      current=null;
      const numbers={};
      try {
        for(const f of numeric)numbers[f.id]=readCollectionValue(f,inputs.get(f.id).input.value,zh);
        current=calculatedValue(calculation.expression,numbers);
      } catch(e) {
        example.textContent=e instanceof RangeError?tr('计算结果超出范围','Result out of range'):tr('填好数字后自动试算','Enter the numbers for a live result');
      }
      value.textContent=current===null?'—':amount(current);
      if(current!==null)example.textContent=expressionFor(numbers);
      pin.disabled=busy||(current===null&&ui.pin===null);
      const action=ui.pin===null?tr('固定结果对比','Pin to compare'):tr('取消对比','Unpin');
      pin.lastChild.textContent=action;pin.setAttribute('aria-label',action);
      comparison.replaceChildren();delta.textContent='';
      if(ui.pin!==null) {
        comparison.append(el('span','',tr('对比 ','Baseline ')+amount(ui.pin)),delta);
        if(current!==null) {
          const diff=BigInt(current)-BigInt(ui.pin);
          delta.textContent=(diff<0n?'−':'+')+amount(diff<0n?-diff:diff);
        }
      }
      return current!==null;
    };
    form.addEventListener('input',update);update();
    pane.append(label,value,equation,example,comparison,pin);
    return {pane,update};
  }
  function pasteForm(rows,busy) {
    const box=el('form','cp-batch');
    const label=el('label','',simple?tr('每行一条','One record per line'):tr('从表格粘贴，按下列顺序排列各列','Paste spreadsheet columns in this order'));
    const order=el('span','cp-batch-order',fields.map(f=>f.label).join('   /   '));
    const area=el('textarea','cp-input');area.name='paste';area.rows=4;area.value=ui.paste;
    area.placeholder=simple?tr('输入或粘贴多行内容','Type or paste multiple lines'):tr('从 Excel 或其他表格中复制，可包含与上方相同的表头。','Copy from a spreadsheet, optionally with the matching header.');
    label.append(order,area);
    const feedback=el('div','cp-batch-feedback');feedback.setAttribute('role','status');
    const save=control('','cp-primary');save.type='submit';save.dataset.testid='collection-add-all';
    const close=()=>{ui.paste=null;ui.notice='';focusForm();};
    const cancel=control(tr('返回单条','Single entry'),'cp-neutral',close);
    const update=()=>{
      ui.paste=area.value;
      let items=[];
      feedback.textContent='';feedback.classList.remove('cp-problem');
      if(ui.paste && rows)try {
        items=readCollectionRows(ui.paste,fields,zh,256-rows.length);
        items.forEach((item,i)=>{
          const values=Object.fromEntries(fields.map(f=>[f.id,item['add.'+f.id]]));
          try {for(const f of fields)checkField(f,values[f.id]);if(srt)subtitleCue(values,srt.fieldIds,zh);}
          catch(e){throw Error(tr(`第 ${i+1} 条 · ${e.message}`,`Record ${i+1} · ${e.message}`));}
        });
        feedback.textContent=tr(`将新增 ${items.length} 条，已有记录不变。`,`Add ${items.length} new records. Existing records stay unchanged.`);
      } catch(e) {items=[];feedback.classList.add('cp-problem');feedback.textContent=e.message;}
      save.textContent=items.length?tr(`添加 ${items.length} 条`,`Add ${items.length}`):tr('批量添加','Add rows');
      save.disabled=busy||!items.length;
      return items;
    };
    area.disabled=busy;area.addEventListener('input',update);update();
    area.addEventListener('keydown',event=>{
      if(event.isComposing)return;
      if(event.key==='Escape'){event.preventDefault();close();}
      if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();box.requestSubmit();}
    });
    box.addEventListener('submit',event=>{
      event.preventDefault();if(busy)return;
      const items=update();if(!items.length)return;
      submit('add',items,()=>{
        ui.paste=null;ui.adding=false;ui.reading=null;ui.search=ui.filter='';ui.selected=[];ui.focus='form';
        ui.notice=tr(`已添加 ${items.length} 条记录`,`Added ${items.length} records`);
      });
    });
    const actions=el('div','cp-batch-actions');actions.append(feedback,cancel,save);box.append(label,actions);
    return box;
  }
  let previewTimer;
  function render({data,rows,busy,error,visual}) {
    clearTimeout(previewTimer);
    const canBrowse=readable&&!!rows?.length;
    const browsing=canBrowse&&!ui.adding&&ui.edit===null&&ui.paste===null;
    const formOp=ui.edit===null?'add':'edit';
    const app=el('section',`cp-app cp-${mode}`);app.dataset.testid='collection';app.setAttribute('aria-label',title);
    const mark=(node,id,text,op='list',kind='button')=>{
      const operation=op==='list'?{...data.queries[0],kind:'query'}:{...data.commands.find(c=>c.id===`action.collection.${op}`),kind:'command'};
      return selectable(node,`records.query.collection.list.${id}`,text,operation,kind,'surface.collection');
    };
    app.dataset.surface=look.mode;app.style.setProperty('--cp-accent',look.accent);app.style.setProperty('--cp-hue',look.tint);
    const heading=el('header','cp-head');
    const badge=el('span','cp-mark');badge.append(icon(mode));
    const headingText=el('div','cp-title');headingText.append(el(standalone?'h1':'h2','',title));
    const caption=el('p');headingText.append(caption);
    const stat=el('div','cp-stat');heading.append(badge,headingText,stat);
    const art=collectionDrawing(compare?'compare':look.mode);heading.append(art);app.append(heading);
    const dirty=()=>Object.values(ui.draft).some(value=>String(value??'').trim())||Object.keys(ui.examples).length>0;
    let addEntry;
    if(browsing){
      const title=dirty()?tr('继续填写','Resume draft'):tr(`添加${noun}`,`Add ${noun}`);
      addEntry=control(title,'cp-primary',()=>{ui.adding=true;ui.removing=null;ui.notice='';focusForm();},dirty()?'edit':'plus');
      addEntry.dataset.testid='collection-new';
      heading.append(mark(addEntry,'new-entry',title,'add'));app.classList.add('cp-reading');
    }
    const fold=()=>{ui.adding=false;ui.notice='';focusForm();};
    const shortcuts=el('div','cp-shortcuts');
    const exampleFields=new Set(fields.filter(f=>Object.hasOwn(ui.examples,f.id)).map(f=>f.id));let exampleEvent;
    const form=el('form','cp-form'+(simple?' is-short':''));form.noValidate=true;
    form.dataset.mode=formOp;
    const inputs=new Map();
    for(const f of fields) {
      const label=el('label','cp-field');
      const fieldTitle=f.label+(f.kind==='money'&&!/[（(](?:元|CNY|人民币)[）)]$/iu.test(f.label)?tr('（元）',' (amount)'):'');
      const line=el('span','cp-name',fieldTitle);
      if(!f.required&&f.kind!=='bool')line.append(el('small','',tr('选填','Optional')));
      const hint=el('small','cp-limit');line.append(hint);
      const multiline=look.longText.includes(f.id)&&!note&&!srt;
      const input=el(f.kind==='choice'?'select':multiline||note?.fieldIds[0]===f.id||srt?.fieldIds[2]===f.id?'textarea':'input','cp-input');input.name=f.id;
      if(multiline){label.classList.add('cp-multiline');input.rows=3;}
      input.setAttribute('aria-label',f.label);input.required=f.required;
      if(f.kind==='bool'){
        input.type='checkbox';input.className='cp-check';input.checked=String(ui.draft[f.id])==='true';
        label.classList.add('cp-flag-field');
      }else if(f.kind==='choice') {
        if(!f.required)input.append(new Option(tr('未选择','None'),''));
        for(const item of f.options)input.append(new Option(item,item));
      }
      else {
        if(input.tagName!=='TEXTAREA')input.type=f.kind==='date'?'date':'text';
        if(['money','integer','decimal'].includes(f.kind))input.inputMode=f.kind==='integer'?'numeric':'decimal';
        input.placeholder=srt?.fieldIds.slice(0,2).includes(f.id)?'00:00:00,000':f.kind==='money'?'0.00':tr(`输入${f.label}`,`Enter ${f.label}`);
      }
      if(f.kind!=='bool'){
        if(exampleFields.has(f.id))input.value=ui.examples[f.id];
        else if(Object.hasOwn(ui.draft,f.id))input.value=ui.draft[f.id];
        else if(ui.edit===null&&f.initial!==undefined)input.value=String(f.initial);
      }
      if(f.atMost)hint.textContent='≤ '+fields.find(item=>item.id===f.atMost).label;
      const problem=el('small','cp-problem');problem.setAttribute('role','alert');
      problem.id=`cp-error-${crypto.randomUUID()}`;input.setAttribute('aria-describedby',problem.id);
      const count=()=>{if(f.kind==='text'&&f.max){const n=Array.from(input.value.trim()).length;hint.textContent=`${n} / ${f.max}`;hint.classList.toggle('exceeded',n>f.max);}};
      input.addEventListener('input',event=>{
        if(event!==exampleEvent){exampleFields.delete(f.id);delete ui.examples[f.id];ui.draft[f.id]=f.kind==='bool'?String(input.checked):input.value;}
        problem.textContent='';input.removeAttribute('aria-invalid');count();});
      count();inputs.set(f.id,{input,problem});
      label.append(line,input,problem);form.append(mark(label,`${formOp}.${f.id}`,f.label,formOp,'field'));
    }
    bindPreviews(effects,inputs,tr);
    const preview=calculation&&calculator(form,inputs,busy);
    const commands=el('div','cp-commands');
    if(ui.edit!==null)commands.append(control(tr('取消','Cancel'),'cp-neutral',()=>{cancelEdit();focusForm();}));
    else if(canBrowse){
      const discard=control(tr('放弃草稿','Discard draft'),'cp-neutral',()=>{cancelEdit();focusForm();});
      discard.hidden=!dirty();commands.append(discard);
      form.addEventListener('input',()=>{discard.hidden=!dirty();});
      commands.append(control(tr('收起','Close editor'),'cp-neutral',fold));
    }
    const saveLabel=ui.edit!==null?tr('保存修改','Save changes'):calculation?tr(`保存${noun}`,'Save result'):tr(`添加${noun}`,`Add ${noun}`);
    const save=control(saveLabel,'cp-primary',null,ui.edit===null?'plus':'check');save.type='submit';
    commands.append(mark(save,formOp,saveLabel,formOp));form.append(commands);
    form.addEventListener('submit',event=>{
      event.preventDefault();if(busy)return;
      const values=ui.edit===null?{}:{rowId:ui.edit};let first=null;
      for(const f of fields){
        const {input,problem}=inputs.get(f.id);
        try {
          const value=readCollectionValue(f,f.kind==='bool'?input.checked:input.value,zh);
          checkField(f,value);
          values[f.id]=value;
        }
        catch(e){problem.textContent=`${f.label} · ${e.message}`;input.setAttribute('aria-invalid','true');first??=input;}
      }
      for(const f of fields)if(f.atMost&&values[f.id]>values[f.atMost]){
        const {input,problem}=inputs.get(f.id),name=fields.find(item=>item.id===f.atMost).label;
        problem.textContent=tr(`${f.label}不能超过${name}（${values[f.atMost]}）`,`${f.label} cannot exceed ${name} (${values[f.atMost]})`);
        input.setAttribute('aria-invalid','true');first??=input;
      }
      if(!first&&srt)try{subtitleCue(values,srt.fieldIds,zh);}catch(e){
        const {input,problem}=inputs.get(e.fieldId);problem.textContent=e.message;input.setAttribute('aria-invalid','true');first=input;
      }
      if(first)return first.focus();
      if(preview&&!preview.update())return;
      commit(formOp,values);
    });
    form.addEventListener('keydown',event=>{
      if(event.isComposing||busy)return;
      if(event.key==='Escape'){
        if(ui.edit!==null){event.preventDefault();cancelEdit();focusForm();}
        else if(canBrowse){event.preventDefault();fold();}
      }
      if(readable&&event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();form.requestSubmit();}
    });
    function openPaste(text) {
      ui.paste=text;ui.focus='paste';ui.removing=null;ui.notice='';redraw();
    }
    if(ui.paste!==null)app.append(pasteForm(rows,busy));
    else if(preview){
      const work=el('div','cp-work');work.append(form,preview.pane);app.append(work);
    }else if(!browsing)app.append(form);
    const notice=el('div','cp-notice',error||ui.notice);notice.setAttribute('role',error?'alert':'status');
    if(ui.paste===null && ui.edit===null){
      if(!standalone && (rows?.length===0||exampleFields.size) && fields.some(f=>f.kind!=='choice'||!f.required)) {
        const empty=({input})=>input.type!=='checkbox'&&!input.value && !input.validity.badInput;
        const example=control(tr('填入示例','Fill example'),'cp-paste',()=>{
          const today=new Date();
          let first;
          for(const field of fields) {
            const entry=inputs.get(field.id);
            if(!empty(entry))continue;
            first??=entry.input;
            entry.input.value=srt?.fieldIds.slice(0,2).includes(field.id)?['00:00:01,000','00:00:03,500'][srt.fieldIds.indexOf(field.id)]:link?.fieldIds[1]===field.id?'https://example.org/':color?.fieldIds[0]===field.id?'#2255CC':plot?.fieldIds.includes(field.id)?['31.23','121.47'][plot.fieldIds.indexOf(field.id)]:plan.appearance?.examples?.[field.id]??collectionExample(field,today);
            ui.examples[field.id]=entry.input.value;exampleFields.add(field.id);exampleEvent=new Event('input',{bubbles:true});
            entry.input.dispatchEvent(exampleEvent);exampleEvent=null;
          }
          if(!error)notice.textContent=tr(`已填入示例，尚未保存。可修改后点「${saveLabel}」试用。`,
            `Example filled in, not saved. Edit it or choose “${saveLabel}” to try it.`);
          first?.focus();
        });
        example.dataset.testid='collection-example';
        const clear=control(tr('清除示例','Clear example'),'cp-paste',()=>{
          for(const id of exampleFields){
            const {input}=inputs.get(id);input.value=ui.draft[id]??'';
            exampleEvent=new Event('input',{bubbles:true});input.dispatchEvent(exampleEvent);exampleEvent=null;
          }
          ui.examples={};exampleFields.clear();updateExample();example.focus();notice.textContent='';
        });
        const updateExample=()=>{example.disabled=busy||![...inputs.values()].some(empty);clear.hidden=!exampleFields.size;example.hidden=example.disabled&&!!exampleFields.size;};
        form.addEventListener('input',()=>{updateExample();if(!error)notice.textContent='';});
        updateExample();shortcuts.append(example,clear);
      }
      const paste=control(tr('批量添加','Paste rows'),'cp-paste',()=>openPaste(''),'paste');
      paste.dataset.testid='collection-paste';shortcuts.append(paste);
      commands.prepend(shortcuts);
      form.addEventListener('paste',event=>{
        if(event.target.closest('.cp-multiline'))return;
        const text=event.clipboardData?.getData('text/plain');
        if(!busy && text && (/\t/u.test(text)||/\n/u.test(text.trimEnd()))){event.preventDefault();openPaste(text);}
      });
    }
    const top=el('div','cp-tools'), tabs=el('div','cp-tabs');
    const switches=el('div','cp-switch');
    if(states.length>1){
      for(const [id,label] of [['board',tr('看板','Board')],['list',tr('列表','List')]]) {
        const item=control(label,'cp-layout',()=>{
          ui.layout=id;ui.filter='';ui.removing=null;results();
        },id);
        item.dataset.layout=id;switches.append(item);
      }
      top.append(switches);
    }
    const lookup=el('label','cp-search');lookup.append(icon('search'));
    const search=el('input');search.type='search';search.value=ui.search;
    search.placeholder=tr(`搜索${noun}`,`Search ${noun}`);search.setAttribute('aria-label',search.placeholder);
    lookup.append(search);top.append(tabs,mark(lookup,'search',search.placeholder,'list','field'),control(tr('刷新记录','Refresh records'),'cp-icon',refresh,'refresh',true));
    const include=el('input','cp-check');
    if(hide){
      const toggle=el('label','cp-show-all');include.type='checkbox';include.checked=ui.showAll;
      include.addEventListener('change',()=>{ui.showAll=include.checked;results();});
      toggle.append(include,document.createTextNode(tr(`显示已${hide.label}`,`Include ${hide.label}`)));top.append(toggle);
    }
    const captions=collectionCaptions(rows??[],fields,card?.fieldIds??[],noun);
    const matchingRows=()=>visibleRows(rows??[],fields,ui.search,ui.filter,fieldFilter,ui.selected)
      .filter(row=>!hide||ui.showAll||!row[hide.id]);
    const list=el('div','cp-rows');list.setAttribute('role','list');
    const map=plot&&el('div','cp-map');
    if(srt){
      const download=control(tr('导出 SRT','Export SRT'),'cp-download',()=>{
        const filtered=matchingRows();
        if(!filtered.length){notice.textContent=tr('请先添加或选出字幕。','Add or select captions first.');return;}
        try {saveTextFile(`${title}.srt`,srtText(filtered,srt.fieldIds,zh),'application/x-subrip');
          notice.textContent=tr(`已请求下载 · ${filtered.length} 条字幕`,`Download requested · ${filtered.length} captions`);
        }catch(e){notice.textContent=e.message;}
      });
      download.title=tr('按开始时间导出筛选到的字幕','Export matching captions in time order');top.append(download);
    }
    if(csv){
      const columns=[...fields,...(calculation?[calculation]:[]),...(states.length?[{id:'status',kind:'text',label:tr('状态','Status')}]:[])];
      const selected=csv.fieldIds.map(id=>columns.find(c=>c.id===id));
      if(rate?.exported)selected.push({id:'derivedRate',kind:'money',label:rate.label});
      const download=control(tr('导出 CSV','Export CSV'),'cp-download',()=>{
        const filtered=matchingRows();
        const output=rate?.exported?filtered.map(r=>({...r,derivedRate:rateValue(rate,r[rate.fieldId])})):filtered;
        if(output.some(r=>r.derivedRate===null)){notice.textContent=tr(`有价格不足整分。请在对话中输入「${rate.label}四舍五入到分」或「${rate.label}舍去不足一分」。`,`Specify “${rate.label} round to nearest cent” or “${rate.label} truncate fractional cents” in chat.`);return;}
        saveTextFile(`${title}.csv`,csvText(selected,output,display),'text/csv');
        notice.textContent=tr(`已请求下载 · ${filtered.length} 条记录`,`Download requested · ${filtered.length} records`);
      });
      download.title=tr('导出当前筛选的全部记录','Export all matching rows');top.append(download);
    }
    const chart=visual&&el('div','cp-visual');
    const picker=compare&&chart&&el('section','cp-compare');
    if(picker)picker.hidden=busy;
    function compareVisible(filtered){
      clearTimeout(previewTimer);
      const inView=new Map(filtered.map(row=>[row.rowId,row]));
      // Selection is scoped to the current result, never a second list of records.
      const kept=new Set((rows??[]).map(row=>row.rowId));
      const previousCount=ui.comparing.length;
      ui.comparing=[...new Set(ui.comparing)].filter(id=>kept.has(id)).slice(0,compare);
      if(previousCount!==ui.comparing.length&&choseComparison)rememberComparison();
      if(!choseComparison&&filtered.length>=2&&filtered.length===kept.size){
        ui.comparing=filtered.slice(0,Math.min(2,compare)).map(row=>row.rowId);
      }
      const shown=()=>ui.comparing.flatMap(id=>inView.has(id)?[inView.get(id)]:[]);
      const heading=el('div','cp-compare-title'),meter=el('span'),clear=control(tr('清空选择','Clear selection'),'cp-neutral',()=>{
        ui.comparing=[];rememberComparison();compareVisible(filtered);
        (picker.querySelector('input:enabled')??search).focus();
      });
      const modeButton=control('','cp-neutral cp-compare-mode',()=>{
        showNumbers=!showNumbers;
        if(selectionKey)try{sessionStorage.setItem(selectionKey+':numbers',String(showNumbers));}catch{}
        draw();
      });
      modeButton.dataset.testid='comparison-mode';modeButton.hidden=true;
      meter.setAttribute('role','status');heading.append(el('strong','',tr('勾选对比','Compare')),meter,modeButton,clear);
      const options=el('div','cp-compare-options');options.setAttribute('role','group');options.setAttribute('aria-label',tr('勾选对比','Compare'));
      const hint=el('p','cp-compare-note');hint.setAttribute('role','status');
      const controls=[];
      const names=new Map();for(const r of rows)names.set(r[primary.id],(names.get(r[primary.id])??0)+1);
      const hidden=rows.filter(r=>ui.comparing.includes(r.rowId)&&!inView.has(r.rowId));
      const caption=row=>{
        const base=display(primary,row[primary.id])||noun;
        return names.get(row[primary.id])>1||!row[primary.id]?`${base} · #${rows.indexOf(row)+1}`:base;
      };
      for(const row of [...filtered,...hidden]){
        const id=row.rowId,base=caption(row);
        const name=inView.has(id)?base:base+tr('（已筛除）',' (filtered out)');
        const label=el('label','cp-compare-choice'),check=el('input');check.type='checkbox';check.dataset.row=String(id);
        check.onchange=()=>{
          if(check.checked&&ui.comparing.length<compare)ui.comparing.push(id);
          else ui.comparing=ui.comparing.filter(key=>key!==id);
          rememberComparison();update();
          if(!inView.has(id)){label.remove();(options.querySelector('input:enabled')??clear).focus();}
        };
        controls.push({id,check});label.append(check,el('span','',name));options.append(label);
      }
      function draw(){
        const selected=shown();let message='';
        if(primary.kind==='text')for(const [i,row] of selected.entries())if(names.get(row[primary.id])>1)selected[i]={...row,[primary.id]:caption(row)};
        const index=selected.findIndex(r=>r.rowId===ui.edit);
        if(index>=0){
          try{
            const current=inView.get(ui.edit),draft={...current};
            for(const field of fields){const node=inputs.get(field.id).input;
              draft[field.id]=readCollectionValue(field,field.kind==='bool'?node.checked:node.value,zh);
              checkField(field,draft[field.id]);}
            if(fields.some(f=>f.atMost&&draft[f.id]>draft[f.atMost]))throw Error();
            if(fields.some(f=>draft[f.id]!==current[f.id])){
              if(primary.kind==='text'&&current[primary.id]===draft[primary.id])draft[primary.id]=selected[index][primary.id];
              selected[index]=draft;message=tr('图中包含正在编辑的数值，尚未保存。','Previewing unsaved values.');
            }
          }catch{message=tr('请补全有效数值，图中暂时保留已保存的记录。','Complete the inputs. Showing saved values for now.');}
        }else if(ui.edit!==null&&!inView.has(ui.edit))message=tr('正在编辑的记录不在当前筛选结果内。','The filter hides the record being edited.');
        else if(ui.edit!==null)message=tr('勾选正在编辑的记录，即可预览变化。','Select the record being edited to preview changes.');
        if(!selected.length){
          modeButton.hidden=true;
          void visual.show(chart,[]);
          if(!message)message=ui.comparing.length?tr('已选记录不在当前筛选结果内。','The chosen entries are hidden by the filter.'):tr(`最多同时对比 ${compare} 条。`,`Compare up to ${compare} entries at once.`);
        }else{
          const label=showNumbers?tr('查看图表','Show chart'):tr('查看数值','Show values');
          modeButton.textContent=label;modeButton.setAttribute('aria-label',label);
          void visual.show(chart,selected,{numbers:showNumbers,onReady:ready=>{modeButton.hidden=!ready;}});
        }
        if(!message&&ui.comparing.length===compare)message=tr(`最多同时对比 ${compare} 条，取消一项可换选。`,`Up to ${compare} at a time. Deselect one to change the comparison.`);
        hint.textContent=message;hint.hidden=!message;
      }
      function update(){
        for(const {id,check} of controls){check.checked=ui.comparing.includes(id);check.disabled=busy||(!check.checked&&ui.comparing.length>=compare);}
        clear.disabled=!ui.comparing.length||busy;
        const off=ui.comparing.length-shown().length;
        meter.textContent=`${ui.comparing.length} / ${compare}`+(off?tr(` · ${off} 条已筛除`,` · ${off} filtered out`):'');
        draw();
      }
      picker.hidden=!rows.length;picker.replaceChildren(heading,options,hint);
      form.oninput=()=>{if(!busy&&ui.edit!==null){clearTimeout(previewTimer);previewTimer=setTimeout(()=>{if(chart.isConnected)draw();},100);}};
      update();
    }
    app.append(top);
    const choices=[];
    if(fieldFilter){
      const field=fieldFilter,items=[...new Set((rows??[]).map(row=>row[field.id]))];
      if(rows&&!busy)ui.selected=ui.selected.filter(v=>items.includes(v));
      const filters=el('div','cp-values');filters.dataset.testid='collection-filter';
      filters.setAttribute('role','group');filters.setAttribute('aria-label',tr(`按${field.label}筛选`,`Filter by ${field.label}`));
      filters.append(el('strong','',field.label));
      const addChoice=(label,value,all=false)=>{
        const button=control(label,'cp-filter',()=>{
          ui.selected=all?[]:ui.selected.includes(value)?ui.selected.filter(v=>v!==value):[...ui.selected,value];
          ui.removing=null;results();
        });
        button.title=label;button.disabled=busy;filters.append(button);choices.push({button,value,all});
      };
      addChoice(tr('全部','All'),null,true);
      for(const v of items)addChoice(v===''?tr('未填写','Missing'):display(field,v),v);
      app.append(filters);
    }
    app.append(notice);if(map)app.append(map);
    if(picker)app.append(picker);
    if(chart){chart.dataset.testid='collection-visual';app.append(chart);}
    app.append(list);
    function results() {
      const board=states.length>1&&ui.layout==='board';
      const all=rows??[],filtered=matchingRows();
      const hasRows=all.length>0;
      app.classList.toggle('cp-blank',!hasRows);
      lookup.hidden=!hasRows&&!ui.search;
      top.hidden=!hasRows&&!board&&!ui.search&&!ui.filter&&!hide&&!csv&&!srt;
      art.toggleAttribute('hidden',hasRows&&(!!compare||look.mode!=='ledger'&&look.mode!=='catalog'&&look.mode!=='journal'));
      for(const {button,value,all} of choices)button.setAttribute('aria-pressed',String(all?!ui.selected.length:ui.selected.includes(value)));
      if(picker&&!busy&&rows)compareVisible(filtered);
      else if(chart&&!busy&&rows)void visual.show(chart,filtered);
      if(map)plotLocations(map,filtered,plot.fieldIds,primary.id,tr,id=>{
        const item=[...list.querySelectorAll('.cp-row')].find(r=>r.dataset.key===String(id));
        if(item){item.tabIndex=-1;item.focus();}
      });
      if(!rows){
        caption.textContent=tr('正在更新清单…','Updating list…');
        stat.replaceChildren();tabs.replaceChildren();list.replaceChildren();
        const message=el('p','cp-empty',tr('正在读取记录…','Loading records…'));
        message.setAttribute('role','status');list.append(message);return;
      }
      caption.textContent=hasRows?tr(`已记录 ${all.length} 条${noun}`,`${all.length} saved`):tr(`添加第一条${noun}`,`Add your first ${noun}`);
      if(ui.selected.length||hide&&filtered.length!==all.length)caption.textContent+=tr(` · 符合 ${filtered.length} 条`,` · ${filtered.length} matching`);
      if(all.length>=256)caption.textContent+=tr(' · 清单已满',' · List full');
      const quantities=calculation||plan.showTotals===false||gauge?[]:numeric.filter(f=>f!==money&&!filtered.some(row=>row[f.id]===null));
      if(quantities.length)caption.textContent+=' · '+tr('当前合计 ','Filtered totals ')+quantities.map(f=>
        f.label+' '+(f.kind==='money'?'¥'+formatMoney(totalsFor(filtered,f)):display(f,totalsFor(filtered,f)))).join(' · ');
      stat.replaceChildren();tabs.replaceChildren();list.replaceChildren();
      if(calculation) {
        stat.append(el('span','',tr('当前合计','Filtered total')),el('strong','',amount(totalsFor(filtered,calculation))));
      } else if(money&&plan.showTotals!==false) {
        stat.append(el('span','',tr('当前合计','Filtered total')),el('strong','',`¥${formatMoney(totalsFor(filtered,money))}`));
      } else if(states.length===2) {
        const n=all.filter(row=>row.status===states[1]).length;
        const ring=el('span','cp-ring');ring.style.setProperty('--progress',(all.length?n*100/all.length:0)+'%');
        stat.append(el('span','',states[1]),el('strong','',`${n} / ${all.length}`),ring);
      }
      app.classList.toggle('is-board',board);
      for(const btn of switches.children)btn.setAttribute('aria-pressed',String(btn.dataset.layout===ui.layout));
      const lanes=new Map();let dragged=null;
      list.setAttribute('role',board?'group':'list');
      if(board) {
        tabs.append(el('span','cp-drag-tip',plan.drag===false?tr('选择状态移动卡片','Move cards with the status selector'):tr('拖动卡片或选择状态','Drag a card or select its status')));
        for(const [index,status] of states.entries()) {
          const lane=el('section','cp-lane');lane.dataset.lane=index;lane.setAttribute('aria-label',status);
          const count=filtered.filter(r=>r.status===status).length;
          const heading=el(standalone?'h2':'h3','cp-lane-label',status);heading.append(el('span','',String(count)));
          const cards=el('div','cp-cards');cards.setAttribute('role','list');
          if(!count)cards.append(el('div','cp-empty-lane',ui.search?tr('暂无匹配','No match'):tr('暂无卡片','No cards')));
          lane.append(heading,cards);lanes.set(status,cards);list.append(lane);
          lane.addEventListener('dragover',event=>{
            if(!dragged||busy||dragged.status===status)return;
            event.preventDefault();event.dataTransfer.dropEffect='move';lane.classList.add('cp-target');
          });
          lane.addEventListener('dragleave',event=>{if(!lane.contains(event.relatedTarget))lane.classList.remove('cp-target');});
          lane.addEventListener('drop',event=>{
            if(!dragged||busy||dragged.status===status)return;
            event.preventDefault();lane.classList.remove('cp-target');
            commit('stage',{rowId:dragged.rowId,status});
          });
        }
      } else if(!states.length){
        if(browsing&&filtered.length===all.length)tabs.append(el('strong','',look.mode==='journal'?tr('最近记录','Recent entries'):tr('全部','All')));
        else tabs.append(el('strong','',tr(`记录 · ${filtered.length}`,`Records · ${filtered.length}`)));
      }
      else for(const [index,status] of ['',...states].entries()) {
        const label=status||tr('全部','All');
        const tab=control(label,'cp-filter',()=>{ui.filter=status;ui.removing=null;results();tabs.children[index]?.focus();});
        tab.setAttribute('aria-pressed',String(status===ui.filter));tab.dataset.status=status;
        tab.append(el('span','',status?all.filter(r=>r.status===status).length:all.length));
        tabs.append(mark(tab,`filter.${index}`,label));
      }
      if(!board&&!filtered.length&&all.length) {
        const empty=el('div','cp-empty');empty.append(icon(mode));
        empty.append(el('strong','',tr('没有匹配的记录','No matches')));
        empty.append(control(tr('清除筛选','Clear filters'),'cp-neutral',()=>{ui.filter=ui.search=search.value='';ui.selected=[];if(hide)ui.showAll=include.checked=true;results();}));
        list.append(empty);
      }
      const journal=browsing&&look.mode==='journal';
      const hits=collectionSearchResults(filtered,fields,ui.search);
      const selected=filtered.some(row=>row.rowId===ui.reading)?ui.reading:hits[0]?.row.rowId;
      for(const {row,exact} of hits) {
        const caption=captions.get(row.rowId);
        const stamp=`.g${data.collectionEpoch??0}`;
        const rowMark=(node,key,action,kind='button')=>mark(node,`${key}.${row.rowId}${stamp}`,`${caption} · ${action}`,key,kind);
        const line=el('div','cp-row');line.dataset.key=row.rowId;line.setAttribute('role','listitem');
        const name=calculation&&primary.kind!=='text'?`${calculation.label} #${row.rowId}`:
          display(primary,row[primary.id])||tr('未命名','Untitled');
        if(board&&!busy&&plan.drag!==false) {
          line.draggable=true;
          const grip=el('span','cp-grip');grip.setAttribute('aria-hidden','true');
          grip.title=tr('按住标题拖动','Drag by the title');line.append(grip);
          line.addEventListener('dragstart',event=>{
            if(event.target.closest('select,input,button')){event.preventDefault();return;}
            dragged=row;event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',name);
            line.classList.add('cp-lifted');
          });
          line.addEventListener('dragend',()=>{
            dragged=null;line.classList.remove('cp-lifted');
            for(const lane of list.children)lane.classList.remove('cp-target');
          });
        }
        if(states.length===2&&!board){
          const done=row.status===states[1];
          const target=states[Number(!done)];
          const check=el('input','cp-check');check.type='checkbox';check.checked=done;
          check.title=tr(`标记为${target}`,`Set to ${target}`);check.setAttribute('aria-label',`${name} · ${check.title}`);
          check.addEventListener('change',()=>commit('stage',{rowId:row.rowId,status:target}));
          line.append(rowMark(check,'stage',check.title,'field'));line.classList.toggle('is-done',done);
        }
        const info=el('div','cp-info');
        if(!board&&look.mode==='catalog'){
          const mark=el('span','cp-monogram',Array.from(String(name).trim())[0]??'');mark.setAttribute('aria-hidden','true');
          mark.style.setProperty('--cp-variant',String((Number(row.rowId)||0)%4*19)+'deg');line.append(mark);
        }
        const url=link&&publicAddress(row[link.fieldIds[1]]);
        if(card)renderCard(info,row,card,tr);
        else if(url){const a=el('a','cp-row-title',name);a.href=url;a.target='_blank';a.rel='noopener noreferrer';info.append(a);}
        else info.append(el('strong','cp-row-title',name));
        if(exact&&hits.length>1)info.append(el('span','cp-exact',tr(`${exact.label}完全匹配`,`Exact ${exact.label} match`)));
        if(gauge&&Number.isSafeInteger(row[gauge.atMost])&&row[gauge.atMost]>0){
          const meter=el('progress','cp-progress');meter.max=row[gauge.atMost];meter.value=row[gauge.id];
          meter.setAttribute('aria-label',name+' · '+gauge.label);meter.title=`${row[gauge.id]} / ${row[gauge.atMost]}`;
          info.append(meter);
        }
        const sub=el('div','cp-meta');
        if(calculation)sub.append(el('span','cp-row-math',expressionFor(row)));
        for(const f of fields) {
          if(f===primary||card?.fieldIds.includes(f.id)||row[f.id]===''||(!calculation&&f===money))continue;
          const item=el('span',`cp-meta-${f.kind}`);
          if(look.longText.includes(f.id))item.classList.add('cp-readable');
          if(board&&f.kind==='date')item.append(icon('calendar'));
          const detail=f.kind==='bool'?(row[f.id]?tr('是','Yes'):tr('否','No')):row[f.id]===null?tr('待补','Not set'):display(f,row[f.id]);
          if(item.classList.contains('cp-readable'))item.append(el('small','',f.label),document.createTextNode(detail));
          else item.append(document.createTextNode((board&&['date','choice'].includes(f.kind)?'':f.label+' · ')+detail));
          if(color?.fieldIds[0]===f.id&&validSwatch(row[f.id])){const chip=el('i','cp-dot');chip.style.backgroundColor=row[f.id];item.prepend(chip);}
          item.title=f.label;sub.append(item);
        }
        if(rate){
          const value=rateValue(rate,row[rate.fieldId]);
          sub.append(el('strong','cp-derived',rate.label+' · '+(value===null?tr('不足整分，待确定','Fractional cents pending'):'¥'+formatMoney(value))));
        }
        if(journal){
          if(!sub.childElementCount)sub.append(el('span','',tr('暂无正文','No details yet')));
          const current=row.rowId===selected;
          const head=info.querySelector('.cp-row-title');
          const title=control(name,'cp-read',()=>{
            ui.reading=row.rowId;results();
            [...list.querySelectorAll('.cp-row')].find(n=>n.dataset.key===String(row.rowId))?.querySelector('.cp-read')?.focus();
          });
          title.setAttribute('aria-expanded',String(current));head.replaceWith(title);
          line.classList.toggle('cp-current',current);
          if(!current){
            const first=fields.find(f=>f!==primary&&row[f.id]);
            if(first)info.append(el('span','cp-teaser',display(first,row[first.id])));
          }
          sub.hidden=!current;
        }
        if(sub.childElementCount)info.append(sub);
        info.dataset.referenceKey=String(row.rowId);
        line.append(mark(info,`entry.${row.rowId}${stamp}`,caption,'list','text'));
        if(calculation)line.append(el('strong','cp-amount',amount(row.result)));
        else if(money&&primary!==money)line.append(el('strong','cp-amount','¥'+formatMoney(row[money.id])));
        if(states.length===2&&!simple&&!board)line.append(el('span','cp-status',row.status));
        if(states.length>2||board){
          const stage=el('select','cp-stage');stage.setAttribute('aria-label',`${name} · ${tr('状态','Status')}`);
          for(const choice of states)stage.append(new Option(choice,choice,false,choice===row.status));
          stage.addEventListener('change',()=>commit('stage',{rowId:row.rowId,status:stage.value}));
          line.append(rowMark(stage,'stage',tr('状态','Status'),'field'));
        }
        const actions=el('div','cp-actions');
        if(ui.removing===row.rowId){
          actions.append(control(tr('取消','Cancel'),'cp-neutral',()=>{ui.removing=null;results();}),
            control(tr('确认删除','Confirm delete'),'cp-danger',()=>commit('remove',{rowId:row.rowId})));
        } else {
          if(calculation&&ui.paste===null)actions.append(control(tr('以此试算','Try a variant'),'cp-reuse',()=>{
            ui.edit=null;ui.pin=row.result;ui.removing=null;
            ui.examples={};ui.draft=Object.fromEntries(fields.map(f=>[f.id,display(f,row[f.id])]));
            ui.notice=tr('已带入原方案，保存将新增一条记录。','Values copied. Save to create a separate record.');
            focusForm();
          }));
          if(plan.edit&&ui.paste===null&&(!canBrowse||browsing)){
            const editButton=control(tr('编辑','Edit'),'cp-icon',()=>{
              if(canBrowse)ui.parked={draft:ui.draft,examples:ui.examples};
              ui.edit=row.rowId;ui.examples={};ui.draft=Object.fromEntries(fields.map(f=>[f.id,display(f,row[f.id])]));ui.removing=null;ui.notice='';focusForm();
            },'edit',true);
            editButton.dataset.editRow='';
            actions.append(rowMark(editButton,'edit',tr('编辑','Edit')));
          }
          if(plan.remove&&(!canBrowse||browsing))actions.append(rowMark(control(tr('删除','Delete'),'cp-icon',()=>{ui.removing=row.rowId;results();},'remove',true),'remove',tr('删除','Delete')));
        }
        if(actions.childElementCount)line.append(actions);
        (lanes.get(row.status)??list).append(line);
      }
      if(busy)for(const node of app.querySelectorAll('input,select,textarea,button'))node.disabled=true;
    }
    search.addEventListener('input',()=>{ui.search=search.value;ui.removing=null;results();});results();
    if(ui.focus&&!busy){
      const previous=browsing&&ui.returnTo!=null?[...list.querySelectorAll('.cp-row')].find(n=>n.dataset.key===String(ui.returnTo)):null;
      ui.returnTo=null;
      const target=previous?.querySelector('[data-edit-row]')??addEntry??(ui.paste!==null?app.querySelector('[name=paste]'):inputs.get(fields[0].id)?.input);
      ui.focus=null;queueMicrotask(()=>{if(app.isConnected)target?.focus();});
    }
    return app;
  }
  const captionFor=(rows,id)=>collectionCaptions(rows,fields,card?.fieldIds??[],noun).get(id);
  return {render,reset,preserveForm,snapshot,captionFor};
}

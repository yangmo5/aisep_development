import {worksheetFormula,worksheetRates} from './trial-guide.js';
import {worksheet,inputUnits,renderNumber,scaleInputs,sheetOrder} from '../shared/worksheet.js';

// A worksheet is a projection. Each stored row contains the original quantities,
// so changing a presentation preference never overwrites a measured value.
export function createWorksheetView({el,button,tr,submit,redraw,storageKey}){
  const tag=(node,id)=>{node.dataset.testid='ws-'+id;return node;};
  const group=(cls,...nodes)=>{const box=el('div','ws-'+cls);box.append(...nodes);return box;};
  const act=(id,label,run,primary=false)=>tag(button(label,primary?'primary small':'ghost small',run),id);
  let fields={},notice='',invalid='',nameInput;
  // Redraw installs the new form synchronously. A later callback would steal
  // focus from a field the user has already started editing.
  function showInputs(selectName=false){
    redraw();
    if(!nameInput?.isConnected)return;
    nameInput.focus();
    if(selectName)nameInput.select();
  }
  try{fields=JSON.parse(sessionStorage.getItem(storageKey))??{};}catch{}
  function keep(patch){Object.assign(fields,patch);try{sessionStorage.setItem(storageKey,JSON.stringify(fields));}catch{}}
  function reset(){fields={};keep({});notice=invalid='';}
  const dayText=n=>new Date(n*86400000).toISOString().slice(0,10);
  const today=()=>dayText(Math.floor((Date.now()-new Date().getTimezoneOffset()*60000)/86400000));
  function render({title:appTitle,surface:{plan,rows,additions=[]},last},busy,issue){
    const root=tag(el('section','ws-root'),'view');root.inert=busy;
    const plain=!plan.journal&&!plan.compare&&!plan.sum&&!plan.deduct&&!plan.scale&&!plan.increment;
    const featured=plan.display?.primary??plan.outputs.at(-1).key;
    root.dataset.mode=plain?'calculator':'worksheet';
    root.style.setProperty('--ws-accent',plan.display?.accent??'#196858');
    const editors=new Map();
    const {entries,count,total,remaining}=worksheet(plan,rows,additions),byKey=key=>plan.outputs.find(f=>f.key===key);
    const current=entries.find(e=>e.row.id===fields.editing)?.row;
    const extending=plan.increment&&entries.find(e=>e.row.id===fields.extending);
    const date=raw=>{
      const value=Date.parse(raw+'T00:00:00Z')/86400000;
      if(!Number.isInteger(value)||dayText(value)!==raw)throw Error(tr('请选择有效日期。','Select a valid date.'));
      return value;
    };
    const byDate=plan.inputs.some(f=>f.key==='effective')&&plan.inputs.some(f=>['created','fulfilled'].includes(f.key));
    const calendar=f=>byDate&&['effective','created','fulfilled'].includes(f.key)&&f.whole&&!(Number(f.max)<10000);
    const flag=f=>f?.whole&&+f.min===0&&+f.max===1&&(f.key===plan.pendingFlag?.key||f.key==='paid'||/(?:0\s*[=＝]|1\s*[=＝]|是否|已付|paid)/iu.test(f.label));
    const cell=(f,value,editing=false)=>{
      if(calendar(f))return dayText(value/1000);
      if(flag(f)){
        if(value===-1000)return editing?'':tr('待补充','Unknown');
        if(!editing)return value?tr('是','Yes'):tr('否','No');
      }
      return String(value/1000);
    };
    const unit=f=>calendar(f)||flag(f)?'':f.unit??'';
    const title=f=>[f.label,unit(f)].filter(Boolean).join(' · ');
    const formatted=(f,value)=>(f.prefix??(/[（(]1\s*[:：]\s*[xXnN][)）]/u.test(f.label)?'1:':''))+value;
    const info=el('details','ws-calculation');
    info.append(el('summary','',tr('查看计算方法','Show calculations')));
    if(plan.rateSchedule)info.append(el('p','',tr('原价计算','Base pricing')));
    for(const f of plan.outputs)info.append(el('p','',`${title(f)} = ${worksheetFormula(plan,f.formula,tr)}`));
    for(const line of worksheetRates(plan,tr))info.append(el('p','',line));
    const labelFor=row=>plan.rateSchedule?.[(row?.rateEdition??plan.rateSchedule.length)-1]?.dayLabel??plan.journal.date;
    function rateLine(row){
      const prices=plan.rateSchedule.slice(0,row.rateEdition??plan.rateSchedule.length);
      const last=prices.filter(r=>dayText(row.day)>=r.from).at(-1);
      const r=last??plan.rateSchedule[0],output=byKey(r.output);
      const factor=[...plan.inputs,...plan.outputs].find(f=>f.key===r.factor);
      return tr(`按${labelFor(row)}计价 · ${factor.label}单价 ${last?r.now:r.was} ${output.unit??''}`,
        `Based on ${labelFor(row)} · ${factor.label} rate ${last?r.now:r.was} ${output.unit??''}`).trim();
    }
    const showError=text=>{invalid=text;notice='';redraw();};
    function write(op,row,done,message){
      invalid=notice='';return submit({actionId:'action.interaction.'+op,input:Object.fromEntries(Object.entries(row).map(([k,v])=>[op+'.'+k,v]))},()=>{done?.();notice=message;});
    }
    function control(key,label,initial='',type='numeric',spec){
      const binary=flag(spec);
      const node=el('label','ws-field',label),field=el(binary?'select':'input','ws-input');
      if(binary)for(const [v,name] of [['',tr('请选择','Choose')],['0',tr('否','No')],['1',tr('是','Yes')]]){
        const option=el('option','',name);option.value=v;field.append(option);
      }
      if(type==='date')field.type='date';
      field.name=key;field.autocomplete='off';field.value=fields[key]??initial;
      editors.set(key,field);
      if(extending&&spec)spec={...spec,min:0};
      if(spec){
        field.placeholder=spec.min!==undefined&&spec.max!==undefined?`${spec.min} – ${spec.max}`:spec.min!==undefined?`≥ ${spec.min}`:spec.max!==undefined?`≤ ${spec.max}`:tr('请输入','Enter value');
      }
      if(key==='name'||extending&&key===plan.inputs[0].key)nameInput=field;
      field.inputMode=type==='numeric'?'decimal':'text';let slider;
      field.oninput=()=>{keep({[key]:field.value});if(slider&&field.value)slider.value=field.value;invalid=notice='';update();};node.append(field);
      if((plan.compare||plan.display?.sliders?.includes(key))&&spec&&spec.min!==undefined&&spec.max!==undefined&&Number(spec.max)>Number(spec.min)){
        slider=tag(el('input','ws-slider'),'slider-'+key);slider.type='range';slider.min=spec.whole?Math.ceil(spec.min):spec.min;slider.max=spec.whole?Math.floor(spec.max):spec.max;slider.step=spec.whole?'1':'0.001';
        slider.value=field.value||spec.min;slider.setAttribute('aria-label',label+' · '+tr('调节','adjust'));
        slider.oninput=()=>{field.value=slider.value;field.oninput();};node.append(slider);
      }
      return node;
    }
    const preview=group('preview'),status=el('div','ws-message');status.setAttribute('role','status');
    const problem=(field,text)=>{editors.get(field.key)?.setAttribute('aria-invalid','true');throw Error(text);};
    const data=()=>{
      const values={};for(const f of plan.inputs){const val=calendar(f)?inputUnits(date(fields[f.key])):inputUnits(extending?(fields[f.key]||0):fields[f.key]??f.initial);
        if(val===null&&f.whole)problem(f,tr(`请填写「${f.label}」，需要整数。`,`Enter a whole number for ${f.label}.`));
        if(val===null)problem(f,tr(`请检查「${f.label}」，最多三位小数。`,`Check ${f.label}. Use up to three decimal places.`));
        if(f.whole&&val%1000!==0)problem(f,tr(`${f.label} 需要整数。`,`${f.label} must be a whole number.`));
        if(extending&&val<0)problem(f,tr(`${f.label} 不能为负数。`,`${f.label} cannot be negative.`));
        if(!extending&&f.min!==undefined&&val/1000<f.min)problem(f,tr(`${f.label} 不能小于 ${f.min}。`,`${f.label} must be at least ${f.min}.`));
        if(f.max!==undefined&&val/1000>f.max)problem(f,tr(`${f.label} 不能大于 ${f.max}。`,`${f.label} must be at most ${f.max}.`));
        values[f.key]=val;
      }
      for(const [i] of (plan.notes??[]).entries())values['memo'+i]=fields['memo'+i]?.trim()??'';
      if(plan.journal)values.day=date(fields.day??today());
      if(extending){
        if(values.day<extending.row.day)throw Error(tr('追加日期不能早于首次记录。','Choose a date on or after the first entry.'));
        if(!plan.inputs.some(f=>values[f.key]>0))throw Error(tr('至少填写一项新增量。','Enter at least one positive amount.'));
        return {...values,id:crypto.randomUUID(),parent:extending.row.id};
      }
      if(plan.journal&&!fields.name?.trim())throw Error(tr(`请输入${plan.journal.item}名称。`,`Name this ${plan.journal.item}.`));
      return {...values,id:current?.id??crypto.randomUUID(),name:fields.name?.trim()||tr(`方案 ${entries.length+1}`,`Plan ${entries.length+1}`)};
    };
    function breakdown(entry,index){
      const values=group('results');
      if(plan.rateSchedule)values.append(tag(el('span','ws-rate',rateLine(entry.row)),index+'-rate'));
      function record(k,name,value,unit){
        const figure=group('amount',tag(el('strong','',value),index+'-'+k));if(unit)figure.append(el('span','',unit));
        if(/^(cm²|cm2|平方厘米|mm²|mm2|平方毫米)$/.test(unit))figure.append(el('span','ws-meta',`≈ ${(Number(value)/(/^(cm|平方厘)/.test(unit)?10000:1e6)).toFixed(2)} m²`));
        const result=group('result',el('span','ws-label',name),figure);
        const live=index==='live';
        if(live)result.dataset.trialRule='worksheet.output.'+k;
        result.dataset.referenceKey=live?JSON.stringify(['live',k,value]):'saved.'+k;
        result.setAttribute('aria-label',[live?'':entry.row.name,name,value,unit].filter(Boolean).join(' '));
        if(k===featured)result.classList.add('ws-featured');
        if(entry.precision&&Object.hasOwn(entry.precision,k)){
          const source=entry.precision[k];
          result.append(el('span','ws-limit',source?tr(`按 ${source} 继续计算`,`Uses ${source} in the next step`):tr('后续按未舍入值计算','Full precision used below')));
        }
        const limit=entry.limits?.find(item=>item.key===k);
        if(limit){
          const at=[limit.value,unit].filter(Boolean).join(' ');
          result.append(el('span','ws-limit',limit.type==='min'?tr(`按下限 ${at} 计算`,`Minimum of ${at} applied`):tr(`按上限 ${at} 计算`,`Capped at ${at}`)));
        }
        values.append(result);
      }
      for(const f of plan.outputs)record(f.key,f.label,formatted(f,entry.text[f.key]),f.unit);
      if(entry.band)record('band',tr('范围判断','Range'),entry.band,'');
      if(entry.suggested)record('suggested',tr('建议购买','Suggested purchase'),entry.suggested,byKey(plan.roundUp.value).unit);
      if(entry.missing)for(const {value,count} of plan.deduct){
        record('missing-'+value,tr('缺口 · ','Missing · ')+byKey(value).label,entry.missing[value],byKey(value).unit);
        record('needed-'+count,tr('补买 · ','Purchase · ')+byKey(count).label,entry.needed[count],byKey(count).unit);
      }
      return values;
    }
    const compute=proposed=>{
      if(extending)return worksheet(plan,rows,[...additions,proposed]).entries.find(e=>e.row.id===proposed.parent);
      if(current&&additions.some(a=>a.parent===current.id&&a.day<proposed.day))throw Error(tr('首次日期不能晚于追加记录。','The start date cannot follow an addition.'));
      const row={switched:false,credit:false,...current,...proposed};
      if(plain)return worksheet(plan,[row]).entries[0];
      return worksheet(plan,current?rows.map(r=>r.id===current.id?row:r):[...rows,row],additions).entries.find(e=>e.row.id===row.id);
    };
    const explain=e=>e.message==='ZERO_DIVISOR'?tr('除数不能为 0。','Cannot divide by zero.'):e.message;
    function blankResults(){
      const pending=group('results');
      for(const f of plan.outputs){
        const item=group('result',el('span','ws-label',f.label),group('amount',el('strong','','—'),el('span','',f.unit??'')));
        item.dataset.trialRule='worksheet.output.'+f.key;
        item.dataset.referenceKey='empty.'+f.key;
        item.setAttribute('aria-label',title(f));
        if(f.key===featured&&preview.dataset.state==='pending')item.classList.add('ws-featured');
        pending.append(item);
      }
      preview.append(pending);
    }
    function update(){
      preview.replaceChildren();preview.dataset.state='pending';
      for(const field of editors.values())field.removeAttribute('aria-invalid');
      if(!extending&&!current&&plan.inputs.some(f=>f.initial===undefined&&!String(fields[f.key]??'').trim())){
        blankResults();
        if(plan.inputs.length>1){
          const missing=plan.inputs.filter(f=>f.initial===undefined&&!String(fields[f.key]??'').trim()).map(f=>f.label).join(tr('、',', '));
          preview.append(el('span','ws-muted',tr(`待填 · ${missing}`,`Required · ${missing}`)));
        }
      }else try{const entry=compute(data());preview.dataset.state='ready';preview.append(breakdown(entry,'live'));}
      catch(e){preview.dataset.state='invalid';blankResults();preview.append(el('span','ws-muted',explain(e)));}
      preview.setAttribute('role','status');
      const error=invalid||issue||(last?.status==='denied'&&last.notices?.[0]);
      status.classList.toggle('bad',!!error);status.dataset.testid=error?'ws-error':'ws-status';status.textContent=error&&preview.querySelector('.ws-muted')?.textContent===error?'':error||notice||'';
    }
    if(plan.journal?.total){
      const target=byKey(plan.journal.total);
      const heading=tr(`共 ${count} 笔 · ${target.label}合计`,`${count} entries · Total ${target.label}`);
      root.append(group('summary',el('span','',heading),tag(el('strong','',`${total} ${target.unit??''}`.trim()),'summary')));
    }
    if(plan.sum)root.append(group('summary',el('span','',tr('已选方案 · 合计','Selected · Total')),tag(el('strong','',`${count} · ${total} ${byKey(plan.sum).unit??''}`.trim()),'summary')));
    if(plan.deduct){
      const stock=group('stock',el('strong','',tr('余量盘点','Stock count'))),controls=group('form');
      const balances=group('balances');plan.deduct.forEach(({value},i)=>{
        const f=byKey(value);controls.append(control('balance'+(i+1),title(f),'0'));
        if(remaining[value])balances.append(group('amount',el('span','',f.label),tag(el('strong','',renderNumber(remaining[value],f.digits)),'left-'+value),el('span','',f.unit??'')));
      });
      controls.append(act('credit',tr('更新余量','Set balances'),()=>{
        const values={id:crypto.randomUUID()};for(let i=1;i<=plan.deduct.length;i++){
          const k='balance'+i,v=inputUnits(fields[k]??0);if(v===null||v<0)return showError(tr('请输入非负余量。','Enter nonnegative balances.'));values[k]=v;
        }
        return write('credit',values,()=>keep(Object.fromEntries(plan.deduct.map((_,i)=>['balance'+(i+1),'0']))),tr('盘点已保存，确认新方案时扣减。','Balances saved. Confirm a new plan to consume stock.'));
      }));stock.append(balances,controls);root.append(stock);
    }
    const form=group('form');form.dataset.trialRule='worksheet.inputs';
    const name=extending?null:control('name',plan.journal?tr(plan.journal.item+'名称',plan.journal.item+' name'):tr('方案名称','Plan name'),'', 'text');
    if(name&&!plain)form.append(name);
    if(plain)nameInput.placeholder=tr('选填','Optional');
    if(plan.journal)form.append(control('day',labelFor(current),today(),'date'));
    if(plan.band){const b=plan.band;info.append(el('p','',`${byKey(b.value).label} · ${b.labels[1]} ${b.min}–${b.max} ${byKey(b.value).unit??''} `+tr('（含两端，按未舍入值判断）','(inclusive, before rounding)')));}

    for(const f of plan.inputs)form.append(control(f.key,(extending?'+ ':'')+title(f),extending?'0':calendar(f)?'':f.initial,calendar(f)?'date':'numeric',f));
    for(const [i,label] of (plan.notes??[]).entries())form.append(control('memo'+i,/可选|选填|optional/iu.test(label)?label:label+tr('（选填）',' (optional)'),'','text'));
    const clear=()=>{fields={};keep({});};
    const save=act('save',extending?tr('确认追加','Add amounts'):current?tr('保存修改','Update plan'):tr('确认保存','Save estimate'),()=>{
      if(plan.compare&&!fields.name?.trim())return showError(tr('请给这组参数起个名字。','Name these settings.'));
      let proposed;try{proposed=data();compute(proposed);}catch(e){return showError(explain(e));}
      if(extending)return write('increment',proposed,clear,tr('已追加，结果已按合计量重算。','Added and recalculated.'));
      return write(current?'edit':'run',proposed,()=>{if(plan.journal)return clear();keep({editing:null,name:'',...(plan.compare?{selected:[...selected,proposed.id].filter((v,i,a)=>a.indexOf(v)===i).slice(0,plan.compare)}:{})});},tr('已保存。','Saved.'));
    },true);
    const cancel=act('cancel',current||extending?tr('取消修改','Cancel edit'):tr('清空输入','Clear inputs'),()=>{clear();invalid=notice='';redraw();});
    if(plain){
      const heading=group('title',el('h2','',appTitle||tr('试算','Estimate')));
      if(current)heading.append(el('span','ws-eyebrow',tr('修改方案','Edit estimate')));
      const line=group('top',heading,info);
      const actions=group('actions',name,save,cancel,status);
      const card=group('calculator',line,form,preview,actions);
      card.setAttribute('aria-label',appTitle||tr('试算','Estimate'));root.append(card);
    }else{
    root.append(group('top',el('h2','',extending?`${plan.increment} · ${extending.row.name}`:plan.journal?(current?(plan.increment?tr('修改首笔','Edit first entry'):tr('修改记录','Edit entry')):tr('新建','New ')+plan.journal.item):current?tr('修改方案','Edit plan'):tr('新建试算','New estimate')),info),form,preview,group('actions',save,cancel,status));
    }
    if(plan.clipboard){
      const report=tag(el('div','ws-message'),'copy-status');report.setAttribute('role','status');
      const copy=act('clipboard',tr('复制当前参数','Copy parameters'),async()=>{
        let values;try{values=data();compute(values);}catch(e){return showError(explain(e));}
        const text=plan.inputs.map(f=>`${f.label}  ${cell(f,values[f.key])} ${unit(f)}`.trim()).join('\n');
        copy.disabled=true;report.replaceChildren();
        try{
          await navigator.clipboard.writeText(text);
          report.textContent=tr('已复制到剪贴板','Copied to clipboard');
        }catch{
          const field=el('textarea','ws-input');field.readOnly=true;field.value=text;field.rows=4;
          const message=tr('浏览器没有允许复制。可选中下方参数手动复制。','Clipboard unavailable. Select the parameters below to copy manually.');
          field.setAttribute('aria-label',message);report.append(message,field);field.select();
        }finally{copy.disabled=false;}
      });
      form.addEventListener('input',()=>report.replaceChildren());
      root.append(group('actions',copy,report));
    }
    const selected=Array.isArray(fields.selected)?fields.selected.filter(id=>entries.some(e=>e.row.id===id)):[];
    if(plan.compare&&selected.length){
      const chosen=selected.map(id=>entries.find(e=>e.row.id===id)),table=tag(el('table','ws-compare'),'compare');
      const row=(name,cell)=>{const line=el('tr','');line.append(el('th','',name));for(const e of chosen)line.append(el('td','',cell(e)));table.append(line);};
      row(tr('并排对比','Compare'),e=>e.row.name);
      for(const f of plan.inputs)row(title(f),e=>cell(f,e.row[f.key]));
      for(const f of plan.outputs)row(title(f),e=>formatted(f,e.text[f.key]));
      for(const [i,label] of (plan.notes??[]).entries())row(label,e=>e.row['memo'+i]||'—');
      root.append(group('compare-wrap',table));
    }
    function load(row,copy=false){
      const inputs=Object.fromEntries(plan.inputs.map(f=>[f.key,cell(f,row[f.key],true)]));
      for(const [i] of (plan.notes??[]).entries())inputs['memo'+i]=row['memo'+i];
      keep({...inputs,...(plan.journal?{day:dayText(row.day),extending:null}:{}),name:row.name+(copy?tr(' 副本',' copy'):''),editing:copy?null:row.id});invalid=notice='';showInputs(copy);
    }
    const order=plan.sort&&fields.$sort;
    if(entries.length){
      const heading=group('top',el('h2','',tr(`已保存 · ${entries.length}`,`Saved · ${entries.length}`)));
      if(plan.sort){
        const field=byKey(plan.sort.value).label,next=order==='asc'?'desc':order==='desc'?'asc':plan.sort.order;
        const label=order?`${field} ${order==='desc'?'↓':'↑'}`:tr(`按${field}排序`,`Sort by ${field}`);
        const toggle=act('sort',label,()=>{keep({$sort:next});redraw();});
        toggle.setAttribute('aria-label',tr(`按${field}${next==='desc'?'降':'升'}序`,`Sort by ${field} ${next==='desc'?'descending':'ascending'}`));
        heading.append(toggle);
        if(order)heading.append(act('unsort',tr('恢复保存顺序','Reset order'),()=>{keep({$sort:null});redraw();}));
      }
      root.append(heading);
    }
    sheetOrder(entries,order).forEach(i=>{
      const e=entries[i],{row}=e,head=group('top',el('strong','',row.name));
      if(plan.pendingFlag&&row[plan.pendingFlag.key]===-1000)head.append(el('span','ws-meta',tr(`待补充「${plan.inputs.at(-1).label}」，暂留原结果`,'Missing condition. Previous result shown.')));
      if(plan.formulaHistory&&row.rateEdition<plan.formulaHistory.length)head.append(el('span','ws-meta',tr('保留原计算规则','Original calculation retained')));
      if(plan.sum||plan.roundUp){
        const label=el('label','ws-option'),toggle=tag(el('input',''),'switch'+i);toggle.type='checkbox';toggle.checked=plan.sum?!row.switched:row.switched;
        toggle.onchange=()=>write('switch',{id:row.id,value:!row.switched},null,tr('已更新。','Updated.'));
        label.append(toggle,plan.sum?tr('参与汇总','Include in total'):tr(`按 ${plan.roundUp.step} ${byKey(plan.roundUp.value).unit??''} 向上取整`,`Round up to ${plan.roundUp.step} ${byKey(plan.roundUp.value).unit??''}`));head.append(label);
      }
      if(plan.compare){
        const label=el('label','ws-option'),toggle=tag(el('input',''),'compare'+i);toggle.type='checkbox';toggle.checked=selected.includes(row.id);
        toggle.onchange=()=>{if(toggle.checked&&selected.length>=plan.compare)return showError(tr(`最多同时对比 ${plan.compare} 组。`,`Compare up to ${plan.compare} plans.`));
          keep({selected:toggle.checked?[...selected,row.id]:selected.filter(id=>id!==row.id)});invalid=notice='';redraw();};
        label.append(toggle,tr('对比','Compare'));head.append(label);
      }
      if(plan.compare||plan.copy)head.append(act('copy'+i,tr('复制','Copy'),()=>load(row,true)));
      if(plan.journal)head.append(el('span','ws-meta',dayText(row.day)));
      if(plan.increment)head.append(act('add'+i,plan.increment,()=>{
        clear();keep({extending:row.id,day:dayText(Math.max(row.day,date(today())))});invalid=notice='';showInputs();
      },true));
      if(plan.compare||plan.journal?.remove){
        head.append(act('remove'+i,tr('删除','Delete'),()=>{
          if(!confirm(tr(`确定删除「${row.name}」？`,`Delete “${row.name}”?`)))return;
          write('remove',{id:row.id},()=>plan.journal?clear():keep({selected:selected.filter(id=>id!==row.id),...(current===row?{editing:null}:{})}),tr('已删除。','Deleted.'));
        }));
      }
      head.append(act('edit'+i,e.needed?tr('另存方案','Copy'):e.events?.length?tr('修改首笔','Edit first entry'):tr('修改','Edit'),()=>load(row,!!e.needed)));
      if(plan.scale){
        const basis=plan.inputs.find(f=>f.key===plan.scale.basis),input=tag(el('input','ws-input'),'scale-input'+i);
        input.inputMode='decimal';input.value=fields.scaleValues?.[row.id]??String(row[basis.key]/1000);
        input.oninput=()=>keep({scaleValues:{...fields.scaleValues,[row.id]:input.value}});
        const label=el('label','ws-field',tr('新的','New ')+title(basis));label.append(input);
        const apply=act('scale'+i,tr('换算到新方案','Scale into a new plan'),()=>{
          let values;try{values=scaleInputs(plan,row,input.value);}catch{return showError(tr('请检查新的基准量和换算结果是否在允许范围内。','Check the new base amount and the ranges of the scaled values.'));}
          const next=Object.fromEntries(plan.inputs.map(f=>[f.key,String(values[f.key]/1000)]));
          for(const [j] of (plan.notes??[]).entries())next['memo'+j]=row['memo'+j];
          keep({...next,editing:null,name:`${row.name} · ${values[basis.key]/1000}${basis.unit??''}`,...(plan.compare?{selected:[row.id]}:{})});
          invalid='';notice=tr('已换算，请核对后保存。','Scaled. Review and save as a new plan.');showInputs(true);
        });head.append(group('scale',label,apply));
      }
      const meta=el('details','ws-inputs');meta.append(el('summary','',tr('查看输入','View inputs')),el('p','',plan.inputs.map(f=>`${f.label} ${cell(f,row[f.key])} ${unit(f)}`).join(' · ')));
      const card=group('entry',head);card.dataset.id=row.id;
      head.firstChild.dataset.referenceKey='estimate.name';
      if(plan.increment){
        const lines=[row,...e.events],quantities=r=>plan.inputs.map(f=>`${f.label} ${r[f.key]/1000} ${f.unit??''}`).join(' · ');
        tag(meta,'history'+i);meta.replaceChildren(el('summary','',tr(`明细 · ${lines.length} 笔`,`History · ${lines.length}`)));
        for(const [j,line] of lines.entries())meta.append(el('p','',`${dayText(line.day)} · ${j?plan.increment:tr('首笔','Initial')} · ${quantities(line)}`));
        card.append(tag(el('p','ws-meta',quantities(e.combined)),'combined'+i));
      }
      card.append(breakdown(e,i),meta);root.append(card);
    });
    update();return root;
  }
  return {render,reset};
}

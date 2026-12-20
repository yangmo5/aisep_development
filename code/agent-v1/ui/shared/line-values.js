import {toCents,moneyText} from './approval-request.js';

// Decimal amounts always travel as safe integers. A draft retains exactly what
// was typed until validation. Only the command computes the persisted total.
export function amountLabel(value,unit){
  if(unit!=='hundredths'||!Number.isSafeInteger(value))return String(value??'');
  const raw=moneyText(value);return raw.includes('.')?raw:raw+'.00';
}
export function lineValues(items,unit){
  if(!Array.isArray(items)||!items.length||items.length>256)throw Error('lines');
  let total=0;
  const lines=items.map((item,index)=>{
    const name=String(item?.name??'').trim(),a=String(item?.amount??'').trim();
    const amount=unit==='hundredths'?toCents(a):/^\d+$/u.test(a)?Number(a):NaN;
    if(!name||!Number.isSafeInteger(amount)||amount<0||!Number.isSafeInteger(total+=amount))throw Object.assign(Error('line'),{index,column:name?'amount':'name'});
    return {name,amount};
  });
  return {lines,total};
}
export function lineText(items,unit){
  return Array.isArray(items)?items.map(item=>`${item.name} · ${amountLabel(item.amount,unit)}`).join('\n'):String(items??'');
}
export function visibleSummary(row,unit){
  return {...row,f1:amountLabel(row.f1,unit),f2:lineText(row.f2,unit)};
}
export function lineEditor({items,unit,caption,locale,change=()=>{}}){
  const tr=(zh,en)=>locale==='zh-CN'?zh:en;
  const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
  const empty=()=>({name:'',amount:''});
  const lines=Array.isArray(items)&&items.length?items.map(line=>({...empty(),...line})):[empty()];
  const frame=node('fieldset',null,'line-editor'),body=node('div'),foot=node('div',null,'line-foot');
  const total=node('output'),more=node('button',tr('添加一项','Add item'));
  more.type='button';total.setAttribute('aria-live','polite');foot.append(more,total);
  const title=node('legend',caption);
  frame.append(title,body,foot);
  const update=()=>{
    let n;try{n=lineValues(lines,unit).total;}catch{n=null;}
    total.textContent=tr('合计 ','Total ')+(n==null?'—':amountLabel(n,unit));
    more.disabled=lines.length>=256;
  };
  const save=()=>{update();change(lines.map(line=>({...line})));};
  function draw(focus){
    body.replaceChildren();
    for(const [i,item] of lines.entries()){
      const row=node('div',null,'line-item');
      for(const key of ['name','amount']){
        const input=node('input'),number=key==='amount';input.type='text';input.required=true;
        input.dataset.column=key;input.autocomplete='off';input.value=item[key]??'';
        input.placeholder=number?unit==='hundredths'?'0.00':'0':tr('项目名称','Item');
        const label=number?tr('数值','Amount'):tr('项目名称','Item');
        input.setAttribute('aria-label',tr(`第 ${i+1} 项${label}`,`${label} ${i+1}`));
        if(number)input.inputMode=unit==='hundredths'?'decimal':'numeric';
        input.addEventListener('input',()=>{input.removeAttribute('aria-invalid');item[key]=input.value;save();});row.append(input);
      }
      const remove=node('button','×');remove.type='button';remove.disabled=lines.length===1;
      remove.setAttribute('aria-label',tr(`删除第 ${i+1} 项`,`Remove item ${i+1}`));
      remove.onclick=()=>{lines.splice(i,1);save();draw(Math.min(i,lines.length-1));};row.append(remove);body.append(row);
    }
    if(focus!=null)body.children[focus].querySelector('input').focus();update();
  }
  more.onclick=()=>{lines.push(empty());save();draw(lines.length-1);};draw();
  const read=()=>{try{return lineValues(lines,unit).lines;}catch(error){
    const invalid=body.children[error.index]?.querySelector(`[data-column="${error.column}"]`);
    invalid?.setAttribute('aria-invalid','true');invalid?.focus();
    throw Error(unit==='hundredths'?tr('请填写项目名称和非负数值，最多保留两位小数。','Enter a name and a nonnegative value with up to two decimal places.'):
      tr('请填写项目名称和非负整数。','Enter a name and a nonnegative whole number.'));
  }};
  return {frame,read};
}
export function lineEditorSource(){
  return [toCents,moneyText,amountLabel,lineValues,lineText,visibleSummary,lineEditor].join('\n');
}

import {formatMoney} from './collection-prototype.js';
export function openRateReview({el,button,tr,api,url,working,text,onApplied}){
  const dialog=el('dialog',{class:'studio-rule-dialog','aria-labelledby':'rate-title'});
  const preview=el('div',{class:'rule-preview'}),status=el('p',{role:'status',text:tr('正在计算…','Calculating…')});
  const choices=el('div',{class:'rule-actions',hidden:true});
  const original=text;
  function choose(cn,en){
    if(busy)return;
    const zh=/\p{Script=Han}/u.test(original);
    text=original.trim()+(/[.!。！]$/u.test(original.trim())?'':zh?'。':'.')+'\n'+(zh?cn+'。':en+'.');
    choices.hidden=true;void run(false);
  }
  choices.append(button(tr('四舍五入到分','Round to nearest cent'),()=>choose('四舍五入到分','Round to nearest cent')),
    button(tr('舍去不足一分','Truncate fractional cents'),()=>choose('舍去不足一分','Truncate fractional cents')));
  const close=button(tr('取消','Cancel'),()=>dialog.close());
  const apply=button(tr('采用','Apply'),()=>void run(true),{primary:true,testId:'rate-apply'});
  const requestId='apply.'+crypto.randomUUID();let receipt,busy=false;
  apply.hidden=true;
  async function run(adopt){
    if(busy||!dialog.open)return;
    busy=true;apply.disabled=true;close.disabled=adopt;
    try{
      const body={mode:adopt?'adopt':'preview',working,text,...(adopt?{receipt,requestId}:{})};
      const data=await api(url,{method:'POST',body});if(!dialog.open)return;
      if(adopt){dialog.close();await onApplied(data,text);return;}
      receipt=data.receipt;
      const {rate,values,unresolved}=data;
      preview.replaceChildren();choices.hidden=!unresolved;
      preview.append(el('strong',{text:`${rate.label} · ${rate.percent}%`}),el('p',{text:tr(`保留原价${rate.exported?'，导出 CSV 时附上新列':''}。`,`Original prices stay unchanged${rate.exported?', with the new column included in CSV':''}.`)}));
      for(const v of values)preview.append(el('p',{text:`#${v.rowId}　¥${formatMoney(v.original)}　→　${v.computed===null?tr('需要确定舍入方式','Choose how to round'):'¥'+formatMoney(v.computed)}`}));
      const policy=rate.rounding==='nearest'?tr('四舍五入到分。','Rounded to the nearest cent.'):rate.rounding==='truncate'?tr('舍去不足一分。','Fractional cents truncated.'):
        tr('以后遇到不足整分时，会保留原价并标注待定。','Future fractional cents will remain undecided.');
      status.textContent=unresolved?tr(`有 ${unresolved} 条价格不足整分。请选择计算方式，再核对预览。`,`Choose how to round ${unresolved} fractional amounts and review the result.`):
        tr(`已有 ${data.count} 条记录。${policy}`,`${data.count} existing records. ${policy}`);
      apply.hidden=!receipt;
    }catch(e){status.textContent=e.message;apply.hidden=true;}
    finally{busy=false;apply.disabled=false;close.disabled=false;}
  }
  dialog.append(el('h2',{id:'rate-title',text:tr('预览价格变化','Preview price change')}),el('p',{text}),preview,status,choices,el('div',{class:'rule-actions'},close,apply));
  dialog.addEventListener('cancel',e=>{if(busy&&receipt)e.preventDefault();});
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.append(dialog);dialog.showModal();void run(false);
}

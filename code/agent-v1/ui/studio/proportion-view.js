import {allocate,parseQuantity,scaled,weightedResults} from '../shared/proportion.js';
import {cents} from './sheet-model.js';

export function createProportionView({tr,el,button,redraw,storageKey,submit}){
  let draft={},error='',message='';
  try{draft=JSON.parse(sessionStorage.getItem(storageKey))||{};}catch{}
  const initial=()=>[{label:'',value:''},{label:'',value:''}];
  function keep(patch={}){Object.assign(draft,patch);try{sessionStorage.setItem(storageKey,JSON.stringify(draft));}catch{}}
  function reset(){draft={};error=message='';keep();}
  function open(batch){error=message='';draft={batch,sort:draft.sort};keep();redraw();}
  const tag=(node,id)=>{node.dataset.testid='qty-'+id;return node;};
  const action=(id,title,fn,primary=false)=>tag(button(title,primary?'primary small':'ghost small',fn),id);
  const box=(name,...children)=>{const node=el('div','qt-'+name);node.append(...children);return node;};
  const whole=value=>/^\d+$/.test(value)&&Number.isSafeInteger(+value)&&+value>0?+value:null;
  const money=n=>(n/100).toFixed(2);
  function render({surface,title:projectTitle},busy,issue){
    const {rows,plan,locks=[]}=surface,pay=plan.kind==='apportion',split=plan.splitTotal===true;
    const groups=Map.groupBy(rows,r=>r.batchId),current=draft.batch==='new'?null:groups.has(draft.batch)?draft.batch:[...groups.keys()].at(-1);
    const saved=[...(groups.get(current)??[])].sort((a,b)=>a.ordinal-b.ordinal),source=saved[0],lock=locks.find(l=>l.id===current);
    const selected=pay&&!!source;
    const displayQuantity=value=>{
      if(value===null||value===undefined||value==='')return '';
      const n=BigInt(value),whole=n/1000000n,rest=String(n%1000000n).padStart(6,'0').replace(/0+$/u,'');
      return String(whole)+(rest?'.'+rest:'');
    };
    const base=source?.base||'',goal=source?(pay?money(source.target):split?displayQuantity(source.target):String(source.target)):'';
    const items=source?saved.map(r=>({label:r.label,value:split?displayQuantity(r.quantity):scaled(r.quantity)})):(draft.items??=initial());
    const root=tag(el('section','qt-view'),'view');root.inert=busy;
    if(split)root.classList.add('qt-portions');
    const title=pay?tr('按比例分摊','Proportional allocation'):split?projectTitle||tr('按比例分配','Split by ratio'):tr('等比例换算','Scale quantities');
    const bar=box('bar',el('strong','qt-title',title));
    if(groups.size){
      const history=tag(el('select','qt-history'),'history');history.setAttribute('aria-label',tr('查看已存记录','Saved calculations'));
      let i=0;for(const [key,parts] of groups){const status=pay?(locks.some(l=>l.id===key)?tr('已结算','Settled'):tr('试算','Draft')):split?tr('方案','Mix'):tr('原表','Source');
        history.append(new Option(`${status} ${++i} · ${parts[0].label}`,key,false,current===key));}
      if(!source)history.append(new Option(tr('新记录','New'),'new',false,true));
      history.onchange=()=>open(history.value);bar.append(history);
      if(source)bar.append(action('new',pay?tr('＋ 新试算','＋ New'):split?tr('＋ 新方案','＋ New mix'):tr('＋ 新建原表','＋ New list'),()=>open('new')));
    }
    root.append(bar);
    const info=el('div','qt-form'),body=el('div','qt-grid'),status=el('div','qt-status');status.setAttribute('role','status');
    const drawStatus=(text,bad=false)=>{status.textContent=text;status.classList.toggle('is-error',bad);status.dataset.testid=bad?'qty-error':'qty-status';};
    const field=(key,title,value,onChange,{readonly=false,number=true}={})=>{
      const input=el('input','qt-input');input.name=key;input.value=value;input.readOnly=readonly;input.autocomplete='off';
      input.setAttribute('aria-label',title);if(number)input.inputMode='decimal';input.placeholder=number?'0':title;
      input.oninput=()=>{error=message='';onChange(input.value);keep();compute();};return input;
    };
    const main=(key,title,value,readonly=false)=>{const label=el('label','qt-field',title),node=field(key,title,value,v=>draft[key]=v,{readonly});label.append(node);info.append(label);return node;};
    const baseSize=pay||split?null:main('base',tr('原'+plan.basis,'Original '+plan.basis),String(base||draft.base||''),!!source);
    const target=main('target',pay?tr('分摊总额（元）','Total (CNY)'):split?`${tr('总量','Total')} · ${plan.unit}`:tr('目标'+plan.basis,'Target '+plan.basis),draft.target??goal,selected);
    const scale=box('scale'),legend=box('legend');
    if(split)info.append(box('distribution',scale,legend));
    const alt=plan.compareTargets?main('alternate',tr('对照'+plan.basis,'Compare '+plan.basis),draft.alternate??''):null;
    const toolbar=box('bar',el('span','qt-muted',pay?`${plan.basis} · ${plan.unit}`:split?tr(`按${plan.basis}分配`,`Divide by ${plan.basis}`):tr(`原始用量 · ${plan.unit}`,`Base quantities · ${plan.unit}`)));
    if(plan.sortAmounts){const sort=tag(el('input'),'sort');sort.type='checkbox';sort.checked=Boolean(draft.sort);sort.onchange=()=>{keep({sort:sort.checked});compute();};
      const label=el('label','qt-check');label.append(sort,tr('按金额从少到多','Lowest amount first'));toolbar.append(label);}
    const headings=box('row qt-head',el('span','',plan.item),el('span','',split?plan.basis:plan.unit),el('span','',pay?tr('分摊额','Share'):split?plan.unit:tr('换算量','Target')));
    if(split&&plan.perUnit)headings.append(el('span','',plan.perUnit.name));
    if(alt)headings.append(el('span','',tr('对照量','Compare')));if(!source)headings.append(el('span'));
    root.style.setProperty('--qt-cols',`minmax(76px,1.3fr) minmax(62px,1fr) repeat(${(split&&plan.perUnit?1:0)+(alt?1:0)+1},minmax(70px,1fr))${!source?' 30px':''}`);
    body.append(headings);
    const editors=items.map((item,i)=>{
      const name=field('label-'+i,plan.item,item.label,v=>item.label=v,{readonly:!!source,number:false});
      const q=field('value-'+i,split?plan.basis:plan.unit,item.value,v=>item.value=v,{readonly:!!source});
      if(split){name.setAttribute('aria-label',`${i+1} · ${plan.item}`);q.setAttribute('aria-label',`${i+1} · ${plan.basis}`);}
      const out=el('output','qt-output'),extra=split&&plan.perUnit?el('output','qt-output'):null,second=alt?el('output','qt-output'):null;
      const line=box('row',name,q,out);if(extra)line.append(extra);if(alt)line.append(second);
      if(!source){const remove=action('remove-'+i,'×',()=>{items.splice(i,1);keep();redraw();});remove.setAttribute('aria-label',tr(`移除第 ${i+1} 项`,`Remove item ${i+1}`));remove.disabled=items.length===1;line.append(remove);}
      line.style.setProperty('--qt-color',`hsl(${(163+i*71)%360} 44% ${i%2?47:35}%)`);
      body.append(line);return {line,name,q,out,extra,second};
    });
    const total=box('total');const footer=box('bar');
    function compute(report=false){
      const from=pay?1:split?1:whole(baseSize.value),to=pay?cents(target.value):split?parseQuantity(target.value):whole(target.value),compare=alt?.value?whole(alt.value):null;
      let errorText=!from?tr('基准数量必须是正整数。','The base must be a positive integer.'):!to||to<=0?(pay?tr('请输入大于零、最多两位小数的总额。','Enter a positive total with at most two decimal places.'):tr('目标必须是正整数。','Enter a positive integer target.')):
        alt?.value&&!compare?tr('对照数量必须是正整数。','Comparison size must be a positive integer.'):'';
      const values=editors.map(({name,q,line,out,extra,second},i)=>{
        delete line.dataset.qtyRow;line.style.order='';out.textContent='—';out.removeAttribute('data-result');if(extra){extra.textContent='—';extra.removeAttribute('data-result');}if(second){second.textContent='—';second.removeAttribute('data-result');}
        const label=name.value.trim(),quantity=parseQuantity(q.value);
        if(!label||quantity===null)errorText||=tr(`请填写第 ${i+1} 行的${plan.item}和大于零的${split?plan.basis:plan.unit}，最多六位小数。`,`Row ${i+1} needs a name and a positive ${split?plan.basis:plan.unit}, up to six decimals.`);
        return {label,quantity,base:from,target:to,ordinal:i+1};
      });
      total.replaceChildren();scale.replaceChildren();legend.replaceChildren();
      if(split){
        errorText=target.value&&to===null?tr('总量必须大于零，最多六位小数。','Total must be positive with up to six decimals.'):'';
        target.setAttribute('aria-invalid',String(Boolean(errorText)));
        for(const [i,{q,name}] of editors.entries()){
          const invalid=!!q.value&&values[i].quantity===null;
          q.setAttribute('aria-invalid',String(invalid));
          if(invalid)errorText||=tr(`第 ${i+1} 行的${plan.basis}必须大于零，最多六位小数。`,`Row ${i+1} needs positive ${plan.basis}, up to six decimals.`);
        }
        if(!to||values.some(r=>!r.label||!r.quantity)){
          const hint=errorText||issue||(report?tr(`请填写总量和每行的${plan.item}及${plan.basis}。`,`Fill the total and each ${plan.item} and ${plan.basis}.`):'');
          legend.append(el('span','',tr(`填写后显示各项占比`,`Complete the rows to see their shares`)));
          drawStatus(hint,!!hint);return null;
        }
      }
      if(errorText){drawStatus(report?errorText:issue||'',Boolean(report||issue));return null;}
      const result=pay?allocate(values,lock?.last??plan.lastFirst):split?weightedResults(values,to,plan.digits??2,plan.perUnit):values;
      const ordered=pay&&draft.sort?[...result].sort((a,b)=>a.amount-b.amount||a.ordinal-b.ordinal):result;
      for(const [i,r] of ordered.entries()){
        const {line,out,extra,second}=editors[r.ordinal-1];line.style.order=i+1;line.dataset.qtyRow=r.label;
        out.dataset.result='';out.textContent=pay?money(r.amount):split?r.amount:scaled(r.quantity,from,to);
        if(split){
          const color=line.style.getPropertyValue('--qt-color');
          const bar=el('span'),tag=el('span','',`${r.label} ${r.percent}%`);
          bar.style.flex=String(r.quantity)+' 1 0';bar.style.backgroundColor=color;
          tag.style.setProperty('--qt-color',color);tag.title=tag.textContent;scale.append(bar);legend.append(tag);
        }
        if(extra){extra.dataset.result='';extra.textContent=r.extra;}
        if(compare){second.dataset.result='';second.textContent=scaled(r.quantity,from,compare);}
      }
      if(pay&&selected)for(const r of ordered)body.append(editors[r.ordinal-1].line);
      if(pay){const sum=result.reduce((acc,r)=>acc+r.amount,0);
        total.append(el('span','',tr('分摊合计','Allocated')),el('strong','',money(sum)),el('span','',tr(`差额 ${money(to-sum)}`,`Difference ${money(to-sum)}`)));}
      else if(split){
        total.append(el('span','',tr(`共 ${values.length} 项`,`Items · ${values.length}`)),el('strong','',`${displayQuantity(to)} ${plan.unit}`));
        if(plan.perUnit)total.append(el('span','',`1 ${plan.perUnit.name} = ${plan.perUnit.size} ${plan.unit}`));
      }
      else total.append(el('span','',`${from} → ${to}${compare?' / '+compare:''} · ${plan.unit}`));
      drawStatus(issue||error||message,!!(issue||error));return values;
    }
    if(!source){
      const more=action('add',split?tr(`＋ 添加${plan.item}`,`＋ Add ${plan.item}`):tr('＋ 加一行','＋ Add row'),()=>{items.push({label:'',value:''});keep();redraw();});
      more.disabled=items.length>=256;footer.append(more);
    }else if(split)footer.append(action('copy',tr('复制并调整','Edit a copy'),()=>{
      draft={items,target:target.value,batch:'new'};message=error='';keep();redraw();
    }));
    if(!selected)footer.append(action('save',pay?tr('保存试算','Save draft'):source?tr('保存为新版本','Save as new version'):split?tr('保存方案','Save mix'):tr('保存原表','Save original'),()=>{
      const values=compute(true);if(!values)return;const id=crypto.randomUUID();
      const batch=values.map(value=>Object.fromEntries(Object.entries({...value,id:crypto.randomUUID(),batchId:id}).map(([key,v])=>['part.'+key,v])));
      return submit({actionId:'action.interaction.part',batch},()=>{draft={batch:id,sort:draft.sort,alternate:draft.alternate};keep();message=tr('已保存。','Saved.');});
    },true));
    if(selected&&!lock)footer.append(action('settle',tr('确认结算','Settle now'),()=>submit({actionId:'action.interaction.settle',input:{'settle.id':source.batchId,'settle.firstId':source.id}},()=>{message=tr('此笔金额已固定。','Settled amounts are fixed.');}),true));
    const rule=pay?tr(`余分按余数从大到小分。并列时${(lock?.last??plan.lastFirst)?'后':'先'}登记优先。`, `Largest remainder first. ${(lock?.last??plan.lastFirst)?'Later':'Earlier'} entries win ties.`):split?tr(`结果按各项${plan.basis}占比分配，保留${plan.digits??2}位小数。`,`Results split by each row's share of ${plan.basis}, rounded to ${plan.digits??2} decimals.`):tr('始终按原始用量换算。约数用 ≈ 标出。','Each calculation uses the original quantities. ≈ means rounded.');
    root.append(info,toolbar,body,total,footer,status,el('p','qt-note',lock?tr('已结算 · 金额保持不变。','Settled · Amounts are fixed.')+rule:rule));
    compute();return root;
  }
  return {render,reset};
}

// Show the current authorized balances, including the result of a refused write.
// Availability is advisory. The trial action handles the whole transaction.
export function createStockView({tr,button,el,storageKey,submit,redraw}){
  let draft={},error='',message='',checking='';
  try{draft=JSON.parse(sessionStorage.getItem(storageKey))||{};}catch{}
  const keep=(patch,draw=false)=>{Object.assign(draft,patch);try{sessionStorage.setItem(storageKey,JSON.stringify(draft));}catch{}if(draw)redraw();};
  function reset(){draft={};keep({});error=message=checking='';}
  const block=(name,...children)=>{const node=el('div','st-'+name);node.append(...children);return node;};
  const tag=(node,id)=>{node.dataset.testid='stock-'+id;return node;};
  const action=(id,title,fn,primary=false)=>tag(button(title,primary?'primary small':'ghost small',fn),id);
  const whole=v=>/^\d+$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):null;
  function field(name,title,text=false,fallback=''){
    const label=el('label','st-field',title),control=el('input','st-control');control.name=name;control.autocomplete='off';control.value=draft[name]??fallback;
    if(!text){control.inputMode='numeric';control.placeholder='0';}control.oninput=()=>keep({[name]:control.value});label.append(control);return label;
  }
  function fail(text){message=checking='';error=text;redraw();}
  function write(op,values,clear,success,failure){
    error=message='';checking=failure;
    const fields=row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[op+'.'+key,value]));
    return submit({actionId:'action.interaction.'+op,...(Array.isArray(values)?{batch:values.map(fields)}:{input:fields(values)})},()=>{checking='';message=success;keep(clear);});
  }
  function render({surface:{plan,rows,packs=[]},last},busy,issue){
    const root=tag(el('section','st-balance'),'view'),lots=plan.kind==='split',current=rows.find(x=>x.id===draft.selected)??rows.at(-1);
    root.inert=busy;
    function create(){
      const id=draft[lots?'lotId':'order']?.trim();
      if(!id)return fail(tr('请填写编号。','Enter an identifier.'));
      const note=tr('编号已存在，请换一个编号。','This identifier is in use. Choose another.');
      const clear={selected:id,order:'',lotId:'',initial:'',name:'',add:false,quantity:'1',count:'1'};
      if(lots){
        const initial=whole(draft.initial),name=draft.name?.trim();
        if(!name||!initial)return fail(tr('请填写名称和大于零的初始量。','Enter a name and a positive quantity.'));
        return write('lot',{id,initial,name},clear,tr('已登记原批。','Lot added.'),note);
      }
      const stock={id};
      for(const [i,p] of plan.parts.entries()){
        const k='q'+(i+1);stock[k]=whole(draft[k]);clear[k]='';
        if(stock[k]===null)return fail(tr(`请填写${p.name}的非负整数库存。`,`Enter the available stock of ${p.name} as a whole number.`));
      }
      return write('stock',stock,clear,tr('订单库存已保存。','Order stock saved.'),note);
    }
    const headline=block('headline',el('h2','st-title',lots?tr('批次与分装','Lots and packages'):tr('订单装配','Order assembly')));
    if(current&&!lots){
      const select=el('select','st-control');select.setAttribute('aria-label',tr('订单','Order'));for(const row of rows)select.append(new Option(row.id,row.id,false,row===current));
      select.onchange=()=>{message=error='';keep({selected:select.value},true);};
      headline.append(select,action('new',draft.add?tr('返回','Back'):tr('＋ 新订单','＋ New order'),()=>keep({add:!draft.add},true)));
    }
    root.append(headline);
    if(!lots)root.append(el('div','st-help',`1 × ${plan.item}  =  `+plan.parts.map(p=>`${p.units} × ${p.name}`).join('   +   ')));
    if(!current||lots||draft.add){const editor=block('form',field(lots?'lotId':'order',lots?tr('批次号','Lot ID'):tr('订单号','Order ID'),true));
      if(lots)editor.append(field('name',tr('品名','Item'),true),field('initial',tr(`初始量 (${plan.unit})`,`Initial (${plan.unit})`)));
      else plan.parts.forEach((p,i)=>editor.append(field('q'+(i+1),p.name+tr('库存',' in stock'))));
      editor.append(action('create',lots?tr('登记批次','Add lot'):tr('登记库存','Set order stock'),create,true));root.append(editor);}
    const note=issue&&last?.status==='denied'&&checking?checking:issue||error||message;
    if(note){const line=el('div',issue||error?'st-error':'st-confirm',note);line.setAttribute('role',issue||error?'alert':'status');root.append(line);}
    if(!current||(!lots&&draft.add))return root;
    if(lots){
      const list=block('lots');
      for(const row of rows){
        const choose=button('','st-lot',()=>{message=error='';keep({selected:row.id},true);});choose.dataset.lot=row.id;choose.dataset.remaining=row.remaining;choose.setAttribute('aria-pressed',row===current);
        const meter=el('span','st-meter');meter.style.setProperty('--portion',100*row.remaining/row.initial+'%');
        choose.append(el('strong','',`${row.id}  ·  ${row.name}`),el('span','st-amount',`${row.remaining} / ${row.initial} ${plan.unit}`),meter);list.append(choose);
      }
      const own=packs.filter(p=>p.lot===current.id);
      function pack(){
        const count=whole(draft.count??1),quantity=whole(draft.quantity??1);
        if(!count||count>256||!quantity)return fail(tr('请填写正整数用量，每次可分装 1 到 256 件。','Enter a positive whole quantity for 1 to 256 units.'));
        const batch=Array.from({length:count},()=>({id:crypto.randomUUID(),lot:current.id,quantity}));
        return write('pack',batch,{quantity:'',count:'1'},tr(`已从 ${current.id} 分装 ${count} 件。`,`Packed ${count} from ${current.id}.`),
          tr(`${current.id} 剩余 ${current.remaining} ${plan.unit}，这次需要 ${count*quantity} ${plan.unit}。本次未分装，请减少数量。`,`${current.id} has ${current.remaining} ${plan.unit}. This needs ${count*quantity} ${plan.unit}. Reduce the quantity and retry.`));
      }
      root.append(list,block('form',field('count',tr('件数','Packages'),false,'1'),field('quantity',tr(`单件用量 (${plan.unit})`,`Per package (${plan.unit})`),false,'1'),action('pack',tr(`从 ${current.id} 分装`,`Pack from ${current.id}`),pack,true)));
      root.append(el('strong','st-tally',tr(`分装记录 · ${own.length} 件`,`Packages · ${own.length}`)));
      for(const [i,p] of own.entries()){
        const line=block('record',el('strong','st-code',`${current.id} · ${String(i+1).padStart(3,'0')}`),el('span','',`${p.quantity} ${plan.unit}`),el('span','st-help',tr(`来源 ${p.lot} · ${current.name}`,`Source ${p.lot} · ${current.name}`)));
        line.dataset.package=p.id;
        if(plan.returnPack){const back=action('restore-'+p.id,p.returned?tr('已退回','Returned'):tr('拆回原批','Unpack'),()=>write('restore',{id:p.id},{},tr(`已退回 ${p.quantity} ${plan.unit} 至 ${current.id}。`,`Returned ${p.quantity} ${plan.unit} to ${current.id}.`),tr('此包已经退回，请刷新。','Already returned. Please refresh.')));
          back.dataset.restore=p.id;back.disabled=p.returned;line.append(back);}
        root.append(line);
      }
    }else{
      const quantities=block('materials');
      for(const [i,{name}] of [...plan.parts,{name:plan.item}].entries()){
        const amount=i===plan.parts.length?current.finished:current['q'+(i+1)];
        const card=block('material',el('span','',name),el('strong','',amount));card.dataset.material=name;card.dataset.amount=amount;quantities.append(card);
      }
      const make=undo=>{
        const quantity=whole(draft.quantity??1);if(!quantity)return fail(tr('请填写大于零的整数。','Enter a positive whole quantity.'));
        const missing=plan.parts.flatMap((p,i)=>{const n=p.units*quantity-current['q'+(i+1)];return n>0?[`${p.name} × ${n}`]:[];}).join('、');
        return write(undo?'unbuild':'build',{id:current.id,quantity},{quantity:'1'},undo?tr('已按原配比退回材料。','Returned all components.'):tr(`组装完成，增加 ${quantity} 件。`,`Assembled ${quantity} units.`),
          undo?tr(`成品只有 ${current.finished} 件，未拆解。`,`Only ${current.finished} finished units. Nothing changed.`):tr(`还缺 ${missing}，库存没有变动。请减少组装数量。`,`Short of ${missing}. All balances unchanged. Reduce the quantity.`));
      };
      const edit=block('form',field('quantity',plan.item+tr('数量',' quantity'),false,'1'),action('build',tr('组装','Assemble'),()=>make(false),true));
      if(plan.disassemble)edit.append(action('unbuild',tr('拆回材料','Disassemble'),()=>make(true)));
      root.append(quantities,edit);
    }
    return root;
  }
  return {render,reset};
}

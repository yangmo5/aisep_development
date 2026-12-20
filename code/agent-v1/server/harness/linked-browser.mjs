// Emitted verbatim. All business rows are fetched from the independent application.
export function handoffStatus(checks,row){
  if(!checks?.length||checks.some(c=>typeof row[c.id]!=='boolean'))return null;
  const roles=new Set(checks.map(c=>c.role));
  const waiting=[...new Set(checks.filter(c=>!row[c.id]).map(c=>c.role))];
  return {count:roles.size,done:roles.size-waiting.length,waiting};
}
export function linkedBrowser(view){
  const $=id=>document.getElementById(id), t=(zh,en)=>view.zh?zh:en;
  const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;};
  function button(text,fn,cls){const b=el('button',text,cls);b.type='button';b.onclick=fn;return b;}
  const dlg=$('action'),feedback=$('notice'),desk=$('desk');
  const {queries,commands}=view,unit=name=>({CNY:t('元','CNY'),'CNY/dose':t('元/剂','CNY/dose'),dose:t('剂','doses')})[name]||name;
  const caption=(label,u)=>u&&u!=='1'?label+' ('+unit(u)+')':label;
  const value=x=>typeof x==='boolean'?(x?t('是','Yes'):t('否','No')):String(x??'—');
  const allowed=op=>op.roles.some(id=>principal?.roles.includes(id));
  const unavailable=t('暂时无法读取记录，请刷新后重试。','Could not read the records. Refresh and try again.');
  const uncertain=t('暂时没有收到结果。请先刷新核对记录，再决定是否重试。','No response. Refresh and check the records before retrying.');
  let principal, revision=0, selected, records=new Map(), pending=false;
  const searches=new Map();
  // A new form can supply technical IDs without invalidating legacy numbers.
  const hideKey=q=>q.autoKey&&!(records.get(q.id)??[]).some(row=>
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(row[q.keys[0]]));
  function notify(message='',bad=false){feedback.textContent=message;feedback.hidden=!message;feedback.classList.toggle('error',bad);}
  function unmet(op,row){
    const q=queries.find(q=>q.id===op.target);
    return (op.conditions||[]).flatMap(({column,operator,value:v})=>{
      const x=row[column];if(x==null)return [];
      if(({eq:x===v,ne:x!==v,lt:x<v,lte:x<=v,gt:x>v,gte:x>=v})[operator])return [];
      return [q.labels[column]+' '+({eq:'=',ne:'≠',lt:'<',lte:'≤',gt:'>',gte:'≥'})[operator]+' '+value(v)];
    });
  }
  function dialog(op,row){
    const form=el('form'),details=el('div',null,'details'),controls=new Map(),body=dlg.querySelector('div');
    dlg.querySelector('h2').textContent=op.name;
    const q=queries.find(q=>q.id===op.target),key=q?.keys[0];
    const hint=dlg.querySelector('p');hint.hidden=!q||hideKey(q);hint.textContent=q&&!hint.hidden?q.labels[key]+'  ·  '+value(row[key]):'';
    if(q)for(const id of q.columns.filter(k=>k!==key)){
      const item=el('div');item.append(el('span',q.labels[id]),el('b',value(row[id])));details.append(item);
    }
    const rules=el('div',null,'rules');
    for(const line of op.rules)rules.append(el('div',line));
    const missing=unmet(op,row);
    if(missing.length)rules.append(el('div',t('仍需满足 ','Still required ')+missing.join(t('、',', ')),'attention'));
    const inputs=el('div',null,'inputs');
    for(const f of op.fields){
      if(f.bound||f.auto)continue;
      const label=el('label',caption(f.name,f.display?null:f.unit)),choices=f.type==='bool';
      const field=el(choices?'select':'input');field.name=f.id;field.required=!f.optionalDate&&(f.min!==0||f.type!=='text');
      if(choices){field.append(new Option(t('请选择','Choose'),'','',true),new Option(value(true),'true'),new Option(value(false),'false'));}
      else if(f.display==='date')field.type='date';
      else if(f.display){field.type=f.display;field.step='60';}
      else if(f.type==='integer'){field.type='number';field.step='1';}
      if(f.reference&&records.has(f.reference)){
        const source=queries.find(q=>q.id===f.reference),list=el('datalist');list.id='related-'+controls.size;
        for(const r of records.get(source.id)){
          const item=el('option');item.value=r[source.keys[0]];item.label=source.columns.filter(k=>!source.keys.includes(k)).map(k=>value(r[k])).join(' · ');list.append(item);
        }
        field.setAttribute('list',list.id);label.append(list);
      }
      label.append(field);controls.set(f.id,field);inputs.append(label);
    }
    const buttons=el('div',null,'buttons'),submit=el('button',op.name),error=el('div',null,'attention');
    error.setAttribute('role','alert');error.hidden=true;
    const cancel=button(t('返回','Back'),()=>dlg.close(),'secondary');buttons.append(cancel,submit);
    if(details.childElementCount)form.append(details);
    if(inputs.childElementCount)form.append(inputs);
    if(rules.childElementCount)form.append(rules);
    form.append(error,buttons);body.replaceChildren(form);
    // One identity per new record per open editor. An uncertain response
    // must not turn a second submit into a new record with a different ID.
    const automatic=new Map();
    function newKey(){
      if(crypto.randomUUID)return crypto.randomUUID();
      const bytes=crypto.getRandomValues(new Uint8Array(16));
      bytes[6]=bytes[6]&15|64;bytes[8]=bytes[8]&63|128;
      return Array.from(bytes,(b,i)=>([4,6,8,10].includes(i)?'-':'')+b.toString(16).padStart(2,'0')).join('');
    }
    const fail=msg=>{error.textContent=msg;error.hidden=false;};
    form.onsubmit=async e=>{
      e.preventDefault();if(pending)return;
      const payload=Object.create(null);
      for(const f of op.fields){
        if(f.bound){payload[f.id]=row[f.bound];continue;}
        if(f.auto){
          if(!automatic.has(f.id)){
            try{automatic.set(f.id,newKey());}catch{return fail(t('无法为新记录分配编号，请换用支持随机编号的浏览器。','Please use a browser that can assign record IDs.'));}
          }
          payload[f.id]=automatic.get(f.id);continue;
        }
        const field=controls.get(f.id),v=field.value.trim();
        if((field.required&&!v)||v.length<(f.min??0)||Array.from(v).length>(f.max??Infinity)){field.focus();return fail(t('请检查输入内容 · ','Check the input · ')+f.name);}
        const n=f.display==='datetime-local'?Date.parse(v+':00Z')/60000:Number(v);
        if(f.type==='integer'&&(!Number.isSafeInteger(n)||f.display&&new Date(n*60000).toISOString().slice(0,16)!==v))return fail(t('请检查数值或时间 · ','Check number or time · ')+f.name);
        payload[f.id]=f.type==='integer'?n:f.type==='bool'?v==='true':v;
      }
      pending=submit.disabled=cancel.disabled=true;error.hidden=true;
      try{
        const result=await request(op.path,{method:op.method,body:payload});
        if(!result.ok){
          if(result.status===401)return fail(t('登录已过期，请重新登录。','Your session has expired. Please sign in again.'));
          if(result.status===403)return fail(t('该账号没有此操作权限。','This account cannot perform this action.'));
          if(result.status>=500)return fail(uncertain);
          return fail(t('未保存。','Not saved. ')+(missing.length?t('请先完成上面列出的条件。','Meet the conditions listed above first.'):
            q?t('请核对当前记录和操作条件，或返回刷新。','Check the current record and requirements, or go back and refresh.'):t('请核对编号是否重复、关联记录与各项输入。','Check for a duplicate identifier, missing reference or invalid input.')));
        }
        dlg.close();selected=op.target||op.creates;searches.delete(selected);
        const done=op.name+t('成功',' saved');notify(done);
        try{await refresh();}catch{notify(done+t('。请刷新查看最新数据。','. Refresh to see the new records.'),true);}
      }catch{fail(uncertain);}finally{pending=submit.disabled=cancel.disabled=false;}
    };
    dlg.showModal();(controls.values().next().value||cancel).focus();
  }
  dlg.oncancel=e=>{if(pending)e.preventDefault();};
  dlg.onclose=()=>dlg.querySelector('div').replaceChildren();
  function draw(){
    const tabs=el('nav'),create=el('div',null,'create');
    const visible=queries.filter(q=>records.has(q.id));
    const q=visible.find(q=>q.id===selected)||visible[0];selected=q?.id;
    for(const item of visible){
      const b=button(item.name,()=>{selected=item.id;draw();tabs.parentElement?.focus();});
      b.setAttribute('aria-pressed',String(item===q));b.append(el('span',records.get(item.id).length));tabs.append(b);
    }
    for(const op of commands.filter(c=>!c.target&&allowed(c)))create.append(button(op.name,()=>dialog(op)));
    $('forms').replaceChildren(tabs,create);
    if(!q){$('lists').replaceChildren(el('p',t('当前账号没有可见的记录列表。','No lists are available for this account.')));return;}
    const panel=el('section',null,'panel records'),head=el('div',null,'filters'),find=el('input'),total=el('output');
    find.type='search';find.value=searches.get(q.id)||'';find.placeholder=t('在当前列表搜索','Search this list');find.setAttribute('aria-label',find.placeholder);
    head.append(el('h2',q.name),total,find);
    const grid=el('div',null,'grid'),table=el('table'),tr=table.createTHead().insertRow(),rows=table.createTBody();
    const ops=commands.filter(c=>c.target===q.id&&allowed(c));
    const checks=q.confirmations,group=checks?.[0].id;
    const hiddenKey=hideKey(q);
    const visibleColumns=q.columns.filter(k=>(!hiddenKey||!q.keys.includes(k))&&(!checks||k===group||!checks.some(c=>c.id===k)));
    for(const k of visibleColumns){
      const th=el('th',k===group?t('确认进度','Confirmations'):caption(q.labels[k],q.units[k]));
      th.scope='col';th.dataset.column=k===group?'confirmations':k;tr.append(th);
    }
    function confirmations(cell,row){
      const state=handoffStatus(checks,row),details=el('details',null,'handoff');
      const summary=el('summary');
      if(!state)summary.textContent=t('查看逐项状态','Check individual items');
      else {
        const ratio=state.done+'/'+state.count;
        const waiting=state.waiting.length>0;
        summary.append(el('b',ratio,waiting?'incomplete':'complete'),el('span',waiting?
          t('待','Awaiting ')+state.waiting.join(t('、',', ')):t('各方已确认','All confirmed')));
      }
      details.append(summary);
      for(const check of checks){
        const item=el('div');item.append(el('span',q.labels[check.id]),el('strong',value(row[check.id])));details.append(item);
      }
      cell.append(details);
    }
    if(ops.length)tr.append(el('th',t('操作','Actions'),'actions'));
    const empty=el('p',null,'empty');
    function filter(){
      const term=find.value.trim().toLocaleLowerCase();searches.set(q.id,find.value);rows.replaceChildren();
      const matches=records.get(q.id).filter(r=>q.columns.some(k=>(!hiddenKey||!q.keys.includes(k))&&value(r[k]).toLocaleLowerCase().includes(term)));
      total.textContent=matches.length+t(' 条记录',' records');
      for(const row of matches){
        const tr=rows.insertRow();
        for(const k of visibleColumns){
          const cell=tr.insertCell(),v=row[k];
          cell.dataset.column=k===group?'confirmations':k;
          if(k===group){confirmations(cell,row);continue;}
          if(typeof v==='boolean')cell.append(el('span',value(v),v?'yes':'no'));
          else cell.textContent=value(v);
          if(q.keys.includes(k))cell.className='key';
        }
        if(ops.length){const cell=tr.insertCell();cell.className='actions';
          for(const op of ops){const b=button(op.name,()=>dialog(op,row),'secondary');b.dataset.command=op.id;
            const why=unmet(op,row);if(why.length){b.title=why.join(' · ');b.classList.add('waiting');}cell.append(b);}
        }
      }
      empty.hidden=matches.length>0;empty.textContent=term?t('没有匹配记录，试试其他关键词。','No matches. Try a different keyword.'):
        t('暂时没有记录','No records yet')+(create.childElementCount?t('，可从右上方开始录入。','. Use the actions above to get started.'):t('，其他成员提交后可刷新查看。','. Refresh after a team member submits one.'));
    }
    find.oninput=filter;filter();grid.append(table,empty);panel.append(head,grid);$('lists').replaceChildren(panel);
  }
  async function refresh(){
    const ticket=++revision;
    const results=await Promise.all(queries.filter(allowed).map(async q=>[q.id,await request(q.path)]));
    if(ticket!==revision)return;
    if(results.some(([,r])=>r.status===401)){await session(null);notify(t('请重新登录。','Please sign in again.'),true);return;}
    if(results.some(([,r])=>!r.ok||!Array.isArray(r.data?.rows)))throw Error(unavailable);
    records=new Map(results.map(([id,r])=>[id,r.data.rows]));draw();
  }
  async function session(result){
    ++revision;principal=result?.data?.principal;selected=null;records.clear();searches.clear();dlg.close();notify();
    $('forms').replaceChildren();$('lists').replaceChildren();$('sign').hidden=!!principal;
    desk.hidden=$('exit').hidden=$('refresh').hidden=!principal;
    $('role').textContent=view.roles.filter(r=>principal?.roles.includes(r.id)).map(r=>r.name).join(' · ');
    if(principal)await refresh();
  }
  $('login').onsubmit=async e=>{
    e.preventDefault();const form=e.currentTarget,fields=new FormData(form),submit=form.querySelector('button');submit.disabled=true;
    try{const result=await login(fields.get('username'),fields.get('password'));
      if(!result.ok){notify(t('请核对账号和密码。','Check your username and password.'),true);return;}
      form.reset();await session(result);
    }catch{notify(unavailable,true);}finally{submit.disabled=false;}
  };
  $('refresh').onclick=async()=>{
    $('refresh').disabled=true;desk.inert=true;notify();
    try{await refresh();if(principal)notify(t('已刷新','Refreshed'));}catch{notify(unavailable,true);}
    finally{$('refresh').disabled=false;desk.inert=false;}
  };
  $('exit').onclick=async()=>{try{const r=await logout();if(r.ok||r.status===401)await session(null);else notify(uncertain,true);}catch{notify(uncertain,true);}};
  document.querySelector('h1').textContent=document.title=view.heading;
  loadSession().then(session).catch(()=>notify(unavailable,true));
}

export const linkedStyles=`
:root{--paper:#f3f6f7;--ink:#132f36;--muted:#506970;--accent:#007969;--accent-strong:#005d54;--line:#dce5e8;font-family:'Segoe UI','Microsoft YaHei',sans-serif;font-variant-numeric:tabular-nums}
[hidden]{display:none!important}header.app-header{padding:18px max(44px,calc((100% - 1376px)/2))}header.app-header h1{display:flex;gap:13px;align-items:center;letter-spacing:.015em}h1:before{content:'';display:block;background:linear-gradient(140deg,#22b598,#00685a);width:28px;height:28px;border-radius:9px 9px 9px 2px;box-shadow:inset 0 0 0 6px #ffffff38}
#forms,nav,.create,.buttons{display:flex;align-items:center;gap:10px;flex-wrap:wrap}#forms{justify-content:space-between;margin:2px 0 22px}nav{gap:4px}nav button{display:flex;align-items:center;gap:10px;background:transparent;color:var(--muted);padding:11px 15px}nav button span{font-weight:500;background:#e2eaeb;border-radius:18px;padding:1px 8px;font-size:12px}nav button[aria-pressed=true]{background:#173c42;color:white}nav button[aria-pressed=true] span{color:#b9fff1;background:#33555b}nav button:hover,button.secondary:hover{background:#e0eeeb;color:#07584e}
.filters input{margin-left:auto}.filters h2{margin:0!important}.filters output{margin:0;font-size:13px}.records{box-shadow:0 3px 12px #122e3610}.records th{white-space:normal;min-width:74px;line-height:1.5;font-size:13px}.records td{padding:16px 10px}.records td.key{font-weight:650;min-width:86px}.actions{text-align:right;position:sticky;right:0;background:white}th.actions{background:var(--paper)}.actions button{font-size:13px;padding:7px 10px}button.waiting{color:#60747d;border-style:dashed}.yes,.no{font-size:13px;border-radius:6px;padding:4px 8px;background:#e5f7ee;color:#006756;white-space:nowrap}.no{color:#566971;background:#f0f3f5}.empty{color:var(--muted);padding:64px 8px;text-align:center}dialog{width:570px;max-height:85vh}dialog h2+p{color:var(--muted);margin-top:5px}dialog h2{margin-bottom:16px}dialog .buttons{justify-content:flex-end;margin-top:6px}dialog .inputs,.details{display:grid;gap:14px;grid-template-columns:repeat(2,minmax(0,1fr))}.inputs label:only-child{grid-column:1/-1}.details{background:var(--paper);border-radius:8px;padding:14px 18px;gap:10px 20px}.details div{display:grid;gap:3px;overflow-wrap:anywhere}.details span{color:var(--muted);font-size:13px}.details b{font-size:14px;font-weight:600}.rules{color:#12584e;line-height:1.8;border-left:3px solid #18a088;padding:1px 12px;font-size:14px}.attention{font-size:14px;color:#923511;background:#fff3e7;padding:8px;border-radius:5px}.rules .attention{margin-top:8px}.handoff{min-width:175px;max-width:300px}.handoff summary{cursor:pointer;line-height:1.7;color:var(--ink);font-size:13px}.handoff summary:focus-visible{outline:2px solid var(--accent);outline-offset:4px;border-radius:4px}.handoff b{border-radius:5px;padding:3px 7px;margin-right:7px;white-space:nowrap}.handoff b.complete{color:#056556;background:#dff5ed}.handoff b.incomplete{color:#88430e;background:#fff1d9}.handoff div{display:flex;align-items:baseline;justify-content:space-between;gap:10px;font-size:13px;line-height:1.5;margin-top:8px}.handoff strong{white-space:nowrap}.handoff[open] summary{border-bottom:1px solid var(--line);padding-bottom:9px}.records .actions{white-space:nowrap}.panel.sign{box-shadow:0 8px 25px #173c4209;padding:32px}.sign button{margin-top:6px}
`;

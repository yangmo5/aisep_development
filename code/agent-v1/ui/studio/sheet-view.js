import {parseSheet,reconcileRows,combineRows,printSheets} from './sheet-model.js';
import {csvText,saveTextFile} from './prototype-effects.js';

export function createSheetView({el,tr,button,redraw,submit,storageKey}){
  let form={},msg='',error='',preview=null,detail=null,printId=null,alive=true,upload=0;
  try{form=JSON.parse(sessionStorage.getItem(storageKey))||{};}catch{}
  const update=(values,paint=false)=>{Object.assign(form,values);try{sessionStorage.setItem(storageKey,JSON.stringify(form));}catch{}if(paint&&alive)redraw();};
  function reset(){form={};update({});msg=error='';preview=detail=printId=null;upload++;}
  const tag=(node,id)=>{node.dataset.testid='sheet-'+id;return node;};
  const btn=(id,label,run,primary=false)=>tag(button(label,primary?'primary small':'ghost small',run),id);
  const box=(name,...children)=>{const node=el('div','sh-'+name);node.append(...children);return node;};
  function table(labels){const t=el('table','sh-table');const head=t.createTHead().insertRow();for(const l of labels)head.append(el('th','',l));const body=t.createTBody();return {node:box('scroll',t),line:(...values)=>{const r=body.insertRow();for(const v of values)r.insertCell().append(v??'—');return r;}};}
  function check(id,label,value,fn){const node=tag(el('input'),id);node.type='checkbox';node.checked=value;node.onchange=()=>fn(node.checked);const field=el('label','sh-check');field.append(node,label);return field;}
  function editor(side,title,plan){
    const area=tag(el('textarea','sh-area'),'input-'+side),head=side+'Header',file=tag(el('input'),'file-'+side);
    area.setAttribute('aria-label',title);area.spellcheck=false;area.value=form[side]??'';area.rows=4;
    area.placeholder=`${plan.key},${plan.kind==='reconcile'?tr('金额','Amount'):plan.value}`;
    area.oninput=()=>{preview=null;error='';update({[side]:area.value});};
    file.type='file';file.accept='.csv,.tsv,.txt,text/csv,text/tab-separated-values';file.hidden=true;
    const picker=btn('open-'+side,tr('选择文件','Open file'),()=>file.click());
    file.onchange=async()=>{
      const item=file.files[0];if(!item)return;const seq=upload;picker.disabled=true;
      try{const text=new TextDecoder('utf-8',{fatal:true}).decode(await item.arrayBuffer());
        if(!alive||seq!==upload)return;area.value=text;area.oninput();picker.textContent=item.name;}
      catch{error=tr('请使用 UTF-8 编码的 CSV 或 TSV 文件。','Choose a UTF-8 CSV or TSV file.');redraw();}
      finally{picker.disabled=false;file.value='';}
    };
    return box('editor',box('row',el('strong','',title),picker,file),area,
      check('header-'+side,tr('首行是列名','First row contains headers'),form[head]!==false,v=>{preview=null;update({[head]:v});}));
  }
  function parse(side,plan,title){
    try{return parseSheet(form[side]??'',{...plan,header:form[side+'Header']!==false});}
    catch(e){
      const why={empty:tr('没有明细，请选择文件或粘贴两列。','Open a file or paste two columns.'),columns:tr('需要两列，用逗号或制表符分开。','Provide two columns separated by a comma or tab.'),
        key:tr(`请补齐${plan.key}。`,`Fill in ${plan.key}.`),value:tr('第二列不能为空。','Fill in the second column.'),duplicate:tr(`${plan.key}重复，请先核实。`,`Duplicate ${plan.key}. Resolve it before importing.`),
        amount:tr('金额最多两位小数。','Amounts take at most two decimal places.'),format:tr('检查引号和分隔符。','Check quotes and separators.')}[e.code];
      throw Error(`${title} · ${tr(`第 ${e.row} 行`,`Row ${e.row}`)}  ${why||e.message}`);
    }
  }
  function attempt(fn){return ()=>{error=msg='';try{return fn();}catch(e){error=e.message;redraw();}};}
  function save(groups){
    const batchId=crypto.randomUUID();const lines=Object.entries(groups).flatMap(([side,items])=>items.map(({token,value,amount,ordinal})=>({id:crypto.randomUUID(),batchId,side,ordinal,token,value,amount})));
    if(!lines.length||lines.length>256)throw Error(tr('一次可导入 1 到 256 行。','Import one to 256 rows at a time.'));
    const batch=lines.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>['line.'+k,v])));
    return submit(batch,()=>{msg=tr(`已保存 ${lines.length} 行。`,`Saved ${lines.length} rows.`);detail=preview=printId=null;upload++;
      update({batch:batchId,edit:false,left:'',right:'',addOnly:false});});
  }
  function comparison(root,plan,lines){
    const pairs=reconcileRows(lines),status={same:tr('一致','Match'),different:tr('金额不符','Amount differs'),
      left:tr('仅'+plan.left,'Only '+plan.left),right:tr('仅'+plan.right,'Only '+plan.right)};
    const counts=box('totals');
    for(const [s,label] of Object.entries(status))counts.append(box('total sh-'+s,el('span','',label),el('strong','',String(pairs.filter(x=>x.status===s).length))));
    const difference=n=>n==null?'':(n/100).toFixed(2);
    const labels=[plan.key,plan.left,plan.right,tr('差额','Difference'),tr('结果','Result')];
    const grid=table(labels);
    for(const row of pairs){
      const open=button(row.token,'ghost small',()=>{detail=detail===row.token?null:row.token;redraw();});
      const node=grid.line(open,row.left?.value,row.right?.value,difference(row.difference)||'—',status[row.status]);
      node.dataset.sheetKey=row.token;node.dataset.status=row.status;
      if(detail===row.token){
        const describe=(name,original)=>original?`${name} · ${tr(`第 ${original.ordinal} 行`,`Row ${original.ordinal}`)}   ${original.token}  /  ${original.value}`:name+' · '+tr('未匹配','Missing');
        const info=tag(box('original',el('div','',describe(plan.left,row.left)),el('div','',describe(plan.right,row.right))),'original');
        grid.line(info).cells[0].colSpan=labels.length;
      }
    }
    const actions=box('row',el('span','sh-muted',tr(`差额 = ${plan.right} − ${plan.left}` ,`Difference = ${plan.right} − ${plan.left}`)));
    if(plan.exportDifferences)actions.append(btn('download',tr('下载差异 CSV','Download differences'),()=>{
      const columns=labels.map((label,id)=>({label,id}));const rows=pairs.filter(r=>r.status!=='same').map(r=>[r.token,r.left?.value,r.right?.value,difference(r.difference),status[r.status]]);
      saveTextFile('differences.csv',csvText(columns,rows,(_,v)=>v),'text/csv');
    },true));
    root.append(counts,actions,grid.node);
  }
  function merge(root,plan,lines){
    const old=table([plan.key,plan.value]);for(const r of lines)old.line(r.token,r.value);
    root.append(tag(old.node,'current'));
    if(!preview){
      root.append(editor('right',tr('待合并的表','Incoming sheet'),plan));
      const actions=box('row',btn('preview',tr('预览合并','Preview merge'),attempt(()=>{
        const input=parse('right',plan,tr('新表','New sheet'));
        preview={input,batchId:lines[0].batchId,choices:new Map(),addOnly:plan.addOnly&&form.addOnly};redraw();
      }),true));
      if(plan.addOnly)actions.append(check('add-only',tr('只导入新增项','New keys only'),form.addOnly===true,addOnly=>update({addOnly})));
      root.append(actions);return;
    }
    const {conflicts,newCount}=combineRows(lines,preview.input,preview);
    root.append(el('strong','',tr(`${newCount} 项新增 · ${conflicts.length} 项需选择`,`${newCount} new · ${conflicts.length} to resolve`)));
    for(const [i,c] of conflicts.entries()){
      const group=el('fieldset','sh-conflict');group.dataset.conflict=c.token;group.append(el('legend','',c.token));
      for(const [side,name] of [['left',tr('原值','Current')],['right',tr('新值','Incoming')]]){
        const l=el('label','sh-check'),r=el('input');r.type='radio';r.name='choice-'+i;r.value=side;r.checked=preview.choices.get(c.token)===side;
        r.onchange=()=>preview.choices.set(c.token,side);l.append(r,name+' · '+c[side].value);group.append(l);
      }
      root.append(group);
    }
    root.append(box('row',btn('adopt',tr('保存为新版本','Save as new version'),attempt(()=>{
      if(preview.batchId!==lines[0].batchId||conflicts.some(c=>!preview.choices.has(c.token)))throw Error(tr('请逐项选定冲突的值。','Choose a value for each conflict.'));
      return save({left:combineRows(lines,preview.input,preview).rows.map((r,i)=>({...r,ordinal:i+1}))});
    }),true),btn('cancel',tr('取消预览','Cancel preview'),()=>{preview=null;error='';redraw();})));
  }
  let output;
  function detach(){output?.remove();output=null;}
  function cards(root,plan,rows){
    const selected=plan.singlePrint?printId:null;
    const pages=printSheets(rows,plan.perPage,selected);
    const controls=box('row',el('strong','',tr(`A4 · ${pages.length} 页 · 每页 ${plan.perPage} 份`,`A4 · ${pages.length} pages · ${plan.perPage} per sheet`)));
    if(selected!==null)controls.append(btn('all',tr('查看全部','Show all'),()=>{printId=null;redraw();}));
    controls.append(btn('print',tr('打印 / 存为 PDF','Print / Save PDF'),()=>window.print(),true));root.append(controls);
    const preview=box('pages');
    for(const page of pages){
      const paper=box('page');paper.style.setProperty('--rows',String(plan.perPage/2));
      for(const row of page){
        const card=box('card',el('strong','',row.token),el('span','',row.value));
        if(plan.singlePrint&&selected===null){const pick=btn('select-'+row.id,tr('单独重印','Reprint'),()=>{printId=row.id;redraw();});pick.dataset.printRow=row.id;pick.setAttribute('aria-label',tr(`重印 ${row.token} ${row.value}`,`Reprint ${row.token} ${row.value}`));card.append(pick);}
        paper.append(card);
      }
      preview.append(paper);
    }
    root.append(preview);output=preview.cloneNode(true);output.className='sh-output';output.querySelectorAll('button').forEach(n=>n.remove());
    output.setAttribute('aria-hidden','true');document.body.append(output);
  }
  function render({surface:{plan,rows}},busy,issue){
    detach();const root=tag(el('section','sh-review'),'review');root.inert=busy;
    const mergeMode=plan.kind==='merge',money=plan.kind==='reconcile';
    const batchIds=[...new Set(rows.map(row=>row.batchId))],current=batchIds.includes(form.batch)?form.batch:batchIds.at(-1);
    const lines=rows.filter(row=>row.batchId===current).sort((a,b)=>a.ordinal-b.ordinal);
    if(preview&&preview.batchId!==current)preview=null;
    const top=box('row',el('strong','sh-title',money?tr('双表核对','Compare sheets'):mergeMode?tr('合并词表','Merge entries'):tr('打印预览','Print preview')));
    if(lines.length){
      if(batchIds.length>1){
        const history=tag(el('select','sh-select'),'history');history.setAttribute('aria-label',tr('查看历史记录','View history'));
        batchIds.forEach((id,i)=>history.append(new Option(tr(`第 ${i+1} 版`,`Version ${i+1}`),id,false,current===id)));
        history.onchange=()=>{preview=detail=printId=null;msg=error='';update({batch:history.value,edit:false},true);};top.append(history);
      }
      top.append(btn('inputs',form.edit?tr('返回结果','Back to results'):tr('重新导入','Import again'),()=>{error=msg='';preview=detail=printId=null;update({edit:!form.edit},true);}));
    }
    root.append(top);
    if(issue||error||msg){const n=tag(el('div',issue||error?'sh-error':'sh-success',issue||error||msg),issue||error?'error':'status');n.setAttribute('role','status');root.append(n);}
    if(!lines.length||form.edit){
      const left=plan.left??(mergeMode?tr('原表','Original sheet'):tr('名单','Roster'));
      root.append(el('span','sh-muted',tr(`依次放入「${plan.key}」和「${money?'金额':plan.value}」两列。可粘贴表格，或选择 UTF-8 CSV。`,`Paste ${plan.key} and ${money?'Amount':plan.value} in that order, or open a UTF-8 CSV.`)));
      const inputs=box('sources',editor('left',left,plan));if(money)inputs.append(editor('right',plan.right,plan));
      root.append(inputs,box('row',btn(mergeMode?'base':'save',money?tr('核对两张表','Compare sheets'):mergeMode?tr('保存原表','Save original'):tr('生成打印预览','Preview cards'),attempt(()=>{
        const group={left:parse('left',plan,left)};if(money)group.right=parse('right',plan,plan.right);return save(group);
      }),true)));
    }else if(money)comparison(root,plan,lines);
    else if(mergeMode)merge(root,plan,lines);
    else cards(root,plan,lines);
    return root;
  }
  return {render,reset,detach,unload(){alive=false;detach();}};
}

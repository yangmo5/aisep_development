// Local presentation only. All values come from the active authorized query or the unsaved form.
export function publicAddress(raw){
  try {const url=new URL(String(raw).trim());return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password?url.href:null;}catch{return null;}
}
export function csvText(columns,rows,format){
  const cell=v=>{const s=String(v??'');return /[",\r\n]/u.test(s)?`"${s.replaceAll('"','""')}"`:s;};
  return '\uFEFF'+[columns.map(f=>cell(f.label)).join(','),...rows.map(row=>columns.map(f=>cell(format(f,row[f.id]))).join(','))].join('\r\n')+'\r\n';
}
export function saveTextFile(name,content,type){
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([content],{type:type+';charset=utf-8'}));
  link.download=name;document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}
export function validSwatch(value){return /^#(?:[a-f\d]{3}|[a-f\d]{6}|[a-f\d]{8})$/iu.test(value.trim());}
export function coordinate(value,axis){
  const text=String(value).trim(),n=Number(text);
  return /^[+-]?(?:\d+\.?\d*|\.\d+)$/u.test(text)&&Math.abs(n)<=(axis===0?90:180)?n:null;
}
// No HTML interpretation. The live preview supports headings, lists, inline emphasis and code.
export function buildMarkdown(output,source){
  const nodes=document.createDocumentFragment();let list=null;
  for(const line of source.split(/\r?\n/u)){
    const head=/^(#{1,6})\s+/u.exec(line),item=/^[-*+]\s+/u.exec(line);
    const node=document.createElement(head?`h${head[1].length}`:item?'li':line?'p':'br');
    const body=line.slice((head??item)?.[0].length??0);
    for(const part of body.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/gu)){
      const tag=part.startsWith('**')&&part.endsWith('**')&&part.length>4?'strong':part.length>2&&part[0]===part.at(-1)?({'`':'code','*':'em'})[part[0]]:null;
      if(!tag){node.append(part);continue;}
      const bit=document.createElement(tag),n=tag==='strong'?2:1;bit.textContent=part.slice(n,-n);node.append(bit);
    }
    if(item){if(!list){list=document.createElement('ul');nodes.append(list);}list.append(node);}
    else {list=null;nodes.append(node);}
  }
  output.replaceChildren(nodes);
}
export function bindPreviews(effects,inputs,tr){
  for(const effect of effects){
    const {input}=inputs.get(effect.fieldIds[0])??{};if(!input)continue;
    if(effect.kind==='preview.color'){
      const chip=document.createElement('output');chip.className='cp-swatch';
      input.placeholder='#2255CC';input.after(chip);
      const repaint=()=>{const v=input.value.trim();const valid=validSwatch(v);chip.style.backgroundColor=valid?v:'';chip.hidden=!valid;chip.setAttribute('aria-label',v);};
      input.addEventListener('input',repaint);repaint();
    }
    if(effect.kind==='preview.markdown'){
      const frame=document.createElement('div'),pane=document.createElement('div');frame.className='cp-write';pane.className='cp-render';
      input.closest('label').classList.add('cp-wide');pane.setAttribute('aria-label',tr('实时预览','Live preview'));pane.setAttribute('role','region');
      input.before(frame);frame.append(input,pane);input.placeholder=tr('用 Markdown 写作…','Write in Markdown…');
      const update=()=>{if(input.value)buildMarkdown(pane,input.value);else pane.textContent=tr('实时预览 · 标题、列表、强调和代码','Preview · headings, lists, emphasis and code');};
      input.addEventListener('input',update);update();
    }
  }
}
export function plotLocations(map,rows,fields,name,tr,focus){
  const positions=rows.map(r=>({r,y:coordinate(r[fields[0]],0),x:coordinate(r[fields[1]],1)})).filter(p=>p.x!==null&&p.y!==null);
  const extent=k=>{const a=positions.map(p=>p[k]);return [Math.min(...a),Math.max(...a)];};
  map.replaceChildren();map.hidden=!positions.length;if(!positions.length)return;
  const [west,east]=extent('x'),[south,north]=extent('y');
  const label=document.createElement('span');label.textContent=tr('离线坐标图 · 北 ↑','Offline coordinates · N ↑');map.append(label);
  const project=(x,lo,hi)=>lo===hi?50:12+76*(x-lo)/(hi-lo);
  for(const {r,x,y} of positions){
    const pin=document.createElement('button');pin.type='button';pin.className='cp-pin';pin.textContent=String(r[name]??r.rowId);
    pin.style.left=project(x,west,east)+'%';pin.style.top=(100-project(y,south,north))+'%';pin.title=`${pin.textContent} · ${y}, ${x}`;
    pin.addEventListener('click',()=>focus(r.rowId));map.append(pin);
  }
}
export function renderCard(info,row,binding,tr){
  const [front,back]=binding.fieldIds;const button=document.createElement('button');button.className='cp-flip';button.type='button';
  const title=document.createElement('strong'),hint=document.createElement('small');button.append(title,hint);info.append(button);
  const set=shown=>{button.setAttribute('aria-expanded',String(shown));title.textContent=row[shown?back:front];hint.textContent=shown?tr('返回正面','Show front'):tr('查看答案','Reveal answer');};
  button.addEventListener('click',()=>set(button.getAttribute('aria-expanded')!=='true'));set(false);
}

// Times sort lexically after normalization. Stable sorting keeps equal starts in input order.
export function subtitleCue(row,ids,zh=false){
  const [start,end,body]=ids.map(id=>String(row[id]??'').trim().replace(/\r\n?/gu,'\n'));
  const times=[start,end].map(t=>t.replace('.',','));
  const error=(index,cn,en)=>{throw Object.assign(new Error(zh?cn:en),{fieldId:ids[index]});};
  times.forEach((t,i)=>{if(!/^\d{2}:[0-5]\d:[0-5]\d,\d{3}$/u.test(t))error(i,'请按 00:00:01,250 填写时分秒和毫秒','Use hours, minutes, seconds and milliseconds, e.g. 00:00:01,250');});
  if(times[0]>=times[1])error(1,'结束时间须晚于开始时间','End time must be later than start time');
  if(!body||/\n[^\S\n]*\n/u.test(body))error(2,'请输入字幕，两行文字之间不能留空行','Enter text with no blank lines between lines');
  return {start:times[0],end:times[1],body};
}
export function srtText(rows,ids,zh=false){
  return rows.map(row=>subtitleCue(row,ids,zh)).sort((a,b)=>a.start.localeCompare(b.start))
    .map(({start,end,body},i)=>`${i+1}\r\n${start} --> ${end}\r\n${body.replaceAll('\n','\r\n')}\r\n\r\n`).join('');
}

// Presentation only: a related pair must share a stem, and week numbers need
// an explicit convention. Never infer a clock from a duration or a field ID.
import {clockField,clockLabel,clockText} from './prototype-fields.js';
import {dateBadge} from './linked-surface.js';
const only=values=>values.length===1?values[0]:null;
const weekday=/^(?:星期|周几|星期几|weekday)\s*[（(]\s*1\s*=\s*(?:周一|星期一|Mon(?:day)?)\s*[,，、;；]\s*7\s*=\s*(?:周日|周天|星期日|Sun(?:day)?)\s*[）)]$/iu;
export function weekOptions(field,tr){
  if(field?.type!=='integer'||!weekday.test(field.name))return null;
  return tr(['周一','周二','周三','周四','周五','周六','周日'],['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])
    .map((label,i)=>({label,value:i+1}));
}
export function timeLayout(fields,tr){
  const days=only(fields.filter(f=>weekOptions(f,tr)));
  const week=only(fields.filter(f=>f.type==='integer'&&/^(?:周次|周数|week(?: number)?)$/iu.test(f.name)));
  if(week&&days){
    const options=weekOptions(days,tr);
    return {kind:'week',used:[week.id,days.id],caption(row){
      const n=row[week.id],value=options.find(o=>o.value===row[days.id]);
      return Number.isSafeInteger(n)&&n>0&&value?tr(`第 ${n} 周 · ${value.label}`,`Week ${n} · ${value.label}`):'';
    }};
  }
  const date=only(fields.filter(f=>f.type==='text'&&/(?:日期|\bdate)$/iu.test(f.name)));
  if(!date)return null;
  const endpoints=fields.filter(clockField).map(field=>[field,clockLabel(field.name).toLowerCase()]);
  const pairs=[];
  for(const [start,name] of endpoints){
    const m=/^(.*?)(开始|起始|\bstart)(时间|时刻| time)?$/u.exec(name);if(!m)continue;
    for(const [end,label] of endpoints)if(label===m[1]+(m[2]==='start'?'end':'结束')+(m[3]??''))pairs.push([start,end]);
  }
  const pair=only(pairs);if(!pair)return null;
  const [start,end]=pair;
  return {kind:'range',used:[date.id,start.id,end.id],caption(row){
    const day=row[date.id],a=row[start.id],b=row[end.id];
    if(!/^\d{4}-\d\d-\d\d$/u.test(day)||!dateBadge(day)||!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a<0||b<=a||b>1440)return '';
    return `${day} · ${clockText(a)}–${clockText(b)}`;
  }};
}

import {captionAllowed,businessNumberField} from '../shared/record-search.js';
// Build once for the full *authorized* result (before filtering and paging).
// Keys, not display labels, are still submitted by all pickers and links.
export function recordTimes(table,columns,tr){
  const fields=columns.filter(f=>table.columns.includes(f.id)&&![table.key,table.parent,table.actorColumn].includes(f.id)&&
    !table.references?.some(r=>r.column===f.id)&&!table.peopleColumns?.includes(f.id)&&
    captionAllowed(f)&&captionAllowed({name:f.id}));
  const pending=new Map(table.pendingValues?.map(r=>[r.key,new Set(r.columns)]));
  const deferred=(row,field)=>pending.get(row[table.key])?.has(field.id)??false;
  const time=timeLayout(fields,tr);
  const id=table.key;
  const slot=row=>!time||time.used.some(key=>pending.get(row[id])?.has(key))?'':time.caption(row);
  const possible=fields.filter(f=>f.type==='text'&&!time?.used.includes(f.id)&&
    !/状态|日期|阶段|描述|说明|备注|内容|详情|结果|status|stage|note|content|description|^date$/iu.test(f.name));
  const subject=possible.find(businessNumberField)??possible.find(f=>/名称|标题|姓名|\b(?:title|name|subject)\b/iu.test(f.name))??possible[0];
  const short=row=>subject&&String(row[subject.id]??'').trim().length<=36?String(row[subject.id]??'').trim():'';
  const title=row=>slot(row)?[short(row),slot(row)].filter(Boolean).join(' · '):'';
  const ranks=new Map();
  if(time){
    const names=new Map();
    for(const row of table.ordered?table.rows:[...table.rows].reverse()){
      const name=title(row);if(!name)continue;
      if(!names.has(name))names.set(name,[]);
      names.get(name).push(row[id]);
    }
    for(const keys of names.values())if(keys.length>1)keys.forEach((key,i)=>ranks.set(key,`#${i+1} / ${keys.length}`));
  }
  const caption=row=>[title(row),ranks.get(row[id])].filter(Boolean).join(' · ');
  const inTitle=(row,f)=>Boolean(slot(row)&&(time.used.includes(f.id)||short(row)&&f.id===subject.id));
  const details=row=>fields.filter(f=>!deferred(row,f)&&!inTitle(row,f));
  return {slot,caption,title,deferred,details,inTitle,timed:!!time};
}

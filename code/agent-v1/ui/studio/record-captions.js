import {captionAllowed,businessNumberField} from '../shared/record-search.js';
import {clockField,clockText,clockLabel} from './prototype-fields.js';
import {amountLabel} from '../shared/line-values.js';
import {recordTimes} from './record-time.js';

// Only use business fields from this projection, not an actor, relation or
// private value that happens to look like a useful secondary number.
const plain=(table,c)=>![table.key,table.parent,table.actorColumn].includes(c.id)&&
  !table.references?.some(ref=>ref.column===c.id)&&!table.peopleColumns?.includes(c.id)&&
  captionAllowed(c)&&captionAllowed({name:c.id});
// Cache by the immutable, authorized projection, not a project or a role.
const numberIndex=new WeakMap();
export function extraNumber(table,row,query,primary){
  if(!numberIndex.has(table))numberIndex.set(table,new Map());
  const index=numberIndex.get(table);
  if(!index.has(primary.id))index.set(primary.id,secondaryNumbers(table,query,primary));
  return index.get(primary.id).get(row[table.key]);
}
function secondaryNumbers(table,query,primary){
  const names=new Map(),matches=new Map();
  const candidates=(query?.columns??[]).filter(f=>table.columns.includes(f.id)&&
    ![table.key,table.parent,table.actorColumn,primary.id].includes(f.id)&&businessNumberField(f)&&plain(table,f));
  if(!candidates.length)return matches;
  for(const item of table.rows){
    const key=item[primary.id];if(!names.has(key))names.set(key,[]);
    names.get(key).push(item);
  }
  for(const peers of names.values())if(peers.length>1)for(const field of candidates){
    const counts=new Map(),text=r=>String(r[field.id]??'').trim();
    for(const r of peers)counts.set(text(r),(counts.get(text(r))??0)+1);
    for(const r of peers){
      const key=r[table.key],value=text(r);
      if(!matches.has(key)&&value&&value.length<=36&&counts.get(value)===1)matches.set(key,{field:field.id,value});
    }
  }
  return matches;
}
const calendars=new WeakMap();
export function temporalLayout(table,query,tr){
  const cached=calendars.get(table);
  if(cached?.tr===tr&&cached?.query===query)return cached.layout;
  const layout=recordTimes(table,query.columns,tr);
  calendars.set(table,{tr,query,layout});
  return layout;
}
// Label only a unique row of a query that is visible to this actor. The
// editor, element reference and command never receive the display text as ID.
export function linkedCaptions(tables,query,person,unavailable,tr){
  const mappings=new Map();
  const format=(table,column,value)=>{
    if(value===''||value==null)return;
    if(table.peopleColumns?.includes(column)){
      return Object.hasOwn(table.owners??{},value)?person(table.owners[value]):unavailable;
    }
    const ref=table.references?.find(r=>r.column===column);
    if(!ref)return;
    if(!ref.queryId)return unavailable;
    if(!mappings.has(ref.queryId)){
      const source=tables.find(t=>t.queryId===ref.queryId),index=new Map();
      for(const r of source?.rows??[]){const id=r[source.key];index.set(id,index.has(id)?null:r);}
      mappings.set(ref.queryId,{source,index,cache:new Map()});
    }
    const {source,index,cache}=mappings.get(ref.queryId),row=index.get(value);
    if(!row)return unavailable;
    if(!cache.has(value)){
      cache.set(value,recordName(source,row,query(source.queryId),tr));
    }
    return cache.get(value);
  };
  return format;
}

// Index once, including duplicate groups. A heading or relation can use a
// public discriminator, but it never determines the key sent by the editor.
const indexes=new WeakMap();
function namesFor(table,query,tr){
  const fields=(query?.columns??[]).filter(c=>table.columns.includes(c.id)&&plain(table,c));
  const times=tr&&temporalLayout(table,query,tr);
  const titles=fields.filter(c=>c.type==='text');
  const numbered=titles.filter(businessNumberField);
  const headline=titles.find(c=>/title|subject|name|标题|名称|姓名|篇名/iu.test(c.name))??
    titles.find(c=>/^(?:内容|正文|留言内容|content|body|message)$/iu.test(c.name));
  const first=headline??(tr?titles.find(c=>!/(?:状态|日期|阶段|备注|status|stage|note|date)/iu.test(c.name)):null);
  const usable=(row,c)=>c&&!times?.deferred(row,c)?String(row[c.id]??'').trim():'';
  const result=new Map(),groups=new Map();
  for(const [i,row] of table.rows.entries()){
    const key=String(row[table.key]);
    if(table.review){
      const unit=query?.columns.find(c=>c.id==='f1')?.unit;
      result.set(row,`#${i+1} · ${amountLabel(row.f1,unit)}`);continue;
    }
    if(!table.autoKey&&!/^[a-f0-9]{8}-[a-f0-9-]{27}$/iu.test(key)){result.set(row,key);continue;}
    const slot=times?.caption(row);
    if(slot){result.set(row,slot);continue;}
    const num=numbered.filter(c=>usable(row,c));
    const field=num.length===1?num[0]:first;
    const title=usable(row,field).slice(0,48);
    if(!title){result.set(row,`#${i+1}`);continue;}
    if(!groups.has(title))groups.set(title,[]);
    groups.get(title).push({row,field});
  }
  const secondary=[...numbered,...fields.filter(clockField),...titles.filter(c=>!numbered.includes(c)&&
    !/密码|正文|说明|备注|状态|阶段|status|stage|body|content|notes?/iu.test(c.name))];
  for(const [title,group] of groups){
    if(group.length===1){result.set(group[0].row,title);continue;}
    // Prefer one field that distinguishes the whole group (including dates
    // and times). Otherwise number the original rows, never a filtered page.
    for(const c of secondary){
      const values=group.map(({row,field})=>{
        if(field===c||!usable(row,c))return '';
        return clockField(c)?clockLabel(c.name)+' '+clockText(row[c.id]):usable(row,c);
      });
      if(values.some(v=>!v||v.length>36)||new Set(values).size!==group.length)continue;
      group.forEach(({row},i)=>result.set(row,`${title} · ${values[i]}`));break;
    }
    for(const [i,{row}]of group.entries())if(!result.has(row)){
      result.set(row,`${title} · #${table.ordered?i+1:group.length-i} / ${group.length}`);
    }
  }
  return result;
}
export function recordName(table,row,query,tr){
  if(!row)return '';
  const cached=indexes.get(table);
  if(cached?.query!==query||cached?.tr!==tr||!cached)indexes.set(table,{query,tr,index:namesFor(table,query,tr)});
  return indexes.get(table).index.get(row)??'';
}
// An amount or total must not disappear just because the model listed its
// components first. Keep short selectors readable without broadening access.
export function pickerDetails(columns){
  if(columns.length<=3)return columns;
  const total=columns.find(c=>c.type==='integer'&&/(?:合计|总额|总价|总计|应收|实收|应付|总费用|金额|\btotal\b|\bamount\b)/iu.test(c.name));
  return total&&!columns.slice(0,3).includes(total)?[...columns.slice(0,2),total]:columns.slice(0,3);
}

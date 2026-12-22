import {trialCaption} from './trial-caption.js';

// Translation only. Plans, query visibility and action binding are independent
// of these labels. Free text (including a name that looks like a status) stays raw.
const captions=new Map(Object.entries({
  'read small classes':'班级','create a small class':'新建班级','class identifier':'班级名称或编号',capacity:'容量',
  'register a participant':'报名','withdraw an enrolled participant':'退出报名','read enrollments':'报名名单',
  participant:'参加人','enrollment status':'报名状态','waitlist order':'候补顺序',
  'registered family members':'成员关系','register family member':'添加成员','expand one generation':'查看下一级',
  'display name':'姓名','parent member key':'上级成员','member key':'成员编号',
}));
const states=new Map(Object.entries({enrolled:'已录取',withdrawn:'已退出',waitlisted:'候补',
  confirmed:'已确认',cancelled:'已取消',canceled:'已取消',registered:'已登记',pending:'待处理',approved:'已通过',rejected:'已拒绝',active:'有效',inactive:'停用',open:'进行中',closed:'已关闭'}));
export function relationCaption(name,t,options){
  const value=String(name??'').trim();
  return (t.locale==='zh-CN' && captions.get(value.toLowerCase())) || trialCaption(value,t,options);
}
export function relationValue(field,value,t){
  if(t.locale==='zh-CN' && typeof value==='string' && /(?:\bstatus|\bstate|状态)$/iu.test(field.name))return states.get(value.toLowerCase())??value;
  return value;
}

export function resultTable({related,query,label,el,text,tr}){
  const fields=query.columns.filter(c=>related.columns.includes(c.id) && c.id!==related.parent);
  if(!fields.length)return el('p','lr-muted',tr('没有可显示的字段。','No fields to display.'));
  if(!related.rows.length)return el('p','lr-muted',tr('暂无相关记录。','No related records yet.'));
  const box=el('div','lr-results'),table=el('table','lr-table');box.append(table);
  table.setAttribute('aria-label',label(query));
  const header=table.createTHead().insertRow();
  for(const field of fields){const th=el('th','',label(field));th.scope='col';header.append(th);}
  const body=table.createTBody();
  for(const row of related.rows){
    const line=body.insertRow();line.className='lr-child';
    for(const field of fields){
      const value=row[field.id];line.append(el('td','',value==null?'—':text(field,value)));
    }
  }
  return box;
}

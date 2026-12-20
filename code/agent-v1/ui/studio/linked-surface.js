import {isTrialGuest} from '../shared/trial-roles.js';
// Local presentation only. These hints never alter the working schema, actor,
// operation inputs, or which rows and parent references may be read.
export const sensitive=field=>/credential|password|secret|passcode|密码|口令/iu.test(`${field.name} ${field.id}`);
// Only hide an unambiguous account form. Public operations like “Register
// device” can use the same verb, action key and passcode field.
const accountAction = /^(?:(?:用户|会员|账号|账户)?(?:登录|注册)|(?:注册|创建|登录)(?:用户|会员|账号|账户)|log[ -]?in|sign[ -]?(?:in|up)|register|(?:register|create) (?:an? )?account)$/iu;
const identityForm = op => !op.allowedRoles?.length && op.inputs?.some(sensitive) && accountAction.test(String(op.name??'').trim());
export const showLinkedAction = (data,op,ids) => !identityForm(op) || isTrialGuest(data,ids);
const temporal=f=>f.type==='text'&&/(?:日期|时间|\bdate|\btime|\bstarts? at)$/iu.test(f.name);
const message=f=>f.type==='text'&&/^(?:留言内容|正文|内容|消息|评论|body|content|message|comment)$/iu.test(f.name);
const palette={review:'indigo',schedule:'jade',conversation:'indigo',tally:'blue',capacity:'amber',records:'jade'};
export function linkedPresentation({columns,capacity,design,counted,review}){
  const date=columns.find(temporal);
  const kind=review?'review':capacity?'capacity':date?'schedule':columns.some(message)?'conversation':counted?'tally':'records';
  return {kind,accent:design?.accent??palette[kind],date};
}
// Package these exact pure functions with the desktop renderer. Keep the
// renderer independent of project values so its shipped bytes are identifiable.
export function linkedPresentationSource(){
  return `const temporal=${temporal},message=${message},palette=${JSON.stringify(palette)};\n${linkedPresentation}`;
}
export function firstHeading({kind,name,canAdd,locale}){
  const tr=(cn,en)=>locale==='zh-CN'?cn:en;
  if(!canAdd)return tr(`还没有可查看的${name}`,`No ${name} to show yet`);
  if(kind==='review')return tr(`提交第一份${name}`,`Submit your first ${name}`);
  if(kind==='conversation')return tr('开始一段对话','Start a conversation');
  if(name==='活动')return tr('安排一场活动','Plan an event');
  if(name==='课程')return tr('添加一门课程','Add a course');
  if(name==='评选轮次')return tr('发起一轮评选','Start a round');
  return tr('从这里开始','Get started');
}
export function dateBadge(raw){
  if(typeof raw!=='string')return null;
  const v=raw.trim();
  const time=/[T ](\d{1,2}):(\d\d)(?::(\d\d))?$/u.exec(v);
  if(time&&(Number(time[1])>23||Number(time[2])>59||Number(time[3])>59))return null;
  const m=/^(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:\s+\d{1,2}:\d{2})?$/u.exec(v)??
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2})?)?$/u.exec(v);
  if(!m)return null;
  const month=Number(m[2]),day=Number(m[3]);
  if(month<1||month>12||day<1||day>new Date(Number(m[1]??2000),month,0).getDate())return null;
  return {month,day};
}
// Optional fill-in is a draft, never a write. Only propose ordinary free text
// values. Skip unknown fields, constrained options, and identifiers.
export function exampleInput(fields,current,{locale,today=new Date()}){
  const values={...current},tr=(cn,en)=>locale==='zh-CN'?cn:en;
  const next=new Date(today);next.setDate(next.getDate()+1);
  for(const f of fields){
    if(f.type!=='text'||f.managed||f.options||f.binding||f.display&&!['text','multiline'].includes(f.display)||
      /(?:password|credential|secret|passcode|token|(?:^|\.)(?:id|parentId))$/iu.test(f.id)||String(values[f.id]??'').length)continue;
    let val;
    if(message(f))val=tr('周五下午一起去看展，有人想同行吗？','Anyone interested in visiting the exhibition on Friday afternoon?');
    else if(/^(?:标题|title)$/iu.test(f.name)&&fields.some(message))val=tr('周五看展邀约','Friday exhibition');
    else if(/^(?:活动名称|活动主题|event name|event title)$/iu.test(f.name))val=tr('周末城市漫步','Weekend city walk');
    else if(/^(?:活动时间|开始时间|event time|start time)$/iu.test(f.name))val=tr(`${next.getMonth()+1} 月 ${next.getDate()} 日 14:00`,`${next.getFullYear()}-${String(next.getMonth()+1).padStart(2,'0')}-${String(next.getDate()).padStart(2,'0')} 14:00`);
    else if(/^(?:活动地点|地点|地址|location|venue)$/iu.test(f.name))val=tr('北门广场','North Plaza');
    else if(/^(?:课程名称|course name)$/iu.test(f.name))val=tr('现代诗选读','Modern poetry');
    else if(/^(?:轮次名称|round name)$/iu.test(f.name))val=tr('春季评选','Spring round');
    if(val&&(!f.textLimits?.max||val.length<=f.textLimits.max))values[f.id]=val;
  }
  return values;
}

// Small, local illustrations. Nothing in the drawing is an example record or
// a control. SVG primitives and colors are fixed by the application.
export function linkedIllustration(kind){
  const ns='http://www.w3.org/2000/svg';
  const make=(parent,tag,props)=>{const n=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(props))n.setAttribute(k,v);if(parent)parent.append(n);return n;};
  const image=make(null,'svg',{viewBox:'0 0 212 158',class:'lr-illustration','aria-hidden':'true',focusable:'false'});
  const ink='var(--lr-ink)',soft='var(--lr-tint)',line='var(--lr-deep)',paper='var(--se-surface)',gold='#ffb747';
  const path=(p,d,fill,stroke='none',width=2)=>make(p,'path',{d,fill,stroke,'stroke-width':width,'stroke-linecap':'round','stroke-linejoin':'round'});
  const box=(p,x,y,width,height,rx,fill,stroke='none')=>make(p,'rect',{x,y,width,height,rx,fill,stroke,'stroke-width':1.8});
  const dot=(p,cx,cy,r,fill)=>make(p,'circle',{cx,cy,r,fill});
  const turn=angle=>make(image,'g',{transform:`rotate(${angle} 108 80)`});
  path(image,'M20 95Q17 65 56 38T153 19Q192 31 195 79T143 139Q103 154 48 134T20 95',soft);
  make(image,'ellipse',{cx:108,cy:134,rx:76,ry:7,fill:ink,opacity:0.09});
  if(kind==='review'){
    const sheet=turn(-8);box(sheet,50,15,97,111,11,paper,line);
    box(sheet,67,32,46,6,3,ink);box(sheet,67,47,61,4,2,soft);
    for(const y of [63,76,89]){box(sheet,67,y,24,4,2,soft);box(sheet,106,y,19,4,2,ink);}
    path(sheet,'M67 103h58','none',line,1.5);
    const lock=turn(8);path(lock,'M125 85V72a16 16 0 0 1 32 0v13','none',line,9);
    path(lock,'M125 85V72a16 16 0 0 1 32 0v13','none',ink,4);
    box(lock,112,81,58,45,10,gold,line);dot(lock,141,99,5,line);path(lock,'M141 100v10','none',line,5);
  }else if(kind==='schedule'){
    const card=turn(-7);box(card,47,36,118,92,12,ink,line);box(card,43,31,117,91,12,paper,line);
    path(card,'M43 58V43Q43 31 55 31H148Q160 31 160 43V58Z',ink,line);
    for(const x of [67,136]){dot(card,x,42,4.5,line);path(card,`M${x} 42V25`, 'none',line,6);path(card,`M${x} 41V26`, 'none',paper,2.5);}
    for(const x of [61,82,103,124])for(const y of [70,88,106])box(card,x,y,11,7,2,soft);
    dot(card,87,91,9,gold);path(card,'M83 91l3 3 6-7','none',line,2.2);
    const pin=turn(8);path(pin,'M156 114C148 105 130 88 130 73A26 26 0 1 1 182 73C182 87 167 103 156 114Z',gold,line);
    dot(pin,156,73,10,line);dot(pin,156,73,7,paper);
  }else if(kind==='conversation'){
    const back=turn(8);path(back,'M91 46h72q15 0 15 16v32q0 14-15 14h-5l4 19-25-19H91q-15 0-15-14V62q0-16 15-16Z',ink,line);
    const front=turn(-7);path(front,'M50 26h76q16 0 16 16v42q0 15-16 15H81l-25 20 3-20h-9q-16 0-16-15V42q0-16 16-16Z',paper,line);
    for(const x of [65,87,109])dot(front,x,64,6,ink);
    path(image,'M159 48C144 39 138 29 145 22q7-7 15 2 9-9 16-1c7 8-6 19-17 25Z',gold,line);
  }else{
    const rear=turn(9);box(rear,73,23,89,105,10,ink,line);
    const page=turn(-8);box(page,48,20,94,110,11,paper,line);
    box(page,65,38,39,6,3,ink);box(page,65,50,55,4,2,soft);
    if(kind==='tally'||kind==='capacity'){
      for(const [i,h] of [20,44,30].entries())box(page,65+i*21,111-h,14,h,4,i===1?ink:soft);
    }else{
      for(const y of [68,87,106]){box(page,65,y,9,9,3,soft,ink);box(page,82,y+2,39,5,2,soft);}
    }
    dot(image,145,100,24,line);dot(image,144,98,22,gold);path(image,'M134 99l7 7 13-16','none',line,4);
  }
  path(image,'M23 47v16m-8-8h16M183 28v12m-6-6h12','none',ink,2.6);dot(image,189,108,3,gold);dot(image,39,128,2.5,ink);
  return image;
}

// A small visual key for the type of activity. Keep the object name as the
// accessible heading and use no remote images, fonts, or user-supplied paths.
export function linkedSymbol(kind){
  const shapes={
    review:'M5 3h14v18H5zM9 7h6M9 11h4m-4 4 2 2 5-5',
    conversation:'M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM7 9h10M7 13h6',
    schedule:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18m-13 5 3 3 5-5',
    tally:'M3 20h18M6 16v-5m6 5V4m6 12V8',
    capacity:'M4 20v-8a8 8 0 1 1 16 0v8M8 20v-8a4 4 0 1 1 8 0v8M3 20h18',
    records:'M12 6Q7 3 3 5v14q4-2 9 1 5-3 9-1V5q-4-2-9 1Zm0 0v14'
  };
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('class','lr-symbol');
  path.setAttribute('d',shapes[kind]??shapes.records);svg.append(path);return svg;
}

// Summarize one explicitly categorical response on this object's visible rows.
// A free-form message, hidden columns or compound responses are not categories.
export function visibleCategories(fields,rows){
  const [field]=fields;
  if(fields.length!==1||field.type!=='text'||!rows.length||
    !/^(?:候选.{0,10}|选项|类别|分类|偏好|candidate(?: name)?|choice|option|category|preference)$/iu.test(field.name))return null;
  const totals=new Map();
  for(const row of rows){
    const value=row[field.id];
    if(typeof value!=='string'||!value.trim()||value.trim()!==value||value.length>48||value.includes('\n'))return null;
    totals.set(value,(totals.get(value)??0)+1);
    if(totals.size>8)return null;
  }
  return [...totals].sort((a,b)=>b[1]-a[1]);
}

// Both readers see only the public query. A blank group means only the
// summary was released, never that the effective status is “pending”.
export function summaryEntry(row,caption,locale,duplicate=''){
  const tr=(zh,en)=>locale==='zh-CN'?zh:en;
  const span=(name,value)=>{const el=document.createElement('span');el.className='sr-'+name;if(value!=null)el.textContent=value;return el;};
  const root=span('entry'),body=span('body'),by=span('by'),amount=span('value');
  const restricted=!row.group;
  root.classList.toggle('sr-limited',restricted);
  const icon=span('icon');icon.setAttribute('aria-hidden','true');
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  path.setAttribute('d',restricted?'M7 10V7a5 5 0 0 1 10 0v3M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM12 14v3':'M5 3h14v18H5zM9 7h6M9 11h6M9 15h3');
  svg.append(path);icon.append(svg);
  if(restricted)by.append(span('owner',tr(`仅${caption}可见`,`${caption} only`)));
  else by.append(span('owner',row.group),span(row.flag1?'pass':'wait',row.flag1?tr('已通过','Approved'):tr('待审批','Pending')));
  if(duplicate)by.append(span('ordinal',duplicate));
  body.append(by);if(!restricted)body.append(span('detail',row.f2));
  amount.append(span('caption',caption),span('total',row.f1));
  root.append(icon,body,amount);return root;
}

import {interaction,at,flag,between,choices} from './interaction-kit.mjs';
import {col,input,update,read,compare,int,str,requireShape,when} from './process-kit.mjs';
const string=(id,name)=>col(id,name),number=(id,name)=>col(id,name,'integer');
export function mediaDraft(text,design){
  const cmp=design.kind==='compare',zh=/\p{Script=Han}/u.test(text);
  requireShape(cmp||design.kind==='markup');
  const plan=cmp?{swap:false,...design}:{versions:false,hideResolved:false,colorFilter:false,groupResolved:false,...design};
  const summary=cmp?(zh?'本机两张同尺寸图片叠放，拖动分界线查看原图和成片。':'Compare two local images at the same scale by moving the divider.'):
    (zh?'在图上点选或拖框批注。坐标随图片缩放，每个版本分别保存意见。图片只在本页读取。':'Add points or rectangles to each local revision. Marks scale with the image.');
  const {tr,id,list,command,add,test,finish}=interaction(text,plan,summary);
  if(cmp){
    list('rows',tr('对照记录','Comparisons'),[string('left',tr('左图','Left')),string('right',tr('右图','Right')),number('position',tr('分界百分比','Divider percent'))]);
    add('pair',tr('记下对照','Save comparison'),'rows',{checks:[between(input('pair','position'),0,100)]});
    const pair={id:'c1',left:tr('原图','Before'),right:tr('成片','After'),position:50};
    test('pair',pair,s=>s.rows.push(pair));test('pair',{...pair,id:'c2',position:110});
    return finish(tr('分界位置必须位于图片内','Keep the divider inside the images'));
  }
  list('rows',tr('图片版本','Image versions'),[string('name',tr('图片名称','Image name')),string('digest',tr('图片标识','Image key')),number('width',tr('原始宽度','Width')),number('height',tr('原始高度','Height')),string('project',tr('项目名','Project')),string('note',tr('版本说明','Version notes')),col('archived',tr('已归档','Archived'),'bool'),col('confirmed',tr('已确认','Confirmed'),'bool')]);
  list('marks',tr('批注','Notes'),[string('source',tr('图片版本','Image version')),number('x',tr('横向位置','Horizontal position')),number('y',tr('纵向位置','Vertical position')),number('w',tr('选框宽度','Selection width')),number('h',tr('选框高度','Selection height')),string('color',tr('颜色','Color')),string('text',tr('意见','Comment')),string('time',tr('记录时间','Created')),string('status',tr('状态','Status')),string('updated',tr('处理时间','Updated'))]);
  const checks=['width','height'].map(k=>compare('gt',input('source',k),int(0)));
  if(plan.limit)checks.push(compare('lt',{count:{filter:{from:{field:'field.interaction.rows'},as:'v',where:{not:{get:{record:{var:'v'},fieldId:'archived'}}}}}},int(plan.limit)));
  add('source',tr('添加图片','Add image'),'rows',{defaults:{archived:flag(false),confirmed:flag(false)},checks,optional:['note']});
  const mark=k=>input('mark',k),active=ref=>[when({hasKey:ref},{not:read(ref,'archived')})];
  const bounds=[['x','w'],['y','h']].flatMap(([pos,length])=>[between(mark(pos),0,10000),between(mark(length),0,10000),compare('lte',{add:[mark(pos),mark(length)]},int(10000))]);
  add('mark',tr('保存批注','Save note'),'marks',{defaults:{status:str('open'),updated:str('')},checks:[...active(at('rows',mark('source'))),...bounds,
    choices(mark('color'),['red','yellow','green'])]});
  const item=at('marks',input('status','id')),parent=at('rows',read(item,'source'));
  command('status',tr('更新处理状态','Update status'),[id,string('status',tr('状态','Status')),string('time',tr('处理时间','Updated'))],
    [when({hasKey:item},active(parent)[0]),choices(input('status','status'),['open','done','skip']),{nonBlank:input('status','time')}],
    [update(item,{status:input('status','status'),updated:input('status','time')})]);
  for(const [name,field,title] of [['archive','archived',tr('归档图片','Archive image')],['confirm','confirmed',tr('确认版本','Confirm version')]]){
    const ref=at('rows',input(name,'id'));
    command(name,title,[id],[...active(ref),...(name==='confirm'?[when({hasKey:ref},{not:read(ref,'confirmed')})]:[])],[update(ref,{[field]:flag(true)})]);
  }
  const source={id:'i1',name:'draft.png',digest:'demo',width:800,height:400,project:tr('审阅','Review'),note:''};
  const point={id:'p1',source:'i1',x:5000,y:4000,w:0,h:0,text:tr('检查边缘','Check edge'),color:'red',time:'2026-01-01T08:00:00Z'};
  test('source',source,s=>s.rows.push({...source,archived:false,confirmed:false}));
  test('mark',point,s=>s.marks.push({...point,status:'open',updated:''}));test('mark',{...point,id:'p2',source:'i2'});
  test('status',{id:'p1',status:'done',time:point.time},s=>Object.assign(s.marks[0],{status:'done',updated:point.time}));
  test('confirm',{id:'i1'},s=>s.rows[0].confirmed=true);test('archive',{id:'i1'},s=>s.rows[0].archived=true);
  test('mark',{...point,id:'p3'});return finish(tr('定位并处理批注，保留归档记录','Locate, resolve and retain archived notes'));
}


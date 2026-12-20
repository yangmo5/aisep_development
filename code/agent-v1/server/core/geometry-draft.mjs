import {interaction,at,between,pathOf} from './interaction-kit.mjs';
import {col,input,compare,read,when,update,int,insert,str,requireShape} from './process-kit.mjs';
import {validGeometry} from '../requirements/space/geometry.mjs';
const num=(k,s)=>col(k,s,'integer'),eq=(x,y)=>compare('eq',x,y),gt=(x,y)=>compare('gt',x,y);
const inc=x=>({add:[x,int(1)]}),not=x=>({not:x}),exists=ref=>({hasKey:ref});
const f=k=>({get:{record:{var:'v'},fieldId:k}}),where=(name,condition)=>({from:{field:pathOf(name)},as:'v',where:condition});
const count=condition=>({count:{filter:where('points',condition)}});
const drop=(name,condition)=>({fieldId:pathOf(name),expr:{filter:where(name,not(condition))}});
const empty=(list,key)=>not(exists(at(list,key))),add=(list,values)=>insert(pathOf(list),values);
const fields=op=>k=>input(op,k);
export function geometryDraft(text,design){
 const {title,...p}=design;requireShape(validGeometry(p));const profile=p.mode==='profile';
 const kit=interaction(text,design,profile?
   `X ↑ · ΔY / ΔX × 100% · |%| > ${p.limit} · Δ+ / Δ− · ${p.unit}`:
   `${p.start} → ${p.endpoint} · Σ √(ΔX² + ΔY²) · ${1/p.scale} ${p.unit}`);
 const {id,tr,list,command,add:create,test,finish}=kit;
 const xy=[num('x','X'),num('y','Y')],name=col('name',tr('名称','Name')),board=col('board',tr('图纸','Drawing')),seq=num('sequence',tr('顺序','Position'));
 const b=fields('board'),v=fields('point'),m=fields('move'),u=input('undo','id'),node=at('points',m('id')),last=at('points',u);
 const rename=fields('rename'),renamed=at('rows',rename('id'));
 if(profile){
  list('rows',tr('方案','Profiles'),[name,num('cursor',tr('游标','Cursor'))]);list('points',tr('节点','Vertices'),[board,seq,...xy]);
  command('board',tr('新建方案','New profile'),[id,name],[empty('rows',b('id')),empty('points',b('id')),{nonBlank:b('name')}],
   [add('rows',{id:b('id'),name:b('name'),cursor:int(-1)}),add('points',{id:b('id'),board:b('id'),sequence:int(1),x:int(0),y:int(0)})]);
  const station=(parent,s,x,y)=>[between(x,0,p.max),between(y,p.bottom,p.top),{or:[gt(s,int(1)),eq(x,int(0))]},
    not({some:where('points',{and:[eq(f('board'),parent),{or:[{and:[gt(s,f('sequence')),not(gt(x,f('x')))]},{and:[gt(f('sequence'),s),not(gt(f('x'),x))]}]}]})})];
  create('point',tr('追加节点','Add station'),'points',{checks:[exists(at('rows',v('board'))),eq(v('sequence'),inc(count(eq(f('board'),v('board'))))),...station(v('board'),v('sequence'),v('x'),v('y'))]});
  command('move',tr('移动节点','Move station'),[id,...xy],[when(exists(node),{and:station(read(node,'board'),read(node,'sequence'),m('x'),m('y'))})],[update(node,{x:m('x'),y:m('y')})]);
  command('undo',tr('撤回末点','Undo last'),[id],[when(exists(last),{and:[gt(read(last,'sequence'),int(1)),eq(read(last,'sequence'),count(eq(f('board'),read(last,'board'))))]})],[drop('points',eq(f('id'),u))]);
  const key=input('remove','id');command('remove',tr('删除方案','Remove profile'),[id],[exists(at('rows',key))],[drop('rows',eq(f('id'),key)),drop('points',eq(f('board'),key))]);
  if(p.cursor){const c=fields('cursor');command('cursor',tr('保存游标位置','Save cursor'),[id,xy[0]],[exists(at('rows',c('id'))),between(c('x'),0,p.max),{some:where('points',{and:[eq(f('board'),c('id')),compare('gte',f('x'),c('x'))]})}],[update(at('rows',c('id')),{cursor:c('x')})]);}
  test('board',{id:'a',name:'A'},s=>{s.rows.push({id:'a',name:'A',cursor:-1});s.points.push({id:'a',board:'a',sequence:1,x:0,y:0});});
  const end={id:'b',board:'a',sequence:2,x:p.max,y:p.top};test('point',end,s=>s.points.push(end));test('move',{id:'b',x:0,y:p.top});
  if(p.cursor)test('cursor',{id:'a',x:1},s=>s.rows[0].cursor=1);
 }else{
  const max=p.max*p.scale;
  list('rows',tr('图纸','Drawings'),[name,num('width',tr('宽度','Width')),num('height',tr('高度','Height')),num('limit',tr('全程上限（百分之一单位）','Total limit in hundredths'))]);
  list('ends',p.endpoint,[board,name,...xy]);list('tracks',p.item,[board,name,col('end',p.endpoint)]);
  list('points',tr('路径点','Vertices'),[col('track',p.item),seq,...xy]);
  const bounds=(parent,k)=>{const row=at('rows',parent);return when(exists(row),{and:[between(k('x'),0,max),between(k('y'),0,max),compare('lte',k('x'),read(row,'width')),compare('lte',k('y'),read(row,'height'))]});};
  create('board',tr('新建图纸','New drawing'),'rows',{checks:[between(b('width'),1,max),between(b('height'),1,max),between(b('limit'),1,100000000)]});
  const e=fields('end'),start=fields('start'),j=fields('join'),dest=at('ends',j('end')),route=at('tracks',j('id'));
  create('end',p.endpoint,'ends',{checks:[bounds(e('board'),e)]});
  command('start',p.start,[id,board,name,...xy],[empty('tracks',start('id')),empty('points',start('id')),{nonBlank:start('name')},bounds(start('board'),start)],
   [add('tracks',{id:start('id'),board:start('board'),name:start('name'),end:str('')}),add('points',{id:start('id'),track:start('id'),sequence:int(1),x:start('x'),y:start('y')})]);
  const current=at('tracks',v('track'));
  create('point',tr('追加拐点','Add bend'),'points',{checks:[when(exists(current),{and:[eq(read(current,'end'),str('')),bounds(read(current,'board'),v),eq(v('sequence'),inc(count(eq(f('track'),v('track')))))]})]});
  command('join',tr('连接终点','Connect destination'),[id,col('end',p.endpoint)],[when({and:[exists(route),exists(dest)]},{and:[eq(read(route,'board'),read(dest,'board')),eq(read(route,'end'),str(''))]})],[update(route,{end:j('end')})]);
  for(const [listName,op,label] of [['ends','moveEnd',p.endpoint],['points','move',tr('节点','Vertex')]]){
   const a=fields(op),ref=at(listName,a('id')),owner=listName==='ends'?ref:at('tracks',read(ref,'track'));
   command(op,tr('移动','Move ')+label,[id,...xy],[when(exists(ref),bounds(read(owner,'board'),a))],[update(ref,{x:a('x'),y:a('y')})]);
  }
  command('undo',tr('撤回拐点','Undo bend'),[id],[when(exists(last),{and:[gt(read(last,'sequence'),int(1)),eq(read(at('tracks',read(last,'track')),'end'),str('')),eq(read(last,'sequence'),count(eq(f('track'),read(last,'track'))))]})],[drop('points',eq(f('id'),u))]);
  const del=input('remove','id'),target=input('removeEnd','id');
  command('remove',tr('删除路线','Remove path'),[id],[exists(at('tracks',del))],[drop('points',eq(f('track'),del)),drop('tracks',eq(f('id'),del))]);
  command('removeEnd',tr('删除终点和关联路线','Remove destination and linked paths'),[id],[exists(at('ends',target))],
    [drop('points',eq(read(at('tracks',f('track')),'end'),target)),drop('tracks',eq(f('end'),target)),drop('ends',eq(f('id'),target))]);
  const row={id:'p',name:'A',width:max,height:max,limit:100},targetRow={id:'e',board:'p',name:'E',x:max,y:max},first={id:'s',board:'p',name:'S',x:0,y:0};
  test('board',row,s=>s.rows.push(row));test('end',targetRow,s=>s.ends.push(targetRow));test('start',first,s=>{s.tracks.push({id:'s',board:'p',name:'S',end:''});s.points.push({id:'s',track:'s',sequence:1,x:0,y:0});});
  test('join',{id:'s',end:'e'},s=>s.tracks[0].end='e');test('move',{id:'s',x:max+1,y:0});
 }
 command('rename',tr('改名','Rename'),[id,name],[exists(renamed),{nonBlank:rename('name')}],[update(renamed,{name:rename('name')})]);
 return finish(tr('校验坐标和相邻关系','Validate positions and relationships'));
}

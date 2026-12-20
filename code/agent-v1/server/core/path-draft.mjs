import {geometryDraft} from './geometry-draft.mjs';
import {validPath} from '../requirements/space/measured-tools.mjs';
import {interaction,at,pathOf,between} from './interaction-kit.mjs';
import {col,input,compare,read,when,update,int,requireShape} from './process-kit.mjs';
const eq=(a,b)=>compare('eq',a,b),not=x=>({not:x}),plus=(a,b)=>({add:[a,b]}),n=(k,v)=>col(k,v,'integer');
const value=fieldId=>({get:{record:{var:'node'},fieldId}});
const filter=where=>({from:{field:pathOf('points')},as:'node',where});
const count=board=>({count:{filter:filter(eq(value('board'),board))}});
const bounds=(sheet,x,y)=>[compare('gte',x,int(0)),compare('gte',y,int(0)),compare('lte',x,read(sheet,'width')),compare('lte',y,read(sheet,'height'))];
function clearOfNeighbors(board,seq,x,y){
 const neighbor={or:[eq(plus(seq,int(1)),value('sequence')),eq(seq,plus(value('sequence'),int(1)))]};
 return not({some:filter({and:[eq(value('board'),board),neighbor,eq(x,value('x')),eq(y,value('y'))]})});
}
export function pathDraft(text,design){
 if(design.mode)return geometryDraft(text,design);
 const {title,...plan}=design;requireShape(validPath(plan));
 const {id,tr,list,command,add,test,finish}=interaction(text,design,/\p{Script=Han}/u.test(text)?
   `每相邻两点一段，按${plan.colorAt==='end'?'终点':'起点'}颜色分组。以 ${plan.unit} 为单位，先累计再保留 ${plan.digits} 位小数。`:
   `Each pair of successive points forms one segment. Group by ${plan.colorAt} color. Sum in ${plan.unit} before rounding to ${plan.digits} places.`);
 const size=[n('width',tr('宽度','Width')),n('height',tr('高度','Height'))],xy=[n('x','X'),n('y','Y')];
 list('rows',tr('图纸','Drawings'),[col('name',tr('名称','Name')),...size]);
 list('points',tr('路径点','Path points'),[col('board',tr('图纸','Drawing')),n('sequence',tr('顺序','Position')),...xy,col('color',tr('颜色','Color'))]);
 add('board',tr('新建图纸','New drawing'),'rows',{checks:size.map(f=>between(input('board',f.id),plan.min,plan.max))});
 const p=k=>input('point',k),board=p('board'),sheet=at('rows',board);
 add('point',tr('追加点','Add point'),'points',{checks:[eq(p('sequence'),plus(count(board),int(1))),
  when({hasKey:sheet},{and:[...bounds(sheet,p('x'),p('y')),clearOfNeighbors(board,p('sequence'),p('x'),p('y'))]})]});
 const m=k=>input('move',k),node=at('points',m('id')),parent=read(node,'board'),position=read(node,'sequence');
 command('move',tr('移动点','Move point'),[id,...xy],[when({hasKey:node},{and:[...bounds(at('rows',parent),m('x'),m('y')),
   clearOfNeighbors(parent,position,m('x'),m('y'))]})],[update(node,{x:m('x'),y:m('y')})]);
 const last=at('points',input('undo','id'));
 command('undo',tr('撤回末点','Undo last point'),[id],[when({hasKey:last},eq(read(last,'sequence'),count(read(last,'board'))))],
  [{fieldId:pathOf('points'),expr:{filter:filter(not(eq(value('id'),input('undo','id'))))}}]);
 const shape={name:'A',id:'1',width:plan.max,height:plan.max};test('board',shape,s=>s.rows.push(shape));
 const a={board:'1',id:'a',x:0,y:0,sequence:1,color:'#226699'},b={...a,id:'b',sequence:2};test('point',a,s=>s.points.push(a));
 test('point',b);test('point',{...b,x:1},s=>s.points.push({...b,x:1}));test('move',{id:'a',x:1,y:0});test('undo',{id:'a'});test('undo',{id:'b'},s=>s.points.pop());
 return finish(tr('移动时保留分组并校验相邻点','Preserve color and validate adjacency'));
}

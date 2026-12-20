import {validMatrix} from '../requirements/space/matrix.mjs';
import {interaction,choices,at,between,pathOf} from './interaction-kit.mjs';
import {compare,col,requireShape,input,read,when} from './process-kit.mjs';
export function matrixDraft(text,{title,...design}){
 const p={brush:false,...design};requireShape(validMatrix(p));
 const cn=/\p{Script=Han}/u.test(text);
 const {tr,list,add,test,finish}=interaction(text,{title,...p},cn?
  `按格设置${p.item}，分别统计各类和空白。支持撤销和重做最近 ${p.depth} 步。缩小后裁掉超出范围的格子。`:
  `Assign and count ${p.item} per cell. Undo and redo ${p.depth} steps. Resizing crops cells outside the new bounds.`);
 const name=col('name',tr('名称','Name')),board=col('board',tr('图纸','Grid'));
 const dimensions=[col('cols',tr('列数','Columns'),'integer'),col('rows',tr('行数','Rows'),'integer')];
 const bounds=op=>dimensions.map(f=>between(input(op,f.id),1,p.max));
 list('rows',tr('图纸','Grids'),[name,...dimensions]);add('board',tr('新建图纸','Create grid'),'rows',{checks:bounds('board')});
 list('colors',p.item,[board,name,col('ink',tr('色值','Color value'))]);
 const get=k=>({get:{record:{var:'item'},fieldId:k}});
 add('color',tr('添加','Add ')+p.item,'colors',{checks:[{hasKey:at('rows',input('color','board'))},
  {not:{some:{from:{field:pathOf('colors')},as:'item',where:{and:['board','name'].map(k=>compare('eq',get(k),input('color',k)))}}}}]});
 list('strokes',tr('绘图操作','Drawing operations'),[board,col('tool',tr('操作','Tool')),col('tone',p.item),col('cells',tr('格子','Cells')),...dimensions]);
 const s=k=>input('stroke',k),color=at('colors',s('tone'));
 add('stroke',tr('操作图纸','Update grid'),'strokes',{optional:['tone','cells'],checks:[{hasKey:at('rows',s('board'))},...bounds('stroke'),
  {or:[choices(s('tool'),['clear','resize','undo','redo']),{and:[choices(s('tool'),['fill','brush']),when({hasKey:color},compare('eq',read(color,'board'),s('board')))]}]}]});
 const grid={id:'G',cols:1,rows:1,name:'A'},ink={id:'C',name:'B',board:'G',ink:'#168685'};
 test('board',grid,w=>w.rows.push(grid));test('color',ink,w=>w.colors.push(ink));test('color',{...ink,id:'D'});
 const step={id:'1',board:'G',tool:'fill',cols:1,rows:1,tone:'C',cells:'[0]'};
 test('stroke',{...step,tone:'D'});test('stroke',step,w=>w.strokes.push(step));
 return finish(tr('单格着色与可用色检查','Fill only with a registered color'));
}

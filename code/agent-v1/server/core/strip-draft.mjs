import {interaction,at,between,pathOf} from './interaction-kit.mjs';
import {col,input,compare,read,when,update,int,requireShape} from './process-kit.mjs';
import {validStrip} from '../requirements/space/strip.mjs';
export function stripDraft(text,design){
 const {title,...p}=design;requireShape(validStrip(p));
 const {tr,id,list,command,add,test,finish}=interaction(text,design,/\p{Script=Han}/u.test(text)?'每块宽度加相邻间隙和两侧留边。超限标出但保留。':'Sum widths, adjacent spacing and both margins. Warn on overflow and retain all blocks.');
 const n=(k,zh,en)=>col(k,tr(zh,en),'integer');
 const bounds=[n('limit','可用宽度','Available'),n('left','左留边','Left margin'),n('right','右留边','Right margin')];
 const size=[n('width','宽度','Width'),n('gap','左间隙','Preceding gap')];
 list('rows',tr('方案','Plans'),[col('name',tr('名称','Name')),...bounds]);list('blocks',p.item,[col('board',tr('方案','Plan')),col('label',tr('内容','Label')),...size]);
 const shape=op=>[between(input(op,'limit'),p.min,p.max),between(input(op,'left'),0,p.edge),between(input(op,'right'),0,p.edge)];
 const widths=op=>[between(input(op,'width'),p.narrow,p.wide),between(input(op,'gap'),0,p.gap)];
 const f=fieldId=>({get:{record:{var:'entry'},fieldId}}),filter=where=>({from:{field:pathOf('blocks')},as:'entry',where});
 const amount=board=>({count:{filter:filter(compare('eq',f('board'),board))}});
 add('board',tr('新建方案','Create strip'),'rows',{checks:shape('board')});
 const board=input('block','board');
 add('block',tr('添加','Add ')+p.item,'blocks',{checks:[{hasKey:at('rows',board)},compare('lt',amount(board),int(p.count)),...widths('block')]});
 for(const [op,target,fields,checks,title]of [['layout','rows',bounds,shape('layout'),tr('更改容量和留边','Set capacity and margins')],['edit','blocks',size,widths('edit'),tr('调整尺寸','Edit dimensions')]]){
  const ref=at(target,input(op,'id'));command(op,title,[id,...fields],[{hasKey:ref},...checks],[update(ref,Object.fromEntries(fields.map(c=>[c.id,input(op,c.id)])))]);
 }
 const del=input('remove','id'),row=at('blocks',del);
 command('remove',tr('删除','Remove ')+p.item,[id],[when({hasKey:row},compare('gt',amount(read(row,'board')),int(1)))],[{fieldId:pathOf('blocks'),expr:{filter:filter({not:compare('eq',f('id'),del)})}}]);
 const first={id:'b',name:'A',limit:p.max,left:0,right:0},part={id:'a',board:'b',label:'A',gap:0,width:p.width};
 test('board',first,s=>s.rows.push(first));test('block',part,s=>s.blocks.push(part));test('edit',{id:'a',gap:0,width:p.wide+1});test('remove',{id:'a'});
 return finish(tr('保留边界和至少一个元素','Enforce bounds and retain at least one element'));
}

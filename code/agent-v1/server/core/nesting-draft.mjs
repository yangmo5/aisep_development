import {at,flag,interaction,pathOf} from './interaction-kit.mjs';
import {col,int,input,compare,label,read,requireShape,when,update} from './process-kit.mjs';
const n=(id,title)=>col(id,title,'integer'),add=(a,b)=>({add:[a,b]}),lt=(a,b)=>compare('lt',a,b),eq=(a,b)=>compare('eq',a,b),not=v=>({not:v});
export function nestingDraft(text,design){
  const {title,kind,spacing}=design;requireShape(kind==='nest'&&['gap','touch'].includes(spacing));
  const plan={title,kind,spacing,unit:label(design.unit),item:label(design.item),locking:design.locking??false,...(design.snap?{snap:design.snap}:{})};
  requireShape(Object.keys(design).every(k=>Object.hasOwn(plan,k)));
  const zh=/\p{Script=Han}/u.test(text);
  const {tr,list,add:append,command,id,test,finish}=interaction(text,plan,zh?`按左上角放置和旋转${plan.item}。${spacing==='gap'?'边缘只留设定留边，相邻件之间只留一道净缝。':'允许共边或接触角点。'}不接受重叠和越界。`:
    `Position and rotate ${plan.item} at the top-left anchor. ${spacing==='gap'?'Keep one clearance between neighbours and only the specified outer inset.':'Shared edges and corners are allowed.'} Reject overlaps or out-of-bounds positions.`);
  const dims=[n('width',tr('宽度','Width')),n('height',tr('高度','Height'))],coord=[n('x','X'),n('y','Y')];
  list('rows',tr('板材','Sheet'),[...dims,n('gap',tr('间隙','Clearance')),n('inset',tr('留边','Inset'))]);
  list('pieces',plan.item,[col('board',tr('板号','Sheet')),col('name',tr('名称','Name')),...dims,...coord,...[['placed','已放置','Placed'],['locked','已锁定','Locked'],['removed','已移除','Removed']].map(([k,c,e])=>col(k,tr(c,e),'bool'))]);
  const inset=input('board','inset'),gap=input('board','gap');
  append('board',tr('新建板材','Create sheet'),'rows',{checks:[...dims.map(f=>lt(add(inset,inset),input('board',f.id))),
    ...[inset,gap].map(v=>spacing==='touch'?eq(v,int(0)):compare('gte',v,int(0)))]});
  append('piece',tr('新增零件','Add piece'),'pieces',{defaults:{x:int(0),y:int(0),placed:flag(false),locked:flag(false),removed:flag(false)},
    checks:[{hasKey:at('rows',input('piece','board'))},...dims.map(f=>lt(int(0),input('piece',f.id)))]});
  const p=k=>input('place',k),ref=at('pieces',p('id')),sheet=at('rows',read(ref,'board'));
  const get=fieldId=>({get:{record:{var:'peer'},fieldId}}),edge=read(sheet,'inset'),space=read(sheet,'gap');
  const valid=[],clash=[];
  for(const [axis,size] of [['x','width'],['y','height']]){
    const end=add(p(axis),p(size)),other=add(get(axis),get(size));
    valid.push(compare('gte',p(axis),edge),compare('lte',add(end,edge),read(sheet,size)));
    const intersects=distance=>({and:[lt(p(axis),add(other,distance)),lt(get(axis),add(end,distance))]});
    clash.push([intersects(int(0)),intersects(space)]);
  }
  const same=(a,b)=>eq(read(ref,a),p(b));
  const dimensions={or:[{and:[same('width','width'),same('height','height')]},{and:[same('width','height'),same('height','width')]}]};
  const occupied={some:{from:{field:pathOf('pieces')},as:'peer',where:{and:[get('placed'),not(get('removed')),eq(get('board'),read(ref,'board')),not(eq(get('id'),p('id'))),
    {or:[{and:[clash[0][0],clash[1][1]]},{and:[clash[1][0],clash[0][1]]}]}]}}};
  const editable=ref=>[not(read(ref,'removed')),not(read(ref,'locked'))];
  command('place',tr('放置或旋转','Position or rotate'),[id,...coord,...dims],[when({hasKey:ref},{and:[...editable(ref),dimensions,...valid,not(occupied)]})],
    [update(ref,{placed:flag(true),x:p('x'),y:p('y'),width:p('width'),height:p('height')})]);
  const trash=at('pieces',input('discard','id'));
  command('discard',tr('移除零件','Remove piece'),[id],[when({hasKey:trash},{and:editable(trash)})],[update(trash,{removed:flag(true),placed:flag(false)})]);
  const board={id:'b',width:800,height:600,inset:0,gap:0},sample={id:'1',name:'A',board:'b',width:250,height:100},loc={id:'1',width:250,height:100,x:0,y:0};
  test('board',board,s=>s.rows.push(board));test('piece',sample,s=>s.pieces.push({...sample,x:0,y:0,placed:false,locked:false,removed:false}));
  test('place',loc,s=>s.pieces[0].placed=true);test('place',{...loc,x:600});
  if(plan.locking){
    const r=at('pieces',input('lock','id'));
    command('lock',tr('更改锁定','Change lock'),[id,col('value',tr('锁定','Lock'),'bool')],[when({hasKey:r},{and:[read(r,'placed'),not(read(r,'removed'))]})],[update(r,{locked:input('lock','value')})]);
    test('lock',{id:'1',value:true},s=>s.pieces[0].locked=true);test('place',{...loc,x:5});
  }
  return finish(tr('位置和旋转必须保持尺寸及可用区域','Require valid orientation, dimensions and usable bounds'));
}

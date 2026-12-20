import {interaction,at,flag} from './interaction-kit.mjs';
import {int,input,col,compare,requireShape,label,read,when,update} from './process-kit.mjs';
const num=(id,name)=>col(id,name,'integer');
const positive=value=>compare('gt',value,int(0));
export function stockDraft(text,design){
  const {kind,title}=design,zh=/\p{Script=Han}/u.test(text);
  if(kind==='split'){
    const plan={kind,title,item:label(design.item),source:label(design.source),unit:label(design.unit),returnPack:design.returnPack??false};
    requireShape(Object.keys(design).every(k=>Object.hasOwn(plan,k)));
    const {tr,list,add,command,id,test,finish}=interaction(text,plan,zh?`每个${plan.item}带独立编号，追溯到${plan.source}。总量超出所选批次余量时整批不写入。`:
      `Track each ${plan.item} by its own identity and source ${plan.source}. Reject a whole batch if its total exceeds the source balance.`);
    list('rows',plan.source,[col('name',tr('名称','Name')),num('initial',tr('初始量','Initial')),num('remaining',tr('余量','Remaining'))]);
    list('packs',plan.item,[col('lot',tr('来源批次','Source lot')),num('quantity',tr('用量','Quantity')),col('returned',tr('已退回','Returned'),'bool')]);
    add('lot',tr('登记原批','Add lot'),'rows',{defaults:{remaining:input('lot','initial')},checks:[positive(input('lot','initial'))]});
    const lot=at('rows',input('pack','lot')),qty=input('pack','quantity'),entry=at('packs',input('pack','id'));
    command('pack',tr('分装','Pack'),[id,col('lot',tr('批号','Lot')),num('quantity',tr('用量','Quantity'))],
      [{nonBlank:input('pack','id')},{not:{hasKey:entry}},positive(qty),when({hasKey:lot},compare('gte',read(lot,'remaining'),qty))],
      [update(lot,{remaining:{sub:[read(lot,'remaining'),qty]}}),{fieldId:entry.from.field,expr:{appendRecord:{id:input('pack','id'),lot:input('pack','lot'),quantity:qty,returned:flag(false)}}}]);
    const x={id:'A',name:'Batch A',initial:10};test('lot',x,s=>s.rows.push({...x,remaining:10}));
    const y={id:'one',lot:'A',quantity:6};test('pack',y,s=>{s.rows[0].remaining-=6;s.packs.push({...y,returned:false});});test('pack',{...y,id:'two'});
    if(plan.returnPack){
      const ref=at('packs',input('restore','id')),origin=at('rows',read(ref,'lot'));
      command('restore',tr('拆回原批','Return to lot'),[id],[when({hasKey:ref},{and:[{hasKey:origin},{not:read(ref,'returned')}]})],
        [update(origin,{remaining:{add:[read(origin,'remaining'),read(ref,'quantity')]}}),update(ref,{returned:flag(true)})]);
      test('restore',{id:'one'},s=>{s.rows[0].remaining+=6;s.packs[0].returned=true;});test('restore',{id:'one'});
    }
    return finish(tr('防止批次混淆与超分装','Never mix lots or exceed the selected stock'));
  }
  requireShape(kind==='assemble');
  const parts=design.parts.map(({name,units})=>({name:label(name),units}));
  requireShape(parts.length>=1&&parts.length<=10&&new Set(parts.map(p=>p.name)).size===parts.length&&parts.every(p=>Number.isSafeInteger(p.units)&&p.units>0));
  const plan={kind,title,item:label(design.item),parts,disassemble:design.disassemble??false};
  requireShape(Object.keys(design).every(k=>Object.hasOwn(plan,k)));
  const formula=parts.map(p=>`${p.name} × ${p.units}`).join(' + ');
  const {tr,list,add,command,id,test,finish}=interaction(text,plan,zh?`每份${plan.item}需要 ${formula}。一次扣减全部材料，缺任何一项则保留所有库存。`:`One ${plan.item} needs ${formula}. Deduct everything atomically. Insufficient stock leaves every balance unchanged.`);
  const columns=parts.map((p,i)=>num('q'+(i+1),p.name));
  list('rows',tr('订单库存','Order balances'),[...columns,num('finished',tr('成品','Finished'))]);
  add('stock',tr('登记库存','Set up order'),'rows',{defaults:{finished:int(0)},checks:columns.map(c=>compare('gte',input('stock',c.id),int(0)))});
  function transform(op,undo){
    const stock=at('rows',input(op,'id')),qty=input(op,'quantity'),changes={},allowed=[];
    for(const [i,c] of columns.entries()){
      const units={mul:[qty,int(parts[i].units)]},have=read(stock,c.id);
      changes[c.id]={[undo?'add':'sub']:[have,units]};
      if(!undo)allowed.push(compare('gte',have,units));
    }
    const finished=read(stock,'finished');if(undo)allowed.push(compare('gte',finished,qty));
    changes.finished={[undo?'sub':'add']:[finished,qty]};
    command(op,undo?tr('拆解','Disassemble'):tr('组装','Assemble'),[id,num('quantity',tr('数量','Quantity'))],
      [positive(qty),when({hasKey:stock},allowed.length===1?allowed[0]:{and:allowed})],[update(stock,changes)]);
  }
  transform('build',false);
  const stock={id:'A',...Object.fromEntries(columns.map((c,i)=>[c.id,parts[i].units*2]))};
  test('stock',stock,s=>s.rows.push({...stock,finished:0}));
  function move(s,n){s.rows[0].finished+=n;for(const [i,c]of columns.entries())s.rows[0][c.id]-=parts[i].units*n;}
  test('build',{id:'A',quantity:2},s=>move(s,2));test('build',{id:'A',quantity:1});
  if(plan.disassemble){transform('unbuild',true);test('unbuild',{id:'A',quantity:1},s=>move(s,-1));test('unbuild',{id:'A',quantity:2});}
  return finish(tr('整单库存同步增减','Apply all inventory changes together'));
}

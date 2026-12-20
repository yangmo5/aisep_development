import {validPortion} from '../requirements/space/surface.mjs';
import {interaction,at,pathOf} from './interaction-kit.mjs';
import {col,input,compare,match,int,requireShape,label,read,when} from './process-kit.mjs';

export const portionGuide=`If the user enters ONE physical total and any number of named weights/parts and wants a quantity for EACH item proportional to its weight, use {"tool":{"kind":"scale","title":"...","item":"component noun","basis":"weight or parts label","unit":"output unit","splitTotal":true,"digits":1}}. Positive decimal weights and total, add/remove rows and live results are built in. Use requested decimal places (0 to 6, default 2). Do not ask how many items. Never unroll a variable list into numbered worksheet inputs. For an explicit secondary conversion where one new unit corresponds to a specified amount in the main unit also add perUnit:{name,size} with size as a positive decimal string. Do not use for money, fixed batch scaling or additional constraints.`;
// Validate the direction of a conversion separately from the model's number.
// A number attached to display precision or a row count is not a unit size.
export function confirmedUnit(source,unit,choice){
  const name=label(choice?.name),size=String(choice?.size),text=source.normalize('NFKC').toLowerCase().replace(/\s/g,'').replace(/半|half/gu,'0.5');
  requireShape(Object.keys(choice).length===2&&/^\d{1,10}(?:\.\d{1,6})?$/u.test(size)&&Number(size)>0);
  const measures=[['kg','千克','公斤'],['g','克'],['l','升'],['ml','毫升']];
  const index=u=>measures.findIndex(a=>a.includes(u.toLowerCase()));
  const main=index(unit),secondary=name.toLowerCase();
  requireShape(secondary!==unit.toLowerCase()&&text.includes(secondary));
  const factors=main<0?[unit.toLowerCase()]:measures.slice(main&~1,(main&~1)+2).flat();
  const quoted=[];
  for(const part of text.split(/[；;。，,\n]/u)){
    if(!part.includes(secondary))continue;
    const numbers=[...part.matchAll(/\d+(?:\.\d+)?/gu)];
    const count=numbers.filter(m=>part.slice(m.index+m[0].length).startsWith(secondary));
    if(count.length>1||count.some(m=>Number(m[0])<=0))continue;
    for(const m of numbers){
      const tail=part.slice(m.index+m[0].length),measured=factors.find(v=>tail.startsWith(v));
      if(!measured||count.includes(m))continue;
      const multiplier=main===index(measured)?1:(main%2?1000:0.001);
      quoted.push(Number(m[0])*multiplier/Number(count[0]?.[0]??1));
    }
  }
  requireShape(quoted.length>0&&quoted.every(v=>Math.abs(v-Number(size))<1e-10),'Conversion needs a matching quantity and direction');
  return {name,size:size.replace(/^0+(?=\d)/u,'').replace(/(\.\d*?)0+$/u,'$1').replace(/\.$/u,'')};
}
export function proportionDraft(text,design){
  const {kind,item,basis,unit,tie}=design,payment=kind==='apportion';
  requireShape(payment?['first','last'].includes(tie):kind==='scale');
  const plan={kind,title:design.title,item:label(item),basis:label(basis),unit:label(unit),
    ...(payment?{lastFirst:tie==='last',sortAmounts:design.sortAmounts??false}:{compareTargets:design.compareTargets??false})};
  if(design.splitTotal){
    plan.splitTotal=true;plan.digits=design.digits??2;
    requireShape(!/(?:元|人民币|[¥￥$€£]|^(?:cny|rmb|usd|eur|gbp|dollars?|cents?)$)/iu.test(unit));
    if(design.perUnit)plan.perUnit=confirmedUnit(text,unit,design.perUnit);
    requireShape(design.splitTotal===true&&validPortion(plan)&&!tie);
  }
  requireShape(Object.keys(design).every(k=>Object.hasOwn(plan,k)||(payment&&k==='tie')));
  const zh=/\p{Script=Han}/u.test(text);
  const summary=plan.splitTotal?(zh?
    `可增删${item}，总量和每项${basis}必须大于零。每项用量等于总量乘以该项${basis}占比，结果以${unit}显示，保留${plan.digits}位小数。`:
    `Add or remove ${item} rows. Positive total and ${basis} only. Split the total by each row’s share of ${basis}, to ${plan.digits} decimals in ${unit}.`):payment?(zh?`按${basis}分到整分，余分优先分给余数较大者，并列时${tie==='last'?'后':'先'}登记者优先。结算后保留当时的金额。`:
    `Allocate whole cents by ${basis}, with the largest remainders first. ${tie==='last'?'Later':'Earlier'} entries win ties. Settled amounts stay fixed.`):
    (zh?`按${basis}等比例换算，保留${item}的原始用量和单位（${unit}）。`:`Scale by ${basis} while retaining all original quantities in ${unit}.`);
  const {tr,list,add,test,finish}=interaction(text,plan,plan.perUnit?`${summary} 1 ${plan.perUnit.name} = ${plan.perUnit.size} ${plan.unit}`:summary);
  const n=(id,name)=>col(id,name,'integer');
  list('rows',tr('明细','Items'),[col('batchId',tr('批次','Batch')),n('ordinal',tr('登记顺序','Entry order')),col('label',item),
    n('quantity',payment||plan.splitTotal?basis:tr('原用量','Original quantity')),n('base',tr('基准数量','Base size')),n('target',payment?tr('总额（分）','Amount in cents'):tr('目标数量','Target size'))]);
  const v=f=>input('part',f),same=(k)=>compare('eq',{get:{record:{var:'other'},fieldId:k}},v(k));
  const inconsistent={filter:{from:{field:pathOf('rows')},as:'other',where:{and:[same('batchId'),{not:{and:[same('base'),same('target')]}}]}}};
  const checks=['quantity','ordinal','target','base'].map(k=>compare('gt',v(k),int(0)));
  checks.push({not:{hasKey:match(pathOf('rows'),{batchId:v('batchId'),ordinal:v('ordinal')})}},compare('eq',{count:inconsistent},int(0)));
  if(plan.splitTotal)checks.push(compare('eq',v('base'),int(1)));
  if(payment){list('locks',tr('已结算','Settled batches'),[col('firstId',tr('首行标识','First item')),col('last',tr('后登记优先','Later entries first'),'bool')]);
    checks.push(compare('eq',v('base'),int(1)),{not:{hasKey:at('locks',v('batchId'))}});}
  add('part',tr('添加明细','Add item'),'rows',{checks});
  if(payment){const first=at('rows',input('settle','firstId'));
    add('settle',tr('确认结算','Settle'),'locks',{checks:[when({hasKey:first},{and:[compare('eq',read(first,'batchId'),input('settle','id')),compare('eq',read(first,'ordinal'),int(1))]})]});}
  const a={id:'r1',batchId:'g1',ordinal:1,label:'A',quantity:1000000,base:1,target:150};
  test('part',a,s=>s.rows.push(a));test('part',{...a,id:'r2',ordinal:2,quantity:0});
  if(payment){const lock={id:'g1',firstId:'r1',last:plan.lastFirst};test('settle',lock,s=>s.locks.push(lock));test('part',{...a,id:'r3',ordinal:2});}
  return finish(tr('保留原始明细与换算基准','Keep original quantities and basis'));
}

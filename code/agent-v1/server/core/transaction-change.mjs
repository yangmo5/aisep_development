import {canonicalHash} from '../requirements/identity.mjs';
import {required} from '../requirements/space/hci/record-target.mjs';
import {splitInputClauses} from '../requirements/space/drafting/draft-schema.mjs';
import {appendSource,validateStructuralEvolutionSpace} from '../requirements/space/hci/structural-evolution.mjs';
import {assertEvolution as check} from '../requirements/space/hci/evolution-candidate-store.mjs';
import {transactionRequest} from '../../ui/shared/linked-display.js';

const valid=ok=>check(ok,'EVOLUTION_REQUEST_INVALID','This change needs a unique price calculation and a matching transaction.');
const timestamp={kind:'integer',unit:'min'};
const timeField=(a,part)=>`input.${a.id}.window${part}`;
const read=id=>({op:'field',id});
const interval=(a,minutes)=>{
 const from=read(timeField(a,'Start')),to=read(timeField(a,'End'));
 return {op:'all',args:[{op:'compare',operator:'gte',left:to,right:from},{op:'compare',operator:'lt',left:{op:'arithmetic',operator:'subtract',left:to,right:from},right:{op:'literal',valueType:timestamp,value:minutes}}]};
};
function windowOf(a){
 const bound=a.guard?.op==='all'&&a.guard.args.at(-1),minutes=bound?.args?.[1]?.right?.value;
 const name=a.inputFields.find(x=>x.id===timeField(a,'Start'))?.name;
 if(name&&Number.isSafeInteger(minutes)&&canonicalHash(bound)===canonicalHash(interval(a,minutes)))return {start:name.replace(/时间$/u,''),minutes};
}
// Bind to the amount actually appended by a command, not a column whose name
// happens to sound financial. References remain local to the working version.
function prices(model){
 const found=[];
 for(const a of model.actions??[]){
  for(const effect of a.effects??[]){
   const append=effect.value;
   if(append?.op!=='concat'||append.left?.id!==effect.fieldId||append.right?.op!=='list'||append.right.items?.length!==1)continue;
   for(const [column,formula] of Object.entries(append.right.items[0]?.fields??{})){
    if(formula?.op!=='arithmetic'||formula.operator!=='add')continue;
    const [amount,fee]=formula.right.op==='literal'?[formula.left,formula.right]:[formula.right,formula.left];
    if(fee.op!=='literal'||fee.valueType?.kind!=='integer'||!['CNY','元','RMB'].includes(fee.valueType.unit)||!Number.isSafeInteger(fee.value)||amount.op!=='arithmetic'||amount.operator!=='multiply')continue;
    if(![amount.left,amount.right].every(n=>n.op==='get'||n.op==='field'))continue;
    found.push({a,store:effect.fieldId,column,fee,amount,window:windowOf(a)});
   }
  }
 }
 return found;
}
export function transactionFacts(model,queries){
 const names=new Map();
 for(const query of queries)for(const field of query.columns)names.set(field.id,field.name);
 const result=[];
 for(const {a,column,fee,amount,window} of prices(model)){
  const name=node=>names.get(node.fieldId)??a.inputFields.find(f=>f.id===node.id)?.name;
  const left=name(amount.left),right=name(amount.right);
  if(!names.has(column)||!left||!right)continue;
  const base={actionId:a.id};
  result.push({...base,id:a.id+'.charge',kind:'charge',fee:fee.value,label:names.get(column),tokens:[{name:left},' × ',{name:right},` + ${fee.value} `,{name:'CNY'}]});
  for(const e of a.effects){
   const update=e.value?.op==='map'&&e.value.value?.then?.fields;
   for(const [field,v] of Object.entries(update||{})){
    if(v.op!=='arithmetic'||v.operator!=='subtract'||v.left?.fieldId!==field||v.right?.op!=='literal'||!names.has(field))continue;
    const positive=required(a.guard).some(g=>g.op==='compare'&&g.operator==='gt'&&g.left?.fieldId===field&&g.right?.value===0);
    result.push({...base,id:a.id+'.deduct.'+field,kind:'deduct',label:names.get(field),tokens:[{name:a.name},` − ${v.right.value}`,...(positive?[' · ',{name:'Must be positive'}]:[])]});
   }
  }
  if(window)result.push({...base,id:a.id+'.window',kind:'window',label:window.start+'时限',...window,tokens:[`${window.minutes%60?window.minutes:window.minutes/60} `,{name:window.minutes%60?'minutes':'hours'},{name:' until expiry'}]});
 }
 return result;
}
const snapshot='appliedBaseFee';
// Old and new charges must both satisfy the original amount invariant. Store the
// charge on each receipt, so its historical value cannot follow the latest price.
function bindPriceHistory(space,item,previous,sourceId,changed){
 const {store,column,a,fee,amount}=item;
 const model=space.base.model;
 const entity=model.entities.find(e=>e.fields.some(f=>f.id===store));
 const field=entity?.fields.find(f=>f.id===store);
 const append=a.effects.find(e=>e.fieldId===store).value.right,record=append.items[0];
 valid(field&&model.actions.filter(action=>action.effects.some(e=>e.fieldId===store)).length===1);
 const saved=record.fields[snapshot];
 if(saved){valid(saved.op==='literal'&&saved.value===previous);saved.value=fee.value;return;}
 valid(!field.valueType.elementType.fields.some(f=>f.id===snapshot));
 const original=structuredClone(entity);
 const attr={id:snapshot,valueType:structuredClone(fee.valueType),nullable:false,nonEmpty:false};
 for(const type of new Set([field.valueType.elementType,append.elementType,record.valueType]))type.fields.push(structuredClone(attr));
 record.fields[snapshot]=structuredClone(fee);
 changed('entity',original,entity);
 for(const c of model.constraints){
  const cond=c.condition;
  if(cond?.op!=='every'||cond.collection?.id!==store)continue;
  let count=0;
  const old=structuredClone(c);
  function replace(n){
   if(!n||typeof n!=='object')return;
   if(n.op==='compare'&&n.operator==='eq'&&n.left?.fieldId===column&&n.left.record?.name===cond.as&&n.right?.operator==='add'){
    const slot=n.right.right.op==='literal'?'right':'left',product=n.right[slot==='right'?'left':'right'];
    if(n.right[slot].value!==previous||product.operator!=='multiply'||product.left.fieldId!==amount.left.fieldId||product.right.fieldId!==amount.right.fieldId)return;
    n.right[slot]={op:'get',record:{op:'variable',name:cond.as},fieldId:snapshot};count++;return;
   }
   for(const child of Object.values(n))replace(child);
  }
  replace(cond);if(!count)continue;
  c.text='Each saved amount uses the matching price and quantity plus the fixed fee recorded at the time of confirmation.';
  c.sourceRefs=[...new Set([...c.sourceRefs,sourceId])];changed('model-constraint',old,c);
  const inv=space.constraints.find(x=>x.id===c.id&&x.kind==='invariant');
  if(inv){const before=structuredClone(inv);valid(canonicalHash(inv.predicate)===canonicalHash(old.condition));
   inv.predicate=structuredClone(c.condition);inv.invariantSourceIds.push(sourceId);inv.basis.push(sourceId);changed('space-constraint',before,inv);}
 }
 for(const row of space.base.defaults[store]??[])row[snapshot]=previous;
}
// The declaration belongs to the adopted model. Only the exact previous
// write, with the same collection shape, can supply a historical value.
export function storedChargeTransitions(previous,next){
 const values=previous?historicalCharges(previous,next):new Map();
 const results=[];
 for(const {a,store,fee} of prices(next)){
  const inserted=a.effects.find(e=>e.fieldId===store)?.value?.right?.items?.[0]?.fields?.[snapshot];
  const field=next.entities.flatMap(e=>e.fields).find(f=>f.id===store);
  if(inserted?.op!=='literal'||inserted.value!==fee.value||field?.valueType?.elementType?.fields?.at(-1)?.id!==snapshot)continue;
  const constraints=next.constraints.filter(c=>c.condition?.op==='every'&&c.condition.collection?.id===store).map(c=>c.id);
  results.push({store,key:snapshot,previous:values.get(store)??null,constraints});
 }
 return results;
}
export function historicalCharges(previous,next){
 const changes=new Map();
 const before=prices(previous);
 for(const current of prices(next)){
  const old=before.find(r=>r.a.id===current.a.id&&r.store===current.store&&r.column===current.column);
  if(!old)continue;
  const field=m=>m.entities.flatMap(e=>e.fields).find(f=>f.id===current.store);
  const after=structuredClone(field(next));
  if(!after||after.valueType?.elementType?.fields?.at(-1)?.id!==snapshot||current.a.effects.find(e=>e.fieldId===current.store)?.value?.right?.items?.[0]?.fields?.[snapshot]?.value!==current.fee.value)continue;
  after.valueType.elementType.fields.pop();
  const prior=field(previous);
  if(prior&&canonicalHash(prior.valueType)===canonicalHash(after.valueType))changes.set(old.store,old.fee.value);
 }
 return changes;
}
export function proposeTransaction(base,{text,rule,candidateId}){
 const space=structuredClone(base),items=prices(space.base.model);
 valid(!space.fragments?.length&&items.length===1&&items[0].a.id===rule.actionId);
 const {a,fee,window,store,column}=items[0],before=structuredClone(a),sourceId=`source.evolution.${candidateId}`;
 const parsed=transactionRequest(text,{businessRules:[{kind:'charge',actionId:a.id}]});
 valid(parsed&&canonicalHash(parsed)===canonicalHash(rule));
 // The name of a surcharge has to occur in the user's existing description.
 if(rule.subject)valid(space.sources.some(s=>s.kind==='user_stated'&&s.text.includes(rule.subject)));
 if(rule.fee!=null){
  // A second financial term somewhere in the project is not evidence for
  // this constant. Require the current amount beside the label in a source
  // that actually belongs to the selected action, including a prior change.
  const binding=new RegExp(`${rule.label}(?:也)?(?:为|是|按|收取|改成|改到|改为|涨到|涨至|调整到|调整为|降至|降到|设为|调到|调为)?${fee.value}元`,'u');
  valid(space.sources.some(s=>a.sourceRefs.includes(s.id)&&['user_stated','feedback'].includes(s.kind)&&binding.test(s.text.normalize('NFKC').replace(/\s+/gu,''))));
 }
 const previous=fee.value,difference=(rule.fee??fee.value)-fee.value;
 if(rule.fee!=null)fee.value=rule.fee;
 const changes=[],modified=[],added=[];
 const changed=(kind,old,value)=>changes.push({id:`change.transaction.${changes.length}`,kind,objectId:value.id,beforeHash:old?canonicalHash(old):null,afterHash:canonicalHash(value),provenance:{origin:'user-stated',sourceId}});
 const start=timeField(a,'Start'),end=timeField(a,'End');
 if(rule.start){
  if(window){valid(window.start===rule.start);a.guard.args.pop();}
  else{
   valid(!a.inputFields.some(f=>f.id===start||f.id===end));
   for(const [id,name] of [[start,rule.start+'时间'],[end,'操作时间']])a.inputFields.push({id,name,valueType:timestamp,nullable:false,nonEmpty:false,sourceRefs:[sourceId]});
   a.guard={op:'all',args:[a.guard]};
  }
  a.guard.args.push(interval(a,rule.minutes));
 }
 bindPriceHistory(space,items[0],previous,sourceId,changed);
 a.sourceRefs=[...new Set([...(a.sourceRefs??[]),sourceId])];changed('action',before,a);
 const minutes=rule.minutes??window?.minutes;
 let proof;
 for(const trajectory of space.trajectories){
  const old=structuredClone(trajectory);
  for(const row of trajectory.initial.values[store]??[])row[snapshot]??=previous;
  for(const step of trajectory.steps)for(const row of step.expect?.state?.[store]??[])row[snapshot]??=previous;
  const index=trajectory.steps.findIndex(s=>s.actionId===a.id);if(index<0)continue;
  const step=trajectory.steps[index];
  valid(trajectory.steps.filter(s=>s.actionId===a.id).length===1);
  const boundary=trajectory.id==='scenario.transaction.expired';
  if(minutes){step.input[start]=10000;step.input[end]=10000+minutes-(boundary?0:1);}
  if(step.expect?.status==='allowed'){
   const rows=step.expect.state?.[store];valid(rows?.length&&Number.isSafeInteger(rows.at(-1)[column]));
   const original=rows.at(-1)[column];
   for(const follow of trajectory.steps.slice(index)){
    const entry=follow.expect?.state?.[store]?.[rows.length-1];
    if(entry){valid(entry[column]===original);entry[column]+=difference;entry[snapshot]=fee.value;}
   }
   proof={trajectory,index};
  }
  if(canonicalHash(trajectory)!==canonicalHash(old)){changed('trajectory',old,trajectory);modified.push(trajectory.id);}
 }
 valid(proof);
 if(minutes&&!space.trajectories.some(x=>x.id==='scenario.transaction.expired')){
  const x=structuredClone(proof.trajectory);x.id='scenario.transaction.expired';x.name='Reject an expired transaction';x.description='The time limit is exclusive. A rejected action leaves all rows unchanged.';
  x.steps=x.steps.slice(0,proof.index+1);x.steps.forEach((s,i)=>s.id='step.expired.'+i);
  const last=x.steps.at(-1);last.input[end]=10000+minutes;last.expect={status:'denied',worldUnchanged:true};
  space.trajectories.push(x);changed('trajectory',null,x);added.push(x.id);
 }
 const meaning=`For ${a.name}, apply a fixed charge of ${fee.value} CNY on new entries. Keep existing records unchanged.`+(minutes?` Require an elapsed time from zero to strictly less than ${minutes} minutes.`:'');
 appendSource(space,{text,interpretations:splitInputClauses(text).map(()=>({kind:'behavior',objectRefs:[a.id],text:meaning}))},candidateId);
 const result=validateStructuralEvolutionSpace(space,{baselineSpace:base,modifiedTrajectoryIds:modified,addedTrajectoryIds:added});
 check(result.valid&&!result.warnings?.length,'EVOLUTION_VALIDATION_FAILED','The proposed transaction did not pass its examples.',{diagnostics:result.diagnostics});
 return {space,changes,impact:{actionId:a.id,fee:fee.value,minutes:minutes??null,storedRowsChanged:false,permissionsChanged:false}};
}

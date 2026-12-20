// Product and material names are labels. Operations bind immutable catalog IDs.
const label=s=>typeof s==='string'&&s.length>0&&s.trim()===s&&s.length<=48&&!/[\r\n\0]/u.test(s);
const nonnegative=n=>Number.isSafeInteger(n)&&n>=0;
const closed=(obj,keys)=>!!obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).every(k=>keys.includes(k));
const distinct=items=>Array.isArray(items)&&items.length>0&&items.length<=12&&new Set(items.map(o=>o?.name)).size===items.length;
const material=m=>m&&label(m.name)&&label(m.unit)&&nonnegative(m.stock);
export function validFulfillment(p){
 if(p?.kind!=='fulfillment'||!closed(p,['kind','roles','reserve','partial','cancel','materials','products','sortDue','receipts'])||
    !Array.isArray(p.roles)||p.roles.length!==3||!p.roles.every(label)||!['reserve','partial','cancel','sortDue','receipts'].every(k=>typeof p[k]==='boolean'))return false;
 if(!distinct(p.materials)||!p.materials.every(m=>closed(m,['name','unit','stock'])&&material(m))||!distinct(p.products))return false;
 const names=new Set(p.materials.map(m=>m.name));
 return p.products.every(o=>closed(o,['name','unit','stock','price','recipe'])&&material(o)&&nonnegative(o.price)&&o.price>0&&distinct(o.recipe)&&
  o.recipe.every(c=>closed(c,['name','units'])&&names.has(c.name)&&nonnegative(c.units)&&c.units>0));
}
export const productId=i=>'P'+(i+1);
export const materialId=i=>'M'+(i+1);
export const fulfillmentRole=i=>'role.r'+(i+1);
export const due=o=>o.total-o.received;
export function quoteBatch(p,product,materials,quantity){
 const idea=p.products.find((o,i)=>productId(i)===product);
 return idea.recipe.map(({name,units})=>{const i=p.materials.findIndex(m=>m.name===name),item=materials.find(m=>m.id===materialId(i));
  const required=units*quantity;return {name,required,unit:p.materials[i].unit,available:item.stock,enough:Number.isSafeInteger(required)&&item.stock>=required};});
}

// Make-to-order uses the same recipes, but the reservation is against raw
// materials. A short order remains visible and never reserves a partial kit.
export function validInputOrder(p){
 if(p?.kind!=='fulfillment'||p.mode!=='inputs'||!closed(p,['kind','mode','roles','materials','products','deposit','cancel','thresholds'])||
    !Array.isArray(p.roles)||p.roles.length!==2||!p.roles.every(label)||!['deposit','cancel','thresholds'].every(k=>typeof p[k]==='boolean')||
    !distinct(p.products)||p.products.some(o=>!closed(o,['name','unit','price','recipe'])))return false;
 return validFulfillment({kind:'fulfillment',roles:[...p.roles,p.roles[0]],reserve:true,cancel:p.cancel,partial:false,sortDue:false,receipts:false,
  products:p.products.map(o=>({...o,stock:0})),materials:p.materials});
}
export function inputDemand(plan,order,materials){
 const sale=plan.products.find((_,i)=>productId(i)===order.product);
 return sale.recipe.map(part=>{
   const i=plan.materials.findIndex(m=>m.name===part.name),stock=materials.find(m=>m.id===materialId(i));
   const needed=order.quantity*part.units,free=stock.stock-stock.held;
   return {...stock,needed,free,missing:Math.max(0,needed-free)};
 });
}
export function validGrading(p){return p?.kind==='fulfillment'&&p.mode==='grading'&&closed(p,['kind','mode','roles','grades','loss','unit','partial'])&&
 Array.isArray(p.roles)&&p.roles.length===3&&p.roles.every(label)&&Array.isArray(p.grades)&&p.grades.length>=2&&p.grades.length<=4&&p.grades.every(label)&&new Set(p.grades).size===p.grades.length&&
 label(p.unit)&&Number.isInteger(p.loss)&&p.loss>=0&&p.loss<=100&&typeof p.partial==='boolean';}
export function gradeAmounts(plan,row){return plan.grades.map((_,i)=>row['q'+(i+1)]);}
export function shipmentPrice(plan,values){
 const amount=gradeAmounts(plan,values).reduce((sum,n,i)=>sum+n*values['p'+(i+1)],0);
 if(!Number.isSafeInteger(amount)||amount<0)throw Error('Invalid total');
 return Math.floor((amount+50)/100);
}

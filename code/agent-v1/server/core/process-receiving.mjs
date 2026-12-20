// Three different keys matter here. A receipt is scoped to an organization,
// committed quantities to an order line, and stock to an organization + item.
import {action,col,compare,draftFor,ground,input,insert,int,label,match,query,read,requireShape,step,str,table,unique,update,when} from './process-kit.mjs';
import {retryPolicy} from '../knowledge/practices.mjs';

export function isReceiving(text){
  return [/组织|organi[sz]ation/iu,/采购|purchase/iu,/订单|采购单|order/iu,/物料|item|material/iu,/质检|检验|inspect/iu,
    /放行|accept|release/iu,/拒收|reject/iu,/待检|pending/iu,/库存|stock|inventory/iu,/回执|receipt/iu].every(p=>p.test(text)) &&
    !/按仓库|按库位|分批质检|多次质检|批次|序列号|允许超|退货|重复回执.{0,6}拒绝|partial inspection|warehouse|location|serial number|allow over/iu.test(text);
}
const sum=(left,right)=>({add:[left,right]});
const diff=(left,right)=>({sub:[left,right]});
const hasKey=ref=>({hasKey:ref});
const pick=(item,keys)=>Object.fromEntries(keys.map(k=>[k,item[k]]));
const mapped=(op,fields)=>Object.fromEntries(fields.map(({id})=>[id,input(op,id)]));
const unchangedOr=(condition,effect)=>({fieldId:effect.fieldId,expr:{if:[condition,{field:effect.fieldId},effect.expr]}});
export function compileReceiving(text,p){
  requireShape(isReceiving(text)&&retryPolicy([{kind:'user_stated',text}],'receipt')==='original','receipt policy');
  const zh=/\p{Script=Han}/u.test(text);
  const {order,receive,inspect}=p;
  const roles=[order,receive,inspect].map((cmd,i)=>({id:`role.process.r${i+1}`,name:label(cmd.role)}));
  requireShape(new Set(roles.map(r=>r.name)).size===3&&roles.every(r=>ground(text,r.name)),'explicit receiving actors');
  requireShape(label(receive.pending)!==label(inspect.done),'inspection states');
  const all=roles.map(r=>r.id),[buyer,clerk,inspector]=all;
  const entity='entity.process',orders='field.process.orders',receipts='field.process.receipts',stock='field.process.stock';
  const queryId='query.process.receipts';
  const lineKeys=['organization','orderId','material'],receiptKeys=['organization','receiptId'],stockKeys=['organization','material'];
  const cols=(keys,type)=>keys.map(k=>col(k,label(p[k]),type));
  const numbers=(...keys)=>cols(keys,'integer');
  const status=col('status',zh?'状态':'Status');
  const orderFields=[...cols(lineKeys),...numbers('limit')];
  const receiptFields=[...cols([...receiptKeys,'orderId','material']),...numbers('quantity')];
  const inspectFields=[...cols(receiptKeys),...numbers('released','rejected')];
  const register=mapped('order',orderFields),delivery=mapped('receive',receiptFields),quality=mapped('inspect',inspectFields);
  const newOrder=match(orders,pick(register,lineKeys)),newStock=match(stock,pick(register,stockKeys));
  const orderAction=action('order',order.name,entity,buyer,orderFields,
    {and:[...lineKeys.map(k=>({nonBlank:register[k]})),compare('gt',register.limit,int(0)),{not:hasKey(newOrder)}]},
    [insert(orders,{...register,pendingQty:int(0),released:int(0),occupied:int(0)}),
      unchangedOr(hasKey(newStock),insert(stock,{...newStock.key,available:int(0)}))],
    zh?'组织、采购单和物料组成唯一订单行，批准数量须大于零。':'Use a new organization/order/item combination and a positive approved quantity.');

  const parent=match(orders,pick(delivery,lineKeys)),ticket=match(receipts,pick(delivery,receiptKeys));
  const duplicate=hasKey(ticket);
  const sameDelivery={and:['orderId','material','quantity'].map(k=>compare('eq',read(ticket,k),delivery[k]))};
  const occupied=sum(read(parent,'occupied'),delivery.quantity);
  const receiveAction=action('receive',receive.name,entity,clerk,receiptFields,
    when(hasKey(parent),{and:[{nonBlank:delivery.receiptId},compare('gt',delivery.quantity,int(0)),
      {if:[duplicate,sameDelivery,compare('lte',occupied,read(parent,'limit'))]}]}),
    [unchangedOr(duplicate,insert(receipts,{...delivery,released:int(0),rejected:int(0),status:str(receive.pending)})),
      unchangedOr(duplicate,update(parent,{pendingQty:sum(read(parent,'pendingQty'),delivery.quantity),occupied}))],
    zh?'请核对订单行、可收数量和回执号。同一组织重发回执时，内容必须与首次一致。':'Check the order line, remaining capacity and receipt ID. A resend must match the first receipt.');
  receiveAction.notices.push({status:'allowed',condition:null,message:zh?'收货已登记，初始状态为待检。':'Receipt recorded for inspection.'});

  const original=match(receipts,pick(quality,receiptKeys));
  const keys=ids=>Object.fromEntries(ids.map(k=>[k,read(original,k)]));
  const line=match(orders,keys(lineKeys)),balance=match(stock,keys(stockKeys));
  const amount=read(original,'quantity');
  const inspection=action('inspect',inspect.name,entity,inspector,inspectFields,
    when(unique(receipts,original.key),{and:[compare('eq',read(original,'status'),str(receive.pending)),hasKey(line),hasKey(balance),
      compare('gte',quality.released,int(0)),compare('gte',quality.rejected,int(0)),compare('eq',sum(quality.released,quality.rejected),amount)]}),
    [update(original,{status:str(inspect.done),released:quality.released,rejected:quality.rejected}),
      update(line,{pendingQty:diff(read(line,'pendingQty'),amount),released:sum(read(line,'released'),quality.released),occupied:diff(read(line,'occupied'),quality.rejected)}),
      update(balance,{available:sum(read(balance,'available'),quality.released)})],
    zh?'仅待检回执能质检一次。请填写非负的放行量和拒收量，合计须等于收货量。':'Inspect pending receipts once. Nonnegative released and rejected units must add up to the receipt quantity.');
  const sample={organization:'ORG-A',orderId:'PO-001',material:'M-01'},key={organization:sample.organization,receiptId:'R-001'};
  const received={...sample,...key,quantity:12};
  const steps=[step('order',{...sample,limit:20}),step('receive',received),step('receive',received,{status:'allowed',worldUnchanged:true},'.retry'),
    step('inspect',{...key,released:10,rejected:2}),step('inspect',{...key,released:10,rejected:2},{status:'denied',worldUnchanged:true},'.retry')];
  return draftFor(text,p,{
    summary:zh?'按组织和回执号识别重发。待检占用采购额度，质检放行才计入可用库存。':'Receipt IDs are scoped by organization. Pending receipts reserve purchase capacity. Only released stock becomes available.',
    roles,actions:[orderAction,receiveAction,inspection],entities:[{id:entity,name:label(p.record),fields:[
      table(orders,label(p.orders),[...orderFields,...numbers('pendingQty','released','occupied')]),
      table(receipts,p.record,[...receiptFields,...numbers('released','rejected'),status]),
      table(stock,label(p.inventory),[...cols(stockKeys),...numbers('available')]),
    ]}],queries:[query(queryId,p.record,receipts,entity,all,receiptKeys),query('query.process.orders',p.orders,orders,entity,all,lineKeys),query('query.process.stock',p.inventory,stock,entity,all,stockKeys)],
    presentation:{recordForm:{queryId,money:[],dates:[]}},scenarios:[{id:'scenario.process.receiving',name:zh?'收货、重发和质检':'Receive, resend and inspect',steps}],
  });
}

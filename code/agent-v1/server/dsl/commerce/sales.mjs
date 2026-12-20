import {hash} from '../hash.mjs';
import {calculateLines,fail,exact,safeInteger} from './math.mjs';

export const SALES_COMMANDS=Object.freeze(['customer.upsert','product.upsert','quote.create','quote.edit','quote.send','quote.cancel','quote.accept','quote.revoke','sales.confirm','invoice.create','invoice.post','invoice.cancel']);
const copy=value=>structuredClone(value),own=(object,key)=>Object.hasOwn(object,key);
const moneyKeys=['grossMinor','discountMinor','subtotalMinor','taxMinor','totalMinor'];
const logisticsKeys=['uom','quantityScale','tracking'];
const text=(value,label='text')=>{if(typeof value!=='string'||!value.trim()||value.length>4096)fail('INPUT_INVALID',`A nonempty ${label} is required`);return value;};
const id=value=>{if(typeof value!=='string'||!/^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(value)||['constructor','prototype','__proto__'].includes(value))fail('INPUT_INVALID','Unsafe record identifier');return value;};
const role=(actor,name)=>{if(!actor||!Array.isArray(actor.roles)||!actor.roles.includes(name))fail('FORBIDDEN',`${name} role is required`);id(actor.id);};
const date=value=>{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||Number.isNaN(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)fail('INPUT_INVALID','A valid ISO calendar date is required');return value;};
const today=now=>{if(typeof now!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(now)||Number.isNaN(Date.parse(now)))fail('INPUT_INVALID','Trusted ISO clock value is required');return new Date(now).toISOString().slice(0,10);};
const current=(quote,now)=>{if(date(quote.validUntil)<today(now))fail('QUOTE_EXPIRED','Quotation validity has expired');};
const record=(records,key,code='RECORD_NOT_FOUND')=>{id(key);if(!records||!own(records,key))fail(code,'Record does not exist in the current state');return records[key];};
const quoteOwned=(state,key,actor)=>{role(actor,'sales');const quote=record(state.quotes,key,'QUOTE_NOT_ACCESSIBLE');if(quote.ownerId!==actor.id)fail('QUOTE_NOT_ACCESSIBLE','Quotation is outside actor ownership');return quote;};
const editable=quote=>{if(quote.orderId||quote.status==='confirmed')fail('ORDER_LOCKED','Confirmed order quotation is locked');if(quote.status==='cancelled')fail('QUOTE_CANCELLED','Cancelled quotation cannot be changed');};
const contentHash=quote=>hash({content:{customerId:quote.customerId,lines:quote.lines,totals:quote.totals,validUntil:quote.validUntil,revision:quote.revision}});
const invalidate=(state,quote,status='invalidated')=>{if(quote.acceptanceId&&own(state.acceptances,quote.acceptanceId))state.acceptances[quote.acceptanceId].status=status;quote.acceptanceId=null;};
const sequence=(state,key)=>safeInteger(safeInteger(state.sequence[key])+1,{minimum:1});
const num=value=>String(value).padStart(5,'0');
function serialLimit(line,policy){if(line.tracking==='serial'){if((policy.serialUnitsPerProduct??1)!==1)fail('POLICY_INVALID','Only one serial unit per product line is supported');if(line.quantityTicks>line.quantityScale)fail('SERIAL_MULTI_UNIT_UNSUPPORTED','Multiple serial units of one product require an unsupported detailed allocation');}}

function normalizeLines(lines,state,policy){
  if(!Array.isArray(lines)||!lines.length||lines.length>1000)fail('INPUT_INVALID','Quotation requires 1–1000 product lines');
  const seen=new Set();const normalized=lines.map(line=>{
    exact(line,['productId','quantityTicks'],['unitPriceMinor','discountBps','taxBps']);id(line.productId);if(seen.has(line.productId))fail('INPUT_INVALID','Duplicate product lines are unsupported for per-product quantity accounting');seen.add(line.productId);
    const product=record(state.products,line.productId,'PRODUCT_NOT_FOUND');safeInteger(line.quantityTicks,{minimum:1});
    if(product.quantityScale!==policy.quantityScale||product.tracking==='serial'&&line.quantityTicks%product.quantityScale!==0)fail('UOM_MISMATCH','Product quantity scale or serial quantity differs from the declared unit');
    const unitPriceMinor=own(line,'unitPriceMinor')?line.unitPriceMinor:product.unitPriceMinor,discountBps=own(line,'discountBps')?line.discountBps:0,taxBps=own(line,'taxBps')?line.taxBps:product.taxBps;
    safeInteger(unitPriceMinor);safeInteger(discountBps,{maximum:10000});safeInteger(taxBps,{maximum:10000});const normalized={productId:product.id,quantityTicks:line.quantityTicks,unitPriceMinor,discountBps,taxBps,uom:product.uom,quantityScale:product.quantityScale,productName:product.name,tracking:product.tracking};serialLimit(normalized,policy);return normalized;
  });return calculateLines(normalized,{quantityScale:policy.quantityScale});
}

function acceptanceActor(state,quote,actor,policy){
  if(policy.acceptancePath==='sales-recorded'){if(!actor?.roles?.includes('sales'))fail('ACCEPTANCE_PATH_FORBIDDEN','Acceptance policy requires the owning sales actor to record evidence');if(quote.ownerId!==actor.id)fail('QUOTE_NOT_ACCESSIBLE','Quotation is outside actor ownership');}
  else if(policy.acceptancePath==='customer-portal'){if(!actor?.roles?.includes('customer'))fail('ACCEPTANCE_PATH_FORBIDDEN','Acceptance policy requires the customer portal actor');if(actor.customerId!==quote.customerId)fail('QUOTE_NOT_ACCESSIBLE','Quotation is outside portal customer scope');}
  else fail('POLICY_INVALID','Unsupported acceptance policy');
  id(actor.id);record(state.customers,quote.customerId,'CUSTOMER_NOT_FOUND');
}

function invoiceAccounting(state,order,excludeId){
  const used=Object.fromEntries(order.lines.map(line=>[line.productId,{quantityTicks:0,quantityAllocations:[],...Object.fromEntries(moneyKeys.map(key=>[key,0]))}]));
  for(const invoice of Object.values(state.invoices))if(invoice.orderId===order.id&&invoice.id!==excludeId&&['draft','posted'].includes(invoice.status))for(const line of invoice.lines){
    const item=used[line.productId],orderLine=order.lines.find(source=>source.productId===line.productId);if(!item)fail('STATE_INVALID','Invoice references an undeclared order product');
    if(!Array.isArray(line.quantityAllocations)||!line.quantityAllocations.length)fail('STATE_INVALID','Invoice quantity allocation is missing');let allocated=0;
    for(const range of line.quantityAllocations){exact(range,['startTicks','endTicks']);safeInteger(range.startTicks);safeInteger(range.endTicks,{minimum:1,maximum:orderLine.quantityTicks});if(range.startTicks>=range.endTicks)fail('STATE_INVALID','Invalid invoice quantity allocation');allocated=safeInteger(allocated+(range.endTicks-range.startTicks));item.quantityAllocations.push(copy(range));}
    if(allocated!==line.quantityTicks)fail('STATE_INVALID','Invoice quantity allocation does not match its quantity');item.quantityTicks=safeInteger(item.quantityTicks+line.quantityTicks);for(const key of moneyKeys)item[key]=safeInteger(item[key]+line[key]);
  }
  for(const item of Object.values(used)){item.quantityAllocations.sort((a,b)=>a.startTicks-b.startTicks);for(let i=1;i<item.quantityAllocations.length;i++)if(item.quantityAllocations[i].startTicks<item.quantityAllocations[i-1].endTicks)fail('STATE_INVALID','Active invoice quantities overlap');}
  return used;
}
function allocateInvoiceQuantity(occupied,quantityTicks,limit){
  const ranges=[];let cursor=0,remaining=quantityTicks;
  for(const range of [...occupied,{startTicks:limit,endTicks:limit}]){
    if(remaining>0&&cursor<range.startTicks){const take=Math.min(remaining,range.startTicks-cursor);ranges.push({startTicks:cursor,endTicks:cursor+take});remaining-=take;}
    cursor=range.endTicks;if(remaining===0)break;
  }
  if(remaining)fail('STATE_INVALID','Invoice quantity allocation exceeds the order line');return ranges;
}
function invoiceMoney(orderLine,quantityAllocations){
  const totals=Object.fromEntries(moneyKeys.map(key=>[key,0]));
  const at=quantityTicks=>quantityTicks===0?Object.fromEntries(moneyKeys.map(key=>[key,0])):calculateLines([{...orderLine,quantityTicks}],{quantityScale:orderLine.quantityScale}).lines[0];
  for(const range of quantityAllocations){const end=at(range.endTicks),start=at(range.startTicks);for(const key of moneyKeys)totals[key]=safeInteger(totals[key]+(end[key]-start[key]));}
  return totals;
}
function eligibleTicks(order,line,basis){return basis==='order'?line.quantityTicks:Math.min(safeInteger(order.deliveredTicks?.[line.productId]??0),line.quantityTicks);}
export function refreshInvoiceStatus(state,order,basis){
  const used=invoiceAccounting(state,order);order.invoicedTicks=Object.fromEntries(order.lines.map(line=>[line.productId,used[line.productId].quantityTicks]));
  const eligible=order.lines.map(line=>eligibleTicks(order,line,basis)),some=order.lines.some(line=>used[line.productId].quantityTicks>0);
  order.invoiceStatus=eligible.every(n=>n===0)?'nothing_to_invoice':order.lines.every((line,i)=>used[line.productId].quantityTicks>=eligible[i])?'invoiced':some?'partial':'to_invoice';
}

/** Local transaction reducer. The owning runtime commits, audits and records technical replay. */
export function applySales(commandId,{state,input,actor,policy,now}){
  if(!SALES_COMMANDS.includes(commandId))fail('COMMAND_UNKNOWN','Unknown sales command');
  if(!state||!policy)fail('INPUT_INVALID','State and adopted policy are required');today(now);
  let result;
  if(commandId==='customer.upsert'){
    role(actor,'manager');exact(input,['id','name','kind','contact','invoiceAddress','paymentTerms']);id(input.id);for(const key of ['name','contact','invoiceAddress'])text(input[key],key);if(!['company','individual'].includes(input.kind)||!['immediate','net15','net30'].includes(input.paymentTerms))fail('INPUT_INVALID','Unsupported customer kind or payment terms');const customer=copy(input);state.customers[customer.id]=customer;result={customer};
  }else if(commandId==='product.upsert'){
    role(actor,'manager');exact(input,['id','name','uom','quantityScale','unitPriceMinor','taxBps','tracking']);id(input.id);text(input.name);text(input.uom);safeInteger(input.quantityScale,{minimum:1});safeInteger(input.unitPriceMinor);safeInteger(input.taxBps,{maximum:10000});if(!['none','lot','serial'].includes(input.tracking))fail('INPUT_INVALID','Unsupported product tracking mode');if(input.quantityScale!==policy.quantityScale)fail('UOM_MISMATCH','Product quantity scale must match policy');
    const previous=state.products[input.id];if(previous&&logisticsKeys.some(key=>previous[key]!==input[key])){const referred=Object.values(state.orders).some(order=>order.locked&&order.lines.some(line=>line.productId===input.id))||Object.values(state.stock).some(row=>row.productId===input.id)||Object.values(state.outbounds).some(outbound=>!['done','cancelled'].includes(outbound.status)&&outbound.lines.some(line=>line.productId===input.id));if(referred)fail('MASTER_LOGISTICS_LOCKED','Logistics fields are frozen after stock, locked order or active outbound references');}
    const product=copy(input);state.products[product.id]=product;result={product};
  }else if(commandId==='quote.create'){
    role(actor,'sales');exact(input,['customerId','lines','validUntil']);record(state.customers,input.customerId,'CUSTOMER_NOT_FOUND');date(input.validUntil);if(input.validUntil<today(now))fail('QUOTE_EXPIRED','New quotation must be currently valid');const calculated=normalizeLines(input.lines,state,policy),n=sequence(state,'quote');const quote={id:`quote.${n}`,number:'S'+num(n),ownerId:actor.id,customerId:input.customerId,...calculated,validUntil:input.validUntil,revision:1,status:'draft',acceptanceId:null,orderId:null,createdAt:now,updatedAt:now};if(own(state.quotes,quote.id))fail('STATE_INVALID','Quotation sequence collision');state.sequence.quote=n;state.quotes[quote.id]=quote;result={quote};
  }else if(commandId==='quote.edit'){
    exact(input,['quoteId'],['customerId','lines','validUntil']);const quote=quoteOwned(state,input.quoteId,actor);editable(quote);if(Object.keys(input).length===1)fail('INPUT_INVALID','At least one editable field is required');const next=copy(quote);
    if(own(input,'customerId')){record(state.customers,input.customerId,'CUSTOMER_NOT_FOUND');next.customerId=input.customerId;}
    if(own(input,'lines'))Object.assign(next,normalizeLines(input.lines,state,policy));if(own(input,'validUntil'))next.validUntil=date(input.validUntil);current(next,now);next.revision=safeInteger(next.revision+1,{minimum:1});next.status='draft';next.acceptanceId=null;next.updatedAt=now;invalidate(state,quote);state.quotes[quote.id]=next;result={quote:next};
  }else if(commandId==='quote.send'){
    exact(input,['quoteId']);const quote=quoteOwned(state,input.quoteId,actor);editable(quote);current(quote,now);if(!['draft','sent'].includes(quote.status))fail('QUOTE_STATE_INVALID','Accepted quotation must be revoked or edited before resending');quote.status='sent';quote.updatedAt=now;result={quote};
  }else if(commandId==='quote.accept'){
    exact(input,['quoteId','quoteRevision','evidenceRef']);text(input.evidenceRef,'acceptance evidence reference');safeInteger(input.quoteRevision);const quote=record(state.quotes,input.quoteId,'QUOTE_NOT_ACCESSIBLE');acceptanceActor(state,quote,actor,policy);editable(quote);current(quote,now);if(quote.status!=='sent')fail('QUOTE_NOT_SENT','Customer acceptance requires a sent quotation');if(quote.revision!==input.quoteRevision)fail('QUOTE_REVISION_CONFLICT','Acceptance must bind the current quotation revision');
    let n=Object.values(state.acceptances).filter(item=>item.quoteId===quote.id).length+1;while(own(state.acceptances,`acceptance.${quote.id}.${n}`))n++;
    const acceptance={id:`acceptance.${quote.id}.${n}`,quoteId:quote.id,quoteRevision:quote.revision,quoteHash:contentHash(quote),customerId:quote.customerId,evidenceRef:input.evidenceRef,actorId:actor.id,path:policy.acceptancePath,status:'accepted',recordedAt:now};state.acceptances[acceptance.id]=acceptance;quote.acceptanceId=acceptance.id;quote.status='accepted';quote.updatedAt=now;result={quote,acceptance};
  }else if(commandId==='quote.revoke'){
    exact(input,['quoteId']);const quote=record(state.quotes,input.quoteId,'QUOTE_NOT_ACCESSIBLE');acceptanceActor(state,quote,actor,policy);editable(quote);if(quote.status!=='accepted'||!quote.acceptanceId)fail('CUSTOMER_ACCEPTANCE_REQUIRED','There is no active acceptance to revoke');const acceptance=copy(state.acceptances[quote.acceptanceId]);invalidate(state,quote,'revoked');quote.status='sent';quote.updatedAt=now;result={quote,acceptance:{...acceptance,status:'revoked'}};
  }else if(commandId==='sales.confirm'){
    exact(input,['quoteId']);const quote=quoteOwned(state,input.quoteId,actor);
    if(quote.orderId){const order=record(state.orders,quote.orderId,'STATE_INVALID');if(order.status!=='confirmed')fail('ORDER_CANCELLED','Cancelled order cannot be reconfirmed');if(policy.repeatPolicy==='return-existing')result={quote,order,outbound:record(state.outbounds,order.outboundId,'STATE_INVALID'),reused:true};else if(policy.repeatPolicy==='reject-repeat')fail('ALREADY_CONVERTED','Quotation already has a confirmed sales order');else fail('POLICY_INVALID','Unknown repeat conversion policy');}
    else{
      editable(quote);current(quote,now);const acceptance=quote.acceptanceId&&state.acceptances[quote.acceptanceId];if(quote.status!=='accepted'||!acceptance||acceptance.status!=='accepted')fail('CUSTOMER_ACCEPTANCE_REQUIRED','A current customer acceptance is required');if(acceptance.quoteId!==quote.id||acceptance.customerId!==quote.customerId||acceptance.quoteRevision!==quote.revision||acceptance.quoteHash!==contentHash(quote)||acceptance.path!==policy.acceptancePath)fail('ACCEPTANCE_STALE','Acceptance no longer binds exact quotation business content');
      for(const line of quote.lines){const product=record(state.products,line.productId,'PRODUCT_NOT_FOUND');if(logisticsKeys.some(key=>line[key]!==product[key]))fail('PRODUCT_LOGISTICS_CHANGED','Product logistics changed; edit the quotation and obtain new customer acceptance');serialLimit(line,policy);}
      const customer=record(state.customers,quote.customerId,'CUSTOMER_NOT_FOUND'),orderN=sequence(state,'order'),outboundN=sequence(state,'outbound'),orderId=`order.${orderN}`,outboundId=`outbound.${outboundN}`;if(own(state.orders,orderId)||own(state.outbounds,outboundId))fail('STATE_INVALID','Order or outbound sequence collision');
      const order={id:orderId,number:quote.number,quoteId:quote.id,ownerId:quote.ownerId,customerId:quote.customerId,customerSnapshot:copy(customer),lines:copy(quote.lines),totals:copy(quote.totals),validUntil:quote.validUntil,quoteRevision:quote.revision,acceptanceId:quote.acceptanceId,status:'confirmed',locked:true,outboundId,deliveredTicks:Object.fromEntries(quote.lines.map(line=>[line.productId,0])),invoicedTicks:Object.fromEntries(quote.lines.map(line=>[line.productId,0])),deliveryStatus:'unshipped',invoiceStatus:policy.invoiceBasis==='delivered'?'nothing_to_invoice':'to_invoice',createdAt:now};
      const outbound={id:outboundId,number:'WH/OUT/'+num(outboundN),orderId,ownerId:order.ownerId,customerId:order.customerId,status:'draft',lines:order.lines.map(line=>({productId:line.productId,quantityTicks:line.quantityTicks,uom:line.uom,quantityScale:line.quantityScale,reservedTicks:0,deliveredTicks:0,lotId:null})),backorderId:null,parentOutboundId:null,createdAt:now,sourceLocation:'WH/Stock',destinationLocation:'Customers'};
      state.sequence.order=orderN;state.sequence.outbound=outboundN;state.orders[orderId]=order;state.outbounds[outboundId]=outbound;quote.orderId=orderId;quote.status='confirmed';quote.updatedAt=now;result={quote,order,outbound,reused:false};
    }
  }else if(commandId==='quote.cancel'){
    exact(input,['quoteId']);const quote=record(state.quotes,input.quoteId,'QUOTE_NOT_ACCESSIBLE');if(quote.orderId){
      role(actor,'manager');const order=record(state.orders,quote.orderId,'STATE_INVALID'),outbounds=Object.values(state.outbounds).filter(outbound=>outbound.orderId===order.id);
      if(order.status!=='confirmed')fail('ORDER_CANCELLED','Order is already cancelled');if(Object.values(order.deliveredTicks||{}).some(n=>n>0)||Object.values(order.invoicedTicks||{}).some(n=>n>0)||outbounds.some(outbound=>outbound.lines.some(line=>line.reservedTicks>0||line.deliveredTicks>0))||Object.values(state.invoices).some(invoice=>invoice.orderId===order.id&&invoice.status!=='cancelled'))fail('ORDER_ACTIVITY_EXISTS','Delivered, reserved or invoiced orders cannot be cancelled');
      order.status='cancelled';for(const outbound of outbounds)outbound.status='cancelled';invalidate(state,quote);quote.status='cancelled';quote.updatedAt=now;result={quote,order};
    }else{quoteOwned(state,input.quoteId,actor);editable(quote);invalidate(state,quote);quote.status='cancelled';quote.updatedAt=now;result={quote};}
  }else if(commandId==='invoice.create'){
    role(actor,'finance');exact(input,['orderId'],['lines']);const order=record(state.orders,input.orderId,'ORDER_NOT_FOUND');if(order.status!=='confirmed'||!order.locked)fail('ORDER_STATE_INVALID','Only a locked confirmed order can be invoiced');if(!['order','delivered'].includes(policy.invoiceBasis))fail('POLICY_INVALID','Unknown invoice basis');const used=invoiceAccounting(state,order),remaining=Object.fromEntries(order.lines.map(line=>[line.productId,eligibleTicks(order,line,policy.invoiceBasis)-used[line.productId].quantityTicks]));
    let requested;if(own(input,'lines')){if(!Array.isArray(input.lines)||!input.lines.length)fail('INPUT_INVALID','Invoice needs nonempty quantity lines');const seen=new Set();requested=input.lines.map(line=>{exact(line,['productId','quantityTicks']);id(line.productId);safeInteger(line.quantityTicks,{minimum:1});if(seen.has(line.productId)||!own(remaining,line.productId))fail('INPUT_INVALID','Invoice product must uniquely identify an order line');seen.add(line.productId);if(line.quantityTicks>remaining[line.productId])fail('INVOICE_QUANTITY_EXCEEDED','Requested quantity exceeds uninvoiced eligible quantity');return line;});}else requested=order.lines.filter(line=>remaining[line.productId]>0).map(line=>({productId:line.productId,quantityTicks:remaining[line.productId]}));
    if(!requested.length)fail('NOTHING_TO_INVOICE','No eligible uninvoiced quantity remains');
    const lines=requested.map(request=>{const orderLine=order.lines.find(line=>line.productId===request.productId);if(orderLine.tracking==='serial'&&request.quantityTicks%orderLine.quantityScale!==0)fail('UOM_MISMATCH','Serial invoice quantities require integral units');const quantityAllocations=allocateInvoiceQuantity(used[request.productId].quantityAllocations,request.quantityTicks,orderLine.quantityTicks);return{...copy(orderLine),quantityTicks:request.quantityTicks,quantityAllocations,...invoiceMoney(orderLine,quantityAllocations)};});
    const totals=Object.fromEntries(moneyKeys.map(key=>[key,lines.reduce((n,line)=>safeInteger(n+line[key]),0)])),n=sequence(state,'invoice'),invoice={id:`invoice.${n}`,number:'INV'+num(n),orderId:order.id,customerId:order.customerId,customerSnapshot:copy(order.customerSnapshot),basis:policy.invoiceBasis,lines,totals,status:'draft',createdAt:now};if(own(state.invoices,invoice.id))fail('STATE_INVALID','Invoice sequence collision');state.sequence.invoice=n;state.invoices[invoice.id]=invoice;refreshInvoiceStatus(state,order,policy.invoiceBasis);result={invoice,order};
  }else if(commandId==='invoice.post'){
    role(actor,'finance');exact(input,['invoiceId']);const invoice=record(state.invoices,input.invoiceId,'INVOICE_NOT_FOUND'),order=record(state.orders,invoice.orderId,'STATE_INVALID');if(invoice.status!=='draft')fail('INVOICE_LOCKED','Only draft invoices can be posted');if(order.status!=='confirmed')fail('ORDER_STATE_INVALID','Cancelled order cannot be invoiced');const used=invoiceAccounting(state,order);for(const line of order.lines)if(used[line.productId].quantityTicks>eligibleTicks(order,line,invoice.basis))fail('INVOICE_QUANTITY_EXCEEDED','Cumulative invoice quantities exceed current eligibility');invoice.status='posted';invoice.postedAt=now;refreshInvoiceStatus(state,order,invoice.basis);result={invoice,order};
  }else if(commandId==='invoice.cancel'){
    role(actor,'finance');exact(input,['invoiceId']);const invoice=record(state.invoices,input.invoiceId,'INVOICE_NOT_FOUND');if(invoice.status!=='draft')fail('INVOICE_LOCKED','Posted or cancelled invoices cannot be cancelled');const order=record(state.orders,invoice.orderId,'STATE_INVALID');invoice.status='cancelled';refreshInvoiceStatus(state,order,invoice.basis);result={invoice,order};
  }
  return{result:copy(result)};
}

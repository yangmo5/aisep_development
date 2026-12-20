import {evaluateExpression} from '../expressions.mjs';

/** These adapters produce actual observations. Expected values live only in Acceptance IR. */
export function observeCommand(runId,before,response,after,extra={}){
 const orderId=response.result?.orderId;
 const observed=structuredClone({runId,before,response,after,createdOrder:orderId?after.orders[orderId]??null:null,orderCount:Object.keys(after.orders).length,eventCount:after.businessEvents.length,...extra});
 if(observed.ui){observed.ui.orderMatchesCommitted=Boolean(orderId&&observed.ui.orderId===orderId&&after.orders[orderId]?.id===orderId&&after.quotes[response.result.quoteId]?.orderId===orderId);observed.ui.revisionMatchesCommitted=observed.ui.revision===after.revision&&response.revision===after.revision;}
 return observed;
}
export function observeSemantics(fixture,quoteId,actor){
 const quote=fixture.seed?.quotes?.[quoteId];
 const command=fixture.candidate?.domain?.symbols?.find(item=>item.kind==='command'&&item.id==='quote.convert');
 if(!quote||!actor||!command)return {status:'blocked',rules:[]};
 const values={
  'actor.id':{kind:'known',value:actor.id},'quote.ownerId':{kind:'known',value:quote.ownerId},'quote.acceptance':{kind:'known',value:quote.acceptance},'quote.orderId':quote.orderId===null?{kind:'null'}:{kind:'known',value:quote.orderId}
 };
 const rules=command.ruleIds.map(id=>{
  const rule=fixture.candidate.domain.rules.find(item=>item.id===id);
  return rule?{id,result:evaluateExpression(rule.condition,{symbols:fixture.candidate.domain.symbols,values,actor})}:{id,result:{kind:'blocked'}};
 });
 const status=rules.some(x=>x.result.kind==='blocked')?'blocked':rules.some(x=>x.result.value?.value===false)?'denied':'allowed';
 return {status,rules};
}
export async function observeUi(session){
 return session.eval(()=>{const reason=document.querySelector('[data-testid="command-reason"]')?.textContent??'';return {status:document.querySelector('[data-testid="command-status"]')?.dataset.status??null,reason,reasonCodes:[...reason.matchAll(/\[([A-Z_]+)\]/g)].map(match=>match[1]),orderId:document.querySelector('[data-testid="order-id"]')?.textContent??null,revision:Number(document.querySelector('[data-testid="revision"]')?.textContent),overflow:document.documentElement.scrollWidth>innerWidth};});
}

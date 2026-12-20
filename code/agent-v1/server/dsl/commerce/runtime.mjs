import {hash} from '../hash.mjs';
import {checkExecutionEligibility} from '../eligibility.mjs';
import {evaluateRules} from '../expressions.mjs';
import {inspectJSON} from '../schema.mjs';
import {exact,safeInteger,fail} from './math.mjs';
import {createCommerceStore} from './store.mjs';
import {applySales,SALES_COMMANDS,refreshInvoiceStatus} from './sales.mjs';
import {applyInventory,INVENTORY_COMMANDS} from './inventory.mjs';

const same=(a,b)=>hash(a)===hash(b);
const id=value=>typeof value==='string'&&/^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(value);
const blocked=(code,message=code,details)=>({status:'blocked',diagnostics:[{code,severity:'error',message}],...(details?{details}:{})});
function invariants(before,next){
 for(const [key,value] of Object.entries(next.sequence)){safeInteger(value);if(value<before.sequence[key])fail('POSTCONDITION_FAILED','Sequence regressed');}
 const quoteLinks=new Set();for(const order of Object.values(next.orders)){
  if(quoteLinks.has(order.quoteId))fail('POSTCONDITION_FAILED','Duplicate quotation order');quoteLinks.add(order.quoteId);
  if(!order.locked)fail('POSTCONDITION_FAILED','Order snapshot must be locked');
  const old=before.orders[order.id];if(old)for(const key of ['lines','totals','customerId','ownerId','quoteId','number','quoteRevision','acceptanceId'])if(!same(old[key],order[key]))fail('POSTCONDITION_FAILED','Locked order changed: '+key);
 }
 for(const row of Object.values(next.stock)){
  safeInteger(row.onHandTicks,{minimum:-Number.MAX_SAFE_INTEGER});safeInteger(row.quantityScale,{minimum:1});
  let reserved=0;for(const [outboundId,qty] of Object.entries(row.reservations)){safeInteger(qty);reserved+=qty;safeInteger(reserved);if(!Object.hasOwn(next.outbounds,outboundId))fail('POSTCONDITION_FAILED','Reservation has no outbound');}
  if(reserved>Math.max(0,row.onHandTicks))fail('POSTCONDITION_FAILED','Reservation exceeds physical stock');
 }
 if(inspectJSON(next).length)fail('POSTCONDITION_FAILED','State must be bounded safe JSON');
}
/** Trusted actors enter separately; all equivalent writes route to this transaction boundary. */
export function createCommerceRuntime(fixture,{directory,clock=()=>new Date().toISOString(),faults={}}={}){
 const initialStore=createCommerceStore({directory,seed:fixture.seed,namespaceHash:fixture.policyHash});
 const trustedActors=structuredClone(fixture.actors),policy=structuredClone(fixture.policy);
 function branch(store){
 function view(actor){
  if(!actor||!Object.hasOwn(trustedActors,actor.id)||!same(actor,trustedActors[actor.id]))return null;
  const state=store.snapshot(),roles=actor.roles,all=roles.includes('manager'),warehouse=roles.includes('warehouse'),finance=roles.includes('finance');
  const allowed=r=>all||finance||r.ownerId===actor.id||roles.includes('customer')&&r.customerId===actor.customerId;
  const select=map=>Object.fromEntries(Object.entries(map).filter(([,r])=>allowed(r)));
  return {revision:state.revision,policy:structuredClone(policy),durability:store.durability,customers:all||roles.includes('sales')?state.customers:{},products:state.products,quotes:select(state.quotes),orders:select(state.orders),outbounds:warehouse||all?state.outbounds:select(state.outbounds),stock:warehouse||all?state.stock:{},invoices:all||finance?state.invoices:select(state.invoices),audit:all?state.audit:state.audit.filter(a=>a.actorId===actor.id)};
 }
 return {snapshot:()=>store.snapshot(),fork:()=>branch(store.fork()),view,policy:structuredClone(policy),durability:store.durability,async execute(request,actor){
  try{exact(request,['commandId','requestId','expectedRevision','input']);if(!id(request.commandId)||!id(request.requestId)||!request.input||Array.isArray(request.input)||typeof request.input!=='object'||inspectJSON(request).length)fail('INPUT_INVALID');safeInteger(request.expectedRevision);if(Object.keys(request.input).some(k=>['actorId','role','roles','ownerId','accepted'].includes(k)))fail('INPUT_INVALID','Trusted fields are not command input');}
  catch(e){return blocked(e.code??'INPUT_INVALID',e.message);}
  const captured=structuredClone(request),trusted=actor&&Object.hasOwn(trustedActors,actor.id)&&trustedActors[actor.id];if(!trusted||!same(actor,trusted))return blocked('ACTOR_UNTRUSTED');actor=structuredClone(trusted);
  return store.enqueue(async()=>{
   let before;try{before=store.snapshot();}catch(e){return blocked('STATE_CORRUPT',e.message);}
   const contract=fixture.contracts.find(c=>c.manifest.commandId===captured.commandId);if(!contract)return blocked('CONTRACT_MISSING');
   if(!same(policy,fixture.policy)||hash(policy)!==fixture.policyHash)return blocked('CONTRACT_STALE','Pinned policy changed');
   const eligible=checkExecutionEligibility(contract,{baseline:fixture.baseline,currentScope:fixture.scope,decisionStore:fixture.decisionStore,registry:fixture.registry});if(!eligible.eligible)return{status:'blocked',diagnostics:eligible.diagnostics};
   const record=captured.input.quoteId?before.quotes[captured.input.quoteId]:captured.input.orderId?before.orders[captured.input.orderId]:null;
   const domain=fixture.registry.bundles.get(contract.manifest.bundleHash).domain,rules=domain.rules.filter(r=>contract.guardRuleIds.includes(r.id));
   const reads=domain.symbols.find(s=>s.id===captured.commandId).readFields;
   if(reads.includes('record.ownerId')&&!record)return{status:'denied',errorCode:'COMMAND_NOT_AUTHORIZED'};
   const values={'actor.id':{kind:'known',value:actor.id},'record.ownerId':record?{kind:'known',value:record.ownerId}:{kind:'missing'},'input.payloadHash':{kind:'known',value:hash(captured.input)}};
   const guard=evaluateRules(rules,{symbols:domain.symbols,values,actor});if(guard.status!=='allowed')return guard;
   const key=JSON.stringify([actor.id,captured.commandId,captured.requestId]),previous=before.ledger[key],inputHash=hash(captured.input);
   if(previous){if(previous.inputHash!==inputHash)return blocked('REQUEST_ID_CONFLICT');if(previous.contractHash!==contract.manifest.contractHash||previous.policyHash!==fixture.policyHash)return blocked('CONTRACT_STALE');return{status:'succeeded',result:structuredClone(previous.result),revision:before.revision,replayed:true};}
   if(before.revision!==captured.expectedRevision)return blocked('REVISION_CONFLICT');
   const next=structuredClone(before);let result;
   try{
    const now=clock();if(typeof now!=='string'||!Number.isFinite(Date.parse(now)))fail('CLOCK_UNAVAILABLE');
    const reducer=SALES_COMMANDS.includes(captured.commandId)?applySales:INVENTORY_COMMANDS.includes(captured.commandId)?applyInventory:null;if(!reducer)fail('UNSUPPORTED_CAPABILITY');
    const applied=await reducer(captured.commandId,{state:next,input:structuredClone(captured.input),actor,policy:structuredClone(policy),now});result=applied.result;
    if(INVENTORY_COMMANDS.includes(captured.commandId))for(const order of Object.values(next.orders))if(order.status==='confirmed')refreshInvoiceStatus(next,order,policy.invoiceBasis);
    if(result===undefined||inspectJSON(result).length)fail('POSTCONDITION_FAILED','Invalid reducer result');invariants(before,next);
    next.revision=before.revision+1;
    next.audit.push({id:'audit.'+next.revision,commandId:captured.commandId,actorId:actor.id,at:now,input:structuredClone(captured.input),inputHash,result:structuredClone(result),beforeHash:hash(before),businessAfterHash:hash(next),contractHash:contract.manifest.contractHash});
    next.ledger[key]={inputHash,contractHash:contract.manifest.contractHash,policyHash:fixture.policyHash,result:structuredClone(result),revision:next.revision};
    if(faults.beforeCommit)await faults.beforeCommit();
    if(!store.commit(next,before.revision))return blocked('REVISION_CONFLICT');
   }catch(e){if(['POSTCONDITION_FAILED','INTEGER_OVERFLOW','CLOCK_UNAVAILABLE'].includes(e.code)||!e.code)return{status:'failed',errorCode:e.code??'COMMIT_FAILED'};return{status:'denied',errorCode:e.code,message:e.message,...(e.details?{details:structuredClone(e.details)}:{})};}
   return{status:'succeeded',result:structuredClone(result),revision:next.revision,replayed:false};
  });
 }};
 }
 return branch(initialStore);
}

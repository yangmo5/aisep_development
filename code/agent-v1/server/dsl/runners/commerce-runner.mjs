import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {hash,hashBytes} from '../hash.mjs';
import {createCommerceFixture,commerceImplementationHash} from '../commerce/fixture.mjs';
import {createCommerceRuntime} from '../commerce/runtime.mjs';

const NOW='2026-11-13T08:00:00.000Z';
const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});};
const at=(value,pointer)=>pointer.split('/').slice(1).reduce((item,key)=>item?.[key.replace(/~1/g,'/').replace(/~0/g,'~')],value);
const eq=(pointer,expected)=>({path:pointer,comparator:'eq',expected});
const unchanged=(pointer='/after',beforePath='/before')=>({path:pointer,comparator:'unchanged',beforePath});
const count=(pointer,expected)=>({path:pointer,comparator:'count',expected});
const succeeded=[eq('/response/status','succeeded')];
const customer={id:'C1',name:'本地办公家具客户',kind:'company',contact:'fixture contact',invoiceAddress:'fixture address',paymentTerms:'net30'};
const product={id:'P1',name:'办公椅',uom:'件',quantityScale:1000,unitPriceMinor:1000,taxBps:1300,tracking:'none'};
const receipt=(id,quantityTicks)=>({receiptId:id,sourceRef:'fixture:commerce/receipt',lines:[{productId:'P1',quantityTicks,uom:'件',quantityScale:1000,lotId:null}]});
const delivery=(outboundId,actualTicks,backorder='create',overPhysicalConfirmed=false)=>({outboundId,lines:[{productId:'P1',actualTicks,lotId:null}],backorder,overPhysicalConfirmed});

function assertionsPass(raw,assertions){return assertions.map(assertion=>{const actual=at(raw,assertion.path),passed=assertion.comparator==='eq'?isDeepStrictEqual(actual,assertion.expected):assertion.comparator==='count'?actual!==null&&typeof actual==='object'&&Object.keys(actual).length===assertion.expected:assertion.comparator==='unchanged'&&isDeepStrictEqual(actual,at(raw,assertion.beforePath));return{...assertion,actual:actual===undefined?null:actual,passed};});}

function chainCatalog(policy){
 const acceptActor=policy.acceptancePath==='customer-portal'?'customer':'A',repeat=policy.repeatPolicy==='return-existing';
 const step=(caseId,commandId,input,actor='A',assertions=succeeded,options={})=>({caseId,commandId,input,actor,assertions,...options});
 return[
  step('chain.customer','customer.upsert',customer,'manager'),
  step('chain.product','product.upsert',product,'manager'),
  step('chain.quote','quote.create',{customerId:'C1',lines:[{productId:'P1',quantityTicks:2000}],validUntil:'2026-12-31'},'A',[...succeeded,eq('/after/quotes/quote.1/number','S00001'),eq('/after/quotes/quote.1/totals/totalMinor',2260)]),
  step('chain.send','quote.send',{quoteId:'quote.1'}),
  step('chain.accept','quote.accept',{quoteId:'quote.1',quoteRevision:1,evidenceRef:'fixture:customer/accept-1'},acceptActor),
  step('chain.confirm','sales.confirm',{quoteId:'quote.1'},'A',[...succeeded,eq('/after/orders/order.1/status','confirmed'),eq('/after/orders/order.1/locked',true),eq('/after/outbounds/outbound.1/status','draft')],{requestId:'request.chain.confirm'}),
  step('chain.cross-owner','sales.confirm',{quoteId:'quote.1'},'B',[eq('/response/status','denied'),unchanged()]),
  step('chain.business-repeat','sales.confirm',{quoteId:'quote.1'},'A',repeat?[...succeeded,eq('/response/result/reused',true),unchanged('/after/orders','/before/orders'),count('/after/orders',1),count('/after/outbounds',1)]:[eq('/response/status','denied'),eq('/response/errorCode','ALREADY_CONVERTED'),unchanged()]),
  step('chain.technical-replay','sales.confirm',{quoteId:'quote.1'},'A',[...succeeded,eq('/response/replayed',true),unchanged()],{requestId:'request.chain.confirm',expectedRevision:0}),
  step('chain.receive-first','inventory.receive',receipt('receipt.first',1500),'warehouse',[...succeeded,eq('/after/stock/["P1",null]/onHandTicks',1500)]),
  step('chain.reserve-first','inventory.reserve',{outboundId:'outbound.1'},'warehouse',[...succeeded,eq('/after/outbounds/outbound.1/status','partial'),eq('/after/outbounds/outbound.1/lines/0/reservedTicks',1500)]),
  step('chain.partial-delivery','inventory.deliver',delivery('outbound.1',1000),'warehouse',[...succeeded,eq('/after/orders/order.1/deliveredTicks/P1',1000),eq('/after/orders/order.1/deliveryStatus','partial'),eq('/after/orders/order.1/invoiceStatus','to_invoice'),eq('/after/outbounds/outbound.2/lines/0/quantityTicks',1000),eq('/after/outbounds/outbound.2/lines/0/reservedTicks',500),eq('/after/stock/["P1",null]/onHandTicks',500)]),
  step('chain.first-invoice','invoice.create',{orderId:'order.1',lines:[{productId:'P1',quantityTicks:1000}]},'finance',[...succeeded,eq('/after/invoices/invoice.1/totals/totalMinor',1130),eq('/after/invoices/invoice.1/basis',policy.invoiceBasis)]),
  step('chain.first-post','invoice.post',{invoiceId:'invoice.1'},'finance',[...succeeded,eq('/after/invoices/invoice.1/status','posted')]),
  step('chain.receive-second','inventory.receive',receipt('receipt.second',500),'warehouse',[...succeeded,eq('/after/stock/["P1",null]/onHandTicks',1000)]),
  step('chain.reserve-backorder','inventory.reserve',{outboundId:'outbound.2'},'warehouse',[...succeeded,eq('/after/outbounds/outbound.2/status','ready')]),
  step('chain.final-delivery','inventory.deliver',delivery('outbound.2',1000,'cancel'),'warehouse',[...succeeded,eq('/after/orders/order.1/deliveredTicks/P1',2000),eq('/after/orders/order.1/deliveryStatus','full'),eq('/after/orders/order.1/invoiceStatus','partial'),eq('/after/stock/["P1",null]/onHandTicks',0)]),
  step('chain.final-invoice','invoice.create',{orderId:'order.1'},'finance',[...succeeded,eq('/after/invoices/invoice.2/lines/0/quantityTicks',1000),eq('/after/invoices/invoice.2/totals/totalMinor',1130),eq('/after/orders/order.1/invoiceStatus','invoiced')]),
  step('chain.final-post','invoice.post',{invoiceId:'invoice.2'},'finance',[...succeeded,eq('/after/invoices/invoice.1/status','posted'),eq('/after/invoices/invoice.2/status','posted')]),
  step('standalone.create','inventory.outbound.create',{customerId:'C1',lines:[{productId:'P1',quantityTicks:1000,uom:'件',quantityScale:1000,lotId:null}]},'warehouse',[...succeeded,eq('/after/outbounds/outbound.3/orderId',null)]),
  step('standalone.reserve','inventory.reserve',{outboundId:'outbound.3'},'warehouse',[...succeeded,eq('/after/outbounds/outbound.3/status','waiting')]),
  step('standalone.shortage-warning','inventory.deliver',delivery('outbound.3',1000,'cancel'),'warehouse',[eq('/response/status','denied'),eq('/response/errorCode','OVER_PHYSICAL_CONFIRMATION_REQUIRED'),eq('/response/details/warning/availableTicks',0),eq('/response/details/warning/requestedTicks',1000),unchanged()]),
  step('standalone.shortage-confirm','inventory.deliver',delivery('outbound.3',1000,'cancel',true),'warehouse',[...succeeded,eq('/after/stock/["P1",null]/onHandTicks',-1000),eq('/after/outbounds/outbound.3/status','done'),eq('/after/orders/order.1/deliveredTicks/P1',2000)]),
  step('standalone.done-cancel','inventory.cancel',{outboundId:'outbound.3',reason:'fixture cancellation'},'warehouse',[eq('/response/status','denied'),eq('/response/errorCode','OUTBOUND_DONE'),unchanged()]),
  step('chain.manager-cancel','quote.cancel',{quoteId:'quote.1'},'manager',[eq('/response/status','denied'),eq('/response/errorCode','ORDER_ACTIVITY_EXISTS'),unchanged()]),
 ];
}

function variantCatalog(){
 const step=(caseId,commandId,input,actor='A',assertions=succeeded)=>({caseId,commandId,input,actor,assertions});
 return[
  step('variant.customer','customer.upsert',customer,'manager'),step('variant.product','product.upsert',product,'manager'),
  step('variant.quote','quote.create',{customerId:'C1',lines:[{productId:'P1',quantityTicks:2000}],validUntil:'2026-12-31'}),step('variant.send','quote.send',{quoteId:'quote.1'}),
  step('variant.sales-accept-refused','quote.accept',{quoteId:'quote.1',quoteRevision:1,evidenceRef:'fixture:wrong-path'},'A',[eq('/response/status','denied'),unchanged()]),
  step('variant.portal-accept','quote.accept',{quoteId:'quote.1',quoteRevision:1,evidenceRef:'fixture:portal/accepted'},'customer',[...succeeded,eq('/after/acceptances/acceptance.quote.1.1/path','customer-portal')]),
  step('variant.confirm','sales.confirm',{quoteId:'quote.1'}),
  step('variant.repeat-return','sales.confirm',{quoteId:'quote.1'},'A',[...succeeded,eq('/response/result/reused',true),count('/after/orders',1),count('/after/outbounds',1),unchanged('/after/orders','/before/orders')]),
  step('variant.order-invoice','invoice.create',{orderId:'order.1'},'finance',[...succeeded,eq('/after/invoices/invoice.1/basis','order'),eq('/after/invoices/invoice.1/lines/0/quantityTicks',2000),eq('/after/invoices/invoice.1/totals/totalMinor',2260),eq('/after/orders/order.1/deliveredTicks/P1',0)]),
 ];
}

/** Actual transaction evidence with expectations fixed before any command is run. */
export async function runCommerceExperiment({outputDir,fixtureOptions={}}={}){
 const fixture=createCommerceFixture(fixtureOptions),variant=createCommerceFixture({policy:{acceptancePath:'customer-portal',repeatPolicy:'return-existing',invoiceBasis:'order',allowOverDemand:true}});
 const directory=outputDir===undefined?fs.mkdtempSync(path.join(os.tmpdir(),'aisep-commerce-experiment-')):path.resolve(outputDir);
 if(outputDir!==undefined){fs.mkdirSync(path.dirname(directory),{recursive:true});fs.mkdirSync(directory);}
 const runId='commerce.'+randomUUID(),reportPath=path.join(directory,'report.json'),report={schema:'aisep-commerce-experiment/1',id:runId,recordedAt:new Date().toISOString(),mode:'fixture_only',formalPolicyAdopted:false,policy:structuredClone(fixture.policy),policyHash:fixture.policyHash,implementationHash:commerceImplementationHash(),oracle:{id:'oracle.commerce.chain/1',implementationHash:hashBytes(fs.readFileSync(new URL('./commerce-runner.mjs',import.meta.url))),independentExpectedMoney:{orderTotalMinor:2260,firstInvoiceMinor:1130,lastInvoiceMinor:1130}},variants:[{id:'portal-order-repeat',policy:structuredClone(variant.policy),policyHash:variant.policyHash}],cases:[],summary:{total:0,passed:0,failed:0,notRun:0},execution:'not_run',outcome:null,reportPath,limitations:['Selected local commerce behaviors; no full inventory SRS or live Odoo equivalence claim.','All policy adoption is fixture-only; no email, payment or external ERP execution.','Fixed static scenario catalog is not generated from command results.']};
 for(const [scenarioId,current,catalog] of [['sales-stock-invoice',fixture,chainCatalog(fixture.policy)],['portal-order-repeat',variant,variantCatalog()]]){
  const runtime=createCommerceRuntime(current,{directory:path.join(directory,'state',scenarioId),clock:()=>NOW});
  write(path.join(directory,'fixtures',scenarioId+'.json'),{candidate:current.candidate,scope:current.scope,baseline:current.baseline,decisions:[...current.decisionStore.values()],contracts:current.contracts,policy:current.policy,policyHash:current.policyHash,actors:current.actors});
  let blocked=false;
  for(const spec of catalog){
   const before=runtime.snapshot(),request={commandId:spec.commandId,requestId:spec.requestId??'request.'+spec.caseId,expectedRevision:spec.expectedRevision??before.revision,input:structuredClone(spec.input)},trustedActor=structuredClone(current.actors[spec.actor]);
   let response=null;if(!blocked){try{response=await runtime.execute(request,trustedActor);}catch(error){response={status:'failed',errorCode:'UNCAUGHT_EXECUTION_ERROR',message:error.message};}}
   const rawObservation={before,request,trustedActor,response,after:runtime.snapshot()},rawPath='raw/'+spec.caseId+'.json';write(path.join(directory,rawPath),rawObservation);
   const observed=JSON.parse(fs.readFileSync(path.join(directory,rawPath),'utf8')),assertionResults=blocked?[]:assertionsPass(observed,spec.assertions),outcome=blocked?null:assertionResults.every(check=>check.passed)?'passed':'failed';
   const item={caseId:spec.caseId,scenarioId,execution:blocked?'not_run':'completed',outcome,assertions:structuredClone(spec.assertions),assertionResults,rawRef:{path:rawPath,contentHash:hash({content:observed})},rawObservation:observed,diagnostics:blocked?[{code:'DEPENDENCY_BLOCKED',message:'An earlier required transaction did not satisfy its fixed oracle.'}]:[]};
   write(path.join(directory,'cases',spec.caseId+'.json'),item);report.cases.push(item);report.summary.total++;report.summary[blocked?'notRun':outcome==='passed'?'passed':'failed']++;if(outcome==='failed')blocked=true;
  }
 }
 report.execution=report.summary.failed||report.summary.notRun?'failed':'completed';report.outcome=report.execution==='completed'?'passed':'failed';report.reportHash=hash({content:report});write(reportPath,report);return report;
}

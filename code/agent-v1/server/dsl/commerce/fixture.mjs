import fs from 'node:fs';
import {hash,hashBytes,objectSemanticHash,pin} from '../hash.mjs';
import {deriveContracts} from '../contracts.mjs';
import {exact,fail} from './math.mjs';
import {SALES_COMMANDS} from './sales.mjs';
import {INVENTORY_COMMANDS} from './inventory.mjs';

export const COMMERCE_COMMANDS=[...SALES_COMMANDS,...INVENTORY_COMMANDS];
export const DEFAULT_COMMERCE_POLICY=Object.freeze({schema:'aisep-commerce-profile/1',mode:'fixture_only',acceptancePath:'sales-recorded',repeatPolicy:'reject-repeat',invoiceBasis:'delivered',currencyScale:100,quantityScale:1000,rounding:'half-up',overDeliveryRole:'warehouse',allowOverDemand:false,uniqueProductLines:true,serialUnitsPerProduct:1});
export function validateCommercePolicy(policy){
 exact(policy,Object.keys(DEFAULT_COMMERCE_POLICY));
 for(const k of ['schema','mode','currencyScale','quantityScale','rounding','overDeliveryRole','uniqueProductLines','serialUnitsPerProduct'])if(policy[k]!==DEFAULT_COMMERCE_POLICY[k])fail('POLICY_UNSUPPORTED',k);
 if(!['sales-recorded','customer-portal'].includes(policy.acceptancePath)||!['reject-repeat','return-existing'].includes(policy.repeatPolicy)||!['order','delivered'].includes(policy.invoiceBasis)||typeof policy.allowOverDemand!=='boolean')fail('POLICY_UNSUPPORTED');
 return policy;
}
export function commerceImplementationHash(){return hash(Object.fromEntries(['fixture.mjs','runtime.mjs','sales.mjs','inventory.mjs','math.mjs','store.mjs'].map(name=>[name,hashBytes(fs.readFileSync(new URL(name,import.meta.url)))])));}
const role=id=>({op:'hasRole',roleId:id});
const any=(...ids)=>({op:'any',args:ids.map(role)});
export function createCommerceFixture({policy:overrides={}}={}){
 const policy=validateCommercePolicy({...DEFAULT_COMMERCE_POLICY,...overrides}),policyHash=hash(policy),policyCapability='commerce.policy.'+policyHash;
 const sources=[['sales','sales-v2.md','odoo-case/requirement-input-sales-v2.md'],['inventory','inventory-v1.md','odoo-case/srs-odoo-inventory-core.md']].map(([id,file,artifactRef])=>{const bytes=fs.readFileSync(new URL('sources/'+file,import.meta.url));return{id:'source.commerce.'+id,kind:'user_stated',artifactRef,contentHash:hashBytes(bytes),span:{startByte:0,endByte:bytes.length},annotations:{preservedArtifact:'server/dsl/commerce/sources/'+file,adoption:'fixture_only'}};});
 const policyText=JSON.stringify(policy);sources.push({id:'source.commerce.fixture-policy',kind:'model_inferred',artifactRef:'fixture:commerce/profile/'+policyHash,contentHash:hashBytes(policyText),span:{startByte:0,endByte:Buffer.byteLength(policyText)},annotations:{policy}});
 const sourceIds=sources.map(x=>x.id),symbols=['sales','manager','customer','warehouse','finance'].map(id=>({id,kind:'role',annotations:{}}));
 symbols.push({id:'Actor',kind:'entity',annotations:{}},{id:'Record',kind:'entity',annotations:{}},{id:'Input',kind:'entity',annotations:{}});
 symbols.push(...[['actor.id','Actor','actor'],['record.ownerId','Record','record'],['input.payloadHash','Input','input']].map(([id,entityId,origin])=>({id,kind:'field',entityId,origin,valueType:{kind:'text'},nullable:false,nonEmpty:true,annotations:{}})));
 const rules=[],nodes=[],interfaces=[],protocols=new Map();const effects=['commerce.transaction',policyCapability];
 for(const commandId of COMMERCE_COMMANDS){
  const roles=commandId.startsWith('inventory.')?role('warehouse'):commandId.startsWith('invoice.')?role('finance'):['customer.upsert','product.upsert'].includes(commandId)?role('manager'):commandId==='quote.cancel'?any('sales','manager'):['quote.accept','quote.revoke'].includes(commandId)&&policy.acceptancePath==='customer-portal'?role('customer'):role('sales');
  const owned=['quote.edit','quote.send','sales.confirm'].includes(commandId)||['quote.accept','quote.revoke'].includes(commandId)&&policy.acceptancePath==='sales-recorded';
  const condition=owned?{op:'all',args:[roles,{op:'compare',operator:'eq',left:{op:'field',id:'actor.id'},right:{op:'field',id:'record.ownerId'}}]}:roles;
  const ruleId='guard.commerce.'+commandId;rules.push({id:ruleId,revision:1,commandId,condition,denyReasonCode:'COMMAND_NOT_AUTHORIZED',sourceRefs:sourceIds,annotations:{}});
  symbols.push({id:commandId,kind:'command',inputFields:['input.payloadHash'],readFields:owned?['actor.id','record.ownerId']:[],ruleIds:[ruleId],requiredCapabilities:[...effects],...(commandId==='sales.confirm'?{repeatPolicy:policy.repeatPolicy}:{}),annotations:{}});
  const nodeId='REQ.commerce.'+commandId;nodes.push({id:nodeId,revision:1,statement:'Local fixture '+commandId+' under the exact registered protocol and profile '+policyHash,sourceRefs:sourceIds,childIds:[],dependencyIds:[],ruleIds:[ruleId],scenarioIds:[],qualityRequirementIds:[],annotations:{}});
  interfaces.push({id:'interface.commerce.'+commandId,nodeIds:[nodeId],ruleIds:[ruleId],commandId,inputFields:['input.payloadHash'],outputTypeId:'output.commerce',errorCodes:['INPUT_INVALID','COMMAND_NOT_AUTHORIZED','REVISION_CONFLICT','CONTRACT_STALE'],effectCapabilityIds:[...effects],designSourceRefs:sourceIds});
  protocols.set(commandId,{id:'protocol.commerce.'+commandId,version:'1',commandIds:[commandId],inputSchemaRef:'commerce-input/'+commandId+'/1',outputSchemaRef:'commerce-command-result/1',effectProtocolRef:'commerce-transaction/1',effectCapabilityIds:[...effects],postconditionIds:['atomic-state-audit-ledger','safe-quantity-money','locked-order-snapshot','exclusive-reservations'],implementationHash:hash({implementation:commerceImplementationHash(),policyHash})});
 }
 const domain={schema:'aisep-domain-ir/1',semanticVersion:'aisep-finite-strict/1',id:'domain.commerce.fixture',revision:1,sources,decisions:[],symbols,nodes,rules,qualityRequirements:[],uncompiled:[],preservationRef:null,annotations:{title:'本地销售与库存',mode:'fixture_only'}};
 const scope={id:'scope.commerce.fixture',revision:1,mode:'fixture',rootNodeIds:nodes.map(x=>x.id),commandIds:[...COMMERCE_COMMANDS],exclusions:[],claims:[]};
 const objects=[...symbols,...nodes,...rules],decision={id:'decision.commerce.fixture',revision:1,statement:'Technical fixture adopts only pinned source-derived candidates and explicit local profile '+policyHash,scopeId:scope.id,targets:objects.map(x=>({objectId:x.id,semanticHash:objectSemanticHash(x)})),sourceRefs:sourceIds,authority:'fixture_policy',status:'recorded',annotations:{formalPolicyAdopted:false}};
 domain.decisions=[structuredClone(decision)];const decisionStore=new Map([[decision.id,decision]]);
 const baseline={schema:'aisep-adoption-baseline/1',id:'baseline.commerce.fixture',revision:1,mode:'fixture',scopeId:scope.id,domainRef:{documentId:domain.id},entries:objects.map(x=>({objectId:x.id,semanticHash:objectSemanticHash(x),state:'fixture_only',decisionRefs:[decision.id]})),decisionRefs:[decision.id],annotations:{formalPolicyAdopted:false}};
 const acceptance={schema:'aisep-acceptance-ir/1',id:'acceptance.commerce.fixture',revision:1,domainRef:{documentId:domain.id},scenarios:[],specs:[],annotations:{behavioralEvidence:'Separate independently authored commerce scenarios; no coverage claim from empty acceptance.'}};
 const implementationHash=commerceImplementationHash();const versions={compilerVersion:'dsl-compiler/1',handler:{id:'commerce.transaction.handler',version:'1',implementationHash},runtime:{id:'commerce.local.runtime',version:'1'}};
 const bindings={schema:'aisep-design-binding/1',id:'bindings.commerce.fixture',revision:1,domainRef:{documentId:domain.id},interfaces,outputTypes:[{id:'output.commerce',schemaRef:'commerce-command-result/1'}],implementations:[{id:'implementation.commerce',interfaceIds:interfaces.map(x=>x.id),artifactRef:'server/dsl/commerce/runtime.mjs',implementationHash}],observers:[],annotations:{}};
 const bundle={schema:'aisep-compilation-bundle/1',id:'bundle.commerce.fixture',documents:[['domain',domain],['acceptance',acceptance],['bindings',bindings]].map(([kind,doc])=>({...pin(doc),kind})),scopeRef:pin(scope),baselineRef:pin(baseline),templateLockRef:null};
 const capabilities=new Map(effects.map(id=>[id,{version:'1'}]));const candidate={domain,acceptance,bindings,bundle};
 const derived=deriveContracts(domain,bindings,{scope,baseline,decisionStore,capabilities,versions,bundle,protocols});if(derived.diagnostics.length)throw new Error(JSON.stringify(derived.diagnostics));
 const registry={bundles:new Map([[hash(bundle),structuredClone(candidate)]]),handlers:new Map([[versions.handler.id,{version:'1',implementationHash}]]),runtime:versions.runtime,capabilities,protocols};
 const seed={revision:0,customers:{},products:{},quotes:{},orders:{},outbounds:{},stock:{},invoices:{},acceptances:{},receipts:{},sequence:{quote:0,order:0,outbound:0,invoice:0},audit:[],ledger:{}};
 const actors={A:{id:'A',roles:['sales']},B:{id:'B',roles:['sales']},manager:{id:'manager',roles:['manager']},warehouse:{id:'warehouse',roles:['warehouse']},finance:{id:'finance',roles:['finance']},customer:{id:'customer',roles:['customer'],customerId:'C1'}};
 return {candidate,policy,policyHash,scope,baseline,decisionStore,versions,registry,contracts:derived.commandContracts,seed,actors};
}

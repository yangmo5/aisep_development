import {hash,hashBytes,objectSemanticHash,pin} from './hash.mjs';
import {deriveContracts} from './contracts.mjs';

export const CAPABILITIES=Object.freeze(['createOrder','linkQuoteOrder','incrementSequence','appendBusinessEvent','registerRequest']);
const literal=(valueType,value)=>({op:'literal',valueType,value});
const field=id=>({op:'field',id});
const compare=(left,right)=>({op:'compare',operator:'eq',left,right});
const a=(id,actualPath,expected,comparator='deepEqual',statePaths=[])=>({id,actualPath,comparator,expected,statePaths});

/** Synthetic policies exercise mechanisms only. They are never user_event decisions. */
export function createQuotationFixture({policy='accepted-only',repeatPolicy='reject-repeat',acceptance='accepted',handlerHash='fixture-handler',uiHash='fixture-ui',observerHashes={}}={}){
 if(!['accepted-only','accepted-or-pending'].includes(policy)||!['reject-repeat','return-existing'].includes(repeatPolicy))throw new Error('Unknown fixture policy');
 const enumType={kind:'enum',enumId:'Acceptance'};
 const revision=policy==='accepted-only'?1:2;
 const policyText=`Synthetic fixture only. ${policy}; ${repeatPolicy}. Sales role and ownership required. No customer acceptance write, order confirmation or inventory claim.`;
 const source={id:'source.fixture-policy',kind:'model_inferred',artifactRef:`fixture:quotation/${policy}/${repeatPolicy}`,contentHash:hashBytes(policyText),span:{startByte:0,endByte:Buffer.byteLength(policyText)},annotations:{origin:'synthetic fixture oracle',policyText}};
 const fieldSymbol=(id,entityId,valueType,origin='record',nullable=false)=>({id,kind:'field',entityId,valueType,nullable,nonEmpty:false,origin,annotations:{}});
 const rules=[
  {id:'guard.sales',revision,commandId:'quote.convert',condition:{op:'hasRole',roleId:'sales'},denyReasonCode:'SALES_ROLE_REQUIRED',sourceRefs:[source.id],annotations:{}},
  {id:'guard.owner',revision,commandId:'quote.convert',condition:compare(field('quote.ownerId'),field('actor.id')),denyReasonCode:'QUOTE_NOT_ACCESSIBLE',sourceRefs:[source.id],annotations:{}},
  {id:'guard.acceptance',revision,commandId:'quote.convert',condition:policy==='accepted-only'?compare(field('quote.acceptance'),literal(enumType,'accepted')):{op:'in',arg:field('quote.acceptance'),options:[literal(enumType,'accepted'),literal(enumType,'pending')]},denyReasonCode:'CUSTOMER_ACCEPTANCE_REQUIRED',sourceRefs:[source.id],annotations:{}}
 ];
 const symbols=[
  ...['sales','manager','customer'].map(id=>({id,kind:'role',annotations:{}})),
  ...['Actor','Quote','Order'].map(id=>({id,kind:'entity',annotations:{}})),
  {id:'Acceptance',kind:'enum',members:['accepted','pending','withdrawn'],annotations:{}},
  fieldSymbol('actor.id','Actor',{kind:'entityRef',entityId:'Actor'},'actor'),
  fieldSymbol('quote.ownerId','Quote',{kind:'entityRef',entityId:'Actor'}),
  fieldSymbol('quote.acceptance','Quote',enumType),
  fieldSymbol('quote.orderId','Quote',{kind:'entityRef',entityId:'Order'},'record',true),
  fieldSymbol('input.quoteId','Quote',{kind:'entityRef',entityId:'Quote'},'input'),
  fieldSymbol('input.requestId','Quote',{kind:'text'},'input'),
  fieldSymbol('input.expectedRevision','Quote',{kind:'integer',unit:'revision'},'input'),
  {id:'quote.convert',kind:'command',inputFields:['input.quoteId','input.requestId','input.expectedRevision'],readFields:['quote.ownerId','quote.acceptance','quote.orderId','actor.id'],ruleIds:rules.map(x=>x.id),requiredCapabilities:[...CAPABILITIES],repeatPolicy,annotations:{}}
 ];
 const nodes=[{id:'REQ.quote.convert',revision,statement:'Given trusted acceptance facts, convert an eligible owned quotation to one created order in an isolated fixture.',sourceRefs:[source.id],childIds:[],dependencyIds:[],ruleIds:rules.map(x=>x.id),scenarioIds:['scenario.accepted','scenario.pending'],qualityRequirementIds:['quality.atomic','quality.repeat'],annotations:{}}];
 const qualityRequirements=[{id:'quality.atomic',statement:'Every denied, blocked or failed conversion in the fixed runtime validation catalog leaves the complete business state unchanged.',sourceRefs:[source.id],assertionRef:'assert.quality.atomic',annotations:{}},{id:'quality.repeat',statement:`Fixture repeat-conversion behavior: ${repeatPolicy}. The fixed runtime catalog verifies both adopted repeat variants and technical replay without another business effect.`,sourceRefs:[source.id],assertionRef:'assert.quality.repeat',annotations:{}}];
 const domain={schema:'aisep-domain-ir/1',semanticVersion:'aisep-finite-strict/1',id:'domain.quotation.fixture',revision,sources:[source],decisions:[],symbols,nodes,rules,qualityRequirements,uncompiled:[],preservationRef:null,annotations:{title:'报价转订单隔离演示',policy,repeatPolicy,scope:'fixture_only'}};
 const adopted=[...symbols,...nodes,...rules,...qualityRequirements];
 const decision={id:'decision.fixture.quotation',revision,statement:policyText,scopeId:'scope.quotation.fixture',targets:adopted.map(x=>({objectId:x.id,semanticHash:objectSemanticHash(x)})),sourceRefs:[source.id],authority:'fixture_policy',status:'recorded',annotations:{synthetic:true}};
 domain.decisions=[structuredClone(decision)];
 const decisionStore=new Map([[decision.id,structuredClone(decision)]]);
 const baseline={schema:'aisep-adoption-baseline/1',id:'baseline.quotation.fixture',revision,mode:'fixture',scopeId:'scope.quotation.fixture',domainRef:{documentId:domain.id},entries:adopted.map(x=>({objectId:x.id,semanticHash:objectSemanticHash(x),state:'fixture_only',decisionRefs:[decision.id]})),decisionRefs:[decision.id],annotations:{formalPolicyAdopted:false}};
 const specs=[];const scenarios=[];
 for(const [suffix,quoteId,expectedStatus] of [['accepted','QA','succeeded'],['pending','QP',policy==='accepted-only'?'denied':'succeeded']]){
  const scenarioId=`scenario.${suffix}`,stepId=`step.${suffix}`;
  const assertions=[a(`assert.${suffix}.status`,'/response/status',expectedStatus,'eq')];
  if(expectedStatus==='denied')assertions.push(a(`assert.${suffix}.state`,'/after',null,'unchanged',['/revision','/quotes','/orders','/quoteOrderLinks','/sequence','/businessEvents','/requestLedger']));
  if(expectedStatus==='succeeded')assertions.push(a(`assert.${suffix}.owner`,'/createdOrder/ownerId','A','eq'),a(`assert.${suffix}.status-created`,'/createdOrder/status','created','eq'),a(`assert.${suffix}.orders`,'/orderCount',1,'eq'),a(`assert.${suffix}.event-count`,'/eventCount',1,'eq'));
  const ids=[];
  for(const layer of ['semantic','command','ui']){
   const id=`spec.${suffix}.${layer}`;ids.push(id);
   const uiAssertions=[a(`assert.${suffix}.ui`,'/ui/status',expectedStatus,'eq')];
   if(expectedStatus==='succeeded')uiAssertions.push(a(`assert.${suffix}.ui.order`,'/ui/orderMatchesCommitted',true,'eq'),a(`assert.${suffix}.ui.revision`,'/ui/revisionMatchesCommitted',true,'eq'));
   else uiAssertions.push(a(`assert.${suffix}.ui.reason`,'/ui/reasonCodes',['CUSTOMER_ACCEPTANCE_REQUIRED']),a(`assert.${suffix}.ui.no-order`,'/ui/orderId','','eq'),a(`assert.${suffix}.ui.unchanged`,'/after',null,'unchanged',['/revision','/quotes','/orders','/quoteOrderLinks','/sequence','/businessEvents','/requestLedger']));
   const expected=layer==='semantic'?[a(`assert.${suffix}.semantic`,'/decision/status',expectedStatus==='succeeded'?'allowed':'denied','eq')]:layer==='ui'?uiAssertions:assertions;
   specs.push({id,scenarioId,stepId,layer,automation:'automatic',oracle:{sourceRefs:[source.id],decisionRefs:[decision.id],expectedHash:hash(expected)},observerRef:{id:`observer.${layer}`,version:'1',implementationHash:observerHashes[layer]??`fixture-${layer}-observer`},assertions:expected,coverageRefs:['REQ.quote.convert',...rules.map(x=>x.id)]});
  }
  scenarios.push({id:scenarioId,nodeIds:['REQ.quote.convert'],ruleIds:rules.map(x=>x.id),prerequisiteIds:[],fixtureRef:`quotation:${suffix}`,steps:[{id:stepId,dependsOn:[],action:{commandId:'quote.convert',input:{quoteId,requestId:`request.${suffix}`,expectedRevision:0}},expectationIds:ids}],sourceRefs:[source.id]});
 }
 for(const quality of ['atomic','repeat']){
  const assertions=[a(`assert.quality.${quality}`,`/quality/${quality}/passed`,true,'eq')];
  const id=`spec.quality.${quality}`;
  specs.push({id,scenarioId:'scenario.accepted',stepId:'step.accepted',layer:'command',automation:'automatic',oracle:{sourceRefs:[source.id],decisionRefs:[decision.id],expectedHash:hash(assertions)},observerRef:{id:'observer.quality',version:'1',implementationHash:observerHashes.quality??'fixture-quality-observer'},assertions,coverageRefs:[`quality.${quality}`]});
  scenarios[0].steps[0].expectationIds.push(id);
 }
 const acceptanceDoc={schema:'aisep-acceptance-ir/1',id:'acceptance.quotation.fixture',revision,domainRef:{documentId:domain.id},scenarios,specs,annotations:{oracle:'Fixed fixture policy, authored before handler execution'}};
 decision.targets.push(...specs.map(spec=>({objectId:spec.id,semanticHash:objectSemanticHash(spec)})));
 domain.decisions=[structuredClone(decision)];decisionStore.set(decision.id,structuredClone(decision));
 const versions={compilerVersion:'dsl-compiler/1',handler:{id:'quotation.convert.handler',version:'1',implementationHash:handlerHash},runtime:{id:'quotation.fixture.runtime',version:'1'}};
 const bindings={schema:'aisep-design-binding/1',id:'binding.quotation.fixture',revision:1,domainRef:{documentId:domain.id},interfaces:[{id:'interface.quote.convert',nodeIds:['REQ.quote.convert'],ruleIds:rules.map(x=>x.id),commandId:'quote.convert',inputFields:['input.quoteId','input.requestId','input.expectedRevision'],outputTypeId:'output.quotation',errorCodes:['QUOTE_NOT_ACCESSIBLE','SALES_ROLE_REQUIRED','CUSTOMER_ACCEPTANCE_REQUIRED','ALREADY_CONVERTED','REVISION_CONFLICT'],effectCapabilityIds:[...CAPABILITIES],designSourceRefs:[source.id]}],outputTypes:[{id:'output.quotation',schemaRef:'quotation-command-result/1'}],implementations:[{id:'implementation.quotation',interfaceIds:['interface.quote.convert'],artifactRef:'agent-v1/server/dsl/runtime/quotation-handler.mjs',implementationHash:handlerHash}],observers:['semantic','command','ui'].map(layer=>({id:`observer.${layer}`,version:'1',implementationHash:observerHashes[layer]??`fixture-${layer}-observer`,outputSchemaRef:`${layer}-observation/1`})),annotations:{uiHash}};
 bindings.observers.push({id:'observer.quality',version:'1',implementationHash:observerHashes.quality??'fixture-quality-observer',outputSchemaRef:'command-observation/1'});
 const scope={id:'scope.quotation.fixture',revision,mode:'fixture',rootNodeIds:['REQ.quote.convert'],commandIds:['quote.convert'],exclusions:[{objectId:'inventory.transactions',reason:'This quotation slice creates an isolated order without inventory effects',decisionRefs:[]}],claims:[{id:'claim.quote.fixture',statement:'Trusted fixture conversion with atomic denial and no production business-policy adoption',acceptanceSpecIds:specs.map(x=>x.id)}]};
 const bundle={schema:'aisep-compilation-bundle/1',id:'bundle.quotation.fixture',documents:[{...pin(domain),kind:'domain'},{...pin(acceptanceDoc),kind:'acceptance'},{...pin(bindings),kind:'bindings'}],scopeRef:pin(scope),baselineRef:pin(baseline),templateLockRef:null};
 const capabilities=new Map(CAPABILITIES.map(id=>[id,{version:'1'}]));
 const candidate={domain,acceptance:acceptanceDoc,bindings,bundle};
 const derived=deriveContracts(domain,bindings,{scope,baseline,decisionStore,capabilities,versions,bundle});
 if(derived.diagnostics.length)throw new Error(JSON.stringify(derived.diagnostics));
 const registry={bundles:new Map([[hash(bundle),structuredClone(candidate)]]),handlers:new Map([[versions.handler.id,{version:versions.handler.version,implementationHash:handlerHash}]]),runtime:{...versions.runtime},capabilities};
 const quote=(id,ownerId,acceptance)=>({id,ownerId,acceptance,orderId:null,version:0});
 const seed={revision:0,quotes:{QA:quote('QA','A',acceptance),QP:quote('QP','A','pending'),QB:quote('QB','B','accepted')},orders:{},quoteOrderLinks:{},sequence:0,businessEvents:[],requestLedger:{}};
 const actors={A:{id:'A',roles:['sales']},B:{id:'B',roles:['sales']},manager:{id:'manager',roles:['manager']},customer:{id:'customer',roles:['customer']}};
 return {candidate,scope,baseline,decisionStore,registry,contracts:derived.commandContracts,seed,actors,actorPolicy:{id:'fixture-actors/1',repeatPolicy,actors},repeatPolicy,policy,versions,policyText};
}

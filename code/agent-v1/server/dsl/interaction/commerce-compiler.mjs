// A finite sales/inventory binding over the registered commerce engine. User
// sources are projected and pinned; business facts remain runtime observations.
import {hash} from '../hash.mjs';
import {ProjectError} from '../project/revision-store.mjs';
import {freezeRequirementIR} from '../../engine2/requirement-ir.mjs';
import {projectInventoryRequirementIR,inventoryProjectionTrust} from '../projection/inventory.mjs';
import {readProjectionProfileConfig} from '../project/bridge.mjs';
import {deriveContracts} from '../contracts.mjs';
import {compileAcceptance} from '../acceptance.mjs';
import {consumeCandidateTemplates} from '../template-projection.mjs';
import {createCommerceFixture} from '../commerce/fixture.mjs';
import {createCommerceRuntime} from '../commerce/runtime.mjs';
import {applySales} from '../commerce/sales.mjs';
import {applyInventory} from '../commerce/inventory.mjs';
import {nodeSemanticHash,nodePresentationHash} from './model.mjs';

const PROFILE='sales-recorded-reserve-release-v1';
const FROZEN_AT='2026-11-14T00:00:00.000Z';
const fail=(code,message,details={})=>{throw new ProjectError(code,message,details);};

/** Immutable technical source snapshot, separate from the user's main IR. */
function requirementSnapshot(state,nodeId){
 const node=state.nodes?.find(item=>item.id===nodeId);
 if(!node)fail('INTERACTION_NODE_UNKNOWN','需求节点不存在');
 if(node.binding?.kind!=='sales-inventory'||node.binding.profile!==PROFILE)fail('INTERACTION_BINDING_UNSUPPORTED','该节点没有受支持的销售与库存绑定');
 const refs=new Set([...node.sourceRefs,...node.rules.flatMap(rule=>rule.sourceRefs??[]),...node.questions.flatMap(question=>[...(question.sourceRefs??[]),question.answer?.sourceId].filter(Boolean)),...node.examples.flatMap(example=>example.sourceRefs??[])]);
 for(const ref of refs){const source=state.sources.find(item=>item.id===ref);if(source?.interpretsSourceId)refs.add(source.interpretsSourceId);}
 for(const proposal of state.proposals??[])if(proposal.nodeId===nodeId&&proposal.status==='applied'&&proposal.route==='business')refs.add(proposal.sourceId);
 const sources=state.sources.filter(source=>refs.has(source.id));
 if(!sources.length||sources.length!==refs.size)fail('INTERACTION_SOURCE_UNRESOLVED','节点来源无法完整解析');
 const sourceRefs=sources.map((_,index)=>`1.${index+1}`);
 const policyText=`销售与库存探索政策 ${PROFILE}：销售录入精确报价的客户接受事实，撤回后不可确认；确认创建锁定订单及关联出库；仓库按可用量部分占用，取消出库释放占用；主管随后取消无活动订单。解释${node.binding.confirmed?'已确认（仍未正式采用）':'为探索假设'}。`;
 const ir=freezeRequirementIR({schema:'aisep-requirement-ir/1',version:'interaction/1',status:'draft',
  sourceRounds:[{round:1,points:sources.map(source=>source.text)}],
  requirements:[{id:node.id,title:node.title,statement:node.statement??'',sourceRefs,primaryRef:sourceRefs[0],rules:[...node.rules.map(rule=>rule.text),policyText],acceptance:node.acceptance??'重置合成报价→录入接受→确认→占用、释放及取消并核对库存守恒',derived:false,status:'active'}],
  assumptions:node.assumptions.map(item=>({text:item.text,basis:'interaction DSL exploration',pending:!item.confirmed})),
  outOfScope:['正式业务政策采用','未绑定自然语言规则的自动执行'],qualityBaseline:[],dataFacts:[],
  adoptionBoundary:{mode:'fixture_only',formalPolicyAdopted:false,origin:'interaction technical snapshot',bindingKind:'sales-inventory',profile:PROFILE,semanticHash:nodeSemanticHash(node),sourceKinds:sources.map(source=>({id:source.id,kind:source.kind}))}
 });
 ir.frozenAt=FROZEN_AT;
 return {node,ir,sources,raw:JSON.stringify(ir,null,2)+'\n'};
}

function syntheticSeed(fixture){
 const seed=structuredClone(fixture.seed),{actors,policy}=fixture;
 const sales=(commandId,input,actor=actors.A)=>applySales(commandId,{state:seed,input,actor,policy,now:FROZEN_AT});
 sales('customer.upsert',{id:'C1',name:'合成客户 C1',kind:'company',contact:'synthetic local customer',invoiceAddress:'合成地址',paymentTerms:'net30'},actors.manager);
 sales('product.upsert',{id:'P1',name:'合成产品 P1',uom:'件',quantityScale:1000,unitPriceMinor:100,taxBps:0,tracking:'none'},actors.manager);
 for(const actor of [actors.A,actors.A,actors.B]){
  const {result:{quote}}=sales('quote.create',{customerId:'C1',lines:[{productId:'P1',quantityTicks:3000}],validUntil:'2099-12-31'},actor);
  sales('quote.send',{quoteId:quote.id},actor);
 }
 applyInventory('inventory.receive',{state:seed,input:{receiptId:'receipt.synthetic_seed.1',sourceRef:'synthetic_seed:interactive-sales-v1',lines:[{productId:'P1',quantityTicks:5000,uom:'件',quantityScale:1000,lotId:null}]},actor:actors.warehouse,policy,now:FROZEN_AT});
 const provenance={kind:'synthetic_seed',profile:PROFILE,customerIds:['C1'],productIds:['P1'],quoteIds:['quote.1','quote.2','quote.3'],physicalStockTicks:5000,quantityPerQuoteTicks:3000,customerAcceptanceFacts:0,productionCustomerFacts:false};
 seed.provenance=structuredClone(provenance);
 return {seed,provenance};
}

/** Synchronous compilation; no model calls, adoption writes or directory writes. */
export function compileSalesInventoryPreview(state,nodeId){
 const snapshot=requirementSnapshot(state,nodeId),{node,ir,raw}=snapshot;
 const profileConfig=readProjectionProfileConfig('inventory');
 const projected=projectInventoryRequirementIR(raw,{frozenHash:ir.frozenHash,profileConfig});
 if(!projected.candidate||projected.diagnostics.some(item=>item.severity==='error'))fail('INTERACTION_COMPILE_BLOCKED','需求快照投影失败',{diagnostics:projected.diagnostics});
 const candidate=projected.candidate;
 const trust=inventoryProjectionTrust(candidate,{requirementIrRaw:raw,frozenHash:ir.frozenHash,profileConfig});
 const context={...trust,decisionStore:new Map(trust.decisions.map(item=>[item.id,item])),capabilities:new Map(trust.capabilities),protocols:new Map(trust.protocols)};
 const derived=deriveContracts(candidate.domain,candidate.bindings,{...context,bundle:candidate.bundle});
 // Inventory Acceptance IR has no specs: preserve that gap, never infer an
 // oracle from this implementation or from observed sales commands.
 const acceptance=compileAcceptance(candidate.acceptance,derived.commandContracts,{observers:candidate.bindings.observers,sources:candidate.domain.sources,decisionStore:context.decisionStore});
 const templateConsumption=consumeCandidateTemplates(candidate.domain,{baseline:trust.baseline,profileConfig});
 const diagnostics=[...projected.diagnostics,...derived.diagnostics,...acceptance.diagnostics,...templateConsumption.diagnostics];
 if(diagnostics.some(item=>item.severity==='error'))fail('INTERACTION_COMPILE_BLOCKED','契约、验收或模板编译失败',{diagnostics});
 const registry={bundles:new Map([[hash(candidate.bundle),structuredClone(candidate)]]),handlers:new Map([[trust.versions.handler.id,{version:trust.versions.handler.version,implementationHash:trust.versions.handler.implementationHash}]]),runtime:{...trust.versions.runtime},capabilities:context.capabilities,protocols:context.protocols};
 context.registry=registry;
 const fixture=createCommerceFixture(),{seed,provenance}=syntheticSeed(fixture);
 // Install every source-derived trust object into the actual commerce runtime.
 const runtime=createCommerceRuntime({...fixture,candidate,contracts:derived.commandContracts,scope:trust.scope,baseline:trust.baseline,decisionStore:context.decisionStore,registry,seed});
 const commandContracts=Object.fromEntries(derived.commandContracts.map(contract=>[contract.manifest.commandId,contract.manifest.contractHash]));
 return {bindingKind:'sales-inventory',snapshot,candidate,contracts:derived.commandContracts,context,runtime,actors:structuredClone(fixture.actors),commandContracts,templateConsumption,acceptance,coverage:projected.coverage,diagnostics,
  semanticHash:nodeSemanticHash(node),presentationHash:nodePresentationHash(node),contractHash:hash(commandContracts),syntheticSeed:provenance,formalPolicyAdopted:false,verifiedAcceptance:false};
}

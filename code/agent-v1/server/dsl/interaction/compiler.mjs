// Interaction DSL front end -> existing finite quotation compiler. No project adoption writes.
import {hash} from '../hash.mjs';
import {ProjectError} from '../project/revision-store.mjs';
import {freezeRequirementIR} from '../../engine2/requirement-ir.mjs';
import {projectRequirementIR, projectionFixtureTrust} from '../projection/requirement-domain.mjs';
import {applySemanticPatch} from '../projection/patch.mjs';
import {readProjectionProfileConfig} from '../project/bridge.mjs';
import {deriveContracts} from '../contracts.mjs';
import {compileAcceptance} from '../acceptance.mjs';
import {consumeCandidateTemplates} from '../template-projection.mjs';
import {fixtureWithActualHashes} from '../runners/quotation-runner.mjs';
import {createFixtureRuntime} from '../runtime/fixture-runtime.mjs';
import {nodeSemanticHash,nodePresentationHash} from './model.mjs';
import {compileSalesInventoryPreview} from './commerce-compiler.mjs';

const policies=['accepted-only','accepted-or-pending'];
const fail=(code,message,details={})=>{throw new ProjectError(code,message,details);};
const enumLiteral=value=>({op:'literal',valueType:{kind:'enum',enumId:'Acceptance'},value});
function condition(policy) {
  const field={op:'field',id:'quote.acceptance'};
  return policy==='accepted-only'?{op:'compare',operator:'eq',left:field,right:enumLiteral('accepted')}:{op:'in',arg:field,options:[enumLiteral('accepted'),enumLiteral('pending')]};
}

/** This is an immutable technical source snapshot, not a freeze of the user's main IR. */
export function interactionRequirementSnapshot(state,nodeId) {
  const node=state.nodes?.find(item=>item.id===nodeId);
  if(!node)fail('INTERACTION_NODE_UNKNOWN','需求节点不存在');
  if(node.binding?.kind!=='quotation'||!policies.includes(node.binding.policy))fail('INTERACTION_BINDING_UNSUPPORTED','该节点没有受支持的报价命令绑定');
  const refs=new Set([...node.sourceRefs,...node.rules.flatMap(rule=>rule.sourceRefs??[]),...node.questions.flatMap(q=>[...(q.sourceRefs??[]),q.answer?.sourceId].filter(Boolean)),...node.examples.flatMap(e=>e.sourceRefs??[])]);
  // A selected interpretation never replaces the original user's words in the
  // technical evidence. Follow provenance even when only the selection is active.
  for(const ref of refs){
    const source=state.sources.find(item=>item.id===ref);
    if(source?.interpretsSourceId)refs.add(source.interpretsSourceId);
  }
  // Presentation feedback is intentionally absent from the business compilation input.
  for(const proposal of state.proposals??[])if(proposal.nodeId===nodeId&&proposal.status==='applied'&&proposal.route==='business')refs.add(proposal.sourceId);
  const sources=state.sources.filter(source=>refs.has(source.id));
  if(!sources.length||sources.length!==refs.size)fail('INTERACTION_SOURCE_UNRESOLVED','节点来源无法完整解析');
  const sourceRefs=sources.map((_,index)=>`1.${index+1}`);
  const policyText=`报价客户接受前置条件：${node.binding.policy}；解释${node.binding.confirmed?'已确认（仍未正式采用）':'为探索假设'}。`;
  const ir=freezeRequirementIR({schema:'aisep-requirement-ir/1',version:'interaction/1',status:'draft',
    sourceRounds:[{round:1,points:sources.map(source=>source.text)}],
    requirements:[{id:node.id,title:node.title,statement:node.statement??'',sourceRefs,primaryRef:sourceRefs[0],rules:[...node.rules.map(rule=>rule.text),policyText],acceptance:'重置合成报价→执行 quote.convert→核对订单、归属与拒绝无写入',derived:false,status:'active'}],
    assumptions:node.assumptions.map(item=>({text:item.text,basis:'interaction DSL exploration',pending:!item.confirmed})),
    outOfScope:['正式业务政策采用','未绑定自然语言规则及取消/撤回完整流程'],qualityBaseline:[],dataFacts:[],
    adoptionBoundary:{mode:'fixture_only',formalPolicyAdopted:false,origin:'interaction technical snapshot',semanticHash:nodeSemanticHash(node),sourceKinds:sources.map(source=>({id:source.id,kind:source.kind}))}
  });
  // Timestamps must not make an unchanged business contract change between previews.
  ir.frozenAt='2026-11-14T00:00:00.000Z';
  return {node,ir,sources,raw:JSON.stringify(ir,null,2)+'\n'};
}

export function compileInteractionPreview(state,nodeId) {
  if(state.nodes?.find(item=>item.id===nodeId)?.binding?.kind==='sales-inventory')return compileSalesInventoryPreview(state,nodeId);
  const snapshot=interactionRequirementSnapshot(state,nodeId),{node,ir,raw}=snapshot;
  const profileConfig=readProjectionProfileConfig('quotation');
  const projected=projectRequirementIR(raw,{frozenHash:ir.frozenHash,profileConfig});
  if(!projected.candidate||projected.diagnostics.some(item=>item.severity==='error'))fail('INTERACTION_COMPILE_BLOCKED','需求快照投影失败',{diagnostics:projected.diagnostics});
  const refs=ir.requirements[0].sourceRefs.map(ref=>'source.r'+ref.replace('.','.p'));
  const patches=[
    {op:'addRule',value:{id:'rule.interaction.acceptance',commandId:'quote.convert',condition:condition(node.binding.policy),denyReasonCode:'CUSTOMER_ACCEPTANCE_REQUIRED',requirementId:node.id,ruleIndex:node.rules.length},sourceRefs:refs,reason:'Typed interaction binding; fixture exploration only'},
    {op:'mountBusinessGuard',value:{slotId:'quotation.customer-acceptance/1',ruleId:'rule.interaction.acceptance'},reason:'Compile the explicit finite interaction binding into the protected command slot'}
  ];
  // Independent, pre-authored finite oracle; observations never generate expected outcomes.
  const oracle=fixtureWithActualHashes({policy:node.binding.policy});
  for(const spec of oracle.candidate.acceptance.specs.filter(item=>item.scenarioId==='scenario.pending'))patches.push({op:'setAcceptanceAssertions',value:{specId:spec.id,assertions:spec.assertions},sourceRefs:refs,reason:'Registered independent quotation oracle for the explicit exploration policy'});
  const patched=applySemanticPatch(projected.candidate,patches,{frozenHash:ir.frozenHash,requirementIrRaw:raw,profileConfig});
  if(!patched.candidate)fail('INTERACTION_COMPILE_BLOCKED','需求绑定违反有限业务槽位约束',{diagnostics:patched.diagnostics});
  const candidate=patched.candidate;
  const trust=projectionFixtureTrust(candidate,{requirementIrRaw:raw,frozenHash:ir.frozenHash,profileConfig});
  const context={...trust,decisionStore:new Map(trust.decisions.map(item=>[item.id,item])),capabilities:new Map(trust.capabilities),protocols:new Map()};
  const derived=deriveContracts(candidate.domain,candidate.bindings,{...context,bundle:candidate.bundle});
  const acceptance=compileAcceptance(candidate.acceptance,derived.commandContracts,{observers:candidate.bindings.observers,sources:candidate.domain.sources,decisionStore:context.decisionStore});
  const templateConsumption=consumeCandidateTemplates(candidate.domain,{baseline:trust.baseline,profileConfig});
  const diagnostics=[...derived.diagnostics,...acceptance.diagnostics,...templateConsumption.diagnostics];
  if(diagnostics.some(item=>item.severity==='error'))fail('INTERACTION_COMPILE_BLOCKED','契约、验收或模板编译失败',{diagnostics});
  const fixture=fixtureWithActualHashes();
  const registry={bundles:new Map([[hash(candidate.bundle),candidate]]),handlers:new Map([[trust.versions.handler.id,{version:trust.versions.handler.version,implementationHash:trust.versions.handler.implementationHash}]]),runtime:{...trust.versions.runtime},capabilities:context.capabilities,protocols:new Map()};
  const createRuntime=(seed=fixture.seed)=>createFixtureRuntime({candidate,scope:trust.scope,baseline:trust.baseline,decisionStore:context.decisionStore,contracts:derived.commandContracts,registry,seed,actors:fixture.actors,actorPolicy:fixture.actorPolicy,repeatPolicy:'reject-repeat'});
  const runtime=createRuntime();
  return {candidate,contracts:derived.commandContracts,context,runtime,createRuntime,templateConsumption,acceptance,snapshot,diagnostics,
    semanticHash:nodeSemanticHash(node),presentationHash:nodePresentationHash(node),contractHash:derived.commandContracts.find(item=>item.manifest.commandId==='quote.convert').manifest.contractHash,
    coverage:patched.coveragePreview??projected.coverage,formalPolicyAdopted:false,verifiedAcceptance:false};
}

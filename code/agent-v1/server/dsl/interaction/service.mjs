import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash,hashBytes} from '../hash.mjs';
import {createRevisionStore,ProjectError,cloneJSON} from '../project/revision-store.mjs';
import {createInteractionState,interactionView,applyInteractionOperation,nodeSemanticHash,nodePresentationHash} from './model.mjs';
import {compileInteractionPreview} from './compiler.mjs';
import {saveFrozenRequirementSource} from '../project/bridge.mjs';
import {saveInteractionSource,readInteractionSource} from './source-store.mjs';
import {createRebaseCandidate,applyRebaseCandidate} from './rebase.mjs';
import {SALES_OPERATIONS,SALES_OBSERVATION_MAX_BYTES,salesCommandReceipt,salesPreviewView,stageSalesCommand,syncSalesSession,exportExecutionEvidence} from './commerce-session.mjs';
import {REQUIREMENTS_ACTIONS,requirementsAssessment,applyRequirementsAction,saveDevelopmentRelease} from './requirements-lifecycle.mjs';

// Runtime data is isolated, process-local and deliberately cannot be restored as business data.
const sessions=new Map();
const fields={initialize:[], 'prepare-rebase':[], 'apply-rebase':['candidateId','candidateHash','decisions'], 'bind-quotation':['nodeId'],'bind-sales-inventory':['nodeId'],answer:['nodeId','questionId','optionId','text'],feedback:['previewId','elementId','text'],propose:['nodeId','sourceId','route','change','reason'],'apply-proposal':['proposalId'],'add-example':['nodeId','example','sourceRefs'],'add-question':['nodeId','question','sourceRefs'],'propose-interpretation':['nodeId','questionId','sourceId','options','reason'],'confirm-interpretation':['interpretationId','optionId'],preview:['nodeId'],command:['previewId','quoteId','requestId','expectedRuntimeRevision'],'sales-command':['previewId','operation','input','requestId','expectedRuntimeRevision','evidenceText','reason'],export:['nodeId']};
Object.assign(fields,REQUIREMENTS_ACTIONS);
const userActions=new Set(['apply-rebase','answer','feedback','apply-proposal','confirm-interpretation','preview','command','bind-sales-inventory','sales-command',...Object.keys(REQUIREMENTS_ACTIONS)]);
const fail=(code,message)=>{throw new ProjectError(code,message);};
const directory=projectDir=>path.join(path.resolve(projectDir),'dsl','interaction');
function sourceFile(projectDir) {
  try {const bytes=fs.readFileSync(path.join(projectDir,'requirements-ir.json'));return {bytes,hash:hashBytes(bytes),ir:JSON.parse(bytes.toString('utf8'))};}
  catch {fail('INTERACTION_SOURCE_MISSING','先写入当前项目的结构化需求 IR，再开始需求探索');}
}
function currentSource(projectDir,state) {
  try {return sourceFile(projectDir).hash===state.sourceIrHash;}catch{return false;}
}
function baselineSource(projectDir,state,{save=false}={}) {
  if(state.sourceSnapshot)return {...readInteractionSource(projectDir,state.sourceSnapshot,state.sourceIrHash),reference:state.sourceSnapshot};
  // A legacy state can use only exact bytes. Never infer its original IR from
  // the generated technical snapshot, imported snippets, or current new text.
  if(typeof state.sourceIrHash!=='string'||!/^[a-f0-9]{64}$/.test(state.sourceIrHash))fail('INTERACTION_SOURCE_SNAPSHOT_CORRUPT','旧来源 hash 无效');
  const artifactRef=`dsl/interaction/sources/${state.sourceIrHash}.json`,file=path.join(projectDir,artifactRef);
  if(fs.existsSync(file)) {
    const reference={artifactRef,contentHash:state.sourceIrHash,byteLength:fs.statSync(file).size};
    return {...readInteractionSource(projectDir,reference,state.sourceIrHash),reference};
  }
  let source;try {source=sourceFile(projectDir);}catch{}
  if(source?.hash===state.sourceIrHash) {
    const reference=save?saveInteractionSource(projectDir,source.bytes):{artifactRef,contentHash:source.hash,byteLength:source.bytes.length};
    return {...source,reference};
  }
  fail('INTERACTION_SOURCE_SNAPSHOT_MISSING','缺少与旧 sourceIrHash 精确匹配的主 IR 快照；请找回对应原文件，不能用新来源覆盖历史');
}
function rebaseReceipt(state,body) {
  const receipt=(state?.rebaseApplications??[]).find(entry=>entry.candidateId===body.candidateId);
  if(!receipt)return null;
  const digest=hash({candidateId:body.candidateId,candidateHash:body.candidateHash,decisions:body.decisions});
  if(receipt.candidateHash!==body.candidateHash||receipt.digest!==digest)fail('INTERACTION_REBASE_CONFLICT','该候选已经使用不同的审查决定发布');
  return structuredClone(receipt.result);
}
function previewCurrent(projectDir,state,session) {
  const node=state.nodes.find(item=>item.id===session.nodeId);
  return currentSource(projectDir,state)&&session.sourceIrHash===state.sourceIrHash&&(session.interactionEpoch??null)===(state.interactionEpoch??null)&&Boolean(node&&nodeSemanticHash(node)===session.semanticHash&&nodePresentationHash(node)===session.presentationHash);
}
function previewView(projectDir,state,session) {
  if(session.bindingKind==='sales-inventory')return {id:session.id,nodeId:session.nodeId,dslRevision:session.dslRevision,semanticHash:session.semanticHash,presentationHash:session.presentationHash,presentation:structuredClone(session.presentation),contractHash:session.contractHash,assumed:!session.confirmed,current:previewCurrent(projectDir,state,session),...salesPreviewView(state,session),formalPolicyAdopted:false,mode:'exploration_fixture',verifiedAcceptance:false};
  return {id:session.id,nodeId:session.nodeId,dslRevision:session.dslRevision,semanticHash:session.semanticHash,presentationHash:session.presentationHash,contractHash:session.contractHash,policy:session.policy,assumed:!session.confirmed,current:previewCurrent(projectDir,state,session),runtimeRevision:session.runtime.revision(),quotes:session.runtime.initialQuoteIds().map(id=>session.runtime.queryQuote(id,'A')).filter(Boolean),lastObservation:session.lastObservation??null,formalPolicyAdopted:false,mode:'exploration_fixture',verifiedAcceptance:false};
}
function requireSession(projectDir,state,id) {
  const session=sessions.get(id);
  if(!session||session.projectDir!==path.resolve(projectDir))fail('PREVIEW_NOT_FOUND','原型会话不存在或服务已重启，请重新生成原型');
  if(!previewCurrent(projectDir,state,session))fail('PREVIEW_STALE','需求或界面已变化，请生成当前版本原型');
  syncSalesSession(state,session);
  return session;
}
function encodeArtifact(id,value) {
  const artifactRef=`dsl/interaction/artifacts/${id}.json`,bytes=JSON.stringify(value,null,2)+'\n';
  return {bytes,reference:{artifactRef,contentHash:hashBytes(bytes)}};
}
function artifact(projectDir,id,value,encoded=encodeArtifact(id,value)) {
  const file=path.join(projectDir,encoded.reference.artifactRef);
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,encoded.bytes,{flag:'wx'});
  return encoded.reference;
}
// One package builder is shared by publication preflight and actual export.
// A finite exploration must stop before committed evidence becomes unexportable.
function handoffPackage(projectDir,state,nodeId,revision,executionEvidence) {
  const view=interactionView(state,revision),node=view.nodes.find(n=>n.id===nodeId);
  if(!node)fail('INTERACTION_NODE_UNKNOWN','需求节点不存在');
  let compiled=null;
  if(node.binding)try{compiled=compileInteractionPreview(state,nodeId);}catch(error){if(error.code!=='INTERACTION_BINDING_UNSUPPORTED')throw error;}
  const assessment=requirementsAssessment(projectDir,state,{sourceCurrent:currentSource(projectDir,state)}),workflow=assessment.nodes.find(n=>n.nodeId===nodeId);
  node.readiness={...node.readiness,sliceDevelopment:node.readiness.development,development:workflow.gate.ready?'ready':'blocked',blockers:workflow.gate.blockers};
  const sourceRefs=new Set([...node.sourceRefs,...workflow.clauses.flatMap(clause=>clause.sourceRefs)]);
  const pkg={schema:'aisep-interaction-handoff/1',nodeId:node.id,sourceIrHash:state.sourceIrHash,interactionEpoch:state.interactionEpoch??null,semanticHash:compiled?.semanticHash??node.semanticHash,presentationHash:compiled?.presentationHash??node.presentationHash,formalPolicyAdopted:false,verifiedAcceptance:false,
    mainSource:{reference:state.sourceSnapshot,raw:readInteractionSource(projectDir,state.sourceSnapshot,state.sourceIrHash).bytes.toString('utf8')},rebaseHistory:structuredClone(state.rebaseHistory??[]),
    requirement:{...node,sources:state.sources.filter(s=>sourceRefs.has(s.id)||s.nodeId===node.id)},proposals:state.proposals.filter(p=>p.nodeId===node.id),interpretations:view.interpretations.filter(p=>p.nodeId===node.id),chatAnswers:(state.chatAnswers??[]).filter(p=>p.result?.nodeId===node.id),sourceSnapshot:compiled?{raw:compiled.snapshot.raw,ir:compiled.snapshot.ir,provenance:compiled.snapshot.sources}:null,domain:compiled?.candidate.domain??null,acceptance:compiled?.candidate.acceptance??null,bindings:compiled?.candidate.bindings??null,bundle:compiled?.candidate.bundle??null,
    process:compiled?{profile:compiled.templateConsumption.profile,lock:compiled.templateConsumption.lock,selected:compiled.templateConsumption.selected,bindings:compiled.templateConsumption.bindings,gaps:compiled.templateConsumption.gaps,suggestions:compiled.templateConsumption.suggestions??[],diagnostics:compiled.templateConsumption.diagnostics}:null,
    executionEvidence:executionEvidence??exportExecutionEvidence(projectDir,state,node.id),...(compiled?.syntheticSeed?{syntheticSeed:compiled.syntheticSeed}:{}),
    coverage:compiled?.coverage??null,readiness:{...node.readiness,development:workflow.gate.ready?'ready':'blocked',blockers:workflow.gate.blockers},requirementsWorkflow:workflow,requirementsAssessment:{ready:assessment.ready,blockers:assessment.blockers},limitations:!compiled?['该需求尚无受支持的可执行绑定；本包仅保留精确来源、人工审查与阻断诊断。','尚未生成领域、验收、绑定、合同包或模板流程产物，不可作为开发就绪或业务采用证据。']:node.binding.kind==='sales-inventory'?['执行语义限定注册销售／库存协议，覆盖映射由人工审查；未注册自然语言不能自动运行。','执行证据来自隔离合成原型，不代表客户真实验收、生产身份或正式业务采用。','独立验收使用单独 DSL 与初态；普通交互观察不替代独立验收。']:['仅注册报价客户接受槽位具有可执行映射；其他规则保持明确覆盖缺口。','旧 quotation 切片不具备本版独立销售／库存验收，不可通过开发交接门禁。']};
  return {pkg,compiled,node};
}
function validateHandoffCapacity(pkg,id='00000000-0000-0000-0000-000000000000') {
  try {cloneJSON({artifactRef:`dsl/interaction/artifacts/handoff.${id}.json`,contentHash:'0'.repeat(64),package:pkg});}
  catch(error) {
    if(error.code==='PROJECT_INPUT_INVALID')fail('INTERACTION_EXECUTION_LIMIT','完整执行证据包达到本地导出容量，请先导出和归档');
    throw error;
  }
}
export function validateInteractionCapacity(projectDir,state,revision) {
  const nodes=new Set((state.executionReceipts??[]).map(receipt=>receipt.nodeId));
  for(const node of state.nodes)if(node.binding?.kind==='sales-inventory'&&nodes.has(node.id))validateHandoffCapacity(handoffPackage(projectDir,state,node.id,revision).pkg);
}
const validateSalesMetadataCapacity=validateInteractionCapacity;

export function readInteraction(projectDir) {
  const record=createRevisionStore({directory:directory(projectDir)}).read();
  const view=interactionView(record.state,record.revision);
  let source;try{source=sourceFile(projectDir);}catch{}
  let rebase={currentSourceHash:source?.hash??null,baselineAvailable:false};
  if(record.state) {
    view.sourceCurrent=source?.hash===record.state.sourceIrHash;
    try{baselineSource(projectDir,record.state);rebase.baselineAvailable=true;}catch(error){rebase.blockedReason=error.message;}
    if(view.rebaseCandidate) {
      const candidate=view.rebaseCandidate;
      candidate.current=record.revision===candidate.preparedRevision&&candidate.oldSourceIrHash===record.state.sourceIrHash&&candidate.newSourceIrHash===source?.hash&&rebase.baselineAvailable;
    }
    const assessment=requirementsAssessment(projectDir,record.state,{sourceCurrent:view.sourceCurrent});
    view.requirementsAssessment=assessment;
    for(const node of view.nodes){
      const workflow=assessment.nodes.find(item=>item.nodeId===node.id);
      node.requirementsWorkflow=workflow;
      node.readiness={...node.readiness,sliceDevelopment:node.readiness.development,development:workflow.gate.ready?'ready':'blocked',blockers:workflow.gate.blockers};
    }
  }
  const previews=record.state?[...sessions.values()].filter(s=>s.projectDir===path.resolve(projectDir)).map(s=>previewView(projectDir,record.state,s)):[];
  return {interaction:view,previews,rebase};
}

export function readInteractionArchive(projectDir,input) {
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['archiveRevision','archiveStateHash'].includes(key))||!Number.isSafeInteger(input.archiveRevision)||input.archiveRevision<1||typeof input.archiveStateHash!=='string'||!/^[a-f0-9]{64}$/.test(input.archiveStateHash))fail('INTERACTION_ARCHIVE_NOT_FOUND','需要精确历史版本及 stateHash');
  const store=createRevisionStore({directory:directory(projectDir)}),current=store.read();
  const reference=(current.state?.rebaseHistory??[]).find(entry=>entry.revision===input.archiveRevision&&entry.stateHash===input.archiveStateHash);
  if(!reference)fail('INTERACTION_ARCHIVE_NOT_FOUND','该历史不是当前 DSL 已发布的来源合并前版本');
  const record=store.history().find(entry=>entry.revision===reference.revision&&entry.stateHash===reference.stateHash);
  if(!record||record.state.sourceIrHash!==reference.sourceIrHash)fail('INTERACTION_ARCHIVE_NOT_FOUND','无法核验历史版本');
  // The reference also covers legacy baselines acquired while preparing rebase.
  const source=readInteractionSource(projectDir,reference.sourceSnapshot,reference.sourceIrHash);
  return {archive:{reference:structuredClone(reference),state:record.state,interaction:interactionView(record.state,record.revision),mainSource:{reference:reference.sourceSnapshot,raw:source.bytes.toString('utf8'),ir:source.ir}}};
}

export async function performInteractionAction(projectDir,body,{trustedUser=false}={}) {
  if(!body||typeof body!=='object'||Array.isArray(body)||!Object.hasOwn(fields,body.action)||Object.keys(body).some(key=>!['action','expectedRevision',...fields[body.action]].includes(key)))fail('INTERACTION_INPUT_INVALID','只接受已定义的交互操作和字段');
  if(userActions.has(body.action)&&trustedUser!==true)fail('INTERACTION_FORBIDDEN','该操作需要真实用户入口；模型只能提出解释');
  const store=createRevisionStore({directory:directory(projectDir)});
  if(body.action==='sales-command') {
    if(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0)fail('EXPECTED_REVISION_REQUIRED','expectedRevision 必须是非负整数');
    const prior=salesCommandReceipt(projectDir,store.read().state,body);
    if(prior)return {...readInteraction(projectDir),result:prior};
  }
  if(body.action==='apply-rebase') {
    if(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0)fail('EXPECTED_REVISION_REQUIRED','expectedRevision 必须是非负整数');
    const prior=rebaseReceipt(store.read().state,body);
    if(prior)return {...readInteraction(projectDir),result:prior};
  }
  let publish=()=>{};
  let receipt;
  try {receipt=await store.transact(body.expectedRevision,'interaction.'+body.action,async(state,record)=>{
    if(body.action==='initialize') {
      if(state)fail('INTERACTION_ALREADY_INITIALIZED','需求探索已经初始化，不能覆盖已有澄清记录');
      const source=sourceFile(projectDir);state={...createInteractionState(source.ir),sourceIrHash:source.hash,sourceSnapshot:saveInteractionSource(projectDir,source.bytes),previewReceipts:[],exports:[]};
      return {state,result:{initialized:true}};
    }
    if(!state)fail('INTERACTION_NOT_INITIALIZED','请先导入需求');
    // Another queued revision may have committed this identity after the initial
    // receipt lookup. Abort the transaction so replay never publishes a revision.
    if(body.action==='sales-command'&&salesCommandReceipt(projectDir,state,body))fail('INTERACTION_EXECUTION_REPLAY','恢复已提交的精确执行收据');
    if(body.action==='prepare-rebase') {
      const previous=baselineSource(projectDir,state,{save:true}),source=sourceFile(projectDir);
      if(source.hash===state.sourceIrHash)fail('INTERACTION_SOURCE_UNCHANGED','主需求来源未变化，无需合并');
      const targetSnapshot=saveInteractionSource(projectDir,source.bytes);
      const candidate=createRebaseCandidate(state,previous.ir,source.ir,{id:'rebase.'+randomUUID(),baseRevision:record.revision,baseStateHash:record.stateHash,oldSourceIrHash:state.sourceIrHash,newSourceIrHash:source.hash});
      state.sourceSnapshot=previous.reference;state.rebaseTargetSnapshot=targetSnapshot;state.rebaseCandidate=candidate;
      interactionView(state,record.revision+1);
      if(sourceFile(projectDir).hash!==source.hash)fail('INTERACTION_REBASE_STALE','准备候选时主需求再次变化');
      return {state,result:{candidateId:candidate.id,candidateHash:candidate.candidateHash}};
    }
    if(body.action==='apply-rebase') {
      const candidate=state.rebaseCandidate;
      if(!candidate||candidate.id!==body.candidateId||candidate.candidateHash!==body.candidateHash||candidate.preparedRevision!==record.revision||candidate.oldSourceIrHash!==state.sourceIrHash)fail('INTERACTION_REBASE_STALE','合并候选已过期，请刷新并重新审查');
      const base=store.history().find(entry=>entry.revision===candidate.baseRevision&&entry.stateHash===candidate.baseStateHash);
      if(!base||candidate.preparedRevision!==candidate.baseRevision+1||base.state.sourceIrHash!==candidate.oldSourceIrHash)fail('INTERACTION_REBASE_STALE','合并基线版本无法核验');
      // Preparing may add snapshot references and replace an earlier candidate;
      // every authored record and all other host metadata must still be exact.
      const authored=s=>{const {sourceSnapshot,rebaseTargetSnapshot,rebaseCandidate,...rest}=s;return rest;};
      if(JSON.stringify(authored(base.state))!==JSON.stringify(authored(state)))fail('INTERACTION_REBASE_STALE','候选生成后需求理解已变化');
      const previous=baselineSource(projectDir,state),source=sourceFile(projectDir);
      if(source.hash!==candidate.newSourceIrHash)fail('INTERACTION_REBASE_STALE','当前主 IR 与审查目标不一致');
      const target=readInteractionSource(projectDir,state.rebaseTargetSnapshot,candidate.newSourceIrHash);
      if(!target.bytes.equals(source.bytes))fail('INTERACTION_REBASE_STALE','目标来源字节不一致');
      const next=applyRebaseCandidate(state,candidate,previous.ir,target.ir,body.decisions);
      const reference={revision:base.revision,stateHash:base.stateHash,sourceIrHash:state.sourceIrHash,sourceSnapshot:previous.reference,candidateId:candidate.id,candidateHash:candidate.candidateHash,decisions:structuredClone(body.decisions),appliedRevision:record.revision+1};
      const result={rebased:true,candidateId:candidate.id,candidateHash:candidate.candidateHash,appliedRevision:record.revision+1,archive:{revision:reference.revision,stateHash:reference.stateHash}};
      next.sourceIrHash=source.hash;next.sourceSnapshot=state.rebaseTargetSnapshot;next.rebaseCandidate=null;delete next.rebaseTargetSnapshot;
      next.rebaseHistory=[...(state.rebaseHistory??[]),reference];
      next.rebaseApplications=[...(state.rebaseApplications??[]),{candidateId:candidate.id,candidateHash:candidate.candidateHash,digest:hash({candidateId:body.candidateId,candidateHash:body.candidateHash,decisions:body.decisions}),result}];
      interactionView(next,record.revision+1);
      validateSalesMetadataCapacity(projectDir,next,record.revision+1);
      if(sourceFile(projectDir).hash!==source.hash)fail('INTERACTION_REBASE_STALE','应用前主需求再次变化');
      return {state:next,result};
    }
    if(!currentSource(projectDir,state))fail('INTERACTION_SOURCE_STALE','主需求 IR 已变化；当前探索与其版本不一致，须先审查差异');
    state.sourceSnapshot=baselineSource(projectDir,state,{save:true}).reference;
    if(Object.hasOwn(REQUIREMENTS_ACTIONS,body.action)) {
      if(body.action==='release-development') {
        const assessment=requirementsAssessment(projectDir,state);
        if(!assessment.ready)fail('INTERACTION_DEVELOPMENT_BLOCKED',assessment.blockers.join('；'));
        const nodes=state.nodes.map(node=>handoffPackage(projectDir,state,node.id,record.revision).pkg);
        const pkg={schema:'aisep-development-requirements/1',ready:true,sourceIrHash:state.sourceIrHash,interactionEpoch:state.interactionEpoch??null,dslRevision:record.revision,formalPolicyAdopted:false,requirementsAssessment:assessment,nodes,consumerContract:{mode:'development_input',mustVerify:['sourceIrHash','interactionEpoch','semanticHash','requirementsWorkflow.approval','requirementsWorkflow.run','process.lock'],requiresIndependentImplementationVerification:true}};
        const result=saveDevelopmentRelease(projectDir,state,pkg,record.revision+1);
        if(!currentSource(projectDir,state))fail('INTERACTION_SOURCE_STALE','发布前主需求来源已变化');
        return {state,result};
      }
      const changed=await applyRequirementsAction(projectDir,state,body,{revision:record.revision+1});
      interactionView(changed.state,record.revision+1);
      validateSalesMetadataCapacity(projectDir,changed.state,record.revision+1);
      if(!currentSource(projectDir,changed.state))fail('INTERACTION_SOURCE_STALE','审查或验收提交前主需求来源已变化');
      return changed;
    }
    if(body.action==='preview') {
      const compiled=compileInteractionPreview(state,body.nodeId),node=state.nodes.find(n=>n.id===body.nodeId),id='preview.'+randomUUID();
      const snapshot={schema:'aisep-interaction-preview/1',nodeId:node.id,bindingKind:node.binding.kind,...(compiled.syntheticSeed?{syntheticSeed:compiled.syntheticSeed}:{}),semanticHash:compiled.semanticHash,presentationHash:compiled.presentationHash,contractHash:compiled.contractHash,sourceIrHash:state.sourceIrHash,candidate:compiled.candidate,contracts:compiled.contracts,sourceSnapshot:compiled.snapshot.ir,sourceProvenance:compiled.snapshot.sources,templateConsumption:compiled.templateConsumption,formalPolicyAdopted:false,verifiedAcceptance:false};
      saveFrozenRequirementSource(projectDir,compiled.snapshot.raw,compiled.snapshot.ir.frozenHash);
      const reference=artifact(projectDir,id,snapshot);
      const session={...compiled,id,nodeId:node.id,bindingKind:node.binding.kind,presentation:structuredClone(node.presentation),projectDir:path.resolve(projectDir),dslRevision:record.revision+1,sourceIrHash:state.sourceIrHash,interactionEpoch:state.interactionEpoch??null,policy:node.binding.policy,confirmed:node.binding.confirmed,artifact:reference};
      publish=()=>{sessions.set(id,session);while(sessions.size>100)sessions.delete(sessions.keys().next().value);};
      state.previewReceipts=[...(state.previewReceipts??[]),{id,nodeId:node.id,...reference,semanticHash:session.semanticHash,contractHash:session.contractHash}].slice(-100);
      return {state,result:previewView(projectDir,state,session)};
    }
    if(body.action==='command') {
      const session=requireSession(projectDir,state,body.previewId);
      if(session.bindingKind==='sales-inventory')fail('INTERACTION_INPUT_INVALID','销售／库存原型须使用独立的注册操作');
      if(typeof body.quoteId!=='string'||!session.runtime.queryQuote(body.quoteId,'A')||typeof body.requestId!=='string'||!body.requestId.trim()||body.requestId.length>128||!Number.isSafeInteger(body.expectedRuntimeRevision)||body.expectedRuntimeRevision<0)fail('INTERACTION_INPUT_INVALID','报价、请求 ID 或运行版本非法');
      const before=session.runtime.snapshot();
      const tentative=session.createRuntime(before);
      const response=await tentative.execute({commandId:'quote.convert',input:{quoteId:body.quoteId,requestId:body.requestId,expectedRevision:body.expectedRuntimeRevision}},'A');
      const observation={id:'observation.'+randomUUID(),previewId:session.id,nodeId:session.nodeId,contractHash:session.contractHash,semanticHash:session.semanticHash,actorId:'A',elementId:'quote.convert',input:{quoteId:body.quoteId,requestId:body.requestId,expectedRevision:body.expectedRuntimeRevision},before,response,after:tentative.snapshot()};
      const reference=artifact(projectDir,observation.id,observation),lastObservation={...observation,...reference};
      publish=()=>{session.runtime=tentative;session.lastObservation=lastObservation;};
      return {state,result:lastObservation};
    }
    if(body.action==='sales-command') {
      const session=requireSession(projectDir,state,body.previewId),id='observation.'+randomUUID();
      const staged=await stageSalesCommand(state,session,body,{id,appliedRevision:record.revision+1});
      const encoded=encodeArtifact(id,staged.observation),reference=encoded.reference,lastObservation={...staged.observation,...reference};
      if(Buffer.byteLength(encoded.bytes)>SALES_OBSERVATION_MAX_BYTES)fail('INTERACTION_EXECUTION_LIMIT','单条执行证据达到本地读取容量，请先导出和归档');
      const evidence=[...exportExecutionEvidence(projectDir,state,session.nodeId),{reference,currentSourceGeneration:true,observation:lastObservation}];
      const {pkg}=handoffPackage(projectDir,state,session.nodeId,record.revision+1,evidence);
      validateHandoffCapacity(pkg,id.slice('observation.'.length));
      artifact(projectDir,id,staged.observation,encoded);
      state.executionReceipts=[...(state.executionReceipts??[]),{id,previewId:session.id,nodeId:session.nodeId,requestId:body.requestId,digest:staged.digest,reference,sourceIrHash:state.sourceIrHash,interactionEpoch:state.interactionEpoch??null,appliedRevision:record.revision+1}];
      interactionView(state,record.revision+1);
      if(!currentSource(projectDir,state))fail('INTERACTION_SOURCE_STALE','执行提交前主需求来源已变化');
      session.staged={runtime:staged.runtime,observation:lastObservation};
      publish=()=>syncSalesSession(state,session);
      return {state,result:lastObservation};
    }
    if(body.action==='feedback') {
      const session=requireSession(projectDir,state,body.previewId);
      const salesOperation=session.bindingKind==='sales-inventory'&&typeof body.elementId==='string'&&body.elementId.startsWith('sales.')?body.elementId.slice(6):null;
      if(session.bindingKind==='sales-inventory'?!Object.hasOwn(SALES_OPERATIONS,salesOperation??''):body.elementId!=='quote.convert')fail('INTERACTION_ELEMENT_UNKNOWN','反馈元素不在当前原型绑定中');
      const commandId=salesOperation?SALES_OPERATIONS[salesOperation].commandId:'quote.convert';
      const context={previewId:session.id,nodeId:session.nodeId,dslRevision:session.dslRevision,capturedRevision:record.revision,semanticHash:session.semanticHash,presentationHash:session.presentationHash,contractHash:session.commandContracts?.[commandId]??session.contractHash,elementId:body.elementId,commandId,mode:'exploration_fixture',observation:session.lastObservation??null,state:session.runtime.snapshot()};
      const sourceId='source.feedback.'+randomUUID();
      const next=applyInteractionOperation(state,{op:'capture-feedback',nodeId:session.nodeId,sourceId,text:body.text,context},{trustedUser});
      validateSalesMetadataCapacity(projectDir,next,record.revision+1);
      return {state:next,result:{sourceId}};
    }
    if(body.action==='export') {
      const {pkg,compiled,node}=handoffPackage(projectDir,state,body.nodeId,record.revision);
      const id='handoff.'+randomUUID(),reference=artifact(projectDir,id,pkg);
      if(compiled)saveFrozenRequirementSource(projectDir,compiled.snapshot.raw,compiled.snapshot.ir.frozenHash);
      state.exports=[...(state.exports??[]),{id,nodeId:node.id,...reference}].slice(-100);
      return {state,result:{...reference,package:pkg}};
    }
    const {action,expectedRevision,...input}=body;
    const next=applyInteractionOperation(state,{op:action,...input},{trustedUser});
    validateSalesMetadataCapacity(projectDir,next,record.revision+1);
    return {state:next,result:action==='propose'?{proposalId:next.proposals.at(-1).id}:action==='propose-interpretation'?{interpretationId:next.interpretations.at(-1).id}:{applied:true}};
  });} catch(error) {
    if(body.action==='sales-command'&&['REVISION_CONFLICT','INTERACTION_EXECUTION_REPLAY'].includes(error.code)) {
      const prior=salesCommandReceipt(projectDir,store.read().state,body);
      if(prior)return {...readInteraction(projectDir),result:prior};
    }
    if(body.action==='apply-rebase'&&error.code==='REVISION_CONFLICT') {
      const prior=rebaseReceipt(store.read().state,body);
      if(prior)return {...readInteraction(projectDir),result:prior};
    }
    throw error;
  }
  // Publish live runtime only after the immutable DSL transaction and artifacts are durable.
  publish();
  return {...readInteraction(projectDir),result:Object.fromEntries(Object.entries(receipt).filter(([key])=>key!=='revision'))};
}

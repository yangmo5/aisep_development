// Trusted lifecycle of independently authored requirements acceptance.
// Pure assessment lives separately; disk evidence is verified before it enters it.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash,hashBytes} from '../hash.mjs';
import {ProjectError,cloneJSON} from '../project/revision-store.mjs';
import {nodeSemanticHash} from './model.mjs';
import {compileInteractionPreview} from './compiler.mjs';
import {draftSalesAcceptancePlan,validateAcceptancePlan,salesAcceptancePins,runSalesAcceptancePlan} from './requirements-acceptance.mjs';
import {assessRequirements,validateCoverageReview} from './requirements-workflow.mjs';

export const REQUIREMENTS_ACTIONS=Object.freeze({
 'draft-acceptance':['nodeId'],'save-acceptance':['nodeId','plan'],'approve-acceptance':['nodeId','reviewText'],
 'review-coverage':['nodeId','entries','reviewText'],'run-acceptance':['nodeId'],
 'resolve-feedback':['nodeId','sourceId','disposition','reason'],'release-development':[],
});
const fail=(code,message)=>{throw new ProjectError(code,message);};
const reviewText=value=>{if(typeof value!=='string'||!value.trim()||value.length>4000)fail('INTERACTION_REVIEW_INVALID','人工审查说明必须为 1–4000 字符');return value;};
const plain=value=>value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const exact=(value,keys)=>{if(!plain(value)||Object.keys(value).some(k=>!keys.includes(k)))fail('INTERACTION_WORKFLOW_INVALID','需求工作流记录字段不受支持');};
const recordFor=(state,nodeId)=>state.requirementsWorkflow?.nodes?.find(entry=>entry.nodeId===nodeId);
function workflowState(state){
 const workflow=state.requirementsWorkflow;
 if(workflow===undefined)return;
 exact(workflow,['schema','nodes','feedbackResolutions','releases']);
 if(workflow.schema!=='aisep-requirements-workflow/1'||!Array.isArray(workflow.nodes)||workflow.nodes.length>500||new Set(workflow.nodes.map(n=>n.nodeId)).size!==workflow.nodes.length||!Array.isArray(workflow.feedbackResolutions)||!Array.isArray(workflow.releases))fail('INTERACTION_WORKFLOW_INVALID','需求工作流结构不合法');
 for(const entry of workflow.nodes){
  exact(entry,['nodeId','plan','approval','coverageReview','run']);
  if(!/^REQ-\d+$/.test(entry.nodeId??''))fail('INTERACTION_WORKFLOW_INVALID','工作流需求 ID 无效');
  // Historical plans can refer to retired source generations. Validate their
  // executable grammar only when current, while retaining exact historical bytes.
  for(const key of ['approval','coverageReview'])if(entry[key]!==null&&entry[key]!==undefined){
   const item=entry[key];
   exact(item,key==='approval'?['pins','reviewText','reviewedAt','provenance']:['pins','entries','reviewText','reviewedAt','provenance']);
   reviewText(item.reviewText);
   if(item.provenance!=='local_human_review'||!plain(item.pins)||typeof item.reviewedAt!=='string')fail('INTERACTION_WORKFLOW_INVALID','缺少人工审查来源');
  }
 }
}
function editable(state,nodeId){
 const node=state.nodes.find(n=>n.id===nodeId);
 if(!node)fail('INTERACTION_NODE_NOT_FOUND','当前需求节点不存在');
 state.requirementsWorkflow??={schema:'aisep-requirements-workflow/1',nodes:[],feedbackResolutions:[],releases:[]};
 workflowState(state);
 let entry=recordFor(state,nodeId);
 if(!entry){entry={nodeId,plan:null,approval:null,coverageReview:null,run:null};state.requirementsWorkflow.nodes.push(entry);}
 return {node,entry};
}
function saveArtifact(projectDir,prefix,value,maxBytes=8*1024*1024){
 const id=prefix+'.'+randomUUID(),artifactRef=`dsl/interaction/artifacts/${id}.json`,bytes=JSON.stringify(value,null,2)+'\n';
 if(Buffer.byteLength(bytes)>maxBytes)fail('INTERACTION_ACCEPTANCE_LIMIT','交接或验收工件超过本地容量，请减少单次标准或先导出证据');
 const reference={artifactRef,contentHash:hashBytes(bytes)};
 const file=path.join(projectDir,...artifactRef.split('/'));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes,{flag:'wx'});
 return reference;
}
export function readRequirementsRun(projectDir,entry){
 if(!entry?.run)return null;
 const run=entry.run,ref=run.reference;
 try{
  if(!plain(ref)||Object.keys(ref).length!==2||!/^dsl\/interaction\/artifacts\/acceptance\.[a-f0-9-]{36}\.json$/.test(ref.artifactRef??'')||!/^[a-f0-9]{64}$/.test(ref.contentHash??''))throw new Error('reference');
  const bytes=fs.readFileSync(path.join(projectDir,...ref.artifactRef.split('/')));
  if(bytes.length>8*1024*1024||hashBytes(bytes)!==ref.contentHash)throw new Error('hash');
  const report=JSON.parse(bytes.toString('utf8'));
  if(hash(report.pins)!==hash(run.pins)||report.passed!==run.passed||report.total!==run.total||report.planHash!==run.pins.planHash)throw new Error('identity');
  return {...structuredClone(run),report};
 }catch{fail('INTERACTION_ACCEPTANCE_CORRUPT','已提交验收报告缺失、损坏或身份不一致');}
}

export function requirementsAssessment(projectDir,state,{sourceCurrent=true}={}){
 if(!state)return {ready:false,blockers:['尚未导入需求'],nodes:[]};
 workflowState(state);
 const runs={},pins={},compilations={};
 for(const node of state.nodes){
  const entry=recordFor(state,node.id);
  if(entry?.run)runs[node.id]=readRequirementsRun(projectDir,entry);
  if(entry?.plan){
   try{
    validateAcceptancePlan(state,node.id,entry.plan);
    pins[node.id]=salesAcceptancePins(state,node.id,entry.plan);
    const compiled=compileInteractionPreview(state,node.id);
    compilations[node.id]={valid:!compiled.diagnostics.some(d=>d.severity==='error'),templates:compiled.templateConsumption,contractHash:compiled.contractHash};
   }catch(error){compilations[node.id]={valid:false,error:error.message};}
  }
 }
 const result=assessRequirements(state,{runs,pins,compilations});
 if(!sourceCurrent){
  result.ready=false;result.blockers.unshift('主需求来源已变化，必须先审查并合并');
  for(const node of result.nodes){
   node.gate.ready=false;node.gate.blockers.unshift('主需求来源已变化');
   if(node.run)node.run.current=false;
   if(node.approval)node.approval.current=false;
   if(node.coverageReview)node.coverageReview.current=false;
   for(const trace of node.traceability??[])trace.current=false;
  }
 }
 return result;
}

export async function applyRequirementsAction(projectDir,state,body,{revision}){
 if(!Object.hasOwn(REQUIREMENTS_ACTIONS,body.action)||body.action==='release-development')return null;
 workflowState(state);
 const {node,entry}=editable(state,body.nodeId);
 if(body.action==='draft-acceptance'||body.action==='save-acceptance'){
  const plan=body.action==='draft-acceptance'?draftSalesAcceptancePlan(state,node.id):cloneJSON(body.plan);
  validateAcceptancePlan(state,node.id,plan);entry.plan=plan;
  return {state,result:{planHash:salesAcceptancePins(state,node.id,plan).planHash,plan:structuredClone(plan)}};
 }
 if(body.action==='resolve-feedback'){
  const source=state.sources.find(s=>s.id===body.sourceId&&s.kind==='user_feedback'&&s.nodeId===node.id);
  if(!source||!['no-change','out-of-scope'].includes(body.disposition))fail('INTERACTION_REVIEW_INVALID','只能明确处理当前需求的真实反馈');
  const reason=reviewText(body.reason);
  state.requirementsWorkflow.feedbackResolutions.push({nodeId:node.id,sourceId:source.id,sourceHash:hash(source),disposition:body.disposition,reason,semanticHash:nodeSemanticHash(node),reviewedAt:new Date().toISOString(),provenance:'local_human_review'});
  return {state,result:{resolved:true,sourceId:source.id}};
 }
 if(!entry.plan)fail('INTERACTION_ACCEPTANCE_MISSING','请先准备并审查独立验收标准');
 validateAcceptancePlan(state,node.id,entry.plan);
 const pins=salesAcceptancePins(state,node.id,entry.plan);
 if(body.action==='approve-acceptance'){
  entry.approval={pins,reviewText:reviewText(body.reviewText),reviewedAt:new Date().toISOString(),provenance:'local_human_review'};
  return {state,result:{approved:true,planHash:pins.planHash}};
 }
 if(body.action==='review-coverage'){
  const entries=validateCoverageReview(state,node.id,entry.plan,body.entries);
  entry.coverageReview={pins,entries:structuredClone(entries),reviewText:reviewText(body.reviewText),reviewedAt:new Date().toISOString(),provenance:'local_human_review'};
  return {state,result:{reviewed:true,entries:entry.coverageReview.entries}};
 }
 if(!entry.approval||hash(entry.approval.pins)!==hash(pins))fail('INTERACTION_ACCEPTANCE_UNAPPROVED','验收标准或编译上下文已变化，请由用户重新批准精确标准');
 const report=await runSalesAcceptancePlan(state,node.id,entry.plan);
 if(hash(report.pins)!==hash(pins))fail('INTERACTION_ACCEPTANCE_STALE','执行期间编译上下文已变化，不能发布报告');
 const reference=saveArtifact(projectDir,'acceptance',report);
 entry.run={reference,pins,passed:report.passed,total:report.total,appliedRevision:revision};
 return {state,result:{...reference,passed:report.passed,total:report.total,report}};
}

export function saveDevelopmentRelease(projectDir,state,pkg,revision){
 cloneJSON(pkg);
 const reference=saveArtifact(projectDir,'development',pkg,32*1024*1024);
 state.requirementsWorkflow??={schema:'aisep-requirements-workflow/1',nodes:[],feedbackResolutions:[],releases:[]};
 state.requirementsWorkflow.releases=[...state.requirementsWorkflow.releases,{...reference,sourceIrHash:state.sourceIrHash,interactionEpoch:state.interactionEpoch??null,appliedRevision:revision}].slice(-100);
 return {...reference,package:pkg};
}

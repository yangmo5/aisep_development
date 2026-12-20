// Closed, pure requirement-interaction language. Human authority is supplied by the host,
// never by fields inside JSON operations. Bindings name finite executable slices.
import {hash} from '../hash.mjs';

const SCHEMA='aisep-requirement-interaction/1';
const POLICIES=['accepted-only','accepted-or-pending'];
const ACCEPTANCE_OPTIONS=[{id:'accepted-only',label:'仅已接受的报价可转单'},{id:'accepted-or-pending',label:'已接受或待确认的报价均可转单'}];
const SALES_PROFILE='sales-recorded-reserve-release-v1';
const SALES_QUESTION='sales-inventory-profile';
// Presentation labels are a closed view-only extension. Keep this list in the
// interaction model so natural-language proposals cannot invent executable
// operations or alter their roles/contracts.
const SALES_OPERATION_KEYS=['accept','revoke','confirm','cancel-quote','reserve','release','cancel-order'];
const SALES_OPTIONS=[{id:SALES_PROFILE,label:'销售登记自己精确报价版本的客户接受事实；撤回后不可确认；确认创建锁定订单及关联出库；仓库按可用量部分占用，取消出库释放占用；主管随后仅可取消无占用、发货或开票活动的订单'}];
const CATEGORIES=['business','permission','data','presentation'];
const MAX_TEXT=20000;
const MAX_ITEMS=5000;
const ID=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function fail(code,message){const error=new Error(`${code}: ${message}`);error.code=code;throw error;}
const invalid=message=>fail('INTERACTION_INVALID',message);
function object(value,label){
 if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))invalid(`${label} must be a JSON object`);
 return value;
}
function closed(value,allowed,label,required=[]){
 object(value,label);
 for(const key of Object.keys(value))if(!allowed.includes(key))fail('INTERACTION_UNKNOWN_FIELD',`${label}.${key} is not supported`);
 for(const key of required)if(!Object.hasOwn(value,key))invalid(`${label}.${key} is required`);
 return value;
}
function text(value,label,max=MAX_TEXT){
 if(typeof value!=='string'||!value.trim()||value.length>max)invalid(`${label} must be nonempty text of at most ${max} characters`);
 return value;
}
function id(value,label){if(typeof value!=='string'||!ID.test(value))invalid(`${label} must be a safe ID of at most 128 characters`);return value;}
function array(value,label,max=MAX_ITEMS){if(!Array.isArray(value)||value.length>max)invalid(`${label} must be an array of at most ${max} items`);return value;}
function unique(values,label){if(new Set(values).size!==values.length)fail('INTERACTION_DUPLICATE_ID',`${label} contains duplicate IDs`);}
function json(value,label='JSON',depth=0,seen=new Set()){
 if(depth>32)invalid(`${label} nesting exceeds 32 levels`);
 if(value===null||typeof value==='boolean')return;
 if(typeof value==='string'){if(value.length>MAX_TEXT)invalid(`${label} text is too long`);return;}
 if(typeof value==='number'){if(!Number.isFinite(value))invalid(`${label} must contain finite JSON numbers`);return;}
 if(!value||typeof value!=='object'||seen.has(value))invalid(`${label} must contain JSON data only`);
 seen.add(value);
 if(Array.isArray(value)){array(value,label);for(const item of value)json(item,label,depth+1,seen);}
 else{object(value,label);if(Object.keys(value).length>200)invalid(`${label} has too many fields`);for(const child of Object.values(value))json(child,label,depth+1,seen);}
 seen.delete(value);
}
function boundedJson(value,label){json(value,label);if(JSON.stringify(value).length>2000000)invalid(`${label} exceeds the JSON size limit`);}
function sourceRefs(state,node,refs,label='sourceRefs'){
 array(refs,label,200);
 if(!refs.length)invalid(`${label} must contain at least one real source`);
 unique(refs,label);
 for(const ref of refs){
  id(ref,label);
  const source=state.sources.find(item=>item.id===ref);
  if(!source)fail('INTERACTION_SOURCE_NOT_FOUND',`Unknown source ${ref}`);
  if(node&&source.kind==='imported_requirement'&&!node.sourceRefs.includes(ref))fail('INTERACTION_SOURCE_MISMATCH',`Source ${ref} does not belong to ${node.id}`);
  if(node&&source.kind!=='imported_requirement'&&source.nodeId!==node.id)fail('INTERACTION_SOURCE_MISMATCH',`Source ${ref} does not belong to ${node.id}`);
 }
 return [...refs];
}
function questionInput(value,label='question'){
 closed(value,['id','text','options','required','category'],label,['id','text']);
 id(value.id,`${label}.id`);text(value.text,`${label}.text`);
 if(value.required!==undefined&&typeof value.required!=='boolean')invalid(`${label}.required must be boolean`);
 if(value.category!==undefined&&!CATEGORIES.includes(value.category))invalid(`${label}.category is not supported`);
 const options=value.options??[];
 array(options,`${label}.options`,20);
 for(const option of options){closed(option,['id','label'],`${label}.option`,['id','label']);id(option.id,`${label}.option.id`);text(option.label,`${label}.option.label`,200);}
 unique(options.map(option=>option.id),`${label}.options`);
 return {id:value.id,text:value.text,options:structuredClone(options),required:value.required??true,...(value.category===undefined?{}:{category:value.category})};
}
function question(value,refs){return {...questionInput(value),status:'open',sourceRefs:[...refs],answer:null};}
function policy(value){if(!POLICIES.includes(value))invalid('policy must be accepted-only or accepted-or-pending');return value;}
function salesProfile(value){if(value!==SALES_PROFILE)invalid(`profile must be ${SALES_PROFILE}`);return value;}
function canonicalOptions(entry){return entry.id==='customer-acceptance'?ACCEPTANCE_OPTIONS:entry.id===SALES_QUESTION?SALES_OPTIONS:null;}
function findNode(state,nodeId){id(nodeId,'nodeId');const result=state.nodes.find(item=>item.id===nodeId);if(!result)fail('INTERACTION_NODE_NOT_FOUND',`Unknown node ${nodeId}`);return result;}
function requireUser(options){if(options?.trustedUser!==true)fail('INTERACTION_FORBIDDEN','This operation requires the trusted human entry point');}
function nextId(items,prefix){let number=1;const ids=new Set(items.map(item=>item.id));while(ids.has(`${prefix}.${number}`))number++;return `${prefix}.${number}`;}
function epochPrefix(state,prefix){
 if(state.interactionEpoch===undefined)return prefix;
 if(typeof state.interactionEpoch!=='string'||!/^e[a-f0-9]{20}$/.test(state.interactionEpoch))invalid('Invalid interaction source epoch');
 return `${prefix}.${state.interactionEpoch}`;
}
function noDuplicate(items,value,label){if(items.some(item=>item.id===value))fail('INTERACTION_DUPLICATE_ID',`${label} ${value} already exists`);}
function findQuestion(node,questionId){id(questionId,'questionId');const entry=node.questions.find(item=>item.id===questionId);if(!entry)fail('INTERACTION_QUESTION_NOT_FOUND',`Unknown question ${questionId}`);return entry;}
function sha256(value,label){if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value))invalid(`${label} must be a SHA-256 hash`);}
function chatProvenance(value){
 const fields=['runId','questionId','answerId','questionEventSeq','dslRevision','sourceIrHash','nodeSemanticHash'];
 closed(value,fields,'chat',fields);id(value.runId,'chat.runId');id(value.questionId,'chat.questionId');text(value.answerId,'chat.answerId',120);
 for(const key of ['questionEventSeq','dslRevision'])if(!Number.isSafeInteger(value[key])||value[key]<(key==='questionEventSeq'?1:0))invalid(`chat.${key} must be a valid revision or event sequence`);
 for(const key of ['sourceIrHash','nodeSemanticHash'])sha256(value[key],`chat.${key}`);
}
function interpretationOptions(value,registered=[]){
 array(value,'interpretation.options',4);if(!value.length)invalid('Interpretations require 1–4 explicit options');
 for(const option of value){
  closed(option,['id','label'],'interpretation.option',['id','label']);id(option.id,'interpretation.option.id');text(option.label,'interpretation.option.label',200);
  if(registered.length&&!registered.some(item=>item.id===option.id&&item.label===option.label))invalid('Interpretations must preserve registered option IDs and labels');
 }
 unique(value.map(option=>option.id),'interpretation.options');
}
function ordinaryFreeSource(state,node,entry,sourceId){
 id(sourceId,'sourceId');const source=state.sources.find(item=>item.id===sourceId);
 if(!source)fail('INTERACTION_SOURCE_NOT_FOUND',`Unknown answer source ${sourceId}`);
 if(source.kind!=='user_answer'||source.nodeId!==node.id||source.questionId!==entry.id||source.optionId!==null||source.interpretationId!==undefined||source.interpretsSourceId!==undefined)fail('INTERACTION_SOURCE_MISMATCH','Interpretations require an ordinary free-text answer for this question');
 return source;
}
function latestFreeSource(state,node,entry,sourceId){
 const source=ordinaryFreeSource(state,node,entry,sourceId);
 const latest=state.sources.findLast(item=>item.kind==='user_answer'&&item.nodeId===node.id&&item.questionId===entry.id);
 if(entry.status!=='open'||entry.answer?.sourceId!==source.id||latest?.id!==source.id)fail('INTERACTION_SOURCE_MISMATCH','Interpretations require the latest open free-text answer');
 return source;
}
function interpretationCurrent(state,interpretation){
 const node=state.nodes.find(item=>item.id===interpretation.nodeId),entry=node?.questions.find(item=>item.id===interpretation.questionId);
 if(!entry||entry.status!=='open'||entry.answer?.sourceId!==interpretation.sourceId||entry.answer.optionId!==null||nodeSemanticHash(node)!==interpretation.semanticHash)return false;
 const latestSource=state.sources.findLast(item=>item.kind==='user_answer'&&item.nodeId===node.id&&item.questionId===entry.id);
 const latestInterpretation=(state.interpretations??[]).findLast(item=>item.nodeId===node.id&&item.questionId===entry.id&&item.sourceId===interpretation.sourceId);
 return latestSource?.id===interpretation.sourceId&&latestInterpretation?.id===interpretation.id;
}
function appendAnswer(state,node,entry,answer){
 const sourceId=nextId(state.sources,epochPrefix(state,'source.answer')),optionId=answer.optionId??null;
 state.sources.push({id:sourceId,kind:'user_answer',nodeId:node.id,questionId:entry.id,...answer,optionId});
 entry.answer={sourceId,optionId,text:answer.text};entry.status=optionId===null?'open':'answered';
 if(entry.id==='customer-acceptance'){
  if(node.binding?.kind!=='quotation')invalid('Customer acceptance answers require a quotation binding');
  if(optionId!==null)node.binding.policy=policy(optionId);
  node.binding.confirmed=optionId!==null;
  const assumption=node.assumptions.find(item=>item.id==='customer-acceptance');
  assumption.policy=node.binding.policy;assumption.confirmed=node.binding.confirmed;
 }else if(entry.id===SALES_QUESTION){
  if(node.binding?.kind!=='sales-inventory')invalid('Sales profile answers require a sales-inventory binding');
  if(optionId!==null)salesProfile(optionId);
  node.binding.confirmed=optionId!==null;
  const assumption=node.assumptions.find(item=>item.id===SALES_QUESTION);
  assumption.profile=node.binding.profile;assumption.confirmed=node.binding.confirmed;
 }
}

/** Import existing Requirement IR without freezing it or inferring executable policy. */
export function createInteractionState(requirementIr,{allowEmpty=false}={}){
 object(requirementIr,'requirementIr');
 boundedJson(requirementIr,'requirementIr');
 const state={schema:SCHEMA,sources:[],nodes:[],proposals:[],interpretations:[]};
 const refs=new Map();
 if(typeof requirementIr.originalText==='string'&&requirementIr.originalText.trim()){
  text(requirementIr.originalText,'originalText');
  state.sources.push({id:'source.original',kind:'imported_requirement',text:requirementIr.originalText,sourceRef:'context.original'});
 }
 for(const [roundIndex,round] of array(requirementIr.sourceRounds,'sourceRounds',500).entries()){
  object(round,'source round');
  const roundNumber=round.round??roundIndex+1;
  if(!Number.isSafeInteger(roundNumber)||roundNumber<1||roundNumber>1000000)invalid('source round number must be a positive integer');
  for(const [pointIndex,point] of array(round.points,'source points',500).entries()){
   text(point,'source point');
   const ref=`${roundNumber}.${pointIndex+1}`;
   if(refs.has(ref))fail('INTERACTION_DUPLICATE_ID',`Duplicate source reference ${ref}`);
   const sourceId=`source.r${roundNumber}.p${pointIndex+1}`;
   refs.set(ref,sourceId);
   state.sources.push({id:sourceId,kind:'imported_requirement',text:point,sourceRef:ref});
  }
 }
 // Nonfunctional obligations and assumptions remain reviewable source clauses;
 // importing them never grants executable semantics or confirms an assumption.
 for(const field of ['qualityBaseline','assumptions','dataFacts','outOfScope']){
  const values=requirementIr[field];
  if(values===undefined)continue;
  for(const [index,value] of array(values,field,500).entries()){
   const content=typeof value==='string'?value:JSON.stringify(value);
   text(content,field);
   state.sources.push({id:`source.context.${field}.${index+1}`,kind:'imported_requirement',text:`${field}: ${content}`,sourceRef:`context.${field}.${index+1}`});
  }
 }
 for(const requirement of array(requirementIr.requirements,'requirements',500)){
  object(requirement,'requirement');
  if(requirement.status==='obsolete')continue;
  id(requirement.id,'requirement.id');
  if(!/^REQ-\d+$/.test(requirement.id))invalid('Requirement nodes must retain a REQ-numeric ID');
  noDuplicate(state.nodes,requirement.id,'node');
  text(requirement.title,'requirement.title',500);
  const mapped=array(requirement.sourceRefs,'requirement.sourceRefs',200).map(ref=>{
   text(ref,'requirement source reference',128);
   if(!refs.has(ref))fail('INTERACTION_SOURCE_NOT_FOUND',`Requirement ${requirement.id} references unknown source ${ref}`);
   return refs.get(ref);
  });
  if(!mapped.length)invalid(`Requirement ${requirement.id} needs sourceRefs`);
  unique(mapped,'requirement.sourceRefs');
  const rules=array(requirement.rules??[],'requirement.rules',500).map((rule,index)=>({id:`${requirement.id}.rule.${index+1}`,text:text(rule,'requirement rule'),sourceRefs:[...mapped]}));
  const statement=requirement.statement??requirement.title;
  text(statement,'requirement.statement');
  const acceptance=requirement.acceptance??null;
  if(acceptance!==null)text(acceptance,'requirement.acceptance');
  state.nodes.push({id:requirement.id,title:requirement.title,statement,acceptance,sourceRefs:mapped,rules,examples:[],questions:[],assumptions:[],binding:null,presentation:{convertLabel:'转为订单'}});
 }
 if(!allowEmpty&&!state.nodes.length)invalid('At least one active sourced requirement is required');
 validateState(state);
 return state;
}

/** Semantic identity deliberately excludes presentation and view-only derived properties. */
export function nodeSemanticHash(node){
 object(node,'node');
 const {presentation,semanticHash,presentationHash,readiness,...semantic}=node;
 return hash(semantic);
}
export function nodePresentationHash(node){object(node,'node');return hash(node.presentation??{});}

function readiness(node){
 const blockers=[];
 if(!node.binding)blockers.push('No executable quotation binding');
 if(node.binding&&!node.binding.confirmed)blockers.push(node.binding.kind==='sales-inventory'?'Sales and inventory profile is unconfirmed':'Customer acceptance policy is unconfirmed');
 for(const entry of node.questions)if(entry.required&&entry.status!=='answered')blockers.push(`Unresolved question: ${entry.id}`);
 return {exploration:node.binding?'ready':'blocked',development:blockers.length?'blocked':'ready',blockers,scope:node.binding?.kind==='sales-inventory'?'sales-inventory-slice':node.binding?'quotation-slice':'unbound',sourceCoverage:'unassessed'};
}

export function interactionView(state,revision){
 if(!state)return {initialized:false,revision:revision??null,sources:[],nodes:[],proposals:[],interpretations:[]};
 validateState(state);
 const result=structuredClone(state);
 const interpretations=(result.interpretations??[]).map(item=>{
  const confirmation=result.sources.find(source=>source.kind==='user_answer'&&source.interpretationId===item.id);
  return {...item,current:interpretationCurrent(result,item),status:confirmation?'confirmed':'pending',...(confirmation?{confirmedAnswerSourceId:confirmation.id}:{})};
 });
 return {...result,initialized:true,revision:revision??null,interpretations,nodes:result.nodes.map(node=>({...node,semanticHash:nodeSemanticHash(node),presentationHash:nodePresentationHash(node),readiness:readiness(node)}))};
}

const OP_FIELDS={
 'bind-quotation':['op','nodeId'],
 'bind-sales-inventory':['op','nodeId'],
 answer:['op','nodeId','questionId','optionId','text','chat'],
 'propose-interpretation':['op','nodeId','questionId','sourceId','options','reason'],
 'confirm-interpretation':['op','interpretationId','optionId'],
 'capture-feedback':['op','nodeId','sourceId','text','context'],
 propose:['op','nodeId','sourceId','route','change','reason'],
 'apply-proposal':['op','proposalId'],
 'add-example':['op','nodeId','example','sourceRefs'],
 'add-question':['op','nodeId','question','sourceRefs'],
};
function presentationLabels(value,path='presentation.operationLabels'){
 if(value===undefined)return;
 if(!value||typeof value!=='object'||Array.isArray(value))invalid(`${path} must be an object`);
 const keys=Object.keys(value);
 if(keys.some(key=>!SALES_OPERATION_KEYS.includes(key)))invalid(`${path} contains an unregistered operation`);
 if(!keys.length)invalid(`${path} must contain at least one operation`);
 for(const key of keys)text(value[key],`${path}.${key}`,120);
}
function validateChange(route,change){
 if(route==='presentation'){
  closed(change,['convertLabel','operationLabels'],'change',[]);
  if(change.convertLabel!==undefined)text(change.convertLabel,'change.convertLabel',120);
  presentationLabels(change.operationLabels,'change.operationLabels');
  if(change.convertLabel===undefined&&change.operationLabels===undefined)invalid('presentation change must provide a label');
 }
 else if(route==='business'){closed(change,['policy'],'change',['policy']);policy(change.policy);}
 else if(route==='clarification'){closed(change,['question'],'change',['question']);questionInput(change.question,'change.question');if(['customer-acceptance',SALES_QUESTION].includes(change.question.id))invalid(`${change.question.id} is reserved for its canonical execution binding`);}
 else if(route==='unsupported'){closed(change,['description'],'change',['description']);text(change.description,'change.description');}
 else fail('INTERACTION_UNSUPPORTED',`Unsupported proposal route ${String(route)}`);
}

/** All writes return an independent snapshot; rejected operations leave the input untouched. */
export function applyInteractionOperation(state,operation,options={trustedUser:false}){
 object(operation,'operation');
 if(typeof operation.op!=='string'||!Object.hasOwn(OP_FIELDS,operation.op))fail('INTERACTION_UNSUPPORTED',`Unsupported interaction operation ${String(operation.op)}`);
 closed(operation,OP_FIELDS[operation.op],'operation',['op']);
 boundedJson(operation,'operation');
 validateState(state);
 const result=structuredClone(state);
 result.interpretations??=[];
 if(['bind-sales-inventory','answer','capture-feedback','apply-proposal','confirm-interpretation'].includes(operation.op))requireUser(options);
 const node=['apply-proposal','confirm-interpretation'].includes(operation.op)?null:findNode(result,operation.nodeId);
 if(operation.op==='bind-quotation'){
  if(node.binding)fail('INTERACTION_ALREADY_BOUND',`${node.id} already has a binding`);
  if(node.questions.some(entry=>entry.id==='customer-acceptance')||node.assumptions.some(entry=>entry.id==='customer-acceptance'))fail('INTERACTION_DUPLICATE_ID','customer-acceptance is reserved for the quotation binding');
  node.binding={kind:'quotation',policy:'accepted-only',confirmed:false};
  node.assumptions.push({id:'customer-acceptance',text:'探索暂按仅客户已接受的报价可转单；业务政策尚未确认。',policy:'accepted-only',confirmed:false,sourceRefs:[...node.sourceRefs]});
  node.questions.push(question({id:'customer-acceptance',text:'客户尚未确认的报价能否转成订单？',category:'business',required:true,options:ACCEPTANCE_OPTIONS},node.sourceRefs));
 }else if(operation.op==='bind-sales-inventory'){
  if(node.binding)fail('INTERACTION_ALREADY_BOUND',`${node.id} already has a binding`);
  if(node.questions.some(entry=>entry.id===SALES_QUESTION)||node.assumptions.some(entry=>entry.id===SALES_QUESTION))fail('INTERACTION_DUPLICATE_ID',`${SALES_QUESTION} is reserved for the sales-inventory binding`);
  node.binding={kind:'sales-inventory',profile:SALES_PROFILE,confirmed:false};
  node.assumptions.push({id:SALES_QUESTION,text:'销售和库存的固定流程暂供探索，尚未由用户独立确认；客户接受等业务事实由运行原型单独记录。',profile:SALES_PROFILE,confirmed:false,sourceRefs:[...node.sourceRefs]});
  node.questions.push(question({id:SALES_QUESTION,text:`是否确认此销售与库存固定流程：${SALES_OPTIONS[0].label}？`,category:'business',required:true,options:SALES_OPTIONS},node.sourceRefs));
 }else if(operation.op==='answer'){
  id(operation.questionId,'questionId');text(operation.text,'answer.text');
  const entry=findQuestion(node,operation.questionId);
  const optionId=operation.optionId??null;
  if(optionId!==null){id(optionId,'optionId');if(!entry.options.some(option=>option.id===optionId))invalid('Answer must select a registered option');}
  if(operation.chat!==undefined)chatProvenance(operation.chat);
  appendAnswer(result,node,entry,{text:operation.text,optionId,...(operation.chat===undefined?{}:{chat:structuredClone(operation.chat)})});
 }else if(operation.op==='propose-interpretation'){
  const entry=findQuestion(node,operation.questionId),source=latestFreeSource(result,node,entry,operation.sourceId);
  interpretationOptions(operation.options,canonicalOptions(entry)??entry.options);text(operation.reason,'interpretation.reason');
  result.interpretations.push({id:nextId(result.interpretations,epochPrefix(result,'interpretation')),nodeId:node.id,questionId:entry.id,sourceId:source.id,options:structuredClone(operation.options),reason:operation.reason,semanticHash:nodeSemanticHash(node)});
 }else if(operation.op==='confirm-interpretation'){
  id(operation.interpretationId,'interpretationId');id(operation.optionId,'optionId');
  const interpretation=result.interpretations.find(item=>item.id===operation.interpretationId);
  if(!interpretation)fail('INTERACTION_INTERPRETATION_NOT_FOUND',`Unknown interpretation ${operation.interpretationId}`);
  if(!interpretationCurrent(result,interpretation))fail('INTERACTION_STALE_INTERPRETATION','The answer, node or interpretation changed after this candidate was created');
  const target=findNode(result,interpretation.nodeId),entry=findQuestion(target,interpretation.questionId);
  latestFreeSource(result,target,entry,interpretation.sourceId);
  const chosen=interpretation.options.find(item=>item.id===operation.optionId);
  if(!chosen)invalid('Confirmation must select a proposed interpretation option');
  interpretationOptions(interpretation.options,canonicalOptions(entry)??entry.options);
  if(!entry.options.length)entry.options=structuredClone(interpretation.options);
  appendAnswer(result,target,entry,{text:chosen.label,optionId:chosen.id,interpretationId:interpretation.id,interpretsSourceId:interpretation.sourceId});
 }else if(operation.op==='capture-feedback'){
  id(operation.sourceId,'sourceId');text(operation.text,'feedback.text');object(operation.context,'feedback.context');
  noDuplicate(result.sources,operation.sourceId,'source');
  result.sources.push({id:operation.sourceId,kind:'user_feedback',nodeId:node.id,text:operation.text,context:structuredClone(operation.context)});
 }else if(operation.op==='propose'){
  id(operation.sourceId,'sourceId');text(operation.reason,'proposal.reason');
  const source=result.sources.find(item=>item.id===operation.sourceId);
  if(!source)fail('INTERACTION_SOURCE_NOT_FOUND',`Unknown feedback source ${operation.sourceId}`);
  if(source.kind!=='user_feedback'||source.nodeId!==node.id)fail('INTERACTION_SOURCE_MISMATCH','Proposal source must be actual feedback for this node');
  validateChange(operation.route,operation.change);
  if(['presentation','business'].includes(operation.route)&&!node.binding)fail('INTERACTION_UNSUPPORTED','Quotation proposals require an executable binding');
  if(operation.route==='business'&&node.binding?.kind!=='quotation')fail('INTERACTION_UNSUPPORTED','Legacy business policy proposals require a quotation binding');
  if(operation.route==='clarification')noDuplicate(node.questions,operation.change.question.id,'question');
  result.proposals.push({id:nextId(result.proposals,epochPrefix(result,'proposal')),nodeId:node.id,sourceId:source.id,route:operation.route,change:structuredClone(operation.change),reason:operation.reason,semanticHash:nodeSemanticHash(node),presentationHash:nodePresentationHash(node),status:'pending'});
 }else if(operation.op==='apply-proposal'){
  id(operation.proposalId,'proposalId');
  const proposal=result.proposals.find(item=>item.id===operation.proposalId);
  if(!proposal)fail('INTERACTION_PROPOSAL_NOT_FOUND',`Unknown proposal ${operation.proposalId}`);
  if(proposal.status!=='pending')fail('INTERACTION_PROPOSAL_APPLIED','Proposal is already applied');
  const target=findNode(result,proposal.nodeId);
  if(proposal.semanticHash!==nodeSemanticHash(target)||proposal.presentationHash!==nodePresentationHash(target))fail('INTERACTION_STALE_PROPOSAL','The node changed after this proposal was created');
  if(proposal.route==='unsupported')fail('INTERACTION_UNSUPPORTED','This proposal is outside the supported executable slice');
  if(proposal.route==='presentation'){
   if(proposal.change.convertLabel!==undefined)target.presentation.convertLabel=proposal.change.convertLabel;
   if(proposal.change.operationLabels!==undefined)target.presentation.operationLabels={...(target.presentation.operationLabels??{}),...proposal.change.operationLabels};
  }
  else if(proposal.route==='business'){
   if(target.binding?.kind!=='quotation')fail('INTERACTION_UNSUPPORTED','Legacy business policy proposals require a quotation binding');
   target.binding.policy=proposal.change.policy;target.binding.confirmed=false;
   const acceptance=target.questions.find(item=>item.id==='customer-acceptance');
   acceptance.status='open';acceptance.answer=null;
   const assumption=target.assumptions.find(item=>item.id==='customer-acceptance');
   assumption.policy=proposal.change.policy;assumption.confirmed=false;
   assumption.text='反馈提出的新客户接受政策暂供探索，需独立回答澄清问题后确认。';
   assumption.sourceRefs=[proposal.sourceId];
  }else if(proposal.route==='clarification'){
   noDuplicate(target.questions,proposal.change.question.id,'question');
   target.questions.push(question(proposal.change.question,[proposal.sourceId]));
  }
  proposal.status='applied';
 }else if(operation.op==='add-question'){
  const entry=questionInput(operation.question);
  if(entry.id==='customer-acceptance')invalid('customer-acceptance is reserved for quotation binding');
  if(entry.id===SALES_QUESTION)invalid(`${SALES_QUESTION} is reserved for sales-inventory binding`);
  noDuplicate(node.questions,entry.id,'question');
  node.questions.push(question(entry,sourceRefs(result,node,operation.sourceRefs)));
 }else if(operation.op==='add-example'){
  closed(operation.example,['id','given','when','then'],'example',['id','given','when','then']);
  id(operation.example.id,'example.id');for(const key of ['given','when','then'])text(operation.example[key],`example.${key}`);
  noDuplicate(node.examples,operation.example.id,'example');
  node.examples.push({...structuredClone(operation.example),sourceRefs:sourceRefs(result,node,operation.sourceRefs)});
 }
 validateState(result);
 return result;
}

// A saved DSL snapshot is data, so validate every closed record again before consuming it.
// Host metadata such as sourceIrHash remains outside this language's authored records.
function validateState(state){
 object(state,'state');
 if(state.schema!==SCHEMA)invalid('Unknown interaction schema');
 boundedJson(state,'state');
 array(state.sources,'sources');array(state.nodes,'nodes',500);array(state.proposals,'proposals');array(state.interpretations===undefined?[]:state.interpretations,'interpretations');
 for(const list of [state.sources,state.nodes,state.proposals,state.interpretations??[]])unique(list.map(item=>item?.id),'state collection');
 for(const source of state.sources){
  const allowed=source?.kind==='imported_requirement'?['id','kind','text','sourceRef']:source?.kind==='user_feedback'?['id','kind','text','nodeId','context']:source?.kind==='user_answer'?['id','kind','text','nodeId','questionId','optionId','interpretationId','interpretsSourceId','chat']:null;
  if(!allowed)invalid('Unsupported source kind');
  closed(source,allowed,'source',['id','kind','text']);id(source.id,'source.id');text(source.text,'source.text');
  if(source.kind==='imported_requirement'){if(source.sourceRef!==undefined)text(source.sourceRef,'source.sourceRef',128);}
  else{id(source.nodeId,'source.nodeId');if(!state.nodes.some(node=>node.id===source.nodeId))fail('INTERACTION_NODE_NOT_FOUND','Source refers to an unknown node');}
  if(source.kind==='user_feedback')object(source.context,'source.context');
  if(source.kind==='user_answer'){
   id(source.questionId,'source.questionId');if(source.optionId!==null)id(source.optionId,'source.optionId');
   findQuestion(findNode(state,source.nodeId),source.questionId);
   if(source.chat!==undefined)chatProvenance(source.chat);
   if(Object.hasOwn(source,'interpretationId')!==Object.hasOwn(source,'interpretsSourceId'))invalid('Confirmation provenance must include both interpretationId and interpretsSourceId');
   if(source.interpretationId!==undefined){id(source.interpretationId,'source.interpretationId');id(source.interpretsSourceId,'source.interpretsSourceId');}
  }
 }
 for(const node of state.nodes){
  closed(node,['id','title','statement','acceptance','sourceRefs','rules','examples','questions','assumptions','binding','presentation'],'node',['id','title','sourceRefs','rules','examples','questions','assumptions','binding','presentation']);
  id(node.id,'node.id');if(!/^REQ-\d+$/.test(node.id))invalid('Node must retain its imported REQ ID');text(node.title,'node.title',500);
  if(node.statement!==undefined)text(node.statement,'node.statement');if(node.acceptance!==null&&node.acceptance!==undefined)text(node.acceptance,'node.acceptance');
  sourceRefs(state,null,node.sourceRefs);
  if(node.sourceRefs.some(ref=>state.sources.find(source=>source.id===ref)?.kind!=='imported_requirement'))invalid('Node sourceRefs must refer to imported requirements');
  for(const key of ['rules','examples','questions','assumptions']){array(node[key],key,500);unique(node[key].map(item=>item?.id),key);}
  for(const rule of node.rules){closed(rule,['id','text','sourceRefs'],'rule',['id','text','sourceRefs']);id(rule.id,'rule.id');text(rule.text,'rule.text');sourceRefs(state,node,rule.sourceRefs);}
  for(const example of node.examples){closed(example,['id','given','when','then','sourceRefs'],'example',['id','given','when','then','sourceRefs']);id(example.id,'example.id');for(const key of ['given','when','then'])text(example[key],`example.${key}`);sourceRefs(state,node,example.sourceRefs);}
  for(const entry of node.questions){
   closed(entry,['id','text','options','required','category','status','sourceRefs','answer'],'question',['id','text','options','required','status','sourceRefs','answer']);
   questionInput(Object.fromEntries(Object.entries(entry).filter(([key])=>['id','text','options','required','category'].includes(key))));
   sourceRefs(state,node,entry.sourceRefs);
   if(!['open','answered'].includes(entry.status))invalid('Question status is invalid');
   if(entry.answer!==null){
    closed(entry.answer,['sourceId','optionId','text'],'answer',['sourceId','optionId','text']);id(entry.answer.sourceId,'answer.sourceId');text(entry.answer.text,'answer.text');
    const source=state.sources.find(item=>item.id===entry.answer.sourceId);
    if(source?.kind!=='user_answer'||source.nodeId!==node.id||source.questionId!==entry.id||source.text!==entry.answer.text||source.optionId!==entry.answer.optionId)fail('INTERACTION_SOURCE_MISMATCH','Question answer must preserve its human source');
    if(entry.answer.optionId!==null&&!entry.options.some(option=>option.id===entry.answer.optionId))invalid('Question answer uses an unregistered option');
   }
   if(entry.status==='answered'&&(!entry.answer||entry.answer.optionId===null))invalid('Answered question requires a registered human answer');
  }
  for(const assumption of node.assumptions){
   const sales=assumption.id===SALES_QUESTION,fields=['id','text',sales?'profile':'policy','confirmed','sourceRefs'];
   closed(assumption,fields,'assumption',fields);id(assumption.id,'assumption.id');text(assumption.text,'assumption.text');
   if(sales)salesProfile(assumption.profile);else policy(assumption.policy);
   if(typeof assumption.confirmed!=='boolean')invalid('Assumption confirmation must be boolean');sourceRefs(state,node,assumption.sourceRefs);
  }
  closed(node.presentation,['convertLabel','operationLabels'],'presentation',['convertLabel']);text(node.presentation.convertLabel,'presentation.convertLabel',120);presentationLabels(node.presentation.operationLabels);
  if(node.binding!==null){
   if(!['quotation','sales-inventory'].includes(node.binding.kind))invalid('Unsupported binding kind');
   const sales=node.binding.kind==='sales-inventory',valueField=sales?'profile':'policy',fields=['kind',valueField,'confirmed'];
   closed(node.binding,fields,'binding',fields);
   if(sales)salesProfile(node.binding.profile);else policy(node.binding.policy);
   if(typeof node.binding.confirmed!=='boolean')invalid('Binding confirmation must be boolean');
   const questionId=sales?SALES_QUESTION:'customer-acceptance',options=sales?SALES_OPTIONS:ACCEPTANCE_OPTIONS;
   const acceptance=node.questions.find(entry=>entry.id===questionId),assumption=node.assumptions.find(entry=>entry.id===questionId);
   if(!acceptance||!assumption||!acceptance.required||acceptance.options.length!==options.length||!options.every(option=>acceptance.options.some(item=>item.id===option.id&&item.label===option.label)))invalid('Binding requires its canonical confirmation question and explicit assumption');
   if(assumption[valueField]!==node.binding[valueField]||assumption.confirmed!==node.binding.confirmed)invalid('Assumption and binding must agree');
   if(node.binding.confirmed&&(acceptance.status!=='answered'||acceptance.answer?.optionId!==node.binding[valueField]))invalid('Confirmed binding requires its matching registered human answer');
  }
 }
 for(const interpretation of state.interpretations??[]){
  const fields=['id','nodeId','questionId','sourceId','options','reason','semanticHash'];
  closed(interpretation,fields,'interpretation',fields);id(interpretation.id,'interpretation.id');text(interpretation.reason,'interpretation.reason');sha256(interpretation.semanticHash,'interpretation.semanticHash');
  const node=findNode(state,interpretation.nodeId),entry=findQuestion(node,interpretation.questionId);
  ordinaryFreeSource(state,node,entry,interpretation.sourceId);
  // Generic options can have been registered by a later confirmed candidate. Old
  // alternatives remain history; registered-option matching is enforced on writes.
  interpretationOptions(interpretation.options,canonicalOptions(entry)??[]);
 }
 const confirmedInterpretations=new Set();
 for(const source of state.sources.filter(item=>item.kind==='user_answer'&&item.interpretationId!==undefined)){
  const interpretation=(state.interpretations??[]).find(item=>item.id===source.interpretationId);
  const chosen=interpretation?.options.find(item=>item.id===source.optionId);
  const registered=findQuestion(findNode(state,source.nodeId),source.questionId).options.some(item=>item.id===source.optionId&&item.label===source.text);
  if(!interpretation||interpretation.nodeId!==source.nodeId||interpretation.questionId!==source.questionId||interpretation.sourceId!==source.interpretsSourceId||!chosen||chosen.label!==source.text||!registered||confirmedInterpretations.has(source.interpretationId))fail('INTERACTION_SOURCE_MISMATCH','Confirmation must preserve its original answer and exact interpretation selection');
  confirmedInterpretations.add(source.interpretationId);
 }
 for(const proposal of state.proposals){
  closed(proposal,['id','nodeId','sourceId','route','change','reason','semanticHash','presentationHash','status'],'proposal',['id','nodeId','sourceId','route','change','reason','semanticHash','presentationHash','status']);
  id(proposal.id,'proposal.id');const node=findNode(state,proposal.nodeId);id(proposal.sourceId,'proposal.sourceId');text(proposal.reason,'proposal.reason');
  const source=state.sources.find(item=>item.id===proposal.sourceId);
  if(source?.kind!=='user_feedback'||source.nodeId!==node.id)fail('INTERACTION_SOURCE_MISMATCH','Proposal source is not feedback for its node');
  validateChange(proposal.route,proposal.change);
  if(proposal.route==='business'&&node.binding?.kind==='sales-inventory')fail('INTERACTION_UNSUPPORTED','Legacy business policy proposals require a quotation binding');
  for(const key of ['semanticHash','presentationHash'])if(typeof proposal[key]!=='string'||!/^[a-f0-9]{64}$/.test(proposal[key]))invalid(`proposal.${key} must be a SHA-256 hash`);
  if(!['pending','applied'].includes(proposal.status))invalid('Proposal status is invalid');
 }
}

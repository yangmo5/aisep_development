// A rebase is a closed, reviewable transformation of imported requirements. The
// host supplies human authority, immutable source bytes and the revision-store CAS.
import {hash} from '../hash.mjs';
import {createInteractionState,applyInteractionOperation,interactionView} from './model.mjs';

const SCHEMA='aisep-interaction-rebase/1';
const ID=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SHA256=/^[a-f0-9]{64}$/;
const PIN_FIELDS=['id','baseRevision','baseStateHash','oldSourceIrHash','newSourceIrHash'];
const CANDIDATE_FIELDS=['schema',...PIN_FIELDS,'preparedRevision','rows','contextChanges','candidateHash'];
const ROW_FIELDS=['nodeId','kind','allowedDecisions','reason','changes','before','after'];
const ALLOWED={unchanged:['retain','reset'],changed:['reset'],added:['import'],removed:['retire']};
const LIFECYCLE=new Set(['requirements','sourceRounds','schema','version','status','frozenAt','frozenHash','updatedAt']);

function fail(code,message){const error=new Error(`${code}: ${message}`);error.code=code;throw error;}
const invalid=message=>fail('INTERACTION_REBASE_INVALID',message);
function object(value,label){if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))invalid(`${label} must be a plain JSON object`);return value;}
function closed(value,fields,label){object(value,label);if(Object.keys(value).some(key=>!fields.includes(key))||fields.some(key=>!Object.hasOwn(value,key)))invalid(`${label} must contain exactly ${fields.join(', ')}`);}
function text(value,label,max=20000){if(typeof value!=='string'||!value.trim()||value.length>max)invalid(`${label} must be nonempty text of at most ${max} characters`);}
function id(value,label){if(typeof value!=='string'||!ID.test(value))invalid(`${label} must be a safe identifier`);}
function array(value,label,max=5000){if(!Array.isArray(value)||value.length>max)invalid(`${label} must be an array of at most ${max} items`);}
function json(value,label,depth=0,seen=new Set()){
 if(depth>32)invalid(`${label} nesting exceeds 32 levels`);
 if(value===null||typeof value==='boolean')return;
 if(typeof value==='string'){if(value.length>20000)invalid(`${label} text is too long`);return;}
 if(typeof value==='number'){if(!Number.isSafeInteger(value)||Object.is(value,-0))invalid(`${label} requires safe integer JSON numbers`);return;}
 if(!value||typeof value!=='object'||seen.has(value))invalid(`${label} must contain JSON data only`);
 seen.add(value);
 if(Array.isArray(value)){array(value,label);for(const item of value)json(item,label,depth+1,seen);}
 else{object(value,label);if(Object.keys(value).length>200)invalid(`${label} has too many fields`);for(const child of Object.values(value))json(child,label,depth+1,seen);}
 seen.delete(value);
}
function bounded(value,label){json(value,label);if(JSON.stringify(value).length>2000000)invalid(`${label} exceeds the JSON size limit`);}
// Requirement records are compared exactly: unlike semantic hash canonicalization,
// even unknown ordered arrays and sourceRef order remain visible to the reviewer.
function exact(value){if(Array.isArray(value))return '['+value.map(exact).join(',')+']';if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+exact(value[key])).join(',')+'}';return JSON.stringify(value);}
const same=(left,right)=>exact(left)===exact(right);
function numericIds(left,right){const a=BigInt(left.slice(4)),b=BigInt(right.slice(4));return a<b?-1:a>b?1:left<right?-1:left>right?1:0;}
function pins(value){
 closed(value,PIN_FIELDS,'rebase pins');id(value.id,'id');
 if(!Number.isSafeInteger(value.baseRevision)||value.baseRevision<0||value.baseRevision>=Number.MAX_SAFE_INTEGER)invalid('baseRevision must allow a next safe integer revision');
 for(const key of ['baseStateHash','oldSourceIrHash','newSourceIrHash'])if(!SHA256.test(value[key]??''))invalid(`${key} must be a SHA-256 hash`);
}
function imported(ir){
 const state=createInteractionState(ir,{allowEmpty:true});
 const sources=new Map(state.sources.filter(source=>source.sourceRef!==undefined).map(source=>[source.sourceRef,source.text]));
 const records=new Map(ir.requirements.filter(requirement=>requirement.status!=='obsolete').map(requirement=>[requirement.id,{requirement:structuredClone(requirement),sources:requirement.sourceRefs.map(ref=>({ref,text:sources.get(ref)}))}]));
 return {state,records,context:Object.fromEntries(Object.entries(ir).filter(([key])=>!LIFECYCLE.has(key)))};
}
function assertBaseline(state,old){
 const ids=state.nodes.map(node=>node.id).sort(numericIds),expected=old.state.nodes.map(node=>node.id).sort(numericIds);
 if(!same(ids,expected))fail('INTERACTION_REBASE_BASE_MISMATCH','The old source snapshot does not describe the active requirement IDs');
 for(const node of state.nodes){
  const original=old.state.nodes.find(item=>item.id===node.id);
  const fields=item=>({id:item.id,title:item.title,statement:item.statement??null,acceptance:item.acceptance??null,rules:item.rules.map(rule=>({id:rule.id,text:rule.text}))});
  const sources=node.sourceRefs.map(ref=>{const source=state.sources.find(item=>item.id===ref);return {ref:source.sourceRef??null,text:source.text};});
  if(!same(fields(node),fields(original))||!same(sources,old.records.get(node.id).sources))fail('INTERACTION_REBASE_BASE_MISMATCH',`The old source snapshot does not match imported fields or sources for ${node.id}`);
 }
}
function changedFields(before,after,globalChanged){
 const changes=[];
 for(const key of [...new Set([...Object.keys(before.requirement),...Object.keys(after.requirement)])].sort())if(!same(before.requirement[key],after.requirement[key]))changes.push(`requirement.${key}`);
 if(!same(before.sources,after.sources))changes.push('sources');
 if(globalChanged)changes.push('globalContext');
 return changes;
}

/** Pure preparation; saving the review and verifying the raw byte pins is a host operation. */
export function createRebaseCandidate(state,oldIr,newIr,options){
 pins(options);interactionView(state,options.baseRevision);bounded(oldIr,'old source');bounded(newIr,'new source');
 if(state.sourceIrHash!==options.oldSourceIrHash)fail('INTERACTION_REBASE_SOURCE_MISMATCH','The review must pin the active source hash');
 const before=imported(oldIr),after=imported(newIr);assertBaseline(state,before);
 const contextChanges={fields:[...new Set([...Object.keys(before.context),...Object.keys(after.context)])].sort().filter(key=>!same(before.context[key],after.context[key])),before:structuredClone(before.context),after:structuredClone(after.context)};
 const globalChanged=contextChanges.fields.length>0;
 const rows=[...new Set([...before.records.keys(),...after.records.keys()])].sort(numericIds).map(nodeId=>{
  const previous=before.records.get(nodeId)??null,next=after.records.get(nodeId)??null;
  const changes=previous&&next?changedFields(previous,next,globalChanged):[previous?'requirement.removed':'requirement.added'];
  const kind=!previous?'added':!next?'removed':changes.length?'changed':'unchanged';
  const reason={unchanged:'导入的需求记录、关联来源原文与全局语义上下文一致；可保留已确认事实，或主动重新澄清。',changed:'导入的需求或来源上下文已改变；必须重新澄清，先前的业务确认只保存在历史中。',added:'这是新增的需求 ID；从未绑定、未确认的需求节点开始。',removed:'此需求 ID 已删除或标记为 obsolete；从当前活动模型移除，历史由宿主归档。'}[kind];
  return {nodeId,kind,allowedDecisions:[...ALLOWED[kind]],reason,changes,before:previous,after:next};
 });
 const candidate={schema:SCHEMA,...structuredClone(options),preparedRevision:options.baseRevision+1,rows,contextChanges};
 bounded(candidate,'rebase candidate');return {...candidate,candidateHash:hash(candidate)};
}

function validateCandidate(candidate){
 closed(candidate,CANDIDATE_FIELDS,'rebase candidate');bounded(candidate,'rebase candidate');
 if(candidate.schema!==SCHEMA)invalid('Unsupported rebase candidate schema');
 pins(Object.fromEntries(PIN_FIELDS.map(key=>[key,candidate[key]])));
 if(candidate.preparedRevision!==candidate.baseRevision+1)invalid('preparedRevision must immediately follow baseRevision');
 closed(candidate.contextChanges,['fields','before','after'],'contextChanges');
 object(candidate.contextChanges.before,'contextChanges.before');object(candidate.contextChanges.after,'contextChanges.after');
 array(candidate.contextChanges.fields,'contextChanges.fields',400);
 for(const field of candidate.contextChanges.fields)if(typeof field!=='string'||field.length>512)invalid('Context fields must be bounded JSON keys');
 if(!same(candidate.contextChanges.fields,[...new Set(candidate.contextChanges.fields)].sort()))invalid('Context fields must be unique and sorted');
 array(candidate.rows,'rows',1000);
 for(const row of candidate.rows){
  closed(row,ROW_FIELDS,'review row');id(row.nodeId,'row.nodeId');if(!/^REQ-\d+$/.test(row.nodeId))invalid('Review rows must retain a REQ numeric ID');
  if(!Object.hasOwn(ALLOWED,row.kind))invalid('Unsupported review row kind');
  if(!same(row.allowedDecisions,ALLOWED[row.kind]))invalid('Review decisions must match the row kind');
  text(row.reason,'row.reason',2000);array(row.changes,'row.changes',500);for(const change of row.changes)text(change,'row change',512);
  for(const side of ['before','after'])if(row[side]!==null){
   closed(row[side],['requirement','sources'],`row.${side}`);object(row[side].requirement,`row.${side}.requirement`);
   if(row[side].requirement.id!==row.nodeId)invalid('Review snapshots must retain their row ID');
   array(row[side].sources,`row.${side}.sources`,200);
   for(const source of row[side].sources){closed(source,['ref','text'],'review source');text(source.ref,'review source ref',128);text(source.text,'review source text');}
  }
 }
 if(!SHA256.test(candidate.candidateHash??''))invalid('candidateHash must be a SHA-256 hash');
 const {candidateHash,...content}=candidate;
 if(hash(content)!==candidateHash)fail('INTERACTION_REBASE_CANDIDATE_MISMATCH','The review content no longer matches its hash');
}
function decisionsFor(candidate,decisions){
 array(decisions,'decisions',1000);const result=new Map();
 for(const decision of decisions){
  closed(decision,['nodeId','decision','reason'],'decision');id(decision.nodeId,'decision.nodeId');text(decision.reason,'decision.reason',2000);
  const row=candidate.rows.find(item=>item.nodeId===decision.nodeId);
  if(!row||result.has(decision.nodeId)||!row.allowedDecisions.includes(decision.decision))fail('INTERACTION_REBASE_DECISION_INVALID','Each row requires exactly one explicitly allowed decision');
  result.set(decision.nodeId,decision.decision);
 }
 if(result.size!==candidate.rows.length)fail('INTERACTION_REBASE_DECISION_INVALID','Every review row requires an explicit decision');
 return result;
}
function namespace(state,epoch){
 const ids=new Map(state.sources.map(source=>[source.id,`source.${epoch}.${source.id.slice('source.'.length)}`]));
 const result=structuredClone(state);
 for(const source of result.sources)source.id=ids.get(source.id);
 for(const node of result.nodes){node.sourceRefs=node.sourceRefs.map(ref=>ids.get(ref));for(const rule of node.rules)rule.sourceRefs=rule.sourceRefs.map(ref=>ids.get(ref));}
 return result;
}
function resetNode(fresh,oldNode,sources){
 let result=structuredClone(fresh);
 if(oldNode.binding?.kind==='quotation'){
  const scoped={schema:'aisep-requirement-interaction/1',nodes:[result],sources,proposals:[],interpretations:[]};
  // Binding supplies the canonical question and assumption; no answer or confirmation migrates.
  result=applyInteractionOperation(scoped,{op:'bind-quotation',nodeId:result.id}).nodes[0];
  result.binding.policy=oldNode.binding.policy;result.binding.confirmed=false;
  const assumption=result.assumptions.find(item=>item.id==='customer-acceptance');
  assumption.policy=oldNode.binding.policy;assumption.confirmed=false;assumption.text='来源已变更，先前政策仅作为探索假设暂留；必须由用户重新回答并确认。';
 }else if(oldNode.binding?.kind==='sales-inventory'){
  const scoped={schema:'aisep-requirement-interaction/1',nodes:[result],sources,proposals:[],interpretations:[]};
  result=applyInteractionOperation(scoped,{op:'bind-sales-inventory',nodeId:result.id},{trustedUser:true}).nodes[0];
  result.assumptions.find(item=>item.id==='sales-inventory-profile').text='来源已变更，固定销售和库存流程仅作为未确认探索假设暂留；旧业务事实不迁移，必须由用户重新回答并确认。';
 }
 result.presentation=structuredClone(oldNode.presentation);
 const bindingQuestion=oldNode.binding?.kind==='quotation'?'customer-acceptance':oldNode.binding?.kind==='sales-inventory'?'sales-inventory-profile':null;
 for(const question of oldNode.questions.filter(item=>item.id!==bindingQuestion)){
  const {id,text,options,required,category}=question;
  result.questions.push({id,text,options:structuredClone(options),required,...(category===undefined?{}:{category}),status:'open',sourceRefs:[...result.sourceRefs],answer:null});
 }
 return result;
}
function referenced(node){return [...node.sourceRefs,...node.rules.flatMap(item=>item.sourceRefs),...node.examples.flatMap(item=>item.sourceRefs),...node.assumptions.flatMap(item=>item.sourceRefs),...node.questions.flatMap(item=>[...item.sourceRefs,...(item.answer?[item.answer.sourceId]:[])])];}

/** Apply only reviewed transformations; the host must CAS preparedRevision and raw source bytes. */
export function applyRebaseCandidate(state,candidate,oldIr,newIr,decisions){
 validateCandidate(candidate);
 const parameters=Object.fromEntries(PIN_FIELDS.map(key=>[key,candidate[key]]));
 const expected=createRebaseCandidate(state,oldIr,newIr,parameters);
 if(!same(candidate,expected))fail('INTERACTION_REBASE_CANDIDATE_MISMATCH','The review differs from the pinned requirement transformation');
 const selected=decisionsFor(candidate,decisions);
 const epoch='e'+hash({candidateId:candidate.id,newSourceIrHash:candidate.newSourceIrHash}).slice(0,20);
 const fresh=namespace(imported(newIr).state,epoch),retained=new Set(candidate.rows.filter(row=>selected.get(row.nodeId)==='retain').map(row=>row.nodeId));
 const result=structuredClone(state);result.nodes=[];result.interactionEpoch=epoch;
 for(const row of candidate.rows){
  const decision=selected.get(row.nodeId);
  if(decision==='retire')continue;
  if(decision==='retain')result.nodes.push(structuredClone(state.nodes.find(node=>node.id===row.nodeId)));
  else{
   const importedNode=fresh.nodes.find(node=>node.id===row.nodeId);
   result.nodes.push(decision==='import'?structuredClone(importedNode):resetNode(importedNode,state.nodes.find(node=>node.id===row.nodeId),fresh.sources));
  }
 }
 const confirmations=new Set(state.sources.filter(source=>source.kind==='user_answer'&&retained.has(source.nodeId)&&source.interpretationId!==undefined).map(source=>source.interpretationId));
 result.interpretations=(state.interpretations??[]).filter(item=>retained.has(item.nodeId)&&confirmations.has(item.id)).map(item=>structuredClone(item));
 result.proposals=state.proposals.filter(item=>retained.has(item.nodeId)&&item.status==='applied').map(item=>structuredClone(item));
 const all=new Map();
 for(const source of [...state.sources,...fresh.sources]){
  if(all.has(source.id)&&!same(all.get(source.id),source))fail('INTERACTION_REBASE_SOURCE_MISMATCH','A source ID cannot acquire different provenance in a new epoch');
  all.set(source.id,source);
 }
 const needed=new Set(result.nodes.flatMap(referenced));
 // Preserve the entire new source denominator, including original text,
 // unassigned source points and global constraints, for coverage review.
 if(result.nodes.length)for(const source of fresh.sources)if(source.kind==='imported_requirement')needed.add(source.id);
 // Raw user change requests remain obligations when the same requirement
 // survives. Dropping a stale interpretation must not erase its human request.
 for(const source of state.sources)if(source.kind==='user_feedback'&&result.nodes.some(node=>node.id===source.nodeId))needed.add(source.id);
 for(const source of state.sources)if(source.kind==='user_answer'&&retained.has(source.nodeId))needed.add(source.id);
 for(const interpretation of result.interpretations)needed.add(interpretation.sourceId);
 for(const proposal of result.proposals)needed.add(proposal.sourceId);
 for(const sourceId of needed){
  const source=all.get(sourceId);
  if(!source)fail('INTERACTION_REBASE_SOURCE_MISMATCH',`Unresolved retained source ${sourceId}`);
  if(source.interpretsSourceId!==undefined)needed.add(source.interpretsSourceId);
 }
 result.sources=[...all.values()].filter(source=>needed.has(source.id)).map(source=>structuredClone(source));
 interactionView(result,candidate.preparedRevision+1);
 return result;
}

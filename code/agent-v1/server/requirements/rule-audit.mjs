// Structural rule-direction audit. It resolves evidence pointers in the current
// model; natural-language entailment still requires human review.
//
// Two generations are dispatched by the obligation-ledger schema:
//
//   legacy ledger /1  -> the frozen pointer audit kept byte-compatible for the
//                        historical v3 packages and old approvals;
//   typed ledger /2   -> slot-paired audit (T03): every submitted evidence entry
//                        is checked, transition->effects, precondition->guard,
//                        invariant/derived->constraint.condition, `/name`-style
//                        pointers are rejected, source basis spans and target
//                        object hashes are re-checked, and a stale array index is
//                        re-resolved through the stable object ID instead of
//                        silently binding a different rule.
import {createHash} from 'node:crypto';

export const RULE_AUDIT_SCHEMA='aisep-requirements-rule-audit/1';
export const RULE_EVIDENCE_AUDIT_VERSION='aisep-rule-evidence-audit/2';
const TYPED_LEDGER_SCHEMA='aisep-source-obligations/2';
const COLLECTIONS=['goals','terms','roles','entities','actions','constraints','qualities','questions','acceptance','scenarios'];
const forms=new Set(['transition','precondition','invariant','derived','assumption']);
const BASIS_KEYS=['sourceId','start','end','sourceHash','text'];
const sourceSpansClosed=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value)&&['sourceId','start','end'].every(key=>Object.hasOwn(value,key))&&Object.keys(value).every(key=>BASIS_KEYS.includes(key));
const evidenceFor=(obligations,id)=>((obligations?.items??[]).flatMap(item=>item.ruleEvidence??[]).filter(e=>e.objectId===id));
function indexObjects(model){const map=new Map();for(const collection of COLLECTIONS)(model?.[collection]??[]).forEach((value,index)=>map.set(value.id,{collection,index,value}));return map;}
function resolvePointer(root,path){
 const parts=path.split('/').slice(1).map(part=>part.replaceAll('~1','/').replaceAll('~0','~'));
 let value=root;for(const part of parts){if(value===null||typeof value!=='object'||!Object.hasOwn(value,part))return undefined;value=value[part];}
 return value;
}
function checkEvidence(item,objects,diags){
 const fail=(code,message)=>diags.push({code,severity:'error',objectId:item.objectId??'',message});
 if(!forms.has(item.form))fail('RULE_FORM_INVALID',`Unknown ruleEvidence form ${item.form}`);
 const object=objects.get(item.objectId);if(!object){fail('RULE_EVIDENCE_OBJECT_UNKNOWN','ruleEvidence objectId is not a current model object');return;}
 const root=`/${object.collection}/${object.index}`;
 if(typeof item.path!=='string'||item.path!==root&&!item.path.startsWith(root+'/'))fail('RULE_EVIDENCE_PATH_INVALID',`Rule evidence path must stay under ${root}/.`);
 else if(resolvePointer(object.value,item.path.slice(root.length)||'/')===undefined)fail('RULE_EVIDENCE_PATH_NOT_FOUND','Rule evidence path does not resolve in the current model object.');
 if(object.collection==='actions'&&item.form==='precondition'&&!item.path.startsWith(`${root}/guard`))fail('RULE_EVIDENCE_PATH_INVALID','Action precondition evidence must point into that action guard.');
 if(object.collection==='constraints'&&['invariant','derived'].includes(item.form)&&!item.path.startsWith(`${root}/condition`))fail('RULE_EVIDENCE_PATH_INVALID','Constraint invariant evidence must point into that constraint condition.');
 if(item.form==='assumption'&&(!Array.isArray(item.assumptions)||item.assumptions.length===0))fail('RULE_ASSUMPTION_UNREVIEWABLE','An assumption needs an explicit human-reviewable statement.');
 if(['invariant','derived','precondition'].includes(item.form)&&(!Array.isArray(item.basis)||item.basis.length===0))fail('RULE_EVIDENCE_BASIS_REQUIRED','ruleEvidence basis must cite at least one exact source span.');
}
export function auditRuleEvidence({model,obligations=null}){
 if(obligations?.schema===TYPED_LEDGER_SCHEMA)return auditTypedRuleEvidence({model,obligations});
 if(model?.schema!=='aisep-requirements-model/2')return {schema:RULE_AUDIT_SCHEMA,diagnostics:[],counts:{constraints:0,guardedActions:0,evidence:0},ready:false,reason:'Requires aisep-requirements-model/2'};
 const diagnostics=[],objects=indexObjects(model),constraints=model.constraints??[],guardedActions=(model.actions??[]).filter(action=>action.guard&&action.guard.op!=='literal');
 for(const constraint of constraints){const evidence=evidenceFor(obligations,constraint.id).filter(e=>['invariant','derived','assumption'].includes(e.form));if(!evidence.length)diagnostics.push({code:'CONSTRAINT_RULE_EVIDENCE_MISSING',severity:'error',objectId:constraint.id,message:'Executable invariant needs ruleEvidence.'});for(const e of evidence)checkEvidence(e,objects,diagnostics);}
 for(const action of guardedActions){const evidence=evidenceFor(obligations,action.id).filter(e=>['precondition','invariant','assumption'].includes(e.form));if(!evidence.length)diagnostics.push({code:'GUARD_RULE_EVIDENCE_MISSING',severity:'error',objectId:action.id,message:'Guarded action needs explicit ruleEvidence.'});for(const e of evidence)checkEvidence(e,objects,diagnostics);}
 const all=(obligations?.items??[]).flatMap(item=>item.ruleEvidence??[]);
 return {schema:RULE_AUDIT_SCHEMA,diagnostics,counts:{constraints:constraints.length,guardedActions:guardedActions.length,evidence:all.length},ready:!diagnostics.some(item=>item.severity==='error'),scope:'Structural rule-evidence pointer audit only; natural-language entailment and direction classification still require human review.'};
}

// ---------------------------------------------------------------------------
// Typed-ledger audit (assessment/3): every evidence entry is validated against
// its semantic slot, with stable object-id resolution and source/object hashes.
// ---------------------------------------------------------------------------
const decode=part=>part.replaceAll('~1','/').replaceAll('~0','~');
const indexPattern=/^(?:0|[1-9][0-9]*)$/;
function parseEvidencePath(path){
 if(typeof path!=='string'||!path.startsWith('/'))return null;
 const parts=path.split('/').slice(1).map(decode);
 if(parts.length<2||!indexPattern.test(parts[1]))return null;
 return {collection:parts[0],index:Number(parts[1]),remainder:parts.length>2?`/${parts.slice(2).join('/')}`:'/'};
}
const under=(remainder,anchor)=>remainder===anchor||remainder.startsWith(`${anchor}/`);
function sameSourceText(source,span){return typeof source?.text==='string'&&Number.isSafeInteger(span.start)&&Number.isSafeInteger(span.end)&&span.start>=0&&span.end>span.start&&span.end<=source.text.length;}
function auditTypedRuleEvidence({model,obligations}){
 const diagnostics=[],objects=indexObjects(model),sources=new Map((model?.sources??[]).map(source=>[source.id,source]));
 if(model?.schema!=='aisep-requirements-model/2')return {schema:RULE_AUDIT_SCHEMA,ruleVersion:RULE_EVIDENCE_AUDIT_VERSION,diagnostics:[{code:'RULE_AUDIT_MODEL_UNSUPPORTED',severity:'error',objectId:model?.id??'',message:'Typed rule evidence requires aisep-requirements-model/2'}],counts:{constraints:0,guardedActions:0,evidence:0},ready:false,scope:'Slot-paired rule-evidence audit only.'};
 const allEvidence=(obligations.items??[]).flatMap(item=>(item.ruleEvidence??[]).map(evidence=>({evidence,obligationId:item.id})));
 let reindexed=0;
 for(const {evidence,obligationId} of allEvidence){
  const fail=(code,message,severity='error',path='')=>diagnostics.push({code,severity,objectId:evidence.objectId??'',obligationId,path,message});
  if(!forms.has(evidence.form)){fail('RULE_FORM_INVALID',`Unknown ruleEvidence form ${evidence.form}`);continue;}
  const object=objects.get(evidence.objectId);
  if(!object){fail('RULE_EVIDENCE_OBJECT_UNKNOWN','ruleEvidence objectId is not a current model object');continue;}
  const parsed=parseEvidencePath(evidence.path);
  if(!parsed||parsed.collection!==object.collection){fail('RULE_EVIDENCE_PATH_INVALID',`Rule evidence path must address /${object.collection}/<index>... for objectId ${object.id}; got ${String(evidence.path)}`);continue;}
  const pointer=parsed.remainder==='/'?object.value:resolvePointer(object.value,parsed.remainder);
  if(pointer===undefined){fail('RULE_EVIDENCE_PATH_NOT_FOUND',`Rule evidence path ${evidence.path} does not resolve inside ${evidence.objectId}`);continue;}
  if(parsed.index!==object.index){reindexed+=1;diagnostics.push({code:'RULE_EVIDENCE_PATH_REINDEXED',severity:'info',objectId:evidence.objectId,obligationId,path:evidence.path,message:`Stored index ${parsed.index} is stale (current index ${object.index}); the pointer is re-resolved through the stable objectId, never by position`});}
  if(evidence.form==='transition'&&(object.collection!=='actions'||!under(parsed.remainder,'/effects')))fail('RULE_EVIDENCE_PATH_INVALID','A transition evidence must be a command action and point into that action /effects.');
  if(evidence.form==='precondition'&&(object.collection!=='actions'||!under(parsed.remainder,'/guard')))fail('RULE_EVIDENCE_PATH_INVALID','A precondition evidence must be a command action and point into that action /guard; a /name pointer cannot substitute for the guard.');
  if(['invariant','derived'].includes(evidence.form)&&(object.collection!=='constraints'||!under(parsed.remainder,'/condition')))fail('RULE_EVIDENCE_PATH_INVALID','An invariant/derived evidence must be a constraint and point into that constraint /condition.');
  if(evidence.form==='assumption'&&(!Array.isArray(evidence.assumptions)||evidence.assumptions.length===0||evidence.assumptions.some(item=>typeof item!=='string'||!item.trim())))fail('RULE_ASSUMPTION_UNREVIEWABLE','An assumption needs an explicit human-reviewable statement.');
  if(evidence.objectHash!==undefined){
   const currentHash=objectHashOf(object.value);
   if(evidence.objectHash!==currentHash)fail('RULE_EVIDENCE_OBJECT_HASH_MISMATCH',`ruleEvidence objectHash no longer matches the current ${object.collection} object ${object.id}`);
  }
  const basis=Array.isArray(evidence.basis)?evidence.basis:[];
  if(['invariant','derived','precondition'].includes(evidence.form)&&!basis.length)fail('RULE_EVIDENCE_BASIS_REQUIRED','ruleEvidence basis must cite at least one exact source span.');
  for(const [index,span] of basis.entries()){
   if(!sourceSpansClosed(span)){fail('RULE_EVIDENCE_BASIS_INVALID',`ruleEvidence basis[${index}] must be closed {sourceId,start,end}`);continue;}
   const source=sources.get(span.sourceId);
   if(!source){fail('RULE_EVIDENCE_BASIS_INVALID',`ruleEvidence basis cites unknown source ${String(span.sourceId)}`);continue;}
   if(!sameSourceText(source,span))fail('RULE_EVIDENCE_BASIS_INVALID',`ruleEvidence basis[${index}] must be a nonempty UTF-16 range inside ${source.id}`);
   else if(typeof span.text==='string'&&span.text!==source.text.slice(span.start,span.end))fail('RULE_EVIDENCE_BASIS_INVALID',`ruleEvidence basis[${index}].text must equal the exact source slice`);
   else if(span.sourceHash!==undefined&&span.sourceHash!==hashBytesOf(source.text))fail('RULE_EVIDENCE_BASIS_STALE',`ruleEvidence basis[${index}] sourceHash no longer matches ${source.id}`);
  }
 }
 const constraints=model.constraints??[],guardedActions=(model.actions??[]).filter(action=>action.guard&&action.guard.op!=='literal');
 for(const constraint of constraints){
  const evidence=evidenceFor(obligations,constraint.id).filter(entry=>['invariant','derived'].includes(entry.form));
  if(!evidence.length)diagnostics.push({code:'CONSTRAINT_RULE_EVIDENCE_MISSING',severity:'error',objectId:constraint.id,message:'Executable invariant needs invariant/derived ruleEvidence pointing into its condition.'});
 }
 for(const action of guardedActions){
  const evidence=evidenceFor(obligations,action.id).filter(entry=>entry.form==='precondition');
  if(!evidence.length)diagnostics.push({code:'GUARD_RULE_EVIDENCE_MISSING',severity:'error',objectId:action.id,message:'Guarded action needs explicit precondition ruleEvidence pointing into its guard.'});
 }
 const mappedBehaviorIds=new Set();
 for(const item of obligations.items??[]){
  if(!['behavior','prohibition','exception','observation'].includes(item.kind)||item.representation!=='mapped')continue;
  for(const ref of item.objectRefs??[])mappedBehaviorIds.add(ref.id);
  for(const mapping of item.mappings??[])mappedBehaviorIds.add(mapping.objectId);
 }
 const transitionEvidence=new Map();
 for(const {evidence} of allEvidence)if(evidence.form==='transition'&&under(parseEvidencePath(evidence.path)?.remainder??'','/effects'))transitionEvidence.set(evidence.objectId,(transitionEvidence.get(evidence.objectId)??0)+1);
 for(const action of model.actions??[]){
  if(!(action.effects??[]).length)continue;
  if(!mappedBehaviorIds.has(action.id))continue;
  if(!transitionEvidence.get(action.id))diagnostics.push({code:'RULE_TRANSITION_EVIDENCE_MISSING',severity:'error',objectId:action.id,message:'A mapped behavior/prohibition/exception names this command action, so its state transition needs transition-form ruleEvidence pointing into /effects.'});
 }
 const counts={constraints:constraints.length,guardedActions:guardedActions.length,evidence:allEvidence.length,transitions:[...transitionEvidence.values()].reduce((total,value)=>total+value,0),reindexed};
 return {schema:RULE_AUDIT_SCHEMA,ruleVersion:RULE_EVIDENCE_AUDIT_VERSION,mode:'slot-paired',diagnostics,counts,ready:!diagnostics.some(item=>item.severity==='error'),scope:'Slot-paired structural audit (transition->effects, precondition->guard, invariant/derived->constraint.condition) with exact source spans and object hashes; natural-language entailment and direction classification still require human review.'};
}
// Local content hashes (node:crypto) so rule-audit stays independent of the
// model/hash module graph (the composed package imports both).
const hashBytesOf=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');
const objectHashOf=value=>hashBytesOf(JSON.stringify(value));

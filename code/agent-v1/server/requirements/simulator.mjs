import {isDeepStrictEqual} from 'node:util';
import {evaluateExpression} from '../dsl/expressions.mjs';
import {evaluateExpressionV2} from './value-language-v2.mjs';
import {inspectJSON} from '../dsl/schema.mjs';
import {compileRequirementModel,requirementSymbols,validateRequirementModel} from './model.mjs';
import {BUDGET_VERSION} from './execution-budget.mjs';
import {inspectTargetRowSelector,isCanonicalRowAppend} from './target-row-selector.mjs';
import {prepareTemporalAction} from './temporal-relations.mjs';

const clone=value=>structuredClone(value);
const diagnostic=(code,message,objectId='')=>({code,message,objectId,severity:'error'});
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const arrayOf=value=>Array.isArray(value)?value:[];
const tagged=record=>Object.fromEntries(Object.entries(record).map(([key,value])=>[key,value===null?{kind:'null'}:{kind:'known',value}]));
const pointer=value=>String(value).replaceAll('~','~0').replaceAll('/','~1');

// ---------------------------------------------------------------------------
// v4 recordRules 的 V3 执行（P5-2）：动作的数据层记录范围。
//
// 语义与 space/drafting/draft-schema.mjs O-R5 对齐（只认业务谓词，不认 raw Odoo domain）：
//   all      -> 不限制；
//   own      -> 记录范围字段值 === actor.id；
//   partner  -> 记录范围字段值 === actor.partnerId。
// 记录值来自被操作实体的显式状态（scope.fieldId 必须是该实体的 text 字段）；缺失 actor
// 身份或字段值 => fail-closed（RECORD_SCOPE_UNDECIDABLE），绝不默认放行。
// 多条角色规则按 Odoo permission 的 OR 语义：任一规则允许即通过；全部可判定为否才拒绝。
// 本层不是 Odoo ACL；V4 的 ir.access/domain 映射见 space/hci/record-rules.mjs。
// ---------------------------------------------------------------------------
export const RECORD_SCOPE_REASONS=Object.freeze({DENIED:'RECORD_SCOPE_DENIED',UNDECIDABLE:'RECORD_SCOPE_UNDECIDABLE',DELETE_NOT_DECLARED:'DELETE_SCOPE_NOT_DECLARED'});
const RECORD_RULE_OPERATIONS=Object.freeze(['read','create','update','delete']);
const RECORD_RULE_SCOPE_KINDS=Object.freeze(['all','own','partner','company','allOf']);
export const RECORD_SCOPE_ACTOR_TYPES=Object.freeze({
  id:"res.users ID (own record scope; string or null)",
  partnerId:"res.partner ID (partner record scope; string or null)",
  companyIds:"Array of res.company IDs (company record scope; array of strings, default [])",
  userType:"internal|portal|public (optional; evidence/type validation only, not used to infer authorization)",
});

/**
 * 规范化可信 actor 身份：{id?, partnerId?, companyIds?, userType?}。
 * 类型不正确（id/partnerId 非字符串、companyIds 非字符串数组、userType 非法）返回 null，
 * 由调用方 fail-closed 拒绝；缺省 != 通配：companyIds 缺省为空数组。
 */
export function actorIdentityInfo(actor){
  if(actor===undefined||actor===null)return{id:null,partnerId:null,companyIds:[],userType:null};
  if(!plain(actor))return null;
  const pick=value=>typeof value==='string'&&value.length?value:null;
  for(const key of ['id','partnerId'])if(actor[key]!==undefined&&actor[key]!==null&&typeof actor[key]!=='string')return null;
  let companyIds=[];
  if(actor.companyIds!==undefined&&actor.companyIds!==null){
    if(!Array.isArray(actor.companyIds)||actor.companyIds.some(value=>typeof value!=='string'||!value.length))return null;
    companyIds=[...new Set(actor.companyIds)].sort();
  }
  let userType=null;
  if(actor.userType!==undefined&&actor.userType!==null){
    if(!['internal','portal','public'].includes(actor.userType))return null;
    userType=actor.userType;
  }
  return{id:pick(actor.id??null),partnerId:pick(actor.partnerId??null),companyIds,userType};
}

/** 规范化 role.recordRules（{roleId, entityId, operations, scope}）。非法返回 ok:false。 */
export function normalizeRecordRules(value){
  if(value===undefined||value===null)return{ok:true,rules:[]};
  if(!Array.isArray(value))return{ok:false,rules:[],diagnostics:[diagnostic('INPUT_INVALID',"recordRules must be an array")]};
  const rules=[],diagnostics=[];
  value.forEach((entry,index)=>{
    const label=`/recordRules/${index}`;
    const fail=message=>diagnostics.push(diagnostic('INPUT_INVALID',message,label));
    if(!plain(entry)){fail("Each recordRules entry must be an object");return;}
    if(typeof entry.roleId!=='string'||!entry.roleId.length){fail("recordRules.roleId must be a nonempty string");return;}
    if(typeof entry.entityId!=='string'||!entry.entityId.length){fail("recordRules.entityId must be a nonempty string");return;}
    if(!Array.isArray(entry.operations)||!entry.operations.length||entry.operations.some(operation=>!RECORD_RULE_OPERATIONS.includes(operation))){fail("recordRules.operations must be a nonempty array of read|create|update|delete");return;}
    const scope=plain(entry.scope)?entry.scope:null;
    if(!scope||!RECORD_RULE_SCOPE_KINDS.includes(scope.kind)){fail("recordRules.scope.kind must be all|own|partner|company|allOf");return;}
    if(scope.kind==='allOf'){
      if(!Array.isArray(scope.clauses)||scope.clauses.length<2){fail('allOf scope requires at least two clauses');return;}
      const clauses=[];
      for(const [clauseIndex, clause] of scope.clauses.entries()){
        if(!plain(clause)||!['company','own','partner'].includes(clause.kind)||typeof clause.fieldId!=='string'||!clause.fieldId.length){fail(`allOf clause ${clauseIndex} must be company|own|partner with fieldId`);continue;}
        const {rowField}=clause;
        if(Object.hasOwn(clause,'rowField')&&(!plain(rowField)||Object.keys(rowField).length!==2||
          !['containerFieldId','elementFieldId'].every(key=>Object.hasOwn(rowField,key)&&typeof rowField[key]==='string'&&rowField[key].length))){
          fail(`allOf clause ${clauseIndex} rowField must contain only nonempty containerFieldId and elementFieldId`);
          continue;
        }
        clauses.push({kind:clause.kind,fieldId:clause.fieldId,...(rowField?{rowField:{...rowField}}:{})});
      }
      if(clauses.length===scope.clauses.length) rules.push({roleId:entry.roleId,entityId:entry.entityId,operations:[...new Set(entry.operations)].sort(),scope:{kind:'allOf',clauses}});
      return;
    }
    if(scope.kind!=='all'&&(typeof scope.fieldId!=='string'||!scope.fieldId.length)){fail("own/partner/company recordRules.scope requires fieldId from the same entity");return;}
    const {rowField:singleRowField}=scope;
    if(Object.hasOwn(scope,'rowField')&&(!plain(singleRowField)||Object.keys(singleRowField).length!==2||
      !['containerFieldId','elementFieldId'].every(key=>Object.hasOwn(singleRowField,key)&&typeof singleRowField[key]==='string'&&singleRowField[key].length))){
      fail('own/partner/company recordRules.scope.rowField must contain only nonempty containerFieldId and elementFieldId');
      return;
    }
    rules.push({roleId:entry.roleId,entityId:entry.entityId,operations:[...new Set(entry.operations)].sort(),
      scope:scope.kind==='all'?{kind:'all'}:{kind:scope.kind,fieldId:scope.fieldId,...(singleRowField?{rowField:{...singleRowField}}:{})}});
  });
  return diagnostics.length?{ok:false,rules:[],diagnostics}:{ok:true,rules};
}

/** Compile a scope declaration into an auditable predicate tree. */
export function compileRecordScopePredicate(scope){
  if(scope?.kind==='all')return {op:'true'};
  if(scope?.kind==='allOf')return {op:'and',args:arrayOf(scope.clauses).map(clause=>({
    ...compileRecordScopePredicate(clause),...(clause.rowField?{rowField:{...clause.rowField}}:{})
  }))};
  if(scope?.kind==='company')return {op:'actorCompanyContains',recordFieldId:scope.fieldId,...(scope.rowField?{rowField:{...scope.rowField}}:{})};
  if(scope?.kind==='partner')return {op:'actorPartnerIdEquals',recordFieldId:scope.fieldId,...(scope.rowField?{rowField:{...scope.rowField}}:{})};
  if(scope?.kind==='own')return {op:'actorIdEquals',recordFieldId:scope.fieldId,...(scope.rowField?{rowField:{...scope.rowField}}:{})};
  return {op:'unknown'};
}

const scopeAllowed=()=>({allowed:true,undecidable:false,reasonCode:null});
const scopeUndecidable=()=>({allowed:false,undecidable:true,reasonCode:RECORD_SCOPE_REASONS.UNDECIDABLE});

function allOfDecision(decisions){
  if(decisions.length<2)return scopeUndecidable();
  return decisions.find(decision=>!decision.allowed&&!decision.undecidable)??
    (decisions.some(decision=>decision.undecidable)?scopeUndecidable():scopeAllowed());
}

/** Evaluate every clause against its own reading and retain the source of each reading. */
export function recordScopeAllOfDecision({rule,actor,readClause}){
  const clauseEvidence=[];
  const decisions=arrayOf(rule.scope.clauses).map(clause=>{
    const {value,...source}=readClause(clause);
    const decision=recordScopeRuleDecision({rule:{scope:clause},recordValue:value,actor});
    clauseEvidence.push({kind:clause.kind,fieldId:clause.fieldId,...source,value:value??null,
      decision:decision.allowed?'allowed':decision.undecidable?'undecidable':'denied',reasonCode:decision.reasonCode});
    return decision;
  });
  return {...allOfDecision(decisions),clauseEvidence};
}

/** 单条规则对一条记录范围值/一个 actor 的判定。返回 {allowed, undecidable, reasonCode}。 */
export function recordScopeRuleDecision({rule,recordValue,record,actor}){
  const scope=plain(rule?.scope)?rule.scope:{};
  if(scope.kind==='all')return{allowed:true,undecidable:false,reasonCode:null};
  if(scope.kind==='allOf')return allOfDecision(arrayOf(scope.clauses).map(clause=>recordScopeRuleDecision({
    rule:{scope:clause},recordValue:plain(record)&&Object.hasOwn(record,clause.fieldId)?record[clause.fieldId]:undefined,actor
  })));
  if(!['own','partner','company'].includes(scope.kind))return{allowed:false,undecidable:true,reasonCode:RECORD_SCOPE_REASONS.UNDECIDABLE};
  const identity=actorIdentityInfo(actor)??{id:null,partnerId:null,companyIds:[],userType:null};
  if(scope.kind==='company'){
    if(!Array.isArray(identity.companyIds)||!identity.companyIds.length)return{allowed:false,undecidable:true,reasonCode:RECORD_SCOPE_REASONS.UNDECIDABLE};
    if(recordValue===undefined)return{allowed:false,undecidable:true,reasonCode:RECORD_SCOPE_REASONS.UNDECIDABLE};
    const values=Array.isArray(recordValue)?recordValue:[recordValue];
    const allowed=values.some(value=>typeof value==='string'&&identity.companyIds.includes(value));
    return{allowed,undecidable:false,reasonCode:allowed?null:RECORD_SCOPE_REASONS.DENIED};
  }
  const subject=scope.kind==='own'?identity.id:identity.partnerId;
  if(subject===null)return{allowed:false,undecidable:true,reasonCode:RECORD_SCOPE_REASONS.UNDECIDABLE};
  if(recordValue===undefined)return{allowed:false,undecidable:true,reasonCode:RECORD_SCOPE_REASONS.UNDECIDABLE};
  return{allowed:recordValue===subject,undecidable:false,reasonCode:recordValue===subject?null:RECORD_SCOPE_REASONS.DENIED};
}

const byTarget=(left,right)=>left.entityId===right.entityId
  ?(left.operation===right.operation?0:left.operation<right.operation?-1:1)
  :(left.entityId<right.entityId?-1:1);

function actionEffectTargets(model,action){
  const fields=new Map();
  for(const entity of arrayOf(model?.entities))for(const field of arrayOf(entity.fields))fields.set(field.id,{entityId:entity.id,field});
  return arrayOf(action?.effects).flatMap(effect=>{
    const target=fields.get(effect?.fieldId);
    if(!target)return [];
    const operation=['concat','appendRecord','append'].includes(effect.value?.op)?'create':'update';
    return [{...target,effect,operation}];
  });
}

/** 动作触达的 (entityId, operation) 集合：concat/appendRecord=create，其余写效果=update。 */
export function actionRecordOperations(model,action){
  const touched=new Map();
  for(const {entityId,operation} of actionEffectTargets(model,action))touched.set(entityId+'|'+operation,{entityId,operation});
  return [...touched.values()].sort(byTarget);
}

function actionScopeTargets(model,action,recordRules,actorRoles){
  const applicable=recordRules.filter(rule=>actorRoles.includes(rule.roleId));
  const targets=[];
  const entityTargets=new Set();
  const createEntities=new Set();
  for(const {entityId,field,effect,operation:legacyOperation} of actionEffectTargets(model,action)){
    const rules=applicable.filter(rule=>rule.entityId===entityId);
    const element=field.valueType?.kind==='list'?field.valueType.elementType:null;
    const columns=element?.kind==='record'?element:null;
    const append=Boolean(columns&&isCanonicalRowAppend(effect));
    const combinedOperations=new Set(rules.filter(rule=>rule.scope.kind==='allOf').flatMap(rule=>rule.operations));
    const hasCombinedWrites=combinedOperations.has('create')||combinedOperations.has('update');
    // 单一 own/partner scope 的显式行映射同样需要按目标行判定（不再回退到共享实体级字段）。
    const hasRowMappedWrites=rules.some(rule=>rule.scope.rowField&&rule.operations.some(operation=>operation==='create'||operation==='update'));
    const selector=columns&&!append&&(hasCombinedWrites||hasRowMappedWrites)?inspectTargetRowSelector(effect,columns):null;
    const operations=new Set([legacyOperation]);
    // An unproven list expression may write existing or new rows. Check each declared
    // combination it could affect, using the independent rules for the same operation.
    if(columns&&!append&&selector?.reason){
      if(combinedOperations.has('update')||hasRowMappedWrites)operations.add('update');
      if(combinedOperations.has('create'))operations.add('create');
      if(legacyOperation==='create'&&!combinedOperations.has('create')&&combinedOperations.has('update'))operations.delete('create');
    }
    if(append||!selector&&legacyOperation==='create')createEntities.add(entityId);
    for(const operation of operations){
      const matching=rules.filter(rule=>rule.operations.includes(operation));
      const rowEffect=columns&&((operation==='update'&&effect.value.op==='map')||combinedOperations.has(operation)
        ||matching.some(rule=>rule.scope.rowField));
      const key=entityId+'|'+operation;
      if(!rowEffect&&entityTargets.has(key))continue;
      if(!rowEffect)entityTargets.add(key);
      targets.push({entityId,operation,matching,effect:rowEffect?effect:null,columns,append,selector});
    }
  }
  for(const target of targets){
    const isPostRule=rule=>target.operation==='create'
      ?rule.scope.kind!=='allOf'||!target.effect||target.append
      :!target.effect&&createEntities.has(target.entityId)&&rule.scope.kind!=='allOf';
    target.preRules=target.matching.filter(rule=>!isPostRule(rule));
    target.postRules=target.matching.filter(isPostRule);
  }
  return targets.sort(byTarget);
}

function resolveCreatedRow({effect,append},before,after){
  const containerFieldId=effect.fieldId;
  const base={containerFieldId,key:null,matchCount:null,index:null};
  if(!append)return {target:{...base,status:'unsupported-selector',reason:'effect-is-not-a-single-record-append'}};
  const prior=before[containerFieldId],current=after[containerFieldId];
  if(!Array.isArray(prior)||!Array.isArray(current)||current.length!==prior.length+1||
      !isDeepStrictEqual(prior,current.slice(0,prior.length))){
    return {target:{...base,status:'selector-unavailable',reason:'result-did-not-append-exactly-one-record'}};
  }
  const index=prior.length;
  return {target:{...base,matchCount:1,index,status:'unique-append'},row:current[index]};
}

function resolveTargetRow(effect,selector,before,evaluateSelector){
  const containerFieldId=effect.fieldId;
  const base={containerFieldId,key:null,matchCount:null,index:null};
  if(selector.reason)return {target:{...base,status:'unsupported-selector',reason:selector.reason}};
  const key=[];
  for(const [fieldId,expr] of selector.keys){
    const evaluated=evaluateSelector(expr);
    if(evaluated.diagnostics.length||!['string','number'].includes(typeof evaluated.value)){
      return {target:{...base,status:'selector-unavailable',reason:'key-value-unavailable',
        diagnostics:evaluated.diagnostics.map(item=>item.code)}};
    }
    key.push([fieldId,evaluated.value]);
  }
  const withKey={...base,key:Object.fromEntries(key)};
  const matches=evaluateSelector(selector.predicateMap);
  if(matches.diagnostics.length)return {target:{...withKey,status:'selector-unavailable',reason:'predicate-evaluation-failed',
    diagnostics:matches.diagnostics.map(item=>item.code)}};
  const indexes=matches.value.flatMap((matched,index)=>matched?[index]:[]);
  const matchCount=indexes.length;
  if(matchCount!==1)return {target:{...withKey,matchCount,status:matchCount?'multiple-matches':'not-found'}};
  const [index]=indexes;
  return {target:{...withKey,matchCount,index,status:'unique'},row:before[containerFieldId][index]};
}

function actionRowClause({clause,selection,columns}){
  const mapping=clause.rowField;
  const containerFieldId=mapping?.containerFieldId??selection.target.containerFieldId;
  const elementFieldId=mapping?.elementFieldId??clause.fieldId;
  const field={containerFieldId,elementFieldId};
  if(containerFieldId!==selection.target.containerFieldId)return {...field,source:'row-field-container-mismatch'};
  if(!columns.fields.some(column=>column.id===elementFieldId&&column.valueType.kind==='text')){
    return {...field,source:mapping?'row-field-undeclared':'row-field-unmapped'};
  }
  if(!selection.row)return {...field,source:'row-selector-unavailable'};
  const value=Object.hasOwn(selection.row,elementFieldId)?selection.row[elementFieldId]:undefined;
  if(typeof value!=='string')return {...field,source:'row-field-missing'};
  return {...field,value,source:mapping?'row-field-mapping':'row-field-exact'};
}

function actionScopeChecks({targets,action,identity,state,before=state,phase,evaluateSelector}){
  const checks=[],diagnostics=[];
  const post=phase==='post-effect';
  let undecidable=false,denied=false;
  for(const target of targets){
    if(target.scopeStatus==='allowed')continue;
    const {entityId,operation,effect,columns}=target;
    const matching=post?target.postRules:target.preRules;
    if(!matching.length){
      if(!target.matching.length&&!post)checks.push({declared:false,entityId,operation,allowed:true,reasonCode:null});
      continue;
    }
    let selection;
    let targetUndecidable=target.undecidable??false;
    for(const rule of matching){
      const fieldId=rule.scope.fieldId??null;
      const recordValue=fieldId!==null&&Object.hasOwn(state,fieldId)?state[fieldId]:undefined;
      const needsRowSelector=effect&&(rule.scope.kind==='allOf'||rule.scope.rowField);
      if(needsRowSelector)selection??=operation==='create'
        ?resolveCreatedRow(target,before,state)
        :resolveTargetRow(effect,target.selector,before,evaluateSelector);
      const readClause=selection&&needsRowSelector
        ?clause=>actionRowClause({clause,selection,columns})
        :clause=>({source:'entity-field',value:Object.hasOwn(state,clause.fieldId)?state[clause.fieldId]:undefined});
      const decision=rule.scope.kind==='allOf'
        ?recordScopeAllOfDecision({rule,actor:identity,readClause})
        :recordScopeRuleDecision({rule,recordValue,actor:identity});
      checks.push({declared:true,roleId:rule.roleId,entityId,operation,phase,
        scopeKind:rule.scope.kind,fieldId,recordValue:recordValue??null,
        actorId:identity.id,actorPartnerId:identity.partnerId,actorCompanyIds:[...identity.companyIds],allowed:decision.allowed,
        ...(effect?{target:selection?.target??{containerFieldId:effect.fieldId,status:'not-evaluated'}}:{}),
        ...(needsRowSelector?{selectorRequired:true}:{}),
        ...(decision.clauseEvidence?{clauses:decision.clauseEvidence}:{}),
        undecidable:decision.undecidable,reasonCode:decision.reasonCode});
      if(decision.allowed){target.scopeStatus='allowed';break;}
      targetUndecidable ||= decision.undecidable;
    }
    if(target.scopeStatus==='allowed')continue;
    if(!post&&target.postRules.length){target.undecidable=targetUndecidable;continue;}
    target.scopeStatus=targetUndecidable?'undecidable':'denied';
    if(targetUndecidable){
      undecidable=true;
      const detail=effect?"Composite record scope requires a uniquely identifiable target row and explicit row permission fields":"Actor identity or record-scope field values are missing";
      diagnostics.push(diagnostic(RECORD_SCOPE_REASONS.UNDECIDABLE,`Record scope is undecidable: ${entityId}/${operation} ${detail}`,action.id));
    }else{
      denied=true;
      diagnostics.push(diagnostic(RECORD_SCOPE_REASONS.DENIED,`Record scope denied: ${entityId}/${operation} records are outside this role's visible scope`,action.id));
    }
  }
  return{ok:!undecidable&&!denied,undecidable,checks,diagnostics};
}
function requireValid(model){
  const checked=validateRequirementModel(model);
  if(!checked.valid){const error=new Error('Cannot simulate an invalid requirement model');error.code='REQUIREMENT_MODEL_INVALID';error.diagnostics=checked.diagnostics;throw error;}
}
function checkRecord(record,fields,symbols,label,evaluator=evaluateExpression){
  const diagnostics=[];
  for(const key of Object.keys(record))if(!fields.some(field=>field.id===key))diagnostics.push(diagnostic('INPUT_INVALID',`Unknown ${label} field ${key}`,key));
  const values=tagged(record);
  for(const field of fields){
    const result=evaluator({op:'field',id:field.id},{symbols,values});
    if(result.kind==='blocked')diagnostics.push(...result.diagnostics);
    else if(result.value.kind==='missing')diagnostics.push(diagnostic('DATA_UNAVAILABLE',`${label} requires explicit field ${field.id}`,field.id));
  }
  return diagnostics;
}
// The optional `budget` seam is the T04/T05 shared execution ledger. Old callers pass no
// ledger and keep the historical per-call 20000-step v2 behaviour exactly.
function evaluate(expr,symbols,state,input,actorRoles,evaluator=evaluateExpression,budget=null,actorId=null){
  const context={symbols,values:tagged({...state,...input}),actor:{roles:actorRoles},actorId};
  if(budget)context.budget=budget;
  const result=evaluator(expr,context);
  if(result.kind==='blocked')return{diagnostics:result.diagnostics};
  if(!['known','null'].includes(result.value.kind))return{diagnostics:[diagnostic('DATA_UNAVAILABLE','Expression produced a missing value')]};
  return{diagnostics:[],value:result.value.kind==='null'?null:result.value.value};
}
function constraints(model,entityId,symbols,state,actorRoles,budget=null){
  const diagnostics=[],failed=[];
  const world=model.schema==='aisep-requirements-model/2',evaluator=world?evaluateExpressionV2:evaluateExpression;
  for(const constraint of model.constraints.filter(c=>world||c.entityId===entityId)){
    if(!constraint.condition){diagnostics.push(diagnostic('UNRESOLVED_CONSTRAINT','Constraint has no supported executable condition',constraint.id));continue;}
    const result=evaluate(constraint.condition,symbols,state,{},actorRoles,evaluator,budget);
    diagnostics.push(...result.diagnostics);
    if(!result.diagnostics.length&&result.value!==true)failed.push(constraint.id);
  }
  return{diagnostics,failed};
}
function projectNotices(action,status,symbols,state,input,actorRoles,budget=null,actorId=null){
  const notices=[],diagnostics=[];
  for(const notice of action.notices??[]){
    if(notice.status!==status)continue;
    if(notice.condition){
      const condition=evaluate(notice.condition,symbols,state,input,actorRoles,evaluateExpressionV2,budget,actorId);
      if(condition.diagnostics.length)return {notices:[],diagnostics:condition.diagnostics};
      if(condition.value!==true)continue;
    }
    const message=evaluate(notice.message,symbols,state,input,actorRoles,evaluateExpressionV2,budget,actorId);
    if(message.diagnostics.length)return {notices:[],diagnostics:message.diagnostics};
    if(typeof message.value!=='string')return {notices:[],diagnostics:[diagnostic('TYPE_MISMATCH','Notice message must produce nonnullable text',action.id)]};
    if(message.value.length>20000)return {notices:[],diagnostics:[diagnostic('RESOURCE_LIMIT','Notice message exceeds 20000 characters',action.id)]};
    notices.push(message.value);
  }
  return {notices,diagnostics};
}

// The same deterministic transition engine powers exploration and acceptance replay.
// Assignments all read the original state; candidate state becomes visible only after invariants pass.
function transition(model,{entityId,state,actionId,actorRoles,input,budget=null,actor=null,recordRules=null},{includeConstraintFailures=false,previewActorId=null}={}){
  const before=clone(state),after=clone(state),diagnostics=[],reasonCodes=[];
  const world=model.schema==='aisep-requirements-model/2',evaluator=world?evaluateExpressionV2:evaluateExpression;
  const normalizedRules=arrayOf(recordRules),scopeEvidence=[];
  let scopeTargets=[];
  const identity=actorIdentityInfo(actor);
  // Prototype role identities can populate expression values but never authorize record scope.
  const expressionActorId=identity.id??previewActorId;
  const result=(status,next=after,violatedConstraintIds=[])=>{
    let notices=[];
    // A rejected role has no business identity for this action. Do not run
    // its duplicate/owner notice expressions with a missing actor.
    const recordAuthorizationDenied=reasonCodes.includes('ROLE_DENIED')||
      reasonCodes.includes(RECORD_SCOPE_REASONS.DENIED)||reasonCodes.includes(RECORD_SCOPE_REASONS.UNDECIDABLE);
    if(world&&status!=='blocked'&&!recordAuthorizationDenied){
      const projected=projectNotices(action,status,symbols,before,input,actorRoles,budget,expressionActorId);
      if(projected.diagnostics.length){diagnostics.push(...projected.diagnostics);reasonCodes.push('NOTICE_INVALID');status='blocked';next=clone(before);}
      else notices=projected.notices;
    }
    const response={status,state:next,before,reasonCodes:[...new Set(reasonCodes)],diagnostics,...(world?{notices}:{}),
      ...(includeConstraintFailures&&status==='denied'&&violatedConstraintIds.length?{violatedConstraintIds}:{})};
    const scopedTargets=scopeTargets.filter(target=>target.matching.length);
    if(!scopedTargets.length)return response;
    // A guard or an invalid effect can end the action before deferred rules run.
    let scopeStatus='undecidable';
    if(scopedTargets.every(target=>target.scopeStatus==='allowed'))scopeStatus='allowed';
    else if(!scopedTargets.some(target=>target.scopeStatus==='undecidable')&&
      scopedTargets.some(target=>target.scopeStatus==='denied'))scopeStatus='denied';
    return {...response,recordScope:{schema:'aisep-record-scope-evidence/1',status:scopeStatus,declared:true,checks:scopeEvidence,
      ...(scopeEvidence.some(check=>check.target||check.scopeKind==='allOf')?{actor:identity,stateUnchanged:isDeepStrictEqual(before,next)}:{})}};
  };
  const entity=model.entities.find(e=>e.id===entityId),action=model.actions.find(a=>a.id===actionId);
  if(!entity||!action||(!world&&action.entityId!==entityId)){diagnostics.push(diagnostic('REFERENCE_UNKNOWN','Action and entity must resolve within the same scenario'));reasonCodes.push('REFERENCE_UNKNOWN');return result('blocked');}
  if(!action.effects.length){diagnostics.push(diagnostic('UNRESOLVED_ACTION','Action has no declared state effects',action.id));reasonCodes.push('UNRESOLVED_ACTION');return result('blocked');}
  if(actorRoles.some(role=>!model.roles.some(r=>r.id===role))){diagnostics.push(diagnostic('ROLE_UNKNOWN','Actor roles must be declared'));reasonCodes.push('ROLE_UNKNOWN');return result('blocked');}
  const symbols=requirementSymbols(model,entityId,action.inputFields);
  const fields=world?model.entities.flatMap(e=>e.fields):entity.fields;
  diagnostics.push(...checkRecord(state,fields,symbols,'state',evaluator),...checkRecord(input,action.inputFields,symbols,'input',evaluator));
  if(diagnostics.length){reasonCodes.push('INPUT_INVALID');return result('blocked');}
  const prior=constraints(model,entityId,requirementSymbols(model,entityId),state,actorRoles,budget);
  diagnostics.push(...prior.diagnostics);
  if(prior.failed.length)diagnostics.push(...prior.failed.map(id=>diagnostic('INITIAL_CONSTRAINT_VIOLATION','Explicit initial state violates a declared invariant',id)));
  if(diagnostics.length){reasonCodes.push('INITIAL_STATE_INVALID');return result('blocked');}
  if(action.allowedRoles.length&&!action.allowedRoles.some(role=>actorRoles.includes(role))){reasonCodes.push('ROLE_DENIED');return result('denied',clone(before));}
  // Updates authorize against the original snapshot. Only legacy entity mirrors may defer
  // their ownership check to the create result. Effects remain uncommitted until both phases pass.
  if(normalizedRules.length)scopeTargets=actionScopeTargets(model,action,normalizedRules,actorRoles);
  if(scopeTargets.length){
    const scope=actionScopeChecks({targets:scopeTargets,action,identity,state:before,phase:'pre-effect',
      evaluateSelector:expr=>evaluate(expr,symbols,before,input,actorRoles,evaluator,budget,identity.id)});
    scopeEvidence.push(...scope.checks);
    if(!scope.ok){
      diagnostics.push(...scope.diagnostics);
      reasonCodes.push(scope.undecidable?RECORD_SCOPE_REASONS.UNDECIDABLE:RECORD_SCOPE_REASONS.DENIED);
      return result('denied',clone(before));
    }
  }
  // Keep the caller's draft and the authorization snapshot intact. Validation
  // precedes every effect, including writes to related fields in this command.
  const temporal=world?prepareTemporalAction(action,state,input):null;
  if(temporal?.denial){reasonCodes.push(temporal.denial);return result('denied');}
  if(temporal)input=temporal.input;
  if(action.guard){
    const guard=evaluate(action.guard,symbols,temporal?.guardState??state,input,actorRoles,evaluator,budget,expressionActorId);diagnostics.push(...guard.diagnostics);
    if(!guard.diagnostics.length&&guard.value!==true)reasonCodes.push('GUARD_DENIED');
  }
  if(diagnostics.length){reasonCodes.push('DATA_UNAVAILABLE');return result('blocked');}
  if(reasonCodes.length)return result('denied');
  for(const effect of action.effects){
    const evaluated=evaluate(effect.value,symbols,temporal?.effectState??state,input,actorRoles,evaluator,budget,expressionActorId);diagnostics.push(...evaluated.diagnostics);
    if(!evaluated.diagnostics.length)after[effect.fieldId]=clone(evaluated.value);
  }
  if(world)diagnostics.push(...inspectJSON(after));
  diagnostics.push(...checkRecord(after,fields,symbols,'result',evaluator));
  if(diagnostics.length){reasonCodes.push('EFFECT_INVALID');return result('blocked',clone(before));}
  if(scopeTargets.length){
    const scope=actionScopeChecks({targets:scopeTargets,action,identity,state:after,before,phase:'post-effect'});
    scopeEvidence.push(...scope.checks);
    if(!scope.ok){
      diagnostics.push(...scope.diagnostics);
      reasonCodes.push(scope.undecidable?RECORD_SCOPE_REASONS.UNDECIDABLE:RECORD_SCOPE_REASONS.DENIED);
      return result('denied',clone(before));
    }
  }
  const invariant=constraints(model,entityId,requirementSymbols(model,entityId),after,actorRoles,budget);
  diagnostics.push(...invariant.diagnostics);
  if(diagnostics.length){reasonCodes.push('DATA_UNAVAILABLE');return result('blocked',clone(before));}
  if(invariant.failed.length){reasonCodes.push('CONSTRAINT_VIOLATION');return result('denied',clone(before),invariant.failed);}
  return result('allowed');
}

/**
 * v4 recordRules 的 V3 delete 判定（不改变 state）。
 *
 * 边界：DSL v4.1 没有 delete 动作引擎，draft schema 也 fail-closed（delete 操作无法由命令/查询推导），
 * 因此本函数是**授权判定**而不是删除执行：同一实体状态 + 显式 actor 身份 + 显式 delete 记录范围，
 * 返回 allowed/denied/blocked，永不修改 state。无任何 delete 声明 => denied/DELETE_SCOPE_NOT_DECLARED
 * （fail-closed，不默认允许删除）。
 */
export function checkRequirementDelete(model,options){
  requireValid(model);
  const diagnostics=inspectJSON(plain(options)?options:options);
  const keys=['entityId','state','actorRoles','actor','recordRules'];
  const actorInfo=options?.actor===undefined?{id:null,partnerId:null,companyIds:[],userType:null}:actorIdentityInfo(options.actor);
  const rulesInfo=normalizeRecordRules(options?.recordRules);
  if(actorInfo===null)diagnostics.push(diagnostic('INPUT_INVALID',"actor must be an {id?:string, partnerId?:string, companyIds?:string[], userType?:internal|portal|public} object"));
  if(!rulesInfo.ok)diagnostics.push(...rulesInfo.diagnostics);
  if(diagnostics.length||!plain(options)||Object.keys(options).some(key=>!keys.includes(key))||keys.some(key=>!Object.hasOwn(options,key))||!plain(options.state)||typeof options.entityId!=='string'||!Array.isArray(options.actorRoles)||options.actorRoles.some(role=>typeof role!=='string')||actorInfo===null||!rulesInfo.ok){
    const error=new Error('Delete scope requires explicit entityId, state, actorRoles, actor and recordRules');error.code='REQUIREMENT_DELETE_SCOPE_INVALID';error.diagnostics=diagnostics;throw error;
  }
  const entity=model.entities.find(entry=>entry.id===options.entityId);
  if(!entity)return{status:'blocked',reasonCodes:['REFERENCE_UNKNOWN'],diagnostics:[diagnostic('REFERENCE_UNKNOWN','Delete entity must be declared',options.entityId)],state:clone(options.state)};
  if(options.actorRoles.some(role=>!model.roles.some(entry=>entry.id===role)))return{status:'blocked',reasonCodes:['ROLE_UNKNOWN'],diagnostics:[diagnostic('ROLE_UNKNOWN','Actor roles must be declared')],state:clone(options.state)};
  const matching=rulesInfo.rules.filter(rule=>options.actorRoles.includes(rule.roleId)&&rule.entityId===entity.id&&rule.operations.includes('delete'));
  const state=options.state;
  const checks=[];
  if(!matching.length){
    return{status:'denied',reasonCodes:[RECORD_SCOPE_REASONS.DELETE_NOT_DECLARED],state:clone(state),
      diagnostics:[diagnostic(RECORD_SCOPE_REASONS.DELETE_NOT_DECLARED,"No delete record scope is declared for this entity for any actor role; deletion is denied by default",entity.id)],
      recordScope:{schema:'aisep-record-scope-evidence/1',status:'not-declared',declared:false,operation:'delete',entityId:entity.id,checks:[]}};
  }
  let allowed=false,undecidable=false;
  for(const rule of matching){
    const fieldId=rule.scope.fieldId??null;
    const hasField=fieldId!==null&&Object.hasOwn(state,fieldId);
    const recordValue=hasField?state[fieldId]:undefined;
    const record = rule.scope.kind === 'allOf'
      ? Object.fromEntries((Array.isArray(rule.scope.clauses) ? rule.scope.clauses : []).map(clause => [clause.fieldId, Object.hasOwn(state, clause.fieldId) ? state[clause.fieldId] : undefined]))
      : undefined;
    const decision=recordScopeRuleDecision({rule,recordValue,record,actor:actorInfo});
    checks.push({declared:true,roleId:rule.roleId,entityId:entity.id,operation:'delete',scopeKind:rule.scope.kind,
      fieldId,recordValue:recordValue===undefined?null:recordValue,actorId:actorInfo.id,actorPartnerId:actorInfo.partnerId,
      actorCompanyIds:[...actorInfo.companyIds],allowed:decision.allowed,undecidable:decision.undecidable,reasonCode:decision.reasonCode});
    if(decision.allowed){allowed=true;break;}
    if(decision.undecidable)undecidable=true;
  }
  const status=allowed?'allowed':'denied';
  const reasonCodes=allowed?[]:[undecidable?RECORD_SCOPE_REASONS.UNDECIDABLE:RECORD_SCOPE_REASONS.DENIED];
  return{status,reasonCodes,state:clone(state),
    diagnostics:allowed?[]:[diagnostic(reasonCodes[0],undecidable?"Delete record scope is undecidable: actor identity, company or field values are missing; access is denied":"Delete record scope denied: the record is outside the actor roles' deletable scope",entity.id)],
    recordScope:{schema:'aisep-record-scope-evidence/1',status:allowed?'allowed':(undecidable?'undecidable':'denied'),declared:true,operation:'delete',entityId:entity.id,checks}};
}

export function executeRequirementAction(model,options,settings){
  requireValid(model);
  return executeAction(model,options,settings);
}
// Repeated steps use one validated private model. The caller cannot substitute
// a different model after preparation. All per-operation checks still run.
export function prepareActionReplay(model){
  const fixed=structuredClone(model);
  requireValid(fixed);
  return options=>executeAction(fixed,options);
}
function executeAction(model,options,{includeConstraintFailures=false,previewActorId=null}={}){
  // The optional execution ledger is an object with functions; inspect only the JSON
  // payload so old callers and the new budget seam share one validation path.
  const payload=plain(options)?Object.fromEntries(Object.entries(options).filter(([key])=>key!=='budget')):options;
  const diagnostics=inspectJSON(payload);
  const keys=['entityId','state','actionId','actorRoles','input'];
  const optionalKeys=['actor','recordRules'];
  const budget=options?.budget;
  if(budget!==undefined&&(!budget||typeof budget!=='object'||budget.schema!==BUDGET_VERSION))throw new TypeError(`Command execution budget must be a ${BUDGET_VERSION} ledger`);
  // v4 记录范围是可选可信输入：actor={id?,partnerId?}；recordRules 见 normalizeRecordRules。
  const actorInfo=options?.actor===undefined?{id:null,partnerId:null,companyIds:[],userType:null}:actorIdentityInfo(options.actor);
  const recordRulesInfo=normalizeRecordRules(options?.recordRules);
  if(actorInfo===null)diagnostics.push(diagnostic('INPUT_INVALID',"actor must be an {id?:string, partnerId?:string, companyIds?:string[], userType?:internal|portal|public} object"));
  if(!recordRulesInfo.ok)diagnostics.push(...recordRulesInfo.diagnostics);
  if(diagnostics.length||!plain(options)||Object.keys(options).some(key=>!keys.includes(key)&&!optionalKeys.includes(key)&&key!=='budget')||keys.some(key=>!Object.hasOwn(options,key))||!plain(options.state)||!plain(options.input)||typeof options.entityId!=='string'||typeof options.actionId!=='string'||!Array.isArray(options.actorRoles)||options.actorRoles.some(role=>typeof role!=='string')||actorInfo===null||!recordRulesInfo.ok){
    const error=new Error('Exploration requires explicit entityId, state, actionId, actorRoles, and input');error.code='REQUIREMENT_EXPLORATION_INVALID';error.diagnostics=diagnostics;throw error;
  }
  return transition(model,{...options,...(options?.actor!==undefined?{actor:actorInfo}:{}),...(options?.recordRules!==undefined?{recordRules:recordRulesInfo.rules}:{})},{includeConstraintFailures,previewActorId});
}

function assertionsFor(scenario,step,observation){
  const assertions=[];
  const add=(actualPath,expected,actual,present=true)=>{
    const passed=present&&isDeepStrictEqual(actual,expected);
    assertions.push({id:`${scenario.id}:${step.id}:${assertions.length+1}`,scenarioId:scenario.id,stepId:step.id,actualPath,expected:clone(expected),actual:present?clone(actual):null,present,passed,code:passed?null:present?'ASSERTION_FAILED':'ACTUAL_PATH_MISSING'});
  };
  add('/status',step.expect.status,observation.status);
  for(const [fieldId,value] of Object.entries(step.expect.state))add(`/state/${pointer(fieldId)}`,value,observation.state[fieldId],Object.hasOwn(observation.state,fieldId));
  if(step.expect.reasonCodes)add('/reasons',[...step.expect.reasonCodes].sort(),[...observation.reasonCodes].sort());
  if(Object.hasOwn(step.expect,'notices'))add('/notices',step.expect.notices,observation.notices,Object.hasOwn(observation,'notices'));
  return assertions;
}
export function simulateRequirementModel(model,options={}){
  requireValid(model);
  if(inspectJSON(options).length||!plain(options)||Object.keys(options).some(key=>key!=='scenarioIds')||(options.scenarioIds!==undefined&&(!Array.isArray(options.scenarioIds)||options.scenarioIds.some(id=>typeof id!=='string'||!model.scenarios.some(s=>s.id===id)))))throw new Error('Simulation options only support declared scenarioIds');
  const world=model.schema==='aisep-requirements-model/2',compilation=compileRequirementModel(model),selected=model.scenarios.filter(s=>!options.scenarioIds||options.scenarioIds.includes(s.id));
  const scenarios=selected.map(scenario=>{
    let state=clone(scenario.initialState);const steps=[];
    for(const step of scenario.steps){
      const observation=transition(model,{entityId:scenario.entityId,state,actionId:step.actionId,actorRoles:step.actorRoles,input:step.input,
        ...(world&&Object.hasOwn(step,'actorId')?{actor:{id:step.actorId}}:{})});
      const assertions=assertionsFor(scenario,step,observation);state=observation.state;
      steps.push({id:step.id,actionId:step.actionId,status:observation.status,before:observation.before,after:clone(state),reasons:observation.reasonCodes,diagnostics:observation.diagnostics,...(world?{notices:[...observation.notices]}:{}),assertions});
    }
    const assertions=steps.flatMap(step=>step.assertions),failures=assertions.filter(a=>!a.passed);
    const expectationsMatched=steps.length>0&&!failures.length,blockedSteps=steps.filter(step=>step.status==='blocked').length;
    return{id:scenario.id,passed:expectationsMatched&&(!world||(!blockedSteps&&steps.every(step=>!step.diagnostics.length))),steps,assertions,failures,finalState:clone(state),...(world?{expectationsMatched,blockedSteps}:{} )};
  });
  const assertions=scenarios.flatMap(s=>s.assertions),failures=assertions.filter(a=>!a.passed);
  return{schema:world?'aisep-requirements-simulation/2':'aisep-requirements-simulation/1',semanticHash:compilation.semanticHash,passed:scenarios.length>0&&scenarios.every(s=>s.passed),scenarios,assertions,failures,externalVerificationPending:model.qualities.map(q=>q.id),...(world?{expectationsMatched:scenarios.length>0&&scenarios.every(s=>s.expectationsMatched),blockedSteps:scenarios.reduce((sum,s)=>sum+s.blockedSteps,0)}:{}),scope:world?'Finite explicit world state with atomic effects; no external environment, generated software, or natural-language correctness is verified.':'Finite single-entity state per scenario; no external environment, generated software, or natural-language correctness is verified.'};
}

import {createHash} from 'node:crypto';
import {inspectJSON,inspectNativeDocumentJSON,validateStructure,expressionSchema,valueTypeSchema,ID_PATTERN,LIMITS,NATIVE_DOCUMENT_LIMITS,SEMANTIC_VERSION} from '../dsl/schema.mjs';
import {validateExpression} from '../dsl/expressions.mjs';
import {expressionSchemaV2,valueTypeSchemaV2,validateExpressionV2,evaluateExpressionV2,valueLanguageValidationLimitsV2} from './value-language-v2.mjs';
import {applyRequirementObjectEdit} from './local-edit.mjs';
import {memoizeReplayValidation} from './replay-validation.mjs';

const string={type:'string',minLength:1,pattern:'\\S'}, id={type:'string',pattern:ID_PATTERN}, boolean={type:'boolean'};
const enumeration=(...values)=>({enum:values});
const array=(items,uniqueItems=false)=>({type:'array',items,...(uniqueItems?{uniqueItems:true}:{})});
const object=(properties,optional=[])=>({type:'object',properties,required:Object.keys(properties).filter(k=>!optional.includes(k)),additionalProperties:false});
const nullable=schema=>({anyOf:[schema,{type:'null'}]});
const ids=array(id,true), refs={sourceRefs:ids}, text={id,text:string,...refs};
const fieldSchema=object({id,name:string,valueType:valueTypeSchema,nullable:boolean,nonEmpty:boolean,...refs});
const scalarRecord={type:'object'};
const expression={...expressionSchema,$defs:{expression:expressionSchema}};
const expectation=object({status:enumeration('allowed','denied','blocked'),state:scalarRecord,reasonCodes:array(string,true)},['reasonCodes']);
const collections={
  goals:array(object(text)), terms:array(object({...text,members:{...array(string,true),minItems:1}},['members'])),
  roles:array(object({id,name:string,...refs})),
  entities:array(object({id,name:string,...refs,fields:array(fieldSchema)})),
  actions:array(object({id,name:string,entityId:id,...refs,inputFields:array(fieldSchema),allowedRoles:ids,guard:nullable(expression),effects:array(object({fieldId:id,value:expression}))})),
  constraints:array(object({...text,entityId:id,condition:nullable(expression)})),
  qualities:array(object({...text,target:nullable(object({metric:string,operator:enumeration('eq','lt','lte','gt','gte'),value:{type:'integer'},unit:string})),verification:nullable(object({method:enumeration('test','measurement','inspection'),procedure:string})),condition:string,validationStage:enumeration('stage.behavior','stage.system-validation')},['condition','validationStage'])),
  questions:array(object({...text,blocking:boolean,answer:nullable(object({sourceId:id,text:string}))})),
  acceptance:array(object({...text,scenarioIds:ids})),
  scenarios:array(object({id,name:string,entityId:id,...refs,acceptanceIds:ids,initialState:scalarRecord,steps:array(object({id,actionId:id,actorRoles:ids,input:scalarRecord,expect:expectation}))})),
};
export const modelSchema=object({schema:enumeration('aisep-requirements-model/1'),id,title:string,sources:array(object({id,text:string,kind:enumeration('user_stated','imported','user_answer','feedback')})),...collections,presentation:{type:'object'}});
// A separate schema keeps v1 consumers and archived candidates on their original language.
function worldSchema(value){
  if(value===valueTypeSchema)return valueTypeSchemaV2;
  if(value===expression)return {...expressionSchemaV2,$defs:expressionSchemaV2.$defs};
  if(Array.isArray(value))return value.map(worldSchema);
  return value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,worldSchema(item)])):value;
}
export const modelSchemaV2=worldSchema(modelSchema);
modelSchemaV2.properties.schema=enumeration('aisep-requirements-model/2');
modelSchemaV2.properties.actions.items.properties.notices={...array(object({status:enumeration('allowed','denied'),condition:nullable(worldSchema(expression)),message:worldSchema(expression)})),maxItems:8};
modelSchemaV2.properties.scenarios.items.properties.steps.items.properties.expect.properties.notices={...array({type:'string'}),maxItems:8};
modelSchemaV2.properties.scenarios.items.properties.steps.items.properties.actorId={type:'string',minLength:1};
export function requirementModelLanguageSchema(schema){
  if(schema!=='aisep-requirements-model/2')return modelSchema;
  const compact=value=>{
    if(value===valueTypeSchemaV2)return {$ref:'#/$defs/valueType'};
    if(value?.$defs===expressionSchemaV2.$defs&&value.oneOf)return {$ref:'#/$defs/expression'};
    if(Array.isArray(value))return value.map(compact);
    return value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,compact(item)])):value;
  };
  return {...compact(modelSchemaV2),$defs:{...valueTypeSchemaV2.$defs,...expressionSchemaV2.$defs}};
}
const kinds={goals:'goal',terms:'term',roles:'role',entities:'entity',actions:'action',constraints:'constraint',qualities:'quality',questions:'question',acceptance:'acceptance',scenarios:'scenario'};
const forbidden=new Set(['__proto__','prototype','constructor']);
const clone=value=>structuredClone(value);
const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])])):value;
const hash=value=>createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
const canonicalType=value=>Array.isArray(value)?value.map(canonicalType):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,key==='fields'&&value.kind==='record'?[...item].sort((a,b)=>a.id.localeCompare(b.id)).map(canonicalType):canonicalType(item)])):value;
const issue=(code,objectId,message,path='',severity='error')=>({code,objectId,path,severity,message});

export function createRequirementModel({id,title,sources=[]}={}) {
  const model={schema:'aisep-requirements-model/1',id,title,sources:clone(sources),...Object.fromEntries(Object.keys(collections).map(k=>[k,[]])),presentation:{}};
  const checked=validateRequirementModel(model);
  if(!checked.valid) throw invalid(checked.diagnostics);
  return model;
}
function entries(model){
  const result=[];
  for(const [collection,kind] of Object.entries(kinds)) for(const [index,item] of (model[collection]||[]).entries()){
    const path=`/${collection}/${index}`;result.push({item,kind,path});
    const nestedKey=collection==='entities'?'fields':collection==='actions'?'inputFields':null;
    if(nestedKey)for(const [childIndex,nested] of item[nestedKey].entries())result.push({item:nested,kind:collection==='entities'?'field':'inputField',path:`${path}/${nestedKey}/${childIndex}`});
    if(collection==='scenarios')for(const [stepIndex,step] of item.steps.entries())result.push({item:{...step,sourceRefs:item.sourceRefs},kind:'scenarioStep',path:`${path}/steps/${stepIndex}`});
  }
  return result;
}
export function collectRequirementObjects(model){
  return entries(model).map(({item,kind})=>({id:item.id,kind,sourceRefs:[...(item.sourceRefs||[])]}));
}
export function requirementSymbols(model,entityId,inputFields=[]){
  return [
    ...model.roles.map(role=>({id:role.id,kind:'role'})),
    ...model.entities.map(entity=>({id:entity.id,kind:'entity'})),
    ...model.terms.filter(term=>term.members).map(term=>({id:term.id,kind:'enum',members:term.members})),
    ...(model.schema==='aisep-requirements-model/2'?model.entities.flatMap(entity=>entity.fields):(model.entities.find(entity=>entity.id===entityId)?.fields||[])).concat(inputFields).map(field=>({...field,kind:'field'})),
  ];
}
function invalid(diagnostics){const error=new Error('Requirement model violates its closed JSON contract');error.code='REQUIREMENT_MODEL_INVALID';error.diagnostics=diagnostics;return error;}
function containsActorLookup(value){
  return value!==null&&typeof value==='object'&&(['hasRole','actorId'].includes(value.op)||Object.values(value).some(containsActorLookup));
}
function validateRequirementModelUncached(model){
  const diagnostics=model?.schema==='aisep-requirements-model/2'?inspectNativeDocumentJSON(model):inspectJSON(model);
  if(diagnostics.length)return{valid:false,diagnostics};
  const world=model?.schema==='aisep-requirements-model/2';
  diagnostics.push(...validateStructure(model,world?modelSchemaV2:modelSchema));
  if(diagnostics.length)return{valid:false,diagnostics};
  const all=entries(model), byId=new Map(), sourceMap=new Map(model.sources.map(s=>[s.id,s]));
  const fail=(code,item,message,path='')=>diagnostics.push(issue(code,item?.id||'',message,path));
  for(const {item,path} of [{item:model,path:''},...model.sources.map(item=>({item,path:'/sources'})),...all]){
    if(forbidden.has(item.id)||item.id.split(/[.:-]/).some(part=>forbidden.has(part))) fail('UNSAFE_IDENTIFIER',item,'Reserved property names cannot be identifiers',path);
    if(byId.has(item.id))fail('DUPLICATE_ID',item,'Every source and object identity must be unique',path);
    byId.set(item.id,item);
  }
  for(const {item,path} of all) for(const sourceId of item.sourceRefs||[])if(!sourceMap.has(sourceId))fail('SOURCE_UNKNOWN',item,`Unknown source ${sourceId}`,path);
  const known=(collection,key,item,label)=>{if(!model[collection].some(o=>o.id===key))fail('REFERENCE_UNKNOWN',item,`Unknown ${label} ${key}`);};
  const checkField=field=>{
    if(field.nonEmpty&&field.valueType.kind!=='text') fail('TYPE_MISMATCH',field,'nonEmpty is only valid for text');
    if(field.valueType.kind==='enum'&&!model.terms.some(t=>t.id===field.valueType.enumId&&t.members))fail('REFERENCE_UNKNOWN',field,'Enum requires a declared term with members');
    if(field.valueType.kind==='entityRef')known('entities',field.valueType.entityId,field,'entity');
    if(world){
      const checked=validateExpressionV2({op:'field',id:field.id},{symbols:[...requirementSymbols(model),{...field,kind:'field'}].filter((s,i,all)=>all.findIndex(other=>other.id===s.id)===i)});
      diagnostics.push(...checked.diagnostics.map(d=>({...d,objectId:field.id})));
    }
  };
  const checkExpression=(expr,symbols,owner,expected)=>{
    const checked=(world?validateExpressionV2:validateExpression)(expr,{symbols});
    diagnostics.push(...checked.diagnostics.map(d=>({...d,objectId:owner.id})));
    if(!checked.diagnostics.length&&expected&&hash(world?canonicalType(checked.type?.baseType):checked.type?.baseType)!==hash(world?canonicalType(expected.valueType):expected.valueType))fail('TYPE_MISMATCH',owner,'Expression and assignment target must have identical types and units');
    if(expected&&checked.type?.nullable&&!expected.nullable)fail('TYPE_MISMATCH',owner,'Nullable expression cannot assign a nonnullable field');
    return checked;
  };
  for(const entity of model.entities)entity.fields.forEach(checkField);
  for(const action of model.actions){
    known('entities',action.entityId,action,'entity'); action.allowedRoles.forEach(role=>known('roles',role,action,'role')); action.inputFields.forEach(checkField);
    const symbols=requirementSymbols(model,action.entityId,action.inputFields),entity=model.entities.find(e=>e.id===action.entityId);
    if(action.guard)checkExpression(action.guard,symbols,action,{valueType:{kind:'bool'},nullable:false});
    for(const notice of action.notices??[]){
      if(notice.condition)checkExpression(notice.condition,symbols,action,{valueType:{kind:'bool'},nullable:false});
      checkExpression(notice.message,symbols,action,{valueType:{kind:'text'},nullable:false});
    }
    const targets=new Set();
    for(const effect of action.effects){
      const target=(world?model.entities.flatMap(e=>e.fields):entity?.fields||[]).find(f=>f.id===effect.fieldId);
      if(!target)fail('REFERENCE_UNKNOWN',action,`Effect target must be a field on ${action.entityId}`);
      if(targets.has(effect.fieldId))fail('DUPLICATE_EFFECT',action,'An action can assign each field only once');targets.add(effect.fieldId);
      checkExpression(effect.value,symbols,action,target);
    }
  }
  for(const [index,constraint] of model.constraints.entries()){
    known('entities',constraint.entityId,constraint,'entity');
    if(constraint.condition){
      checkExpression(constraint.condition,requirementSymbols(model,constraint.entityId),constraint,{valueType:{kind:'bool'},nullable:false});
      if(containsActorLookup(constraint.condition))fail('CONSTRAINT_CONTEXT_UNSUPPORTED',constraint,'Entity invariants depend only on entity state. Put actor policy in action.allowedRoles or action.guard; retain unsupported query requirements as condition:null with acceptance criteria.',`/constraints/${index}/condition`);
    }
  }
  for(const question of model.questions)if(question.answer){
    const source=sourceMap.get(question.answer.sourceId);
    if(source?.kind!=='user_answer'||source.text!==question.answer.text)fail('ANSWER_AUTHORITY_INVALID',question,'Answer must exactly cite a preserved user_answer source');
  }
  for(const accept of model.acceptance)accept.scenarioIds.forEach(s=>known('scenarios',s,accept,'scenario'));
  const record=(value,fields,owner,label)=>{
    for(const [key,entry] of Object.entries(value)){
      if(forbidden.has(key)||!fields.some(f=>f.id===key))fail('REFERENCE_UNKNOWN',owner,`Unknown ${label} field ${key}`);
      if(!world&&entry!==null&&!['string','boolean','number'].includes(typeof entry))fail('TYPE_MISMATCH',owner,'Scenario fixture and expected values must be scalars');
      if(world&&fields.some(f=>f.id===key)){
        const symbols=[...requirementSymbols(model),...fields.filter(f=>!requirementSymbols(model).some(s=>s.id===f.id)).map(f=>({...f,kind:'field'}))];
        const result=evaluateExpressionV2({op:'field',id:key},{symbols,values:{[key]:entry===null?{kind:'null'}:{kind:'known',value:entry}}});
        if(result.kind==='blocked')diagnostics.push(...result.diagnostics.map(d=>({...d,objectId:owner.id})));
      }
    }
  };
  for(const scenario of model.scenarios){
    known('entities',scenario.entityId,scenario,'entity'); scenario.acceptanceIds.forEach(a=>known('acceptance',a,scenario,'acceptance'));
    const fields=world?model.entities.flatMap(e=>e.fields):model.entities.find(e=>e.id===scenario.entityId)?.fields||[];
    record(scenario.initialState,fields,scenario,'initial state');
    for(const step of scenario.steps){
      const action=model.actions.find(a=>a.id===step.actionId);known('actions',step.actionId,step,'action');
      if(!world&&action&&action.entityId!==scenario.entityId)fail('SCENARIO_SCOPE_UNSUPPORTED',step,'Each scenario operates on a single declared entity');
      step.actorRoles.forEach(role=>known('roles',role,step,'role'));
      record(step.input,action?.inputFields||[],step,'input');record(step.expect.state,fields,step,'expected state');
    }
  }
  return{valid:diagnostics.length===0,diagnostics};
}

export function validateRequirementModel(model){
  return memoizeReplayValidation('model',[
    model,modelSchema,modelSchemaV2,expressionSchema,valueTypeSchema,expressionSchemaV2,valueTypeSchemaV2,
    LIMITS,NATIVE_DOCUMENT_LIMITS,valueLanguageValidationLimitsV2,ID_PATTERN,SEMANTIC_VERSION,
  ],()=>validateRequirementModelUncached(model),result=>result?.valid===true);
}

export function compileRequirementModel(model){
  const checked=validateRequirementModel(model),diagnostics=[...checked.diagnostics];
  const emptyCoverage={sources:[],coveredSourceIds:[],uncoveredSourceIds:[],objects:[]};
  if(!checked.valid)return{valid:false,semanticHash:null,presentationHash:null,diagnostics,coverage:emptyCoverage,readiness:{specification:{ready:false,blockers:diagnostics},simulation:{ready:false,blockers:diagnostics}}};
  const {title,presentation,...semantic}=model, objects=collectRequirementObjects(model);
  const coverage={objects,sources:model.sources.map(source=>({id:source.id,objectIds:objects.filter(o=>o.sourceRefs.includes(source.id)).map(o=>o.id)}))};
  for(const question of model.questions)if(question.answer){const source=coverage.sources.find(s=>s.id===question.answer.sourceId);source?.objectIds.push(question.id);}
  coverage.coveredSourceIds=coverage.sources.filter(s=>s.objectIds.length).map(s=>s.id).sort();
  coverage.uncoveredSourceIds=coverage.sources.filter(s=>!s.objectIds.length).map(s=>s.id).sort();
  const add=(code,item,message,severity='error')=>diagnostics.push(issue(code,item?.id||model.id,message,'',severity));
  if(!model.goals.length&&!model.actions.length&&!model.constraints.length&&!model.qualities.length)add('NO_OBLIGATIONS',model,'At least one meaningful goal, action, constraint, or quality is required');
  if(!model.sources.length)add('NO_SOURCES',model,'Preserve at least one requirement source');
  for(const object of objects)if(!object.sourceRefs.length)add('SOURCE_REFS_REQUIRED',object,'Explicit source provenance is required');
  for(const id of coverage.uncoveredSourceIds)add('SOURCE_UNCOVERED',{id},'Raw source has no explicit model coverage; natural-language equivalence has not been established');
  for(const question of model.questions)if(question.blocking&&!question.answer)add('UNANSWERED_QUESTION',question,'Blocking question requires a user answer');
  for(const action of model.actions)if(!action.effects.length)add('UNRESOLVED_ACTION',action,'Action has no declared state effects; retain it as an incomplete candidate, not verified behavior');
  for(const constraint of model.constraints)if(!constraint.condition)add('UNRESOLVED_CONSTRAINT',constraint,'Constraint has no supported executable condition');
  for(const quality of model.qualities){
    if(!quality.target||!quality.verification||!quality.verification.procedure.trim())add('QUALITY_NOT_MEASURABLE',quality,'Quality requires a measurable target and verification procedure');
    else add('EXTERNAL_VERIFICATION_PENDING',quality,'Target is specified; external measurements have not been verified','info');
  }
  const specBlockers=diagnostics.filter(d=>d.severity==='error'), simulationBlockers=[...specBlockers];
  const simulationIssue=(code,item,message)=>simulationBlockers.push(issue(code,item.id,message));
  if(!model.actions.length)simulationIssue('NO_ACTIONS',model,'No declared actions to simulate');
  if(!model.scenarios.length)simulationIssue('NO_SCENARIOS',model,'Explicit state/input fixtures and independent expectations are required');
  for(const scenario of model.scenarios){
    if(!scenario.steps.length)simulationIssue('NO_SCENARIO_STEPS',scenario,'Scenario requires at least one action step');
    if(!scenario.acceptanceIds.length&&!model.acceptance.some(a=>a.scenarioIds.includes(scenario.id)))simulationIssue('ACCEPTANCE_UNLINKED',scenario,'Scenario must cite an acceptance criterion');
  }
  for(const action of model.actions)if(!model.scenarios.some(s=>s.steps.some(step=>step.actionId===action.id)))simulationIssue('ACTION_UNCOVERED',action,'Action needs an explicit scenario');
  return{valid:true,semanticHash:hash(semantic),presentationHash:hash({title,presentation}),diagnostics,coverage,readiness:{specification:{ready:!specBlockers.length,blockers:specBlockers},simulation:{ready:!simulationBlockers.length,blockers:simulationBlockers}},scope:model.schema==='aisep-requirements-model/2'?'Finite explicit world state with atomic effects; no external environment, generated software, or natural-language correctness is verified.':'Finite single-entity state per scenario; no external environment or natural-language correctness is verified.'};
}

export function migrateRequirementModelV2(model){
  const checked=validateRequirementModel(model);if(!checked.valid)throw invalid(checked.diagnostics);
  if(model.schema!=='aisep-requirements-model/1')throw new Error('Only explicit v1 to v2 migration is supported');
  const fields=model.entities.flatMap(entity=>entity.fields);
  if(model.scenarios.some(s=>fields.some(field=>!Object.hasOwn(s.initialState,field.id)))){
    const error=new Error('Migration requires explicit initial world state for every entity; missing data cannot be invented');error.code='MIGRATION_REQUIRES_WORLD_STATE';throw error;
  }
  const next=clone(model);next.schema='aisep-requirements-model/2';
  const result=validateRequirementModel(next);if(!result.valid)throw invalid(result.diagnostics);return next;
}

export function applyRequirementModelPatch(model,patches){
  const checked=validateRequirementModel(model);
  // Legacy actor-dependent constraints may be repaired atomically; validate the entire result below.
  const legacyConstraintRepair=checked.diagnostics.length>0&&checked.diagnostics.every(d=>d.code==='CONSTRAINT_CONTEXT_UNSUPPORTED');
  if(!checked.valid&&!legacyConstraintRepair)throw invalid(checked.diagnostics);
  const json=inspectJSON(patches);if(json.length)throw invalid(json);
  if(!Array.isArray(patches)||patches.length>100)throw new Error('Patches must be an array of at most 100 operations');
  const next=clone(model);
  for(const patch of patches){
    if(!patch||typeof patch!=='object'||Array.isArray(patch))throw new Error('Patch must be a closed operation');
    const keys=patch.op==='upsert'?['op','collection','value']:patch.op==='remove'?['op','collection','id']:patch.op==='set-presentation'?['op','value']:patch.op==='edit'?['op','collection','id','baseObjectHash','edits']:[];
    if(!keys.length||Object.keys(patch).some(k=>!keys.includes(k))||keys.some(k=>!Object.hasOwn(patch,k)))throw new Error('Unsupported patch operation or field');
    if(patch.op==='set-presentation'){
      if(!patch.value||typeof patch.value!=='object'||Array.isArray(patch.value))throw new Error('Presentation must be a JSON object');next.presentation=clone(patch.value);continue;
    }
    if(!Object.hasOwn(collections,patch.collection))throw new Error('Sources and model metadata cannot be patched');
    const valueId=patch.op==='upsert'?patch.value?.id:patch.id,index=next[patch.collection].findIndex(item=>item.id===valueId),previous=next[patch.collection][index];
    if(patch.op==='edit'&&model.schema!=='aisep-requirements-model/2')throw new Error('Local object edits require aisep-requirements-model/2');
    const value=patch.op==='edit'?applyRequirementObjectEdit(previous,patch):patch.value;
    if(patch.collection==='questions'){
      if(patch.op!=='remove'&&JSON.stringify(value?.answer)!==JSON.stringify(previous?.answer??null))throw new Error('Only user answer operations can change question answers');
      if(previous?.blocking&&!previous.answer&&(patch.op==='remove'||!value?.blocking||value.text!==previous.text||JSON.stringify(value.sourceRefs)!==JSON.stringify(previous.sourceRefs)))throw new Error('Unanswered blocking questions require explicit user resolution');
      if(previous?.answer&&patch.op==='remove')throw new Error('Preserved user answers cannot be removed by model patches');
      if(previous?.answer&&patch.op!=='remove'&&hash(previous)!==hash(value))throw new Error('The wording and provenance of an answered question are preserved with its user answer');
    }
    if(patch.op==='remove'){if(index<0)throw new Error(`Unknown object ${valueId}`);next[patch.collection].splice(index,1);}
    else if(index<0)next[patch.collection].push(clone(value));else next[patch.collection][index]=clone(value);
  }
  const result=validateRequirementModel(next);if(!result.valid)throw invalid(result.diagnostics);return next;
}

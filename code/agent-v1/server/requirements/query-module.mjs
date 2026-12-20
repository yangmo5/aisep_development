// query-module.mjs — T04 查询模块闭合 schema 与静态编译（aisep-rdl-query-module/1）。
//
// 权威契约：paper/dsl-design-2026-11-16/QUERY-CONTRACT.md。
// 模块固定四字段 schema/id/imports{modelId,schema}/queries；每条 query 闭合字段
// id/name/sourceRefs/inputFields/allowedRoles/source/rowVariable/visibility/predicate/
// projection/resultType/orderBy/window。
//
// 静态检查只证明“结构合法/符号可解析/类型闭合”，不证明来源审阅、场景覆盖或业务正确；
// 只读执行（source → visibility → predicate → projection → order → window）在 T05。
//
// 诊断 code：SCHEMA_INVALID、QUERY_MODEL_REQUIRED、QUERY_MODEL_INVALID、QUERY_IMPORT_MISMATCH、
// SOURCE_UNKNOWN、DUPLICATE_ID、REFERENCE_UNKNOWN、ORDER_KEY_UNKNOWN、ORDER_KEY_TYPE、
// TYPE_MISMATCH、SYMBOL_UNKNOWN、UNSAFE_IDENTIFIER、SCOPE_SHADOWING、RESOURCE_LIMIT。
import {diagnostic,ID_PATTERN,inspectJSON,inspectNativeDocumentJSON,validateStructure} from '../dsl/schema.mjs';
import {canonicalHash,computeQueryModuleHash} from './identity-core.mjs';
import {collectRequirementObjects,requirementSymbols} from './model.mjs';
import {QUERY_EXPRESSION_VERSION,queryExpressionSchema,validateQueryExpression} from './query-expressions.mjs';

export const QUERY_MODULE_SCHEMA='aisep-rdl-query-module/1';
export const QUERY_MODULE_IMPORT_SCHEMA='aisep-requirements-model/2';
export const QUERY_MODULE_IDENTITY_SCHEMA='aisep-rdl-query-module-identity/1';
export const QUERY_MODULE_MANIFEST_SCHEMA='aisep-rdl-query-module-manifest/1';

const id={type:'string',pattern:ID_PATTERN};
const enumeration=(...values)=>({enum:values});
const object=(properties,optional={})=>({type:'object',properties:{...properties,...optional},required:Object.keys(properties),additionalProperties:false});
const exprRef={$ref:'#/$defs/expression'};
const valueTypeRef={$ref:'#/$defs/valueType'};
const refs={type:'array',items:id};
const inputField=object({id,name:{type:'string',minLength:1},valueType:valueTypeRef,nullable:{type:'boolean'},nonEmpty:{type:'boolean'},sourceRefs:refs});
const orderKey=object({fieldId:id,direction:enumeration('asc','desc'),nulls:enumeration('first','last')});
const windowSpec=object({offsetInputId:{anyOf:[id,{type:'null'}]},limitInputId:{anyOf:[id,{type:'null'}]}});
const query=object({
  id,
  name:{type:'string',minLength:1},
  sourceRefs:refs,
  inputFields:{type:'array',items:inputField,maxItems:64},
  allowedRoles:refs,
  source:exprRef,
  rowVariable:id,
  visibility:exprRef,
  predicate:exprRef,
  projection:exprRef,
  resultType:valueTypeRef,
  orderBy:{type:'array',items:orderKey,maxItems:64},
  window:windowSpec,
},{businessKey:object({scope:id,columns:{type:'array',items:id,minItems:1,maxItems:8,uniqueItems:true}})});
// $defs 与 query-expressions/1 共享：expression 是带 textMatch/actorId 的合并根，
// valueType/recordField 保持 v2 定义，因此 $ref '#/$defs/...' 在模块内可解析。
export const queryModuleSchema={...object({schema:enumeration(QUERY_MODULE_SCHEMA),id,imports:object({modelId:id,schema:enumeration(QUERY_MODULE_IMPORT_SCHEMA)}),queries:{type:'array',items:query,maxItems:256}}),$defs:queryExpressionSchema.$defs};

const FORBIDDEN=new Set(['__proto__','prototype','constructor']);
const ORDER_VALUE_KINDS=Object.freeze(['integer','bool','text']);
const ID_RE=new RegExp(ID_PATTERN);
const issue=(code,objectId,path,message,category='invalid')=>diagnostic(code,objectId,path,message,category);
const safeName=value=>typeof value==='string'&&ID_RE.test(value)&&!value.split(/[.:-]/).some(part=>FORBIDDEN.has(part));
const canonicalType=value=>value?.kind==='record'?{kind:'record',fields:[...(value.fields||[])].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).map(field=>({...field,valueType:canonicalType(field.valueType)}))}:value?.kind==='list'?{kind:'list',elementType:canonicalType(value.elementType)}:value;
const sameType=(left,right)=>canonicalHash(canonicalType(left))===canonicalHash(canonicalType(right));

// 单一身份接缝：查询模块语义 hash 由 T01 的 identity.mjs 提供
// （computed via canonicalHash：对象键按 UTF-16 代码单元排序、数组保序、UTF-8 SHA-256）。
// 语义 hash 覆盖 schema/id/imports/queries 的表达式与政策；查询的显示名（name 等
// presentation 键）由 spec 级 presentationHash 覆盖，不进入 queryModuleHash。
export function queryModuleContentHash(module){
  return computeQueryModuleHash(module);
}

function invalidResult(module,diagnostics){
  let cloned=null;
  try{cloned=structuredClone(module);}catch{}
  return {valid:false,module:cloned,identity:null,manifest:null,diagnostics};
}

// valueType 的语义校验复用表达式类型检查：把 valueType 放进 list(elementType) 的
// 空列表表达式里，即可得到与 v2 完全一致的枚举/实体/record/深度检查。
function validateValueType(valueType,symbols){
  return validateQueryExpression({op:'list',elementType:valueType,items:[]},{symbols});
}

export function compileQueryModule(module,{model}={}){
  const json=module?.schema===QUERY_MODULE_SCHEMA?inspectNativeDocumentJSON(module):inspectJSON(module);
  if(json.length)return invalidResult(module,json);
  if(!model||typeof model!=='object'||Array.isArray(model))return invalidResult(module,[issue('QUERY_MODEL_REQUIRED','','','compileQueryModule requires its imported state model as {model}')]);
  const shape=validateStructure(module,queryModuleSchema);
  if(shape.length)return invalidResult(module,shape);

  const diagnostics=[];
  if(model.id!==module.imports.modelId)diagnostics.push(issue('QUERY_IMPORT_MISMATCH',module.id,'/imports/modelId','imports.modelId must equal the imported model id'));
  if(model.schema!==module.imports.schema)diagnostics.push(issue('QUERY_IMPORT_MISMATCH',module.id,'/imports/schema','imports.schema must equal the imported model schema'));

  let modelObjects,modelSymbols;
  try{
    modelObjects=collectRequirementObjects(model);
    modelSymbols=requirementSymbols(model);
  }catch{
    diagnostics.push(issue('QUERY_MODEL_INVALID',module.id,'','The imported state model cannot supply requirement symbols'));
  }
  if(diagnostics.length)return invalidResult(module,diagnostics);
  if(!Array.isArray(model.sources)||!Array.isArray(model.roles))return invalidResult(module,[issue('QUERY_MODEL_INVALID',module.id,'','The imported state model must declare sources and roles arrays')]);

  const modelIds=new Set([model.id,...model.sources.map(source=>source.id),...modelObjects.map(object=>object.id)]);
  const sources=new Set(model.sources.map(source=>source.id));
  const roles=new Set(model.roles.map(role=>role.id));
  const moduleIds=new Map();
  const claim=(objectId,path,queryId=objectId)=>{
    const message=modelIds.has(objectId)?'Query language identities must not collide with imported model objects'
      :moduleIds.has(objectId)?'Query module identities must be globally unique':null;
    if(message){diagnostics.push({...issue('DUPLICATE_ID',objectId,path,message),queryId});return;}
    moduleIds.set(objectId,path);
  };
  const checkExpression=(expr,symbols,bindings,objectId,path)=>{
    const checked=validateQueryExpression(expr,{symbols,bindings});
    diagnostics.push(...checked.diagnostics.map(item=>({...item,objectId:objectId||item.objectId,path:path+(item.path||'')})));
    return checked;
  };

  const compiledQueries=[];
  for(const [index,declaration] of module.queries.entries()){
    const basePath=`/queries/${index}`;
    claim(declaration.id,`${basePath}/id`);
    for(const [fieldIndex,field] of declaration.inputFields.entries())claim(field.id,`${basePath}/inputFields/${fieldIndex}/id`,declaration.id);
    for(const [sourceIndex,sourceId] of declaration.sourceRefs.entries())if(!sources.has(sourceId))diagnostics.push(issue('SOURCE_UNKNOWN',declaration.id,`${basePath}/sourceRefs/${sourceIndex}`,`Unknown source ${sourceId}`));
    for(const [fieldIndex,field] of declaration.inputFields.entries()){
      for(const [sourceIndex,sourceId] of field.sourceRefs.entries())if(!sources.has(sourceId))diagnostics.push({...issue('SOURCE_UNKNOWN',field.id,`${basePath}/inputFields/${fieldIndex}/sourceRefs/${sourceIndex}`,`Unknown source ${sourceId}`),queryId:declaration.id});
      const valueTypeChecked=validateValueType(field.valueType,modelSymbols);
      diagnostics.push(...valueTypeChecked.diagnostics.map(item=>({...item,objectId:field.id,queryId:declaration.id,path:`${basePath}/inputFields/${fieldIndex}/valueType`+(item.path||'').replace(/^\/elementType/,'')})));
    }
    for(const [roleIndex,roleId] of declaration.allowedRoles.entries())if(!roles.has(roleId))diagnostics.push(issue('REFERENCE_UNKNOWN',declaration.id,`${basePath}/allowedRoles/${roleIndex}`,`Unknown role ${roleId}`));
    if(!safeName(declaration.rowVariable))diagnostics.push(issue('UNSAFE_IDENTIFIER',declaration.id,`${basePath}/rowVariable`,'rowVariable must be a safe local identifier'));

    const querySymbols=[...modelSymbols,...declaration.inputFields.map(field=>({...field,kind:'field'}))];
    const sourceChecked=checkExpression(declaration.source,querySymbols,{},declaration.id,`${basePath}/source`);
    let rowType=null;
    if(sourceChecked.diagnostics.length===0){
      const sourceType=sourceChecked.type;
      if(!sourceType||sourceType.nullable||sourceType.baseType?.kind!=='list'||sourceType.baseType.elementType?.kind!=='record'){
        diagnostics.push(issue('TYPE_MISMATCH',declaration.id,`${basePath}/source`,'source must be a nonnullable list(record) expression'));
      }else rowType=sourceType.baseType.elementType;
    }
    const bindings=rowType?{[declaration.rowVariable]:rowType}:{};
    for(const fieldName of ['visibility','predicate']){
      const checked=checkExpression(declaration[fieldName],querySymbols,bindings,declaration.id,`${basePath}/${fieldName}`);
      if(checked.diagnostics.length===0&&!(checked.type&&!checked.type.nullable&&checked.type.baseType?.kind==='bool'))diagnostics.push(issue('TYPE_MISMATCH',declaration.id,`${basePath}/${fieldName}`,`${fieldName} must be a nonnullable boolean expression`));
    }

    const resultTypeChecked=validateValueType(declaration.resultType,modelSymbols);
    diagnostics.push(...resultTypeChecked.diagnostics.map(item=>({...item,objectId:declaration.id,path:`${basePath}/resultType`+(item.path||'').replace(/^\/elementType/,'')})));
    let resultTypeValid=false;
    if(resultTypeChecked.diagnostics.length===0){
      if(declaration.resultType?.kind==='list'&&declaration.resultType.elementType?.kind==='record')resultTypeValid=true;
      else diagnostics.push(issue('TYPE_MISMATCH',declaration.id,`${basePath}/resultType`,'resultType must be exactly list(record)'));
    }

    if(declaration.businessKey){
      const projectedFields=declaration.resultType?.elementType?.fields??[];
      for(const columnId of declaration.businessKey.columns){
        if(!projectedFields.some(field=>field.id===columnId&&['text','integer'].includes(field.valueType?.kind))){
          diagnostics.push(issue('REFERENCE_UNKNOWN',declaration.id,`${basePath}/businessKey/columns`,`Business identity column ${columnId} must be a projected text or integer field`));
        }
      }
    }
    const projection=checkExpression(declaration.projection,querySymbols,bindings,declaration.id,`${basePath}/projection`);
    if(projection.diagnostics.length===0&&resultTypeValid&&rowType){
      const projected=projection.type;
      if(!projected||projected.nullable||projected.baseType?.kind!=='record'||!sameType(projected.baseType,declaration.resultType.elementType))diagnostics.push(issue('TYPE_MISMATCH',declaration.id,`${basePath}/projection`,'projection must exactly match resultType.elementType'));
    }

    // 排序键只对已确立的投影 record 有意义；resultType 不合法时不再叠加派生诊断。
    if(resultTypeValid){
      const orderSeen=new Set();
      for(const [keyIndex,key] of declaration.orderBy.entries()){
        const field=declaration.resultType.elementType.fields.find(candidate=>candidate.id===key.fieldId);
        if(!field){diagnostics.push(issue('ORDER_KEY_UNKNOWN',declaration.id,`${basePath}/orderBy/${keyIndex}/fieldId`,`orderBy fieldId ${key.fieldId} is not declared by the query projection`));continue;}
        if(orderSeen.has(key.fieldId))diagnostics.push(issue('DUPLICATE_ID',declaration.id,`${basePath}/orderBy/${keyIndex}/fieldId`,'orderBy field keys must be unique'));
        orderSeen.add(key.fieldId);
        if(!ORDER_VALUE_KINDS.includes(field.valueType?.kind))diagnostics.push(issue('ORDER_KEY_TYPE',declaration.id,`${basePath}/orderBy/${keyIndex}/fieldId`,'orderBy supports only scalar integer, bool or text result fields'));
      }
    }

    const inputIds=new Map(declaration.inputFields.map(field=>[field.id,field]));
    for(const [key,value] of Object.entries(declaration.window)){
      if(value===null)continue;
      const field=inputIds.get(value);
      if(!field){diagnostics.push(issue('REFERENCE_UNKNOWN',declaration.id,`${basePath}/window/${key}`,`window.${key} must reference a field declared in this query inputFields`));continue;}
      // QUERY-CONTRACT §2：offset 是非负无量纲安全整数，limit 是正的无量纲安全整数。
      if(field.nullable||field.valueType?.kind!=='integer'||field.valueType.unit!=='1')diagnostics.push(issue('TYPE_MISMATCH',declaration.id,`${basePath}/window/${key}`,'window input must be a nonnullable dimensionless integer input field'));
    }

    compiledQueries.push({
      id:declaration.id,
      name:declaration.name,
      rowVariable:declaration.rowVariable,
      rowType:rowType??null,
      resultType:declaration.resultType,
      inputFieldIds:declaration.inputFields.map(field=>field.id),
      allowedRoleIds:[...declaration.allowedRoles],
      orderBy:declaration.orderBy.map(key=>({...key})),
      window:{...declaration.window},
    });
  }

  if(diagnostics.length)return invalidResult(module,diagnostics);
  const identity={
    schema:QUERY_MODULE_IDENTITY_SCHEMA,
    moduleId:module.id,
    modelId:module.imports.modelId,
    importSchema:module.imports.schema,
    moduleSchema:module.schema,
    expressionVersion:QUERY_EXPRESSION_VERSION,
    queryModuleHash:queryModuleContentHash(module),
  };
  const manifest={
    schema:QUERY_MODULE_MANIFEST_SCHEMA,
    moduleId:module.id,
    importModelId:model.id,
    importSchema:model.schema,
    expressionVersion:QUERY_EXPRESSION_VERSION,
    queryModuleHash:identity.queryModuleHash,
    queries:compiledQueries,
  };
  return {valid:true,module:structuredClone(module),identity,manifest,diagnostics:[]};
}

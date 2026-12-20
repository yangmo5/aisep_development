// query-executor.mjs — T05 纯查询执行器（结果契约 `aisep-rdl-query-result/1`）。
//
// 权威契约：paper/dsl-design-2026-11-16/QUERY-CONTRACT.md §2-§3。
// 固定执行顺序（QUERY-CONTRACT §2）：
//   1. 规格身份 / 世界状态 / 输入 / 初态不变量检查
//   2. 角色政策
//   3. 同一世界快照上求值 source
//   4. 按源列表顺序绑定 rowVariable，逐条检查 visibility 与 predicate
//   5. 对保留记录求值 projection，并校验结果类型
//   6. 按 orderBy 稳定排序（文本按 Unicode 码点，null 位置独立于方向）
//   7. 应用窗口（先权限/业务过滤，后截取）
// 查询是纯观察：不返回任何可写状态，world/input/specification 调用者对象不被修改。
//
// 三态（QUERY-CONTRACT §3）：allowed / denied / blocked；denied、blocked 的 rows 恒为 null。
// reasonCodes 使用本模块的固定语义码（QUERY_BLOCKED_REASONS 的子集 + ROLE_DENIED）；
// diagnostics 携带对象与路径，供消费者定位。资源超限整次 blocked 且不产生部分 rows。
//
// 执行身份包含 SpecIdentity、world/input/actor 内容哈希、运行时与 Unicode 版本、
// budgetIdentity 与结果哈希；同快照/输入/主体/规格的重复执行必须产生相同结果和身份。
import {diagnostic,inspectJSON} from '../dsl/schema.mjs';
import {evaluateQueryExpression,queryRuntimeIdentity,QUERY_EXPRESSION_VERSION} from './query-expressions.mjs';
import {compileQueryModule} from './query-module.mjs';
import {requirementSymbols} from './model.mjs';
import {
  canonicalHash,computeSpecificationHashesForImplementation,buildSpecIdentity,validateSpecIdentity,
  MODEL_SCHEMA,IDENTITY_SCHEMA,
} from './identity-core.mjs';
import {createExecutionBudget,budgetIdentity} from './execution-budget.mjs';

export const QUERY_RESULT_SCHEMA='aisep-rdl-query-result/1';
export const QUERY_EXECUTION_IDENTITY_SCHEMA='aisep-rdl-query-execution-identity/1';
export const QUERY_STATUSES=Object.freeze(['allowed','denied','blocked']);
// 固定语义 reasonCodes；diagnostics 另行给出细码与路径。
export const QUERY_BLOCKED_REASONS=Object.freeze([
  'SPEC_IDENTITY_REQUIRED','SPEC_IDENTITY_INVALID','SPEC_IDENTITY_MISMATCH',
  'MODEL_SCHEMA_UNSUPPORTED','QUERY_MODULE_INVALID','QUERY_UNKNOWN',
  'WORLD_INVALID','INPUT_INVALID','ACTOR_ID_INVALID','ROLE_UNKNOWN','INITIAL_STATE_INVALID',
  'SOURCE_INVALID','VISIBILITY_INVALID','PREDICATE_INVALID','PROJECTION_INVALID',
  'SORT_INVALID','WINDOW_INVALID','RESULT_INVALID','RESOURCE_LIMIT','ACTOR_ID_REQUIRED',
]);
export const QUERY_DENIED_REASONS=Object.freeze(['ROLE_DENIED']);

const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const clone=value=>structuredClone(value);
const pointer=value=>String(value).replaceAll('~','~0').replaceAll('/','~1');
const unitCompare=(left,right)=>left<right?-1:left>right?1:0;
const unique=list=>[...new Set(list)];
const issue=(code,path,message,objectId='',category='invalid')=>diagnostic(code,objectId,path,message,category);
const tagged=record=>Object.fromEntries(Object.entries(record).map(([key,value])=>[key,value===null?{kind:'null'}:{kind:'known',value}]));
const EXECUTION_OPTION_KEYS=Object.freeze(['specification','world','input','actorRoles','actorId','specIdentity','budget']);

function blocked(reasonCodes,diagnostics){return {status:'blocked',rows:null,reasonCodes:unique(reasonCodes),diagnostics,identity:null};}

// 输入/世界字段按声明的 valueType 做运行时类型校验：复用 T04 的 literal 校验路径，
// 因此与静态编译、v2 值校验使用同一套语义和同一条 budget。
function checkExplicitValues(record,fields,context){
  const diagnostics=[];
  const declared=new Set(fields.map(field=>field.id));
  for(const key of Object.keys(record))if(!declared.has(key))diagnostics.push(issue(context.extraCode,'/'+context.label+'/'+pointer(key),`Unknown ${context.label} field ${key}`,context.objectId));
  for(const field of fields){
    const path='/'+context.label+'/'+pointer(field.id);
    if(!Object.hasOwn(record,field.id)){diagnostics.push(diagnostic('DATA_UNAVAILABLE',field.id,path,`${context.label} requires explicit field ${field.id}`));continue;}
    const value=record[field.id];
    if(value===null){
      if(field.nullable)continue;
      diagnostics.push(diagnostic('TYPE_MISMATCH',field.id,path,'Nonnullable field is null'));
      continue;
    }
    const checked=evaluateQueryExpression({op:'literal',valueType:field.valueType,value},{
      symbols:context.symbols,values:{},actor:{roles:context.actorRoles},scope:{},actorId:context.actorId,budget:context.budget,
    });
    if(checked.kind!=='blocked')continue;
    for(const item of checked.diagnostics){
      const inner=(item.path??'').replace(/^\/value/,'');
      diagnostics.push({...item,objectId:item.objectId||field.id,path:path+inner});
    }
  }
  return diagnostics;
}

// 显式初态不变量：模型声明的每个可执行 constraint 必须成立。
function checkInvariants(model,world,context){
  const diagnostics=[],failed=[];
  const values=tagged(world);
  for(const constraint of model.constraints??[]){
    if(!constraint.condition){diagnostics.push(diagnostic('UNRESOLVED_CONSTRAINT',constraint.id,'','Constraint has no supported executable condition'));continue;}
    const result=evaluateQueryExpression(constraint.condition,{
      symbols:context.symbols,values,actor:{roles:context.actorRoles},scope:{},actorId:context.actorId,budget:context.budget,
    });
    if(result.kind==='blocked'){diagnostics.push(...result.diagnostics.map(item=>({...item,objectId:item.objectId||constraint.id})));continue;}
    if(result.value.kind!=='known'||result.value.value!==true)failed.push(constraint.id);
  }
  if(failed.length)diagnostics.push(...failed.map(id=>diagnostic('INITIAL_CONSTRAINT_VIOLATION',id,'',`Explicit initial world violates invariant ${id}`)));
  return {diagnostics,failed};
}

// 文本按 Unicode 码点比较；不得使用 JS 默认 UTF-16 代码单元比较
// （例如 U+E000 与 U+10000 的默认顺序与码点顺序相反）。
function compareCodePoints(left,right,spend){
  const a=[...left],b=[...right],length=Math.min(a.length,b.length);
  for(let index=0;index<length;index+=1){
    if(!spend())return 0;
    const x=a[index].codePointAt(0),y=b[index].codePointAt(0);
    if(x!==y)return x<y?-1:1;
  }
  return a.length===b.length?0:a.length<b.length?-1:1;
}

function compareKeyValues(left,right,key,spend){
  if(left===null||right===null){
    if(left===right)return 0;
    const nullFirst=key.nulls==='first';
    return left===null?(nullFirst?-1:1):(nullFirst?1:-1);
  }
  let comparison;
  if(typeof left==='number'&&typeof right==='number')comparison=left<right?-1:left>right?1:0;
  else if(typeof left==='boolean'&&typeof right==='boolean')comparison=left===right?0:left?1:-1;
  else comparison=compareCodePoints(String(left),String(right),spend);
  return key.direction==='desc'?-comparison:comparison;
}

// 稳定排序：多键逐项比较，并列保留源列表相对次序；orderBy=[] 直接保留源序。
// 每比较一项扣 1 step；文本比较再按码点对扣 steps（超限整次 blocked）。
function sortRows(rows,orderBy,budget){
  if(!orderBy.length)return {rows,diagnostic:null};
  let failure=null;
  const spend=path=>{
    if(failure)return false;
    const charged=budget.spendStep(path);
    if(charged){failure=charged;return false;}
    return true;
  };
  const compare=(left,right)=>{
    for(const [index,key] of orderBy.entries()){
      if(!spend(`/orderBy/${index}`))return 0;
      const comparison=compareKeyValues(left[key.fieldId],right[key.fieldId],key,()=>spend(`/orderBy/${index}/text`));
      if(comparison!==0)return comparison;
    }
    return 0;
  };
  const decorated=rows.map((row,index)=>({row,index}));
  decorated.sort((left,right)=>{
    const comparison=compare(left.row,right.row);
    return comparison!==0?comparison:left.index-right.index;
  });
  return {rows:decorated.map(item=>item.row),diagnostic:failure};
}

function windowBounds(declaration,input){
  const diagnostics=[];
  let offset=0,limit=null;
  const offsetId=declaration.window.offsetInputId,limitId=declaration.window.limitInputId;
  if(offsetId!==null){
    const value=input[offsetId];
    if(!Number.isSafeInteger(value)||value<0)diagnostics.push(diagnostic('WINDOW_INVALID',offsetId,'/window/offsetInputId','Window offset must be a nonnegative safe integer'));
    else offset=value;
  }
  if(limitId!==null){
    const value=input[limitId];
    if(!Number.isSafeInteger(value)||value<=0)diagnostics.push(diagnostic('WINDOW_INVALID',limitId,'/window/limitInputId','Window limit must be a positive safe integer'));
    else limit=value;
  }
  return {offset,limit,diagnostics};
}

function specIdentityCheck(specification,specIdentity){
  if(specIdentity===null||specIdentity===undefined)return {diagnostics:[issue('SPEC_IDENTITY_REQUIRED','/specIdentity','executeQuery requires the compiled SpecIdentity')],reasons:['SPEC_IDENTITY_REQUIRED']};
  const validated=validateSpecIdentity(specIdentity);
  if(!validated.valid)return {diagnostics:validated.diagnostics.map(item=>({...item,path:`/specIdentity${item.path??''}`})),reasons:['SPEC_IDENTITY_INVALID']};
  let hashes;
  try{hashes=computeSpecificationHashesForImplementation(specification,specIdentity.implementationHash);}
  catch(error){return {diagnostics:[issue('SPEC_IDENTITY_INVALID','/specification',`Cannot recompute the specification identity: ${String(error?.message??error)}`)],reasons:['SPEC_IDENTITY_INVALID']};}
  const expected=buildSpecIdentity(hashes);
  const diagnostics=[];
  for(const field of ['specHash','modelSemanticHash','queryModuleHash','expressionVersion']){
    if(specIdentity[field]!==expected[field])diagnostics.push(issue('SPEC_IDENTITY_MISMATCH',`/specIdentity/${field}`,`SpecIdentity.${field} does not match the executed specification`));
  }
  return {diagnostics,reasons:diagnostics.length?['SPEC_IDENTITY_MISMATCH']:[]};
}

function executionIdentity({queryId,specIdentity,ledger,world,input,actorRoles,actorId,status,rows}){
  const runtime=queryRuntimeIdentity();
  return {
    schema:QUERY_EXECUTION_IDENTITY_SCHEMA,
    queryId,
    specIdentity:{...specIdentity},
    queryModuleHash:specIdentity.queryModuleHash,
    expressionVersion:runtime.expressionVersion,
    runtimeVersion:runtime.runtimeVersion,
    unicodeVersion:runtime.unicodeVersion,
    worldHash:canonicalHash(world),
    inputHash:canonicalHash(input),
    actorHash:canonicalHash({actorId:actorId??null,roles:unique(actorRoles).sort(unitCompare)}),
    budgetIdentity:budgetIdentity(ledger),
    resultHash:canonicalHash({queryId,status,rows}),
  };
}

/**
 * Execute a declared query against one explicit world snapshot.
 *
 * @param {string} queryId declared query identity (`query.order.list`).
 * @param {object} options
 *   specification  composed specification (`aisep-rdl-specification/1`)
 *   world          explicit world snapshot (aisep-requirements-model/2 field map)
 *   input          explicit query input field map
 *   actorRoles     trusted actor role IDs (deduped/sorted for identity only)
 *   actorId        trusted session actor ID; ONLY taken from execution options
 *   specIdentity   compiled six-field SpecIdentity (required)
 *   budget         optional existing execution budget (same-call nesting only)
 * @returns {{status:'allowed'|'denied'|'blocked',rows:Array|null,reasonCodes:string[],diagnostics:object[],identity:object|null}}
 */
export function executeQuery(queryId,options={}){
  return execute(queryId,options,{});
}

// One private snapshot for one simulation. Only the two static checks are
// shared. The dynamic world, actor, input and budget are never cached.
export function prepareQueryReplay(specification,specIdentity){
  const fixed=structuredClone({specification,specIdentity});
  const prepared={};
  return (id,options)=>execute(id,{...options,...fixed},prepared);
}
function execute(queryId,options,prepared){
  if(typeof queryId!=='string'||!queryId)throw new TypeError('executeQuery requires a declared query ID');
  if(!plain(options))throw new TypeError('executeQuery options must be a plain object');
  const unknownOptions=Object.keys(options).filter(key=>!EXECUTION_OPTION_KEYS.includes(key));
  if(unknownOptions.length)throw new TypeError(`executeQuery does not accept option ${unknownOptions[0]}`);
  if(!Object.hasOwn(options,'specification')||!Object.hasOwn(options,'world')||!Object.hasOwn(options,'specIdentity'))throw new TypeError('executeQuery requires specification, world and specIdentity');
  const specification=options.specification;
  const world=options.world;
  const input=options.input===undefined?{}:options.input;
  const actorRoles=options.actorRoles===undefined?[]:options.actorRoles;
  const actorId=options.actorId===undefined?null:options.actorId;
  const specIdentity=options.specIdentity;

  const structural=[];
  if(!plain(specification))structural.push(issue('SCHEMA_INVALID','/specification','specification must be a plain JSON object'));
  if(!plain(world))structural.push(issue('SCHEMA_INVALID','/world','world must be a plain JSON object'));
  if(!plain(input))structural.push(issue('SCHEMA_INVALID','/input','input must be a plain JSON object'));
  if(actorId!==null&&(typeof actorId!=='string'||actorId.length===0))structural.push(issue('TYPE_MISMATCH','/actorId','A trusted actorId must be null or a nonempty string'));
  if(!Array.isArray(actorRoles)||actorRoles.some(role=>typeof role!=='string'||role.length===0))structural.push(issue('TYPE_MISMATCH','/actorRoles','actorRoles must be an array of declared role IDs'));
  if(structural.length)return blocked(['INPUT_INVALID',...(structural.some(item=>item.category==='resource')?['RESOURCE_LIMIT']:[])],structural);

  const ledger=options.budget??createExecutionBudget();
  const model=specification.model;
  // 1a. 规格身份：必须在执行前核对，不能信任调用者传入的执行身份。
  const identityCheck=prepared.identity??=specIdentityCheck(specification,specIdentity);
  if(identityCheck.diagnostics.length)return blocked([...identityCheck.reasons],clone(identityCheck.diagnostics));
  // 1b. 模型语言版本：查询模块只绑定 aisep-requirements-model/2。
  if(!plain(model)||model.schema!==MODEL_SCHEMA){
    return blocked(['MODEL_SCHEMA_UNSUPPORTED'],[issue('MODEL_SCHEMA_UNSUPPORTED','/model/schema',`Queries require ${MODEL_SCHEMA}`)]);
  }
  // 1c. 查询模块静态门（T04 深度编译）与查询定位。
  if(specification.queryModule===null||specification.queryModule===undefined){
    return blocked(['QUERY_UNKNOWN'],[issue('QUERY_UNKNOWN','/queryModule',`No query module declares ${queryId}`)]);
  }
  let compiled;
  try{compiled=prepared.module??=compileQueryModule(specification.queryModule,{model});}
  catch(error){return blocked(['QUERY_MODULE_INVALID'],[issue('QUERY_MODULE_INVALID','/queryModule',`Query module compilation failed: ${String(error?.message??error)}`)]);}
  if(!compiled.valid)return blocked(['QUERY_MODULE_INVALID'],compiled.diagnostics.map(item=>({...item,path:`/queryModule${item.path??''}`})));
  const queryIndex=compiled.module.queries.findIndex(query=>query.id===queryId);
  if(queryIndex<0)return blocked(['QUERY_UNKNOWN'],[issue('QUERY_UNKNOWN','/queryModule',`Query module does not declare ${queryId}`)]);
  const declaration=compiled.module.queries[queryIndex];
  const compiledQuery=compiled.manifest.queries[queryIndex];

  const modelSymbols=requirementSymbols(model);
  const querySymbols=[...modelSymbols,...declaration.inputFields.map(field=>({...field,kind:'field'}))];
  const context={symbols:modelSymbols,actorRoles,actorId,budget:ledger,objectId:queryId};

  // 1d. 世界状态的结构与类型（显式、闭合；大 world 无法绕过检查）。
  const worldJson=inspectJSON(world);
  if(worldJson.length)return blocked(['WORLD_INVALID',...(worldJson.some(item=>item.category==='resource')?['RESOURCE_LIMIT']:[])],worldJson.map(item=>({...item,path:`/world${item.path??''}`})));
  const entityFields=model.entities.flatMap(entity=>entity.fields);
  const worldDiagnostics=checkExplicitValues(world,entityFields,{...context,label:'world',extraCode:'SCHEMA_INVALID'});
  if(worldDiagnostics.length)return blocked(['WORLD_INVALID',...(worldDiagnostics.some(item=>item.code==='RESOURCE_LIMIT')?['RESOURCE_LIMIT']:[])],worldDiagnostics);
  // 1e. 输入结构/类型：只接受声明的输入字段，且必须显式给出（nullable 时可为 null）。
  const inputDiagnostics=checkExplicitValues(input,declaration.inputFields,{...context,label:'input',extraCode:'INPUT_INVALID'});
  if(inputDiagnostics.length)return blocked(['INPUT_INVALID',...(inputDiagnostics.some(item=>item.code==='RESOURCE_LIMIT')?['RESOURCE_LIMIT']:[])],inputDiagnostics);
  // 1f. 初态不变量。
  const invariant=checkInvariants(model,world,context);
  if(invariant.diagnostics.length)return blocked([...(invariant.diagnostics.some(item=>item.code==='RESOURCE_LIMIT')?['RESOURCE_LIMIT']:[]),...(invariant.failed.length?['INITIAL_STATE_INVALID']:[])],invariant.diagnostics);
  // 角色结构：未知角色是结构错误，不是政策拒绝。
  const roleIds=new Set(model.roles.map(role=>role.id));
  const unknownRoles=actorRoles.filter(role=>!roleIds.has(role));
  if(unknownRoles.length)return blocked(['ROLE_UNKNOWN'],[issue('REFERENCE_UNKNOWN','/actorRoles',`Actor roles must be declared in the model: ${unknownRoles.join(', ')}`)]);

  // 2. 角色政策：空列表表示所有操作者；非空至少匹配一项。
  const allowedRoleIds=declaration.allowedRoles;
  const roleDenied=allowedRoleIds.length>0&&!allowedRoleIds.some(role=>actorRoles.includes(role));
  const identityFor=(status,rows)=>executionIdentity({queryId,specIdentity,ledger,world,input,actorRoles,actorId,status,rows});
  if(roleDenied)return {status:'denied',rows:null,reasonCodes:[...QUERY_DENIED_REASONS],diagnostics:[],identity:identityFor('denied',null)};

  // 3. source：在同一世界快照上求值，必须在过滤/分页前计入集合预算。
  const worldSnapshot=clone(world);
  const values=tagged({...worldSnapshot,...input});
  const actor={roles:actorRoles};
  const evaluate=(expression,bindings={},scope={})=>evaluateQueryExpression(expression,{
    symbols:querySymbols,values,actor,bindings,scope,actorId,budget:ledger,
  });
  const sourceResult=evaluate(declaration.source);
  if(sourceResult.kind==='blocked')return {status:'blocked',rows:null,reasonCodes:['SOURCE_INVALID',...(sourceResult.diagnostics.some(item=>item.code==='RESOURCE_LIMIT')?['RESOURCE_LIMIT']:[]),...(sourceResult.diagnostics.some(item=>item.code==='ACTOR_ID_REQUIRED')?['ACTOR_ID_REQUIRED']:[])],diagnostics:sourceResult.diagnostics.map(item=>({...item,objectId:item.objectId||queryId,path:`/queries/${queryIndex}/source${item.path??''}`})),identity:identityFor('blocked',null)};
  if(sourceResult.value.kind!=='known'||!Array.isArray(sourceResult.value.value)){
    return {status:'blocked',rows:null,reasonCodes:['SOURCE_INVALID'],diagnostics:[issue('TYPE_MISMATCH',`/queries/${queryIndex}/source`,'source must produce an explicit list(record) value',queryId)],identity:identityFor('blocked',null)};
  }
  const sourceRows=sourceResult.value.value;
  const sourceCharge=ledger.chargeSource(sourceRows.length,'/source');
  if(sourceCharge)return {status:'blocked',rows:null,reasonCodes:['RESOURCE_LIMIT'],diagnostics:[sourceCharge],identity:identityFor('blocked',null)};

  const rowVariable=declaration.rowVariable;
  const rowType=compiledQuery.rowType;
  const bindings={[rowVariable]:rowType};
  const rowScope=row=>[{[rowVariable]:row}][0];
  const evaluationFailure=(stage,diagnostics)=>{
    const reasons=[stage,...(diagnostics.some(item=>item.code==='RESOURCE_LIMIT')?['RESOURCE_LIMIT']:[]),...(diagnostics.some(item=>item.code==='ACTOR_ID_REQUIRED')?['ACTOR_ID_REQUIRED']:[])];
    return {status:'blocked',rows:null,reasonCodes:unique(reasons),diagnostics,identity:identityFor('blocked',null)};
  };

  // 4. visibility 与 5. predicate：按源列表次序逐条过滤；任何求值错误整次 blocked。
  const visible=[];
  for(const row of sourceRows){
    const scope=rowScope(row);
    const visibleResult=evaluate(declaration.visibility,bindings,scope);
    if(visibleResult.kind==='blocked')return evaluationFailure('VISIBILITY_INVALID',visibleResult.diagnostics.map(item=>({...item,objectId:item.objectId||queryId,path:`/queries/${queryIndex}/visibility${item.path??''}`})));
    if(visibleResult.value.kind!=='known'||typeof visibleResult.value.value!=='boolean'){
      return evaluationFailure('VISIBILITY_INVALID',[issue('DATA_UNAVAILABLE',`/queries/${queryIndex}/visibility`,'visibility must produce a known boolean',queryId)]);
    }
    if(visibleResult.value.value!==true)continue;
    const predicateResult=evaluate(declaration.predicate,bindings,scope);
    if(predicateResult.kind==='blocked')return evaluationFailure('PREDICATE_INVALID',predicateResult.diagnostics.map(item=>({...item,objectId:item.objectId||queryId,path:`/queries/${queryIndex}/predicate${item.path??''}`})));
    if(predicateResult.value.kind!=='known'||typeof predicateResult.value.value!=='boolean'){
      return evaluationFailure('PREDICATE_INVALID',[issue('DATA_UNAVAILABLE',`/queries/${queryIndex}/predicate`,'predicate must produce a known boolean',queryId)]);
    }
    if(predicateResult.value.value===true)visible.push(row);
  }

  // 5. projection 与结果类型：每一行必须精确匹配 resultType.elementType。
  const rows=[];
  for(const [index,row] of visible.entries()){
    const projected=evaluate(declaration.projection,bindings,rowScope(row));
    if(projected.kind==='blocked')return evaluationFailure('PROJECTION_INVALID',projected.diagnostics.map(item=>({...item,objectId:item.objectId||queryId,path:`/queries/${queryIndex}/projection${item.path??''}`})));
    if(projected.value.kind!=='known')return evaluationFailure('PROJECTION_INVALID',[issue('DATA_UNAVAILABLE',`/rows/${index}/projection`,'projection must produce a known record',queryId)]);
    const checked=evaluateQueryExpression({op:'literal',valueType:declaration.resultType.elementType,value:projected.value.value},{
      symbols:modelSymbols,values:{},actor,scope:{},actorId,budget:ledger,
    });
    if(checked.kind==='blocked')return evaluationFailure('PROJECTION_INVALID',checked.diagnostics.map(item=>({...item,objectId:item.objectId||queryId,path:`/rows/${index}/projection${(item.path??'').replace(/^\/value/,'')}`})));
    rows.push(clone(projected.value.value));
  }

  // 6. 稳定排序。
  const sorted=sortRows(rows,declaration.orderBy,ledger);
  if(sorted.diagnostic)return {status:'blocked',rows:null,reasonCodes:['SORT_INVALID','RESOURCE_LIMIT'],diagnostics:[sorted.diagnostic],identity:identityFor('blocked',null)};

  // 7. 窗口：排序后（且仅在权限/业务过滤后）截取。
  const windowed=windowBounds(declaration,input);
  if(windowed.diagnostics.length)return {status:'blocked',rows:null,reasonCodes:['WINDOW_INVALID'],diagnostics:windowed.diagnostics,identity:identityFor('blocked',null)};
  const finalRows=windowed.limit===null?sorted.rows.slice(windowed.offset):sorted.rows.slice(windowed.offset,windowed.offset+windowed.limit);
  const resultBytes=Buffer.byteLength(JSON.stringify(finalRows),'utf8');
  const bytesCharge=ledger.spendResultBytes(resultBytes,'/rows');
  if(bytesCharge)return {status:'blocked',rows:null,reasonCodes:['RESULT_INVALID','RESOURCE_LIMIT'],diagnostics:[bytesCharge],identity:identityFor('blocked',null)};

  return {status:'allowed',rows:finalRows,reasonCodes:[],diagnostics:[],identity:identityFor('allowed',finalRows)};
}

// 供场景执行与消费者核对查询结果身份形态；执行身份 schema 是闭合的版本化契约。
export const QUERY_RESULT_SCHEMAS=Object.freeze({result:QUERY_RESULT_SCHEMA,identity:QUERY_EXECUTION_IDENTITY_SCHEMA,specIdentity:IDENTITY_SCHEMA,expressionVersion:QUERY_EXPRESSION_VERSION});

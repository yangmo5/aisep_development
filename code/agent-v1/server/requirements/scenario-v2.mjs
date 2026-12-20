// scenario-v2.mjs — T05 组合场景（`aisep-rdl-scenario/2`）执行器。
//
// 场景是命令与纯查询混合的有限序列：字段固定为
//   schema/id/name/sourceRefs/acceptanceIds/initialWorld/steps
// step 是闭合 union：
//   {id,kind:'command',actionId,actorRoles,actorId?,input,expect}
//   {id,kind:'query',queryId,actorRoles,actorId,input,expect}
// 命令步骤复用 simulator.mjs 的既有命令执行引擎（不重写 transition/constraint/notice 语义），
// 查询步骤调用 query-executor.mjs 的只读执行器。每步新建一个顶层执行账本；
// 显式传入的 budget 作为整场景共享余额的父账本（每步仍是新的嵌套账本）。
//
// 预期保持独立：expect 只来自场景声明，执行器绝不把运行 actual 回写为 expect。
// 三态语义：命令 denied 是合法预期；expect.status='blocked' 可用于错误保持性反例，
// 但 blockedSteps>0 的场景 passed 恒为 false——expectationsMatched=true 不等于 passed=true。
// 空场景、缺独立预期（含未链接验收）不能作为正式验证通过。
import {isDeepStrictEqual} from 'node:util';
import {diagnostic,inspectJSON,inspectNativeDocumentJSON,validateStructure,ID_PATTERN} from '../dsl/schema.mjs';
import {validateRequirementModel} from './model.mjs';
import {prepareActionReplay} from './simulator.mjs';
import {prepareQueryReplay} from './query-executor.mjs';
import {
  canonicalHash,computeSpecificationHashes,buildSpecIdentity,computeImplementationManifest,
  validateSpecIdentity,
} from './identity.mjs';
import {createExecutionBudget,nestedExecutionBudget,BUDGET_VERSION,budgetIdentity} from './execution-budget.mjs';
import {queryRuntimeIdentity} from './query-expressions.mjs';
import {withReplayValidationScope} from './replay-validation.mjs';

export const SCENARIO_V2_SCHEMA='aisep-rdl-scenario/2';
export const SCENARIO_EXECUTION_SCHEMA='aisep-rdl-scenario-execution/2';
export const SCENARIO_EXECUTION_IDENTITY_SCHEMA='aisep-rdl-scenario-execution-identity/1';

const id={type:'string',pattern:ID_PATTERN};
const enumeration=(...values)=>({enum:values});
const object=(properties,optional=[])=>({type:'object',properties,required:Object.keys(properties).filter(key=>!optional.includes(key)),additionalProperties:false});
const ids={type:'array',items:id};
const commandExpect=object({
  status:enumeration('allowed','denied','blocked'),
  state:{type:'object'},
  reasonCodes:{type:'array',items:{type:'string'},uniqueItems:true},
  notices:{type:'array',items:{type:'string'},maxItems:8},
},['reasonCodes','notices']);
const queryExpect=object({
  status:enumeration('allowed','denied','blocked'),
  rows:{anyOf:[{type:'array',items:{type:'object'}},{type:'null'}]},
  reasonCodes:{type:'array',items:{type:'string'},uniqueItems:true},
  worldUnchanged:{type:'boolean'},
});
// A person is a business value, not a schema object ID. Commands and
// reads must admit the same non-empty actor (including non-Latin names).
// Operation, role and scenario identifiers remain subject to ID_PATTERN.
const person={type:'string',minLength:1};
const commandStep=object({id,kind:enumeration('command'),actionId:id,actorRoles:ids,actorId:person,input:{type:'object'},expect:commandExpect},['actorId']);
const queryStep=object({id,kind:enumeration('query'),queryId:id,actorRoles:ids,actorId:{anyOf:[person,{type:'null'}]},input:{type:'object'},expect:queryExpect});
export const scenarioV2Schema=object({
  schema:enumeration(SCENARIO_V2_SCHEMA),
  id,
  name:{type:'string',minLength:1},
  sourceRefs:ids,
  acceptanceIds:ids,
  initialWorld:{type:'object'},
  steps:{type:'array',items:{oneOf:[commandStep,queryStep]},maxItems:256},
});

const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const clone=value=>structuredClone(value);
const pointer=value=>String(value).replaceAll('~','~0').replaceAll('/','~1');
const unitCompare=(left,right)=>left<right?-1:left>right?1:0;
const unique=list=>[...new Set(list)];
const issue=(code,path,message,objectId='')=>diagnostic(code,objectId,path,message);
const SIMULATION_OPTION_KEYS=Object.freeze(['scenarioIds','budget','specIdentity']);

function scenarioDiagnostics(declaration,index){
  const basePath=`/scenarios/${index}`;
  const shape=validateStructure(declaration,scenarioV2Schema,basePath,declaration?.id??'');
  if(shape.length)return shape;
  const diagnostics=[];
  const stepIds=new Set();
  for(const [stepIndex,step] of declaration.steps.entries()){
    if(stepIds.has(step.id))diagnostics.push(issue('DUPLICATE_ID',`${basePath}/steps/${stepIndex}/id`,`Step identity ${step.id} is not unique inside the scenario`,declaration.id));
    stepIds.add(step.id);
    if(step.kind!=='query')continue;
    const rowsPath=`${basePath}/steps/${stepIndex}/expect/rows`;
    if(step.expect.status==='allowed'&&step.expect.rows===null)diagnostics.push(issue('SCENARIO_EXPECT_INVALID',rowsPath,'allowed query expectations require an explicit rows list',declaration.id));
    if(step.expect.status!=='allowed'&&step.expect.rows!==null)diagnostics.push(issue('SCENARIO_EXPECT_INVALID',rowsPath,'denied/blocked query expectations require rows:null',declaration.id));
  }
  if(declaration.steps.length===0)diagnostics.push(issue('NO_SCENARIO_STEPS',`${basePath}/steps`,'A composed scenario requires at least one command or query step',declaration.id));
  if(declaration.acceptanceIds.length===0)diagnostics.push(issue('SCENARIO_ACCEPTANCE_UNLINKED',`${basePath}/acceptanceIds`,'A composed scenario must cite an independent acceptance criterion',declaration.id));
  return diagnostics;
}

function referenceDiagnostics(declaration,index,model){
  const basePath=`/scenarios/${index}`,diagnostics=[];
  const sourceIds=new Set((model.sources??[]).map(source=>source.id));
  for(const [sourceIndex,sourceId] of declaration.sourceRefs.entries())if(!sourceIds.has(sourceId))diagnostics.push(issue('SOURCE_UNKNOWN',`${basePath}/sourceRefs/${sourceIndex}`,`Unknown source ${sourceId}`,declaration.id));
  const acceptanceIds=new Set((model.acceptance??[]).map(entry=>entry.id));
  for(const [acceptanceIndex,acceptanceId] of declaration.acceptanceIds.entries())if(!acceptanceIds.has(acceptanceId))diagnostics.push(issue('REFERENCE_UNKNOWN',`${basePath}/acceptanceIds/${acceptanceIndex}`,`Unknown acceptance criterion ${acceptanceId}`,declaration.id));
  return diagnostics;
}

function assertion(assertions,scenarioId,stepId,path,expected,actual,present=true){
  const passed=present&&isDeepStrictEqual(actual,expected);
  assertions.push({
    id:`${scenarioId}:${stepId}:${assertions.length+1}`,
    scenarioId,stepId,path,expected:clone(expected),actual:present?clone(actual):null,present,passed,
    code:passed?null:present?'ASSERTION_FAILED':'ACTUAL_PATH_MISSING',
  });
}

// Deep comparison that keeps failure locations precise: array elements and record
// fields are reported at their own path (for example `/rows/0/id`), so the report
// locates the step, the field and the query row instead of one opaque blob.
function deepAssertion(assertions,scenarioId,stepId,path,expected,actual,present=true){
  if(!present){assertion(assertions,scenarioId,stepId,path,expected,undefined,false);return;}
  if(Array.isArray(expected)&&Array.isArray(actual)){
    if(expected.length!==actual.length){assertion(assertions,scenarioId,stepId,path,expected,actual);return;}
    expected.forEach((item,index)=>deepAssertion(assertions,scenarioId,stepId,`${path}/${index}`,item,actual[index]));
    return;
  }
  if(plain(expected)&&plain(actual)){
    const keys=unique([...Object.keys(expected),...Object.keys(actual)]).sort(unitCompare);
    for(const key of keys)deepAssertion(assertions,scenarioId,stepId,`${path}/${pointer(key)}`,expected[key],actual[key],Object.hasOwn(actual,key));
    return;
  }
  assertion(assertions,scenarioId,stepId,path,expected,actual);
}

function commandAssertions(scenarioId,step,observation){
  const assertions=[];
  assertion(assertions,scenarioId,step.id,'/status',step.expect.status,observation.status);
  for(const [fieldId,value] of Object.entries(step.expect.state))assertion(assertions,scenarioId,step.id,`/state/${pointer(fieldId)}`,value,observation.state[fieldId],Object.hasOwn(observation.state,fieldId));
  if(step.expect.reasonCodes)assertion(assertions,scenarioId,step.id,'/reasonCodes',[...step.expect.reasonCodes].sort(unitCompare),[...observation.reasonCodes].sort(unitCompare));
  if(Object.hasOwn(step.expect,'notices'))assertion(assertions,scenarioId,step.id,'/notices',step.expect.notices,observation.notices,Object.hasOwn(observation,'notices'));
  return assertions;
}

function queryAssertions(scenarioId,step,result,worldBefore,worldAfter){
  const assertions=[];
  assertion(assertions,scenarioId,step.id,'/status',step.expect.status,result.status);
  deepAssertion(assertions,scenarioId,step.id,'/rows',step.expect.rows,result.rows);
  assertion(assertions,scenarioId,step.id,'/reasonCodes',[...step.expect.reasonCodes].sort(unitCompare),[...result.reasonCodes].sort(unitCompare));
  const unchanged=isDeepStrictEqual(worldBefore,worldAfter);
  assertion(assertions,scenarioId,step.id,'/worldUnchanged',step.expect.worldUnchanged,unchanged);
  if(!unchanged)assertions.push({
    id:`${scenarioId}:${step.id}:purity`,scenarioId,stepId:step.id,path:'/purity',expected:true,actual:false,present:true,passed:false,code:'WORLD_CHANGED',
  });
  return assertions;
}

function resolveSpecIdentity(specification,provided){
  if(provided!==undefined)return {identity:provided,diagnostics:[]};
  try{
    const implementation=computeImplementationManifest();
    const hashes=computeSpecificationHashes(specification,{implementationHash:implementation.hash});
    return {identity:buildSpecIdentity(hashes),diagnostics:[]};
  }catch(error){
    return {identity:null,diagnostics:[issue('SCENARIO_IDENTITY_INVALID','/scenarios',`Cannot compute the executed specification identity: ${String(error?.message??error)}`)]};
  }
}

function emptyReport(diagnostics,identity=null){
  return {
    schema:SCENARIO_EXECUTION_SCHEMA,
    passed:false,
    expectationsMatched:false,
    blockedSteps:0,
    scenarios:[],
    assertions:[],
    failures:[],
    diagnostics,
    identity,
    scope:'Finite explicit world state; command steps reuse the simulator engine and query steps are pure reads. No external environment, generated software, or natural-language correctness is verified.',
  };
}

/**
 * Execute composed command/query scenarios against explicit independent expectations.
 * @param {object} specification composed `aisep-rdl-specification/1`
 * @param {object} [options]
 *   scenarioIds  optional subset of composed scenario IDs
 *   budget       optional shared execution budget (per-step nested ledgers)
 *   specIdentity internal seam: precomputed SpecIdentity (compile-time readiness uses it)
 */
function simulateRequirementSpecificationUncached(specification,options={}){
  if(!plain(options))throw new TypeError('simulateRequirementSpecification options must be a plain object');
  const unknownOptions=Object.keys(options).filter(key=>!SIMULATION_OPTION_KEYS.includes(key));
  if(unknownOptions.length)throw new TypeError(`simulateRequirementSpecification does not accept option ${unknownOptions[0]}`);
  const budget=options.budget;
  if(budget!==undefined&&(!budget||typeof budget!=='object'||budget.schema!==BUDGET_VERSION||typeof budget.spendStep!=='function'))throw new TypeError(`Scenario execution budget must be a ${BUDGET_VERSION} ledger`);
  if(!plain(specification))return emptyReport([issue('SPECIFICATION_INVALID','/specification','The composed specification must be a plain JSON object')]);
  const json=(specification.model?.schema==='aisep-requirements-model/2'?inspectNativeDocumentJSON:inspectJSON)(specification);
  if(json.length)return emptyReport(json);

  const model=specification.model;
  if(!plain(model))return emptyReport([issue('SCHEMA_INVALID','/model','The composed specification requires an explicit state model')]);
  const modelCheck=validateRequirementModel(model);
  if(!modelCheck.valid)return emptyReport(modelCheck.diagnostics);
  const declarations=Array.isArray(specification.scenarios)?specification.scenarios:[];
  const diagnostics=[];
  const scenarioIds=options.scenarioIds;
  if(scenarioIds!==undefined){
    if(!Array.isArray(scenarioIds)||scenarioIds.some(candidate=>typeof candidate!=='string'||!declarations.some(declaration=>declaration?.id===candidate)))throw new Error('Simulation scenarioIds must reference declared composed scenarios');
  }
  const selected=scenarioIds===undefined?declarations:declarations.filter(declaration=>scenarioIds.includes(declaration.id));
  if(declarations.length===0)diagnostics.push(issue('NO_SCENARIOS','/scenarios','A composed simulation requires explicit scenarios with independent expectations'));

  const resolved=resolveSpecIdentity(specification,options.specIdentity);
  diagnostics.push(...resolved.diagnostics);
  const specIdentity=resolved.identity;
  if(specIdentity&&!validateSpecIdentity(specIdentity).valid)diagnostics.push(issue('SCENARIO_IDENTITY_INVALID','/specIdentity','The executed specification identity is not a valid SpecIdentity'));

  let runAction,runQuery;
  const scenarioSeen=new Set();
  const scenarios=[];
  for(const [index,declaration] of selected.entries()){
    const originalIndex=declarations.indexOf(declaration);
    const declarationId=plain(declaration)?declaration.id:'';
    if(scenarioSeen.has(declarationId))diagnostics.push(issue('DUPLICATE_ID',`/scenarios/${originalIndex}/id`,`Scenario identity ${declarationId} is not unique`,declarationId));
    scenarioSeen.add(declarationId);
    const shapeDiagnostics=[...scenarioDiagnostics(declaration,originalIndex),...referenceDiagnostics(declaration,originalIndex,model)];
    if(shapeDiagnostics.length){
      diagnostics.push(...shapeDiagnostics);
      scenarios.push({id:declarationId,passed:false,expectationsMatched:false,blockedSteps:0,steps:[],assertions:[],failures:[],finalWorld:null,diagnostics:shapeDiagnostics});
      continue;
    }
    let world=clone(declaration.initialWorld);
    const steps=[];
    for(const step of declaration.steps){
      const stepBudget=budget===undefined?createExecutionBudget():nestedExecutionBudget(budget);
      if(step.kind==='command'){
        const action=model.actions.find(candidate=>candidate.id===step.actionId);
        runAction??=prepareActionReplay(model);
        const observation=runAction({
          entityId:action?.entityId??'',state:world,actionId:step.actionId,actorRoles:step.actorRoles,input:step.input,budget:stepBudget,
          ...(Object.hasOwn(step,'actorId')?{actor:{id:step.actorId}}:{}),
        });
        const assertions=commandAssertions(declaration.id,step,observation);
        const commandStepRecord={
          id:step.id,kind:'command',actionId:step.actionId,status:observation.status,
          ...(Object.hasOwn(step,'actorId')?{actorId:step.actorId}:{}),
          before:observation.before,after:clone(observation.state),reasons:[...observation.reasonCodes],
          diagnostics:observation.diagnostics,assertions,
        };
        if(Array.isArray(observation.notices))commandStepRecord.notices=[...observation.notices];
        steps.push(commandStepRecord);
        world=clone(observation.state);
      }else{
        const before=clone(world);
        runQuery??=prepareQueryReplay(specification,specIdentity);
        const result=runQuery(step.queryId,{
          world,input:step.input,actorRoles:step.actorRoles,actorId:step.actorId??null,
          budget:stepBudget,
        });
        const after=clone(world);
        const assertions=queryAssertions(declaration.id,step,result,before,after);
        steps.push({
          id:step.id,kind:'query',queryId:step.queryId,status:result.status,
          before,after,rows:result.rows,reasonCodes:[...result.reasonCodes],diagnostics:result.diagnostics,assertions,
        });
      }
    }
    const assertions=steps.flatMap(step=>step.assertions);
    const failures=assertions.filter(item=>!item.passed);
    const expectationsMatched=steps.length>0&&failures.length===0;
    const blockedSteps=steps.filter(step=>step.status==='blocked').length;
    scenarios.push({
      id:declaration.id,passed:expectationsMatched&&blockedSteps===0,expectationsMatched,blockedSteps,
      steps,assertions,failures,finalWorld:clone(world),diagnostics:[],
    });
  }
  const assertions=scenarios.flatMap(scenario=>scenario.assertions);
  const failures=assertions.filter(item=>!item.passed);
  const passed=scenarios.length>0&&scenarios.every(scenario=>scenario.passed)&&diagnostics.length===0;
  const expectationsMatched=scenarios.length>0&&scenarios.every(scenario=>scenario.expectationsMatched);
  const blockedSteps=scenarios.reduce((sum,scenario)=>sum+scenario.blockedSteps,0);
  const runtime=queryRuntimeIdentity();
  const identity=specIdentity?{
    schema:SCENARIO_EXECUTION_IDENTITY_SCHEMA,
    specification:{...specIdentity},
    queryModuleHash:specIdentity.queryModuleHash??null,
    expressionVersion:runtime.expressionVersion,
    runtimeVersion:runtime.runtimeVersion,
    unicodeVersion:runtime.unicodeVersion,
    scenariosHash:canonicalHash(selected),
    budget:budget===undefined?null:budgetIdentity(budget),
    resultsHash:canonicalHash(scenarios.map(scenario=>({id:scenario.id,passed:scenario.passed,steps:scenario.steps.map(step=>({id:step.id,kind:step.kind,status:step.status}))}))),
  }:null;
  return {
    schema:SCENARIO_EXECUTION_SCHEMA,
    passed,
    expectationsMatched,
    blockedSteps,
    scenarios,
    assertions,
    failures,
    diagnostics,
    identity,
    scope:'Finite explicit world state; command steps reuse the simulator engine and query steps are pure reads. No external environment, generated software, or natural-language correctness is verified.',
  };
}

export function simulateRequirementSpecification(specification,options={}){
  return withReplayValidationScope(()=>simulateRequirementSpecificationUncached(specification,options));
}

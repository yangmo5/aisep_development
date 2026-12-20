// execution-budget.mjs — T04 共享步数/字节/集合账本（aisep-rdl-execution-budget/1）。
//
// 语义要点（对应 QUERY-CONTRACT.md §2 与主计划 T04）：
// - 一次顶层命令/查询调用新建一个顶层账本；同一次调用内部的嵌套求值用
//   createExecutionBudget({parent}) 共享同一组余额，不能靠新建子账本重置预算。
//   混合场景的每一步分别新建顶层账本。
// - 账本只记账并返回 RESOURCE_LIMIT 诊断；执行器（T05）必须把任一诊断升级为
//   blocked 结果，并且不返回部分 rows。本模块不产生 allowed/denied。
// - source 过滤与分页之前必须先 chargeSource/chargeCollection，所以“大 source +
//   limit 1”无法绕过集合限制。
// - budgetIdentity 固定记录预算语义版本、有效限额、调用前余额（fresh 账本 = 限额，
//   嵌套账本 = 父账本当时的余额）。限额或余额不同的账本必然产生不同执行身份。
// - 旧 v1/v2 独立入口不传 budget 时行为完全不变；本模块是可选接点。
import {diagnostic} from '../dsl/schema.mjs';

export const BUDGET_VERSION='aisep-rdl-execution-budget/1';
export const BUDGET_IDENTITY_SCHEMA='aisep-rdl-execution-budget-identity/1';

// 前七项与 value-language-v2 的 LIMITS 完全一致；后两项是 T04 新增的固定总量上限。
export const DEFAULT_EXECUTION_LIMITS=Object.freeze({
  depth:32,
  nodes:4096,
  steps:20000,
  list:256,
  record:64,
  typeDepth:8,
  args:64,
  resultBytes:1048576,
  textUnits:65536,
});

const LIMIT_KEYS=Object.freeze(Object.keys(DEFAULT_EXECUTION_LIMITS));
const COLLECTION_KINDS=Object.freeze({list:'list',record:'record',args:'args'});
const LABELS=Object.freeze({
  steps:'steps',textUnits:'textUnits',resultBytes:'resultBytes',
  list:'list',record:'record',args:'args',
});

const resourceLimit=(path,label,limit)=>diagnostic('RESOURCE_LIMIT','',path,`Execution budget ${label} limit ${limit} exceeded`,'resource');
const isPositiveSafeInteger=value=>Number.isSafeInteger(value)&&value>0;

function normalizeLimits(overrides={}){
  if(overrides===null||typeof overrides!=='object'||Array.isArray(overrides)||![Object.prototype,null].includes(Object.getPrototypeOf(overrides)))throw new TypeError('Execution budget limits must be a plain object');
  const limits={...DEFAULT_EXECUTION_LIMITS};
  for(const [key,value] of Object.entries(overrides)){
    if(!LIMIT_KEYS.includes(key))throw new RangeError(`Unknown execution budget limit ${key}`);
    if(!isPositiveSafeInteger(value))throw new RangeError(`Execution budget limit ${key} must be a positive safe integer`);
    limits[key]=value;
  }
  return Object.freeze(limits);
}

function remainingOf(limits,used){return {steps:limits.steps-used.steps,textUnits:limits.textUnits-used.textUnits,resultBytes:limits.resultBytes-used.resultBytes};}

function assertBudget(budget,label='value'){
  if(!budget||typeof budget!=='object'||budget.schema!==BUDGET_VERSION||!budget.state?.used||!budget.limits||typeof budget.limits!=='object')throw new TypeError(`${label} is not a ${BUDGET_VERSION} execution budget`);
}

function build(limits,state,balanceBefore,lineage,parent){
  const used=state.used;
  const charge=(counter,amount,path)=>{
    if(!Number.isSafeInteger(amount)||amount<0)throw new RangeError('Execution budget charge must be a nonnegative safe integer');
    if(used[counter]+amount>limits[counter])return resourceLimit(path,LABELS[counter],limits[counter]);
    used[counter]+=amount;
    return null;
  };
  const budget={
    schema:BUDGET_VERSION,
    version:BUDGET_VERSION,
    limits,
    lineage,
    parent,
    balanceBefore:Object.freeze({...balanceBefore}),
    // state 只供 createExecutionBudget({parent}) 共享同一组计数器；调用方不要直接改。
    state,
    spendSteps(amount,path){return charge('steps',amount,path);},
    spendStep(path){return charge('steps',1,path);},
    spendTextUnits(amount,path){return charge('textUnits',amount,path);},
    spendResultBytes(amount,path){return charge('resultBytes',amount,path);},
    chargeCollection(kind,length,path){
      if(!Object.hasOwn(COLLECTION_KINDS,kind))throw new RangeError(`Unknown execution budget collection kind ${kind}`);
      if(!Number.isSafeInteger(length)||length<0)throw new RangeError('Execution budget collection length must be a nonnegative safe integer');
      return length>limits[kind]?resourceLimit(path,LABELS[kind],limits[kind]):null;
    },
    // 执行器必须在 source 过滤/分页前调用；窗口不改变该检查。
    chargeSource(rowCount,path){return budget.chargeCollection('list',rowCount,path);},
    checkExpressionDepth(depth,path){
      if(!Number.isSafeInteger(depth)||depth<1)throw new RangeError('Expression depth must be a positive safe integer');
      return depth>limits.depth?resourceLimit(path,'depth',limits.depth):null;
    },
    checkTypeDepth(depth,path){
      if(!Number.isSafeInteger(depth)||depth<1)throw new RangeError('Type depth must be a positive safe integer');
      return depth>limits.typeDepth?resourceLimit(path,'typeDepth',limits.typeDepth):null;
    },
    checkNodes(nodeCount,path){
      if(!Number.isSafeInteger(nodeCount)||nodeCount<0)throw new RangeError('Expression node count must be a nonnegative safe integer');
      return nodeCount>limits.nodes?resourceLimit(path,'nodes',limits.nodes):null;
    },
    used(){return {...used};},
    remaining(){return remainingOf(limits,used);},
    snapshot(){return {schema:BUDGET_IDENTITY_SCHEMA,version:BUDGET_VERSION,limits:{...limits},used:{...used},remaining:remainingOf(limits,used),balanceBefore:{...balanceBefore},lineage};},
  };
  return budget;
}

// 顶层调用新建账本；显式 parent 仅用于同一次调用内的嵌套求值（共享余额）。
export function createExecutionBudget({limits={},parent=null}={}){
  if(parent!==null&&parent!==undefined){
    assertBudget(parent,'Execution budget parent');
    return build(parent.limits,parent.state,remainingOf(parent.limits,parent.state.used),parent.lineage+1,parent);
  }
  const effective=normalizeLimits(limits);
  return build(effective,{used:{steps:0,textUnits:0,resultBytes:0}},{steps:effective.steps,textUnits:effective.textUnits,resultBytes:effective.resultBytes},0,null);
}
export function nestedExecutionBudget(parent){return createExecutionBudget({parent});}

export function budgetIdentity(budget){
  assertBudget(budget,'Execution budget');
  return {
    schema:BUDGET_IDENTITY_SCHEMA,
    version:BUDGET_VERSION,
    limits:{...budget.limits},
    balanceBefore:{...budget.balanceBefore},
    lineage:budget.lineage,
  };
}


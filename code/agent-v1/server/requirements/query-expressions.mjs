// Query expressions add textMatch to the base v2 finite expression language.
// actorId shares the base implementation and remains a closed zero-argument node.
// The base entry rejects query-only textMatch; this module uses its optional
// extensions/bindings/budget seams without changing existing query behavior.
//
// textMatch 语义（QUERY-CONTRACT §2）：两侧先 NFC 规范化；caseSensitive=false 时再执行
// 与语言环境无关的 String.prototype.toLowerCase；随后按 exact（全串）、prefix（前缀）、
// contains（子串）匹配。NFC 前后的文本长度都扣 textUnits，匹配按码点扣 steps。
// actorId 是执行期语义：执行选项带可信 actorId 时返回该文本；缺失时 blocked/ACTOR_ID_REQUIRED。
// 本模块只信任调用者显式给出的 actorId（真实入口必须取自可信会话，不能取 input.ownerId）。
import {diagnostic} from '../dsl/schema.mjs';
import {expressionSchemaV2,evaluateExpressionV2,validateExpressionV2} from './value-language-v2.mjs';
import {createExecutionBudget} from './execution-budget.mjs';
import {registerReplayValidationExtension} from './replay-validation.mjs';

export const QUERY_EXPRESSION_VERSION='aisep-rdl-query-expressions/1';
export const QUERY_RUNTIME_SCHEMA='aisep-rdl-query-runtime/1';
export const QUERY_MATCH_MODES=Object.freeze(['exact','prefix','contains']);

const enumeration=(...values)=>({enum:values});
const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const exprRef={$ref:'#/$defs/expression'};

const textMatchNode=object({
  op:enumeration('textMatch'),
  text:exprRef,
  pattern:exprRef,
  matchMode:enumeration(...QUERY_MATCH_MODES),
  caseSensitive:{type:'boolean'},
});
const expressionRoot={oneOf:[...expressionSchemaV2.oneOf,textMatchNode]};

// Share the base definitions and add exactly one query-only schema arm.
export const queryExpressionSchema={oneOf:expressionRoot.oneOf,$defs:{...expressionSchemaV2.$defs,expression:expressionRoot}};

const blocked=diagnostics=>({kind:'blocked',diagnostics});
const known=value=>({kind:'value',value:{kind:'known',value}});

function readText(helpers,result,path){
  if(result.kind==='blocked')return result;
  if(result.value.kind!=='known')return helpers.blocked([diagnostic('DATA_UNAVAILABLE','',path,'textMatch requires known nonnull text values')]);
  if(typeof result.value.value!=='string')return helpers.blocked([diagnostic('TYPE_MISMATCH','',path,'textMatch requires text values')]);
  return result.value.value;
}

export const queryExpressionExtensions=Object.freeze({
  schema:queryExpressionSchema,
  childKeys:Object.freeze({textMatch:Object.freeze(['text','pattern'])}),
  isNode:node=>!!node&&typeof node==='object'&&!Array.isArray(node)&&node.op==='textMatch',
  typeOf(node,path,helpers){
    const text=helpers.visit(node.text,`${path}/text`);
    helpers.requireText(text,`${path}/text`);
    const pattern=helpers.visit(node.pattern,`${path}/pattern`);
    helpers.requireText(pattern,`${path}/pattern`);
    return helpers.type({kind:'bool'});
  },
  evaluate(node,path,helpers){
    const text=readText(helpers,helpers.evaluate(node.text,`${path}/text`),`${path}/text`);
    if(typeof text!=='string')return text;
    const pattern=readText(helpers,helpers.evaluate(node.pattern,`${path}/pattern`),`${path}/pattern`);
    if(typeof pattern!=='string')return pattern;
    const normalizedText=text.normalize('NFC'),normalizedPattern=pattern.normalize('NFC');
    if(helpers.budget){
      for(const [value,normalized,childPath] of [[text,normalizedText,`${path}/text`],[pattern,normalizedPattern,`${path}/pattern`]]){
        const charge=helpers.budget.spendTextUnits(value.length+normalized.length,childPath);
        if(charge)return blocked([charge]);
      }
      const compared=Math.max([...normalizedText].length,[...normalizedPattern].length);
      const charge=helpers.budget.spendSteps(compared,path);
      if(charge)return blocked([charge]);
    }
    const fold=node.caseSensitive===false;
    const left=fold?normalizedText.toLowerCase():normalizedText;
    const right=fold?normalizedPattern.toLowerCase():normalizedPattern;
    const matched=node.matchMode==='exact'?left===right:node.matchMode==='prefix'?left.startsWith(right):left.includes(right);
    return known(matched);
  },
});
registerReplayValidationExtension(queryExpressionExtensions);

// 静态检查：v2 全部 op + textMatch + actorId；bindings 是外层词法绑定的 valueType（例如查询 rowVariable）。
export function validateQueryExpression(expr,{symbols=[],bindings={}}={}){
  return validateExpressionV2(expr,{symbols,bindings,extensions:queryExpressionExtensions});
}

// 求值：v2 全部 op 加上 textMatch/actorId；bindings 提供静态类型，scope 提供当前词法值。
// budget 缺省时新建一次调用账本（默认限额），显式传入已有账本时共享余额（同一次调用内嵌套）。
export function evaluateQueryExpression(expr,{symbols=[],values={},actor=null,bindings={},scope={},actorId=null,budget}={}){
  // 静态绑定必须同时有词法值；否则执行会静默返回 undefined，属于数据缺口而不是合法空值。
  for(const name of Object.keys(bindings))if(!Object.hasOwn(scope,name))return blocked([diagnostic('DATA_UNAVAILABLE','',`/scope/${name}`,`Lexical binding ${name} has no value in this evaluation`)]);
  const ledger=budget??createExecutionBudget();
  return evaluateExpressionV2(expr,{symbols,values,actor,bindings,scope,actorId,extensions:queryExpressionExtensions,budget:ledger});
}

// 运行时与 Unicode 数据版本；执行身份（T05）必须一并记录这两个值。
export function queryRuntimeIdentity(){
  return {schema:QUERY_RUNTIME_SCHEMA,expressionVersion:QUERY_EXPRESSION_VERSION,runtimeVersion:process.version,unicodeVersion:process.versions.unicode??null};
}

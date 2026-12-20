import {diagnostic,LIMITS,expressionSchema,inspectJSON,validateStructure} from './schema.mjs';
const boolType=()=>({baseType:{kind:'bool'},nullable:false});
const typeKey=t=>JSON.stringify(Object.entries(t||{}).sort(([a],[b])=>a.localeCompare(b)));
const same=(a,b)=>typeKey(a?.baseType)===typeKey(b?.baseType);
const symbolMap=s=>s instanceof Map?s:new Map((s||[]).map(x=>[x.id,x]));
const known=value=>({kind:'value',value:{kind:'known',value}});
const blocked=diagnostics=>({kind:'blocked',diagnostics});
const isBlocked=x=>x.kind==='blocked';

function resources(expr){let count=0;const diagnostics=[],stack=[{expr,path:'',depth:1}];while(stack.length){const {expr:e,path,depth}=stack.pop();if(++count>LIMITS.expressionNodes||depth>LIMITS.expressionDepth){diagnostics.push(diagnostic('RESOURCE_LIMIT','',path,'Expression exceeds depth 32 or node count 4096','resource'));break;}
  if(!e||typeof e!=='object')continue;
  for(const key of ['args','options'])if(Array.isArray(e[key])){if(e[key].length>LIMITS.args)diagnostics.push(diagnostic('RESOURCE_LIMIT','',`${path}/${key}`,'Expression collection exceeds 64','resource'));for(let i=e[key].length-1;i>=0;i--)stack.push({expr:e[key][i],path:`${path}/${key}/${i}`,depth:depth+1});}
  for(const key of ['arg','left','right'])if(e[key])stack.push({expr:e[key],path:`${path}/${key}`,depth:depth+1});
}return{diagnostics,nodeCount:count};}
function validScalar(value,type,symbols){
  if(type?.kind==='bool')return typeof value==='boolean';
  if(type?.kind==='text')return typeof value==='string';
  if(type?.kind==='integer')return Number.isSafeInteger(value)&&!Object.is(value,-0);
  if(type?.kind==='enum')return typeof value==='string'&&symbols.get(type.enumId)?.kind==='enum'&&symbols.get(type.enumId).members.includes(value);
  if(type?.kind==='entityRef')return typeof value==='string'&&value.length>0&&symbols.get(type.entityId)?.kind==='entity';
  return false;
}
function typeReference(type,symbols,objectId,path){const key=type?.kind==='enum'?'enumId':type?.kind==='entityRef'?'entityId':null;if(!key)return[];const expected=key==='enumId'?'enum':'entity';return symbols.get(type[key])?.kind===expected?[]:[diagnostic('SYMBOL_UNKNOWN',objectId,path,`Unknown ${expected} ${type[key]}`)];}

export function validateExpression(expr,{symbols=[]}={}){
  if(!(symbols instanceof Map)&&!Array.isArray(symbols))return{diagnostics:[diagnostic('SCHEMA_INVALID','','/symbols','Symbols must be an array or Map')],type:null};
  const initial=[...inspectJSON(expr),...resources(expr).diagnostics];if(initial.length)return{diagnostics:initial,type:null};
  if(Array.isArray(symbols)&&new Set(symbols.map(x=>x.id)).size!==symbols.length)return{diagnostics:[diagnostic('SCHEMA_INVALID','','/symbols','Symbol identities must be unique')],type:null};
  const shape=validateStructure(expr,{...expressionSchema,$defs:{expression:expressionSchema}});if(shape.length)return{diagnostics:shape,type:null};
  const map=symbolMap(symbols),diagnostics=[];
  const fail=(code,path,message,id='')=>diagnostics.push(diagnostic(code,id,path,message));
  const boolean=(type,path)=>{if(type?.baseType?.kind!=='bool')fail('TYPE_MISMATCH',path,'Boolean expression required');};
  function visit(e,path){
    if(e.op==='literal'){diagnostics.push(...typeReference(e.valueType,map,'',`${path}/valueType`));if(e.value!==null&&!validScalar(e.value,e.valueType,map))fail('TYPE_MISMATCH',`${path}/value`,'Literal does not match its declared type');return{baseType:e.valueType,nullable:e.value===null};}
    if(e.op==='field'){const s=map.get(e.id);if(s?.kind!=='field'){fail('SYMBOL_UNKNOWN',path,'Expected declared field',e.id);return null;}diagnostics.push(...typeReference(s.valueType,map,s.id,path));return{baseType:s.valueType,nullable:s.nullable};}
    if(e.op==='hasRole'){if(map.get(e.roleId)?.kind!=='role')fail('SYMBOL_UNKNOWN',path,'Expected declared role',e.roleId);return boolType();}
    if(e.op==='required'){visit(e.arg,`${path}/arg`);return boolType();}
    if(e.op==='not'){boolean(visit(e.arg,`${path}/arg`),`${path}/arg`);return boolType();}
    if(e.op==='all'||e.op==='any'){e.args.forEach((x,i)=>boolean(visit(x,`${path}/args/${i}`),`${path}/args/${i}`));return boolType();}
    if(e.op==='compare'){const left=visit(e.left,`${path}/left`),right=visit(e.right,`${path}/right`);if(!same(left,right))fail('TYPE_MISMATCH',path,'Comparison requires identical base types, enum/entity domains and units');
      if(!['eq','ne'].includes(e.operator)&&(left?.baseType.kind!=='integer'||right?.baseType.kind!=='integer'||left?.nullable||right?.nullable))fail('TYPE_MISMATCH',path,'Ordered comparisons require nonnullable integers in the same unit');return boolType();}
    if(e.op==='in'){const arg=visit(e.arg,`${path}/arg`);if(arg?.nullable)fail('TYPE_MISMATCH',`${path}/arg`,'Membership argument must be nonnullable');e.options.forEach((x,i)=>{const option=visit(x,`${path}/options/${i}`);if(option?.nullable||!same(arg,option))fail('TYPE_MISMATCH',`${path}/options/${i}`,'Membership options must be nonnull literals of the argument type');});return boolType();}
    return null;
  }
  const type=visit(expr,'');return{diagnostics,type};
}

export function evaluateExpression(expr,{symbols=[],values={},actor}={}){
  const checked=validateExpression(expr,{symbols});if(checked.diagnostics.length)return blocked(checked.diagnostics);
  if(values===null||typeof values!=='object'||Array.isArray(values))return blocked([diagnostic('DATA_UNAVAILABLE','','/values','Trusted tagged value context is unavailable')]);
  const map=symbolMap(symbols);
  const dataError=(code,id,path,message)=>blocked([diagnostic(code,id,path,message)]);
  const combine=results=>results.filter(isBlocked).flatMap(x=>x.diagnostics);
  const booleanValue=(value,id,path)=>value.kind==='known'&&typeof value.value==='boolean'?null:dataError('DATA_UNAVAILABLE',id,path,'Boolean expression did not yield a known boolean');
  function evaluate(e,path){
    if(e.op==='literal')return e.value===null?{kind:'value',value:{kind:'null'}}:known(e.value);
    if(e.op==='field'){
      const s=map.get(e.id),v=values instanceof Map?values.get(e.id):Object.hasOwn(values,e.id)?values[e.id]:{kind:'missing'};
      if(!v||typeof v!=='object')return dataError('TYPE_MISMATCH',e.id,path,'Field values must be explicitly tagged');
      const allowed=v.kind==='known'?['kind','value']:v.kind==='unavailable'?['kind','reasonCode']:['kind'];
      if(Object.keys(v).some(k=>!allowed.includes(k)))return dataError('TYPE_MISMATCH',e.id,path,'Unknown data tag field');
      if(v.kind==='unavailable')return dataError('DATA_UNAVAILABLE',e.id,path,`Field unavailable: ${v.reasonCode||'unspecified'}`);
      if(v.kind==='missing')return{kind:'value',value:{kind:'missing'}};
      if(v.kind==='null')return s.nullable?{kind:'value',value:{kind:'null'}}:dataError('TYPE_MISMATCH',e.id,path,'Nonnullable field is null');
      if(v.kind!=='known'||!validScalar(v.value,s.valueType,map)||(s.nonEmpty&&v.value.length===0))return dataError('TYPE_MISMATCH',e.id,path,'Known field violates its declared type or nonEmpty constraint');
      return known(v.value);
    }
    if(e.op==='hasRole'){
      if(!actor||!Object.hasOwn(actor,'roles')||!(Array.isArray(actor.roles)||actor.roles instanceof Set))return dataError('DATA_UNAVAILABLE',e.roleId,path,'Trusted actor roles unavailable');
      const roles=[...actor.roles];if(roles.some(x=>typeof x!=='string'))return dataError('TYPE_MISMATCH',e.roleId,path,'Trusted actor role collection is invalid');return known(roles.includes(e.roleId));
    }
    if(e.op==='required'){const arg=evaluate(e.arg,`${path}/arg`);return isBlocked(arg)?arg:known(arg.value.kind==='known');}
    if(e.op==='not'){const arg=evaluate(e.arg,`${path}/arg`);if(isBlocked(arg))return arg;return booleanValue(arg.value,'',path)||known(!arg.value.value);}
    if(e.op==='all'||e.op==='any'){
      const args=e.args.map((a,i)=>evaluate(a,`${path}/args/${i}`)),errors=combine(args);if(errors.length)return blocked(errors);
      const invalid=args.map((r,i)=>booleanValue(r.value,'',`${path}/args/${i}`)).filter(Boolean);if(invalid.length)return blocked(combine(invalid));
      return known(e.op==='all'?args.every(r=>r.value.value):args.some(r=>r.value.value));
    }
    if(e.op==='compare'){
      const args=[evaluate(e.left,`${path}/left`),evaluate(e.right,`${path}/right`)],errors=combine(args);if(errors.length)return blocked(errors);
      const [a,b]=args.map(x=>x.value);if(a.kind==='missing'||b.kind==='missing')return dataError('DATA_UNAVAILABLE','',path,'Comparison input is missing');
      const left=a.kind==='null'?null:a.value,right=b.kind==='null'?null:b.value;
      if(!['eq','ne'].includes(e.operator)&&(left===null||right===null))return dataError('TYPE_MISMATCH','',path,'Ordered comparison cannot consume null');
      return known(({eq:()=>left===right,ne:()=>left!==right,lt:()=>left<right,lte:()=>left<=right,gt:()=>left>right,gte:()=>left>=right})[e.operator]());
    }
    if(e.op==='in'){
      const args=[evaluate(e.arg,`${path}/arg`),...e.options.map((a,i)=>evaluate(a,`${path}/options/${i}`))],errors=combine(args);if(errors.length)return blocked(errors);
      if(args.some(a=>a.value.kind!=='known'))return dataError('DATA_UNAVAILABLE','',path,'Membership requires known nonnull input');return known(args.slice(1).some(a=>a.value.value===args[0].value.value));
    }
    return dataError('SCHEMA_INVALID','',path,'Unregistered expression');
  }
  return evaluate(expr,'');
}

// All rules are evaluated before deciding: data gaps dominate business denials.
export function evaluateRules(rules,context){const evaluated=[...rules].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).map(rule=>({rule,result:evaluateExpression(rule.condition,context)}));const diagnostics=evaluated.filter(x=>isBlocked(x.result)).flatMap(x=>x.result.diagnostics.map(d=>({...d,objectId:x.rule.id})));
  for(const {rule,result}of evaluated)if(!isBlocked(result)&&(result.value.kind!=='known'||typeof result.value.value!=='boolean'))diagnostics.push(diagnostic('DATA_UNAVAILABLE',rule.id,'/condition','Rule did not yield known boolean'));
  if(diagnostics.length)return{status:'blocked',diagnostics};const reasons=evaluated.filter(x=>x.result.value.value===false).map(x=>({ruleId:x.rule.id,reasonCode:x.rule.denyReasonCode}));return reasons.length?{status:'denied',reasons:[...new Map(reasons.map(x=>[`${x.ruleId}:${x.reasonCode}`,x])).values()]}:{status:'allowed'};
}

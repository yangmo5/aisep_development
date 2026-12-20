import {calendarDay} from './calendar.mjs';
// Finite, pure v2 expressions. These self-contained schemas also work inside the
// requirements model schema. Runtime values keep the v1 explicit data tags.
import {diagnostic,ID_PATTERN,inspectJSON,validateStructure,LIMITS as JSON_LIMITS,SEMANTIC_VERSION} from '../dsl/schema.mjs';
import {memoizeReplayValidation,replayValidationExtensionKey} from './replay-validation.mjs';

// Self-contained: the seeded runtime embeds this exact implementation, never
// model text. Division rounds toward +/- infinity, modulo follows floor.
export function integerOp(op,a,b){
  if(op==='add')return a+b;
  if(op==='subtract')return a-b;
  if(op==='multiply')return a*b;
  if(op==='min')return a<b?a:b;
  if(op==='max')return a>b?a:b;
  if(!b)return null;
  const q=a/b,r=a%b,down=r!==0n&&(a<0n)!==(b<0n);
  if(op==='divFloor')return down?q-1n:q;
  if(op==='divCeil')return r&&!down?q+1n:q;
  if(op==='mod')return down?r+b:r;
  throw Error('Unknown integer operation');
}

const LIMITS=Object.freeze({depth:32,nodes:4096,steps:20000,list:256,record:64,typeDepth:8,args:64});
export const valueLanguageValidationLimitsV2=LIMITS;
const bool={kind:'bool'},integer={kind:'integer',unit:'1'};
const enumeration=(...values)=>({enum:values});
const id={type:'string',pattern:ID_PATTERN},boolean={type:'boolean'};
const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const array=(items,maxItems,minItems=0)=>({type:'array',items,maxItems,minItems});
const typeRef={$ref:'#/$defs/valueType'},exprRef={$ref:'#/$defs/expression'};
const recordField=object({id,valueType:typeRef,nullable:boolean,nonEmpty:boolean});
const valueType={oneOf:[object({kind:enumeration('bool','text')}),object({kind:enumeration('integer'),unit:{type:'string',minLength:1}}),object({kind:enumeration('enum'),enumId:id}),object({kind:enumeration('entityRef'),entityId:id}),object({kind:enumeration('list'),elementType:typeRef}),object({kind:enumeration('record'),fields:array({$ref:'#/$defs/recordField'},64)})]};
const literal=object({op:enumeration('literal'),valueType:typeRef,value:{type:['boolean','string','integer','null','array','object']}});
const expression={oneOf:[literal,object({op:enumeration('field'),id}),object({op:enumeration('hasRole'),roleId:id}),object({op:enumeration('required','not','nonBlank'),arg:exprRef}),object({op:enumeration('all','any'),args:array(exprRef,64,1)}),object({op:enumeration('compare'),operator:enumeration('eq','ne','lt','lte','gt','gte'),left:exprRef,right:exprRef}),object({op:enumeration('in'),arg:exprRef,options:array(literal,64,1)}),object({op:enumeration('arithmetic'),operator:enumeration('add','subtract','multiply','divFloor','divCeil','mod','min','max'),left:exprRef,right:exprRef}),object({op:enumeration('if'),condition:exprRef,then:exprRef,else:exprRef}),object({op:enumeration('list'),elementType:typeRef,items:array(exprRef,256)}),object({op:enumeration('record'),valueType:typeRef,fields:{type:'object',additionalProperties:exprRef}}),object({op:enumeration('get'),record:exprRef,fieldId:id}),object({op:enumeration('variable'),name:id}),object({op:enumeration('map'),collection:exprRef,as:id,value:exprRef}),object({op:enumeration('filter','every','some'),collection:exprRef,as:id,predicate:exprRef}),object({op:enumeration('concat'),left:exprRef,right:exprRef}),object({op:enumeration('count','sum','only'),collection:exprRef})]};
const definitions={expression,valueType,recordField};
expression.oneOf.push(object({op:enumeration('text'),parts:array(exprRef,64,1)}));
expression.oneOf.push(object({op:enumeration('actorId')}));
expression.oneOf.push(object({op:enumeration('textLength','isDate','calendarDay'),arg:exprRef}));
export const valueTypeSchemaV2={...valueType,$defs:definitions};
export const expressionSchemaV2={...expression,$defs:definitions};

const pointer=s=>String(s).replaceAll('~','~0').replaceAll('/','~1');
const forbidden=new Set(['__proto__','prototype','constructor']);
const safeId=value=>typeof value==='string'&&new RegExp(ID_PATTERN).test(value)&&!value.split(/[.:-]/).some(part=>forbidden.has(part));
const type=(baseType,nullable=false)=>({baseType,nullable});
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const canonicalType=value=>value?.kind==='record'?{kind:'record',fields:[...value.fields].sort((a,b)=>a.id.localeCompare(b.id)).map(field=>({...field,valueType:canonicalType(field.valueType)}))}:value?.kind==='list'?{kind:'list',elementType:canonicalType(value.elementType)}:value;
const equal=(left,right)=>JSON.stringify(canonical(left))===JSON.stringify(canonical(right));
const same=(left,right)=>!!left?.baseType&&!!right?.baseType&&equal(canonicalType(left.baseType),canonicalType(right.baseType));
const known=value=>({kind:'value',value:{kind:'known',value}});
const tagged=kind=>({kind:'value',value:{kind}});
const blocked=diagnostics=>({kind:'blocked',diagnostics});
const isBlocked=result=>result.kind==='blocked';
const symbolMap=symbols=>symbols instanceof Map?symbols:new Map(symbols.map(symbol=>[symbol.id,symbol]));

// Enumerating every grammar child here makes resource checks independent of
// static typing and includes record fields, list items and lazy branches.
function children(expr,extra){
  if(!expr||typeof expr!=='object'||Array.isArray(expr))return[];
  const out=[];
  for(const key of ['arg','left','right','condition','then','else','collection','record','predicate'])if(Object.hasOwn(expr,key))out.push([key,expr[key]]);
  if(expr.op==='map'&&Object.hasOwn(expr,'value'))out.push(['value',expr.value]);
  for(const key of ['args','options','items','parts'])if(Array.isArray(expr[key]))expr[key].forEach((item,index)=>out.push([`${key}/${index}`,item]));
  if(expr.op==='record'&&expr.fields&&typeof expr.fields==='object'&&!Array.isArray(expr.fields))for(const [key,value]of Object.entries(expr.fields))out.push([`fields/${pointer(key)}`,value]);
  // Versioned extensions (for example query-expressions/1 textMatch) register extra child positions.
  for(const key of extra?.[expr.op]||[])if(Object.hasOwn(expr,key))out.push([key,expr[key]]);
  return out;
}
function resourceCheck(expr,extra){
  const diagnostics=[],stack=[{expr,path:'',depth:1}];let count=0;
  while(stack.length){const {expr:e,path,depth}=stack.pop();
    if(++count>LIMITS.nodes||depth>LIMITS.depth){diagnostics.push(diagnostic('RESOURCE_LIMIT','',path,'Expression exceeds depth 32 or node count 4096','resource'));break;}
    if(!e||typeof e!=='object')continue;
    for(const key of ['args','options','items','parts'])if(Array.isArray(e[key])&&e[key].length>(key==='items'?LIMITS.list:LIMITS.args))diagnostics.push(diagnostic('RESOURCE_LIMIT','',`${path}/${key}`,'Expression collection exceeds its finite limit','resource'));
    if(e.op==='record'&&e.fields&&Object.keys(e.fields).length>LIMITS.record)diagnostics.push(diagnostic('RESOURCE_LIMIT','',`${path}/fields`,'Record exceeds 64 fields','resource'));
    for(const [key,child]of children(e,extra))stack.push({expr:child,path:`${path}/${key}`,depth:depth+1});
  }
  return diagnostics;
}
function checkType(valueType,symbols,fail,path,depth=1){
  if(depth>LIMITS.typeDepth){fail('RESOURCE_LIMIT',path,'Value type exceeds depth 8');return;}
  if(!valueType||typeof valueType!=='object')return;
  if(valueType.kind==='record'){
    if(!Array.isArray(valueType.fields))return;
    if(valueType.fields.length>LIMITS.record){fail('RESOURCE_LIMIT',path,'Record exceeds 64 fields');return;}
    const seen=new Set();
    valueType.fields.forEach((field,index)=>{const p=`${path}/fields/${index}`;
      if(!safeId(field?.id))fail('UNSAFE_IDENTIFIER',`${p}/id`,'Record field must have a safe local identifier');
      if(seen.has(field?.id))fail('DUPLICATE_ID',p,'Record field identifiers must be unique');seen.add(field?.id);
      if(field?.nonEmpty&&field?.valueType?.kind!=='text')fail('TYPE_MISMATCH',`${p}/nonEmpty`,'nonEmpty applies only to text');
      checkType(field?.valueType,symbols,fail,`${p}/valueType`,depth+1);
    });
  }else if(valueType.kind==='list')checkType(valueType.elementType,symbols,fail,`${path}/elementType`,depth+1);
  else if(valueType.kind==='enum'){
    const domain=symbols.get(valueType.enumId);
    if(domain?.kind!=='enum')fail('SYMBOL_UNKNOWN',`${path}/enumId`,'Expected a declared enum');
    else if(!Array.isArray(domain.members)||!domain.members.length||domain.members.some(member=>typeof member!=='string')||new Set(domain.members).size!==domain.members.length)fail('SCHEMA_INVALID',`${path}/enumId`,'Enum members must be a nonempty finite set of strings');
  }
  else if(valueType.kind==='entityRef'&&symbols.get(valueType.entityId)?.kind!=='entity')fail('SYMBOL_UNKNOWN',`${path}/entityId`,'Expected a declared entity');
}

// Values are raw JSON inside a known tag. A list's elements are nonnullable;
// nullable values are expressible in record fields and outer expression tags.
function validValue(value,valueType,symbols,fail,path,spend=()=>true){
  if(!spend(path))return false;
  const mismatch=()=>{fail('TYPE_MISMATCH',path,'Value violates its declared finite type');return false;};
  if(valueType.kind==='bool')return typeof value==='boolean'||mismatch();
  if(valueType.kind==='text')return typeof value==='string'||mismatch();
  if(valueType.kind==='integer')return Number.isSafeInteger(value)&&!Object.is(value,-0)||mismatch();
  if(valueType.kind==='enum')return typeof value==='string'&&symbols.get(valueType.enumId)?.members?.includes(value)||mismatch();
  if(valueType.kind==='entityRef')return typeof value==='string'&&value.length>0&&symbols.get(valueType.entityId)?.kind==='entity'||mismatch();
  if(valueType.kind==='list'){
    if(!Array.isArray(value))return mismatch();
    if(value.length>LIMITS.list){fail('RESOURCE_LIMIT',path,'List exceeds 256 items');return false;}
    let valid=true;value.forEach((item,index)=>{if(!validValue(item,valueType.elementType,symbols,fail,`${path}/${index}`,spend))valid=false;});return valid;
  }
  if(valueType.kind==='record'){
    if(!value||typeof value!=='object'||Array.isArray(value))return mismatch();
    if(Object.keys(value).length>LIMITS.record){fail('RESOURCE_LIMIT',path,'Record exceeds 64 fields');return false;}
    const fields=valueType.fields;
    if(Object.keys(value).length!==fields.length||fields.some(field=>!Object.hasOwn(value,field.id)))return mismatch();
    let valid=true;
    for(const field of fields){const item=value[field.id],p=`${path}/${pointer(field.id)}`;
      if(item===null&&field.nullable)continue;
      if(!validValue(item,field.valueType,symbols,fail,p,spend))valid=false;
      if(field.nonEmpty&&typeof item==='string'&&item.length===0){fail('TYPE_MISMATCH',p,'Nonempty text required');valid=false;}
    }
    return valid;
  }
  return mismatch();
}

// Units are named dimensions. A single named rate M/Q may be multiplied by Q.
export function multipliedIntegerUnit(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return null;
  if (left === '1') return right;
  if (right === '1') return left;
  const cancel = (rate, quantity) => {
    const [numerator, denominator, ...rest] = rate.split('/');
    return rest.length === 0 && numerator && denominator === quantity ? numerator : null;
  };
  return cancel(left, right) ?? cancel(right, left);
}

// Division preserves numerator units when dividing by dimensionless 1, or yields
// dimensionless 1 when dividing identical units.
export function dividedIntegerUnit(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return null;
  if (right === '1') return left;
  if (left === right) return '1';
  return null;
}

function validateExpressionV2Uncached(expr,{symbols=[],bindings={},extensions=null}={}){
  if(!(symbols instanceof Map)&&!Array.isArray(symbols))return{diagnostics:[diagnostic('SCHEMA_INVALID','','/symbols','Symbols must be an array or Map')],type:null};
  const declarations=[...symbols.values()],diagnostics=[...inspectJSON(expr)];
  if(declarations.some(s=>!s||typeof s!=='object'||!safeId(s.id))||new Set(declarations.map(s=>s?.id)).size!==declarations.length)return{diagnostics:[diagnostic('SCHEMA_INVALID','','/symbols','Symbols must have unique safe identities')],type:null};
  if(symbols instanceof Map&&[...symbols].some(([key,s])=>key!==s.id))return{diagnostics:[diagnostic('SCHEMA_INVALID','','/symbols','Map keys must match symbol identities')],type:null};
  // Optional lexical bindings seed the outer scope for entries such as a query rowVariable.
  // They are valueType shapes; the default {} preserves the historical v2 contract exactly.
  if(!bindings||typeof bindings!=='object'||Array.isArray(bindings)||![Object.prototype,null].includes(Object.getPrototypeOf(bindings)))return{diagnostics:[diagnostic('SCHEMA_INVALID','','/bindings','Expression bindings must be a plain object')],type:null};
  for(const name of Object.keys(bindings))if(!safeId(name))return{diagnostics:[diagnostic('UNSAFE_IDENTIFIER','','/bindings/'+pointer(name),'Unsafe binding identifier')],type:null};
  if(diagnostics.length)return{diagnostics,type:null};
  const languageSchema=extensions?.schema??expressionSchemaV2;
  diagnostics.push(...resourceCheck(expr,extensions?.childKeys));if(diagnostics.length)return{diagnostics,type:null};
  const map=symbolMap(symbols);
  const fail=(code,path,message)=>diagnostics.push(diagnostic(code,'',path,message,code==='RESOURCE_LIMIT'?'resource':'invalid'));
  const seedScope=new Map();
  for(const [name,valueType] of Object.entries(bindings)){checkType(valueType,map,fail,`/bindings/${pointer(name)}`);seedScope.set(name,type(valueType,false));}
  // Check type resources before schema traversal, so deep/oversized types fail
  // with RESOURCE_LIMIT instead of recursing through an unbounded schema.
  const pending=[{expr,path:''}];
  while(pending.length){const {expr:e,path}=pending.pop();
    if(e?.valueType)checkType(e.valueType,map,fail,`${path}/valueType`);
    if(e?.elementType)checkType(e.elementType,map,fail,`${path}/elementType`);
    for(const [key,child]of children(e,extensions?.childKeys))pending.push({expr:child,path:`${path}/${key}`});
  }
  if(diagnostics.length)return{diagnostics,type:null};
  const shape=validateStructure(expr,languageSchema);if(shape.length)return{diagnostics:shape,type:null};
  const requireBoolean=(t,path)=>{if(t?.baseType?.kind!=='bool')fail('TYPE_MISMATCH',path,'Boolean expression required');};
  const requireList=(t,path)=>{if(t?.baseType?.kind!=='list'||t.nullable)fail('TYPE_MISMATCH',path,'Nonnullable list expression required');};
  const requireInteger=(t,path)=>{if(t?.baseType?.kind!=='integer'||t.nullable)fail('TYPE_MISMATCH',path,'Nonnullable integer expression required');};
  const requireText=(t,path)=>{if(t?.baseType?.kind!=='text'||t.nullable)fail('TYPE_MISMATCH',path,'Nonnullable text expression required');};
  // The root schema already walks every declared child. A dynamic record
  // field has no schema property of its own, so restart the check there.
  // Custom languages can use their own child conventions.
  const checkedFields=new Set();
  function visit(e,path,scope,dynamic=false){
    if(dynamic||extensions){
      const invalid=validateStructure(e,languageSchema,path);if(invalid.length){diagnostics.push(...invalid);return null;}
    }
    // Versioned extension nodes (for example textMatch) report their own static type.
    if(extensions&&typeof extensions.typeOf==='function'&&extensions.isNode?.(e)){const result=extensions.typeOf(e,path,{visit:(child,childPath)=>visit(child,childPath,scope),fail,type,requireBoolean,requireList,requireInteger,requireText});if(result?.baseType)checkType(result.baseType,map,fail,path);return result;}
    let result=null;
    if(e.op==='literal'){
      if(e.value!==null)validValue(e.value,e.valueType,map,fail,`${path}/value`);
      result=type(e.valueType,e.value===null);
    }else if(e.op==='field'){
      const symbol=map.get(e.id);
      if(symbol?.kind!=='field')fail('SYMBOL_UNKNOWN',path,'Expected a declared field');
      else{
        const before=diagnostics.length;
        if(!checkedFields.has(symbol)){
          const typeJSON=inspectJSON(symbol.valueType);if(typeJSON.length)diagnostics.push(...typeJSON);
          else{checkType(symbol.valueType,map,fail,`${path}/valueType`);if(diagnostics.length===before)diagnostics.push(...validateStructure(symbol.valueType,valueTypeSchemaV2,`${path}/valueType`));}
          if(!extensions&&diagnostics.length===before)checkedFields.add(symbol);
        }
        if(typeof symbol.nullable!=='boolean'||typeof symbol.nonEmpty!=='boolean')fail('SCHEMA_INVALID',path,'Field nullability and nonEmpty must be explicit booleans');
        if(symbol.nonEmpty&&symbol.valueType?.kind!=='text')fail('TYPE_MISMATCH',path,'nonEmpty applies only to text');
        result=diagnostics.length===before?type(symbol.valueType,symbol.nullable):null;
      }
    }else if(e.op==='variable'){
      if(!safeId(e.name))fail('UNSAFE_IDENTIFIER',path,'Unsafe variable identifier');
      result=scope.get(e.name)||null;if(!result)fail('SYMBOL_UNKNOWN',path,'Variable is outside its lexical scope');
    }else if(e.op==='actorId'){
      result=type({kind:'text'});
    }else if(e.op==='hasRole'){
      if(map.get(e.roleId)?.kind!=='role')fail('SYMBOL_UNKNOWN',path,'Expected a declared role');result=type(bool);
    }else if(e.op==='required'||e.op==='not'){
      const arg=visit(e.arg,`${path}/arg`,scope);if(e.op==='not')requireBoolean(arg,`${path}/arg`);result=type(bool);
    }else if(['nonBlank','textLength','isDate','calendarDay'].includes(e.op)){
      requireText(visit(e.arg,`${path}/arg`,scope),`${path}/arg`);result=type(['textLength','calendarDay'].includes(e.op)?integer:bool);
    }else if(e.op==='all'||e.op==='any'){
      e.args.forEach((arg,index)=>requireBoolean(visit(arg,`${path}/args/${index}`,scope),`${path}/args/${index}`));result=type(bool);
    }else if(e.op==='compare'){
      const left=visit(e.left,`${path}/left`,scope),right=visit(e.right,`${path}/right`,scope);
      if(!same(left,right))fail('TYPE_MISMATCH',path,'Comparison requires identical structural base types, domains and units');
      if(!['eq','ne'].includes(e.operator)){requireInteger(left,`${path}/left`);requireInteger(right,`${path}/right`);}result=type(bool);
    }else if(e.op==='in'){
      const arg=visit(e.arg,`${path}/arg`,scope);if(arg?.nullable)fail('TYPE_MISMATCH',`${path}/arg`,'Membership input must be nonnullable');
      e.options.forEach((option,index)=>{const t=visit(option,`${path}/options/${index}`,scope);if(t?.nullable||!same(arg,t))fail('TYPE_MISMATCH',`${path}/options/${index}`,'Membership literals must match the nonnullable input type');});result=type(bool);
    }else if(e.op==='text'){
      e.parts.forEach((part,index)=>{const t=visit(part,`${path}/parts/${index}`,scope);if(t?.nullable||!['text','integer'].includes(t?.baseType?.kind))fail('TYPE_MISMATCH',`${path}/parts/${index}`,'Text parts require nonnullable text or integer expressions');});result=type({kind:'text'});
    }else if(e.op==='arithmetic'){
      const left=visit(e.left,`${path}/left`,scope),right=visit(e.right,`${path}/right`,scope);requireInteger(left,`${path}/left`);requireInteger(right,`${path}/right`);
      if(e.operator==='multiply'){
        const unit=multipliedIntegerUnit(left?.baseType?.unit,right?.baseType?.unit);
        if(unit===null)fail('TYPE_MISMATCH',path,'Multiplication requires a dimensionless operand or a rate multiplied by its denominator unit');
        result=unit===null?null:type({kind:'integer',unit});
      }else if(e.operator==='divFloor'||e.operator==='divCeil'){
        const unit=dividedIntegerUnit(left?.baseType?.unit,right?.baseType?.unit);
        if(unit===null)fail('TYPE_MISMATCH',path,'Integer division requires a dimensionless divisor or matching units');
        result=unit===null?null:type({kind:'integer',unit});
      }else{if(!same(left,right))fail('TYPE_MISMATCH',path,'Arithmetic operands require identical units');result=left?type(left.baseType):null;}
    }else if(e.op==='if'){
      requireBoolean(visit(e.condition,`${path}/condition`,scope),`${path}/condition`);
      const yes=visit(e.then,`${path}/then`,scope),no=visit(e.else,`${path}/else`,scope);
      if(!same(yes,no))fail('TYPE_MISMATCH',path,'Conditional branches require the same structural base type');result=yes?type(yes.baseType,yes.nullable||no?.nullable):null;
    }else if(e.op==='list'){
      e.items.forEach((item,index)=>{const t=visit(item,`${path}/items/${index}`,scope);if(t?.nullable||!same(t,type(e.elementType)))fail('TYPE_MISMATCH',`${path}/items/${index}`,'List items must match the nonnullable element type');});result=type({kind:'list',elementType:e.elementType});
    }else if(e.op==='record'){
      if(e.valueType.kind!=='record')fail('TYPE_MISMATCH',`${path}/valueType`,'Record constructor requires a record type');
      else{
        const fields=e.valueType.fields;
        if(Object.keys(e.fields).length!==fields.length||fields.some(field=>!Object.hasOwn(e.fields,field.id)))fail('TYPE_MISMATCH',`${path}/fields`,'Record constructor requires exactly its declared fields');
        for(const [key,value]of Object.entries(e.fields)){
          if(!safeId(key))fail('UNSAFE_IDENTIFIER',`${path}/fields/${pointer(key)}`,'Unsafe record field identifier');
          const t=visit(value,`${path}/fields/${pointer(key)}`,scope,true),field=fields.find(field=>field.id===key);
          if(!field||!same(t,type(field.valueType))||t?.nullable&&!field.nullable)fail('TYPE_MISMATCH',`${path}/fields/${pointer(key)}`,'Record field expression violates its declared type or nullability');
        }
      }
      result=type(e.valueType);
    }else if(e.op==='get'){
      const record=visit(e.record,`${path}/record`,scope),field=record?.baseType?.kind==='record'?record.baseType.fields.find(field=>field.id===e.fieldId):null;
      if(record?.nullable||!field)fail('TYPE_MISMATCH',path,'Record get requires a declared field of a nonnullable record');result=field?type(field.valueType,field.nullable):null;
    }else if(['map','filter','every','some'].includes(e.op)){
      const collection=visit(e.collection,`${path}/collection`,scope);requireList(collection,`${path}/collection`);
      if(!safeId(e.as))fail('UNSAFE_IDENTIFIER',`${path}/as`,'Unsafe variable binding');if(scope.has(e.as))fail('SCOPE_SHADOWING',`${path}/as`,'Bindings cannot shadow an enclosing variable');
      const inner=new Map(scope);inner.set(e.as,type(collection?.baseType?.elementType));
      const key=e.op==='map'?'value':'predicate',body=visit(e[key],`${path}/${key}`,inner);
      if(e.op==='map'){if(body?.nullable)fail('TYPE_MISMATCH',`${path}/value`,'Map output must be nonnullable');result=body?type({kind:'list',elementType:body.baseType}):null;}
      else{requireBoolean(body,`${path}/predicate`);result=e.op==='filter'?collection:type(bool);}
    }else if(e.op==='concat'){
      const left=visit(e.left,`${path}/left`,scope),right=visit(e.right,`${path}/right`,scope);requireList(left,`${path}/left`);requireList(right,`${path}/right`);
      if(!same(left,right))fail('TYPE_MISMATCH',path,'Concatenation requires identical list types');result=left;
    }else if(['count','sum','only'].includes(e.op)){
      const collection=visit(e.collection,`${path}/collection`,scope);requireList(collection,`${path}/collection`);
      const elementType=collection?.baseType?.elementType;
      if(e.op==='sum'&&elementType?.kind!=='integer')fail('TYPE_MISMATCH',path,'Sum requires nonnullable integer list elements');result=type(e.op==='count'?integer:elementType);
    }
    if(result?.baseType)checkType(result.baseType,map,fail,path);return result;
  }
  const resultType=visit(expr,'',new Map(seedScope));return{diagnostics,type:resultType};
}

export function validateExpressionV2(expr,options={}){
  const {symbols=[],bindings={},extensions=null}=options;
  const extensionKey=extensions===null?null:replayValidationExtensionKey(extensions);
  if(extensions!==null&&extensionKey===null)return validateExpressionV2Uncached(expr,options);
  return memoizeReplayValidation('expression',[
    expr,symbols,bindings,expressionSchemaV2,valueTypeSchemaV2,extensions?.schema??null,
    extensions?.childKeys??null,extensionKey,LIMITS,JSON_LIMITS,ID_PATTERN,SEMANTIC_VERSION,
  ],()=>validateExpressionV2Uncached(expr,options),result=>Array.isArray(result?.diagnostics)&&result.diagnostics.length===0);
}

export function evaluateExpressionV2(expr,{symbols=[],values={},actor,bindings={},scope={},extensions=null,budget=null,actorId=null}={}){
  const checked=validateExpressionV2(expr,{symbols,bindings,extensions});if(checked.diagnostics.length)return blocked(checked.diagnostics);
  if(!values||typeof values!=='object'||Array.isArray(values)||!(values instanceof Map)&&![Object.prototype,null].includes(Object.getPrototypeOf(values)))return blocked([diagnostic('DATA_UNAVAILABLE','','/values','Trusted tagged value context is unavailable')]);
  if(!scope||typeof scope!=='object'||Array.isArray(scope)||![Object.prototype,null].includes(Object.getPrototypeOf(scope)))return blocked([diagnostic('SCHEMA_INVALID','','/scope','Expression scope must be a plain object')]);
  const map=symbolMap(symbols);let steps=0;
  const error=(code,path,message,id='')=>blocked([diagnostic(code,id,path,message,code==='RESOURCE_LIMIT'?'resource':'invalid')]);
  // An explicit shared ledger is the T04 integration seam. Without one the historical
  // per-call 20000-step v2 contract is unchanged.
  const spend=path=>{
    if(budget&&typeof budget.spendStep==='function'){const charged=budget.spendStep(path);return charged?blocked([charged]):null;}
    return ++steps<=LIMITS.steps?null:error('RESOURCE_LIMIT',path,'Expression evaluation exceeds 20000 shared steps');
  };
  const errors=results=>results.filter(isBlocked).flatMap(result=>result.diagnostics);
  const booleanValue=(result,path)=>result.value.kind==='known'&&typeof result.value.value==='boolean'?null:error('DATA_UNAVAILABLE',path,'Boolean expression did not yield a known boolean');
  const valueInput=(result,path)=>result.value.kind==='known'?null:error('DATA_UNAVAILABLE',path,'Expression requires a known nonnull value');
  const exact=(value,path)=>value>BigInt(Number.MAX_SAFE_INTEGER)||value<BigInt(Number.MIN_SAFE_INTEGER)?error('INTEGER_OVERFLOW',path,'Integer intermediate exceeds the safe range'):known(value===0n?0:Number(value));
  const finiteResult=(value,path)=>{const diagnostics=inspectJSON(value);return diagnostics.length?blocked(diagnostics.map(item=>({...item,path:`${path}${item.path}`}))):known(value);};
  function raw(value,valueType,path){
    const diagnostics=inspectJSON(value).map(item=>item.code==='SCHEMA_INVALID'?{...item,code:'TYPE_MISMATCH',path:`${path}${item.path}`}:item);if(diagnostics.length)return blocked(diagnostics);
    let exhausted=false;
    validValue(value,valueType,map,(code,p,message)=>diagnostics.push(diagnostic(code,'',p,message,code==='RESOURCE_LIMIT'?'resource':'invalid')),path,p=>{
      if(exhausted)return false;const result=spend(p);if(result){diagnostics.push(...result.diagnostics);exhausted=true;return false;}return true;
    });return diagnostics.length?blocked(diagnostics):known(value);
  }
  // Within one evaluation a table and the command's input are immutable. A
  // key lookup inside a row loop can repeat the same full scan for every row.
  // Reuse a successful lookup only if it has no free variable from that loop.
  // Charge each visit. Never share values across expressions or invocations.
  const lookups=new WeakMap(),validatedLists=new Map();
  function closedLookup(node,bound){
    if(node.op==='variable')return bound.has(node.name);
    return children(node).every(([name,child])=>closedLookup(child,node.as&&['value','predicate'].includes(name)?new Set([...bound,node.as]):bound));
  }
  function evaluate(e,path,scope){
    const exhausted=spend(path);if(exhausted)return exhausted;
    if(e.op==='only'&&!extensions&&scope.size){
      let entry=lookups.get(e);
      if(!entry){entry={closed:closedLookup(e,new Set())};lookups.set(e,entry);}
      if(entry.closed){
        if(entry.result)return entry.result;
        const result=compute(e,path,scope);
        if(!isBlocked(result))entry.result=result;
        return result;
      }
    }
    return compute(e,path,scope);
  }
  function compute(e,path,scope){
    if(extensions&&typeof extensions.evaluate==='function'&&extensions.isNode?.(e))return extensions.evaluate(e,path,{evaluate:(child,childPath)=>evaluate(child,childPath,scope),known,error,blocked,budget,actor,actorId});
    if(e.op==='actorId'){
      if(actorId===null||actorId===undefined)return error('ACTOR_ID_REQUIRED',path,'A trusted actor identity is required for actorId');
      if(typeof actorId!=='string'||actorId.length===0)return error('TYPE_MISMATCH',path,'Trusted actor identity must be a nonempty string');
      return known(actorId);
    }
    if(e.op==='literal')return e.value===null?tagged('null'):raw(e.value,e.valueType,path);
    if(e.op==='field'){
      const s=map.get(e.id),v=values instanceof Map?values.get(e.id):Object.hasOwn(values,e.id)?values[e.id]:{kind:'missing'};
      if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v))||!Object.hasOwn(v,'kind'))return error('TYPE_MISMATCH',path,'Field values must be explicit plain JSON tags',e.id);
      const allowed=v.kind==='known'?['kind','value']:v.kind==='unavailable'?['kind','reasonCode']:['kind'];
      if(Object.keys(v).some(key=>!allowed.includes(key)))return error('TYPE_MISMATCH',path,'Unknown data tag field',e.id);
      if(v.kind==='unavailable')return error('DATA_UNAVAILABLE',path,`Field unavailable: ${v.reasonCode||'unspecified'}`,e.id);
      if(v.kind==='missing')return tagged('missing');
      if(v.kind==='null')return s.nullable?tagged('null'):error('TYPE_MISMATCH',path,'Nonnullable field is null',e.id);
      if(v.kind!=='known')return error('TYPE_MISMATCH',path,'Unknown data tag',e.id);
      const reusable=!extensions&&s.valueType.kind==='list';
      if(reusable&&validatedLists.get(e.id)?.value.value===v.value&&Array.isArray(v.value))return validatedLists.get(e.id);
      const result=raw(v.value,s.valueType,path);if(isBlocked(result))return result;
      if(reusable)validatedLists.set(e.id,result);
      return s.nonEmpty&&v.value.length===0?error('TYPE_MISMATCH',path,'Nonempty text required',e.id):result;
    }
    if(e.op==='variable')return known(scope.get(e.name));
    if(e.op==='hasRole'){
      if(!actor||!Object.hasOwn(actor,'roles')||!(Array.isArray(actor.roles)||actor.roles instanceof Set))return error('DATA_UNAVAILABLE',path,'Trusted actor roles unavailable',e.roleId);
      const roles=[...actor.roles];if(roles.some(role=>typeof role!=='string'))return error('TYPE_MISMATCH',path,'Trusted actor role collection is invalid',e.roleId);return known(roles.includes(e.roleId));
    }
    if(e.op==='required'||e.op==='not'){
      const arg=evaluate(e.arg,`${path}/arg`,scope);if(isBlocked(arg))return arg;
      return e.op==='required'?known(arg.value.kind==='known'):booleanValue(arg,path)||known(!arg.value.value);
    }
    if(['nonBlank','textLength','isDate','calendarDay'].includes(e.op)){
      const arg=evaluate(e.arg,`${path}/arg`,scope);if(isBlocked(arg))return arg;
      const invalid=valueInput(arg,path);if(invalid)return invalid;
      const text=arg.value.value;
      const charge=budget?.spendTextUnits(text.length,path);
      if(charge)return blocked([charge]);
      if(e.op==='isDate')return known(calendarDay(text)!==null);
      if(e.op==='calendarDay'){
        const day=calendarDay(text);
        return day===null?error('TYPE_MISMATCH',path,'Expected a valid YYYY-MM-DD calendar date'):known(day);
      }
      // Charge raw UTF-16 units above, but measure trimmed Unicode code points for business rules.
      const trimmed=text.trim();
      return known(e.op==='textLength'?Array.from(trimmed).length:trimmed.length>0);
    }
    if(e.op==='all'||e.op==='any'){
      const args=e.args.map((arg,index)=>evaluate(arg,`${path}/args/${index}`,scope)),diagnostics=errors(args);if(diagnostics.length)return blocked(diagnostics);
      const invalid=args.map((arg,index)=>booleanValue(arg,`${path}/args/${index}`)).filter(Boolean);if(invalid.length)return blocked(errors(invalid));return known(e.op==='all'?args.every(arg=>arg.value.value):args.some(arg=>arg.value.value));
    }
    if(e.op==='if'){
      const condition=evaluate(e.condition,`${path}/condition`,scope);if(isBlocked(condition))return condition;const invalid=booleanValue(condition,path);if(invalid)return invalid;
      const key=condition.value.value?'then':'else';return evaluate(e[key],`${path}/${key}`,scope);
    }
    if(e.op==='compare'||e.op==='arithmetic'||e.op==='concat'){
      const args=[evaluate(e.left,`${path}/left`,scope),evaluate(e.right,`${path}/right`,scope)],diagnostics=errors(args);if(diagnostics.length)return blocked(diagnostics);
      if(e.op==='compare'){
        if(args.some(arg=>arg.value.kind==='missing'))return error('DATA_UNAVAILABLE',path,'Comparison input is missing');
        const [left,right]=args.map(arg=>arg.value.kind==='null'?null:arg.value.value);
        if(!['eq','ne'].includes(e.operator)&&(left===null||right===null))return error('TYPE_MISMATCH',path,'Ordered comparison cannot consume null');
        return known(({eq:()=>equal(left,right),ne:()=>!equal(left,right),lt:()=>left<right,lte:()=>left<=right,gt:()=>left>right,gte:()=>left>=right})[e.operator]());
      }
      for(const arg of args){const invalid=valueInput(arg,path);if(invalid)return invalid;}
      const [left,right]=args.map(arg=>arg.value.value);
      if(e.op==='concat')return left.length+right.length>LIMITS.list?error('RESOURCE_LIMIT',path,'Concatenation exceeds 256 items'):finiteResult([...left,...right],path);
      const value=integerOp(e.operator, BigInt(left), BigInt(right));
      return value===null ? error('DIVISION_BY_ZERO',path,'Division by zero is not allowed') : exact(value,path);
    }
    if(e.op==='in'){
      const args=[evaluate(e.arg,`${path}/arg`,scope),...e.options.map((option,index)=>evaluate(option,`${path}/options/${index}`,scope))],diagnostics=errors(args);if(diagnostics.length)return blocked(diagnostics);
      if(args.some(arg=>arg.value.kind!=='known'))return error('DATA_UNAVAILABLE',path,'Membership requires known nonnull inputs');return known(args.slice(1).some(arg=>equal(arg.value.value,args[0].value.value)));
    }
    if(e.op==='text'){
      let result='';
      for(let index=0;index<e.parts.length;index++){
        const value=evaluate(e.parts[index],`${path}/parts/${index}`,scope);if(isBlocked(value))return value;const invalid=valueInput(value,path);if(invalid)return invalid;
        result+=String(value.value.value);if(result.length>20000)return error('RESOURCE_LIMIT',path,'Text exceeds 20000 characters');
      }
      return known(result);
    }
    if(e.op==='list'){
      const items=e.items.map((item,index)=>evaluate(item,`${path}/items/${index}`,scope)),diagnostics=errors(items);if(diagnostics.length)return blocked(diagnostics);
      if(items.some(item=>item.value.kind!=='known'))return error('DATA_UNAVAILABLE',path,'List construction requires known nonnull values');return finiteResult(items.map(item=>item.value.value),path);
    }
    if(e.op==='record'){
      const result={};
      for(const [key,expr]of Object.entries(e.fields)){
        const value=evaluate(expr,`${path}/fields/${pointer(key)}`,scope);if(isBlocked(value))return value;
        if(value.value.kind==='missing')return error('DATA_UNAVAILABLE',path,'Record field is missing');result[key]=value.value.kind==='null'?null:value.value.value;
      }
      return raw(result,e.valueType,path);
    }
    if(e.op==='get'){
      const record=evaluate(e.record,`${path}/record`,scope);if(isBlocked(record))return record;const invalid=valueInput(record,path);if(invalid)return invalid;
      const value=record.value.value[e.fieldId];return value===null?tagged('null'):known(value);
    }
    if(['map','filter','every','some','count','sum','only'].includes(e.op)){
      const collection=evaluate(e.collection,`${path}/collection`,scope);if(isBlocked(collection))return collection;const invalid=valueInput(collection,path);if(invalid)return invalid;
      const items=collection.value.value;
      if(e.op==='count')return known(items.length);
      if(e.op==='only')return items.length===1?known(items[0]):error('CARDINALITY_MISMATCH',path,'only requires exactly one item');
      if(e.op==='sum'){
        let sum=0n;for(let index=0;index<items.length;index++){const budget=spend(`${path}/collection/${index}`);if(budget)return budget;sum+=BigInt(items[index]);const result=exact(sum,path);if(isBlocked(result))return result;}return exact(sum,path);
      }
      const result=[];let every=true,some=false;
      for(let index=0;index<items.length;index++){
        const inner=new Map(scope);inner.set(e.as,items[index]);const key=e.op==='map'?'value':'predicate',value=evaluate(e[key],`${path}/${key}`,inner);if(isBlocked(value))return value;
        if(e.op==='map'){const invalid=valueInput(value,path);if(invalid)return invalid;result.push(value.value.value);}
        else{const invalid=booleanValue(value,path);if(invalid)return invalid;if(value.value.value)result.push(items[index]);every=every&&value.value.value;some=some||value.value.value;}
      }
      return e.op==='every'?known(every):e.op==='some'?known(some):finiteResult(result,path);
    }
    return error('SCHEMA_INVALID',path,'Unregistered expression');
  }
  return evaluate(expr,'',new Map(Object.entries(scope)));
}

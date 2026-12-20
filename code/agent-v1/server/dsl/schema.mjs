// Closed, dependency-free JSON contracts. The exported schemas also back the JSON files.
export const SEMANTIC_VERSION='aisep-finite-strict/1';
export const LIMITS=Object.freeze({jsonBytes:1048576,objects:10000,expressionDepth:32,expressionNodes:4096,args:64});
// Aggregate native documents contain repeated closed types and multiple bounded
// expressions. Their fixed document budget does not enlarge expression/runtime
// budgets or the legacy IR/preservation contract.
export const NATIVE_DOCUMENT_LIMITS=Object.freeze({schema:'aisep-native-document-resources/1',jsonBytes:4194304,objects:65536});
export const ID_PATTERN='^[A-Za-z][A-Za-z0-9._:-]{0,127}$';
export const diagnostic=(code,objectId,path,message,category='invalid',sourceRefs=[],relatedIds=[])=>({code,severity:'error',category,objectId:objectId||'',path,sourceRefs,relatedIds,message});
const str={type:'string'}, id={type:'string',pattern:ID_PATTERN}, revision={type:'integer',minimum:0}, ann={type:'object'};
const en=(...values)=>({enum:values}), arr=(items,uniqueItems=false)=>({type:'array',items,...(uniqueItems?{uniqueItems:true}:{})});
const ids=arr(id,true), nullable=s=>({anyOf:[s,{type:'null'}]});
const obj=(properties,optional=[])=>({type:'object',properties,required:Object.keys(properties).filter(k=>!optional.includes(k)),additionalProperties:false});
const ref={anyOf:[id,obj({documentId:id,objectId:id},['objectId'])]};
const pin=obj({id,revision,contentHash:str});
export const valueTypeSchema={oneOf:[obj({kind:en('bool')}),obj({kind:en('text')}),obj({kind:en('integer'),unit:{type:'string',minLength:1}}),obj({kind:en('enum'),enumId:id}),obj({kind:en('entityRef'),entityId:id})]};
const exprRef={$ref:'#/$defs/expression'};
const literal=obj({op:en('literal'),valueType:valueTypeSchema,value:{type:['boolean','string','integer','null']}});
export const expressionSchema={oneOf:[literal,obj({op:en('field'),id}),obj({op:en('hasRole'),roleId:id}),obj({op:en('required','not'),arg:exprRef}),obj({op:en('compare'),operator:en('eq','ne','lt','lte','gt','gte'),left:exprRef,right:exprRef}),obj({op:en('in'),arg:exprRef,options:{...arr(literal),minItems:1,maxItems:64}}),obj({op:en('all','any'),args:{...arr(exprRef),minItems:1,maxItems:64}})]};
const source=obj({id,kind:en('user_stated','template_suggested','implementation_observed','model_inferred'),artifactRef:str,contentHash:str,span:obj({startByte:revision,endByte:revision}),originalContextRef:{},annotations:ann},['originalContextRef']);
const decision=obj({id,revision,statement:str,scopeId:id,targets:arr(obj({objectId:id,semanticHash:str})),sourceRefs:ids,authority:en('user_event','fixture_policy'),status:en('recorded','withdrawn'),annotations:ann});
const common={id,annotations:ann};
const symbol={oneOf:[obj({...common,kind:en('role','entity')}),obj({...common,kind:en('enum'),members:{...arr(str,true),minItems:1}}),obj({...common,kind:en('field'),entityId:id,valueType:valueTypeSchema,nullable:{type:'boolean'},nonEmpty:{type:'boolean'},origin:en('record','actor','input')}),obj({...common,kind:en('command'),inputFields:ids,readFields:ids,ruleIds:ids,requiredCapabilities:ids,repeatPolicy:en('reject-repeat','return-existing')},['repeatPolicy'])]};
const node=obj({id,revision,statement:str,sourceRefs:ids,childIds:ids,dependencyIds:ids,ruleIds:ids,scenarioIds:ids,qualityRequirementIds:ids,annotations:ann});
const rule=obj({id,revision,commandId:id,condition:exprRef,denyReasonCode:str,sourceRefs:ids,annotations:ann});
const quality=obj({id,statement:str,sourceRefs:ids,assertionRef:id,annotations:ann},['assertionRef']);
const uncompiled=obj({id,ownerId:id,rawText:str,sourceRefs:ids,reasonCode:str});
const defs={expression:expressionSchema};
const document=(schema,properties)=>({...obj({schema:en(schema),...properties}),$schema:'https://json-schema.org/draft/2020-12/schema',$defs:defs});
export const domainSchema=document('aisep-domain-ir/1',{semanticVersion:en(SEMANTIC_VERSION),id,revision,sources:arr(source),decisions:arr(decision),symbols:arr(symbol),nodes:arr(node),rules:arr(rule),qualityRequirements:arr(quality),uncompiled:arr(uncompiled),preservationRef:nullable(ref),annotations:ann});
const action={oneOf:[obj({commandId:id,input:{type:'object'}}),obj({uncompiledText:str})]};
const step=obj({id,dependsOn:ids,actorId:id,action,expectationIds:ids},['actorId']);
const scenario=obj({id,nodeIds:ids,ruleIds:ids,prerequisiteIds:ids,actorId:id,fixtureRef:ref,steps:arr(step),sourceRefs:ids},['actorId']);
const pointer={type:'string',pattern:'^(?:/(?:[^~/]|~[01])*)*$'};
const assertion=obj({id,actualPath:pointer,comparator:en('eq','deepEqual','unchanged'),expected:{},statePaths:arr(pointer,true)});
const observerPin=obj({id,version:str,implementationHash:str});
const spec=obj({id,scenarioId:id,stepId:id,actorId:id,layer:en('semantic','command','ui'),automation:en('automatic','manual','unsupported'),oracle:obj({sourceRefs:ids,decisionRefs:ids,expectedHash:str}),observerRef:nullable(observerPin),assertions:arr(assertion),coverageRefs:ids},['actorId']);
export const acceptanceSchema=document('aisep-acceptance-ir/1',{id,revision,domainRef:ref,scenarios:arr(scenario),specs:arr(spec),annotations:ann});
const iface=obj({id,nodeIds:ids,ruleIds:ids,commandId:id,inputFields:ids,outputTypeId:id,errorCodes:arr(str,true),effectCapabilityIds:ids,designSourceRefs:ids});
const observer=obj({id,version:str,implementationHash:str,outputSchemaRef:en('semantic-observation/1','command-observation/1','ui-observation/1')});
export const designBindingSchema=document('aisep-design-binding/1',{id,revision,domainRef:ref,interfaces:arr(iface),outputTypes:arr(obj({id,schemaRef:en('quotation-command-result/1','commerce-command-result/1')})),implementations:arr(obj({id,interfaceIds:ids,artifactRef:str,implementationHash:str})),observers:arr(observer),annotations:ann});
export const bundleSchema=document('aisep-compilation-bundle/1',{id,documents:arr(obj({id,revision,contentHash:str,kind:en('domain','acceptance','bindings','baseline','templateLock')})),scopeRef:{anyOf:[id,pin]},baselineRef:{anyOf:[id,pin]},templateLockRef:nullable({anyOf:[id,pin]})});
export const scopeSchema=obj({id,revision,mode:en('shadow','fixture','controlled'),rootNodeIds:ids,commandIds:ids,exclusions:arr(obj({objectId:id,reason:str,decisionRefs:ids})),claims:arr(obj({id,statement:str,acceptanceSpecIds:ids}))});
export const baselineSchema=document('aisep-adoption-baseline/1',{id,revision,mode:en('fixture','project'),scopeId:id,domainRef:ref,entries:arr(obj({objectId:id,semanticHash:str,state:en('proposed','adopted','fixture_only','deferred','rejected'),decisionRefs:ids})),decisionRefs:ids,annotations:ann});

const escape=s=>String(s).replaceAll('~','~0').replaceAll('/','~1');
function matchesType(v,type){return type==='null'?v===null:type==='array'?Array.isArray(v):type==='object'?v!==null&&typeof v==='object'&&!Array.isArray(v):type==='integer'?typeof v==='number'&&Number.isSafeInteger(v)&&!Object.is(v,-0):typeof v===type;}
export function inspectJSON(value){return inspectWithLimits(value,LIMITS);}
export function inspectNativeDocumentJSON(value){return inspectWithLimits(value,NATIVE_DOCUMENT_LIMITS);}
function inspectWithLimits(value,limits){
  const diagnostics=[];let count=0;const stack=[{v:value,p:'',depth:0}],seen=new Set();
  while(stack.length){const {v,p,depth,exit}=stack.pop();if(exit){seen.delete(v);continue;}
    if(depth>256){diagnostics.push(diagnostic('RESOURCE_LIMIT','',p,'JSON nesting exceeds platform limit','resource'));break;}
    if(v===null||typeof v==='string'||typeof v==='boolean')continue;
    if(typeof v==='number'){if(!Number.isSafeInteger(v)||Object.is(v,-0))diagnostics.push(diagnostic('SCHEMA_INVALID','',p,'Only safe integers excluding -0 are accepted'));continue;}
    if(typeof v!=='object'){diagnostics.push(diagnostic('SCHEMA_INVALID','',p,'Not a JSON value'));continue;}
    if(seen.has(v)){diagnostics.push(diagnostic('SCHEMA_INVALID','',p,'Cycles are not JSON'));continue;}seen.add(v);stack.push({v,exit:true});
    if(++count>limits.objects){diagnostics.push(diagnostic('RESOURCE_LIMIT','',p,`Object count exceeds ${limits.objects}`,'resource'));break;}
    if(!Array.isArray(v)&&![Object.prototype,null].includes(Object.getPrototypeOf(v))){diagnostics.push(diagnostic('SCHEMA_INVALID','',p,'Only plain JSON objects are accepted'));continue;}
    for(const [k,item]of Object.entries(v))stack.push({v:item,p:`${p}/${escape(k)}`,depth:depth+1});
    if(Array.isArray(v)&&Object.keys(v).length!==v.length)diagnostics.push(diagnostic('SCHEMA_INVALID','',p,'Sparse arrays are not JSON'));
  }
  if(!diagnostics.length&&Buffer.byteLength(JSON.stringify(value),'utf8')>limits.jsonBytes)diagnostics.push(diagnostic('RESOURCE_LIMIT','','',`JSON input exceeds ${limits.jsonBytes/1048576} MiB`,'resource'));
  return diagnostics;
}
export function validateStructure(value,schema,path='',objectId=value?.id||'',root=schema){
  if(schema?.$defs)root=schema;
  if(schema.$ref)return validateStructure(value,root.$defs?.[schema.$ref.split('/').at(-1)],path,objectId,root);
  if(!schema)return[diagnostic('SCHEMA_INVALID',objectId,path,'Unresolvable schema')];
  const variants=schema.oneOf||schema.anyOf;
  if(variants){const discriminator=value&&typeof value==='object'?['op','kind'].find(k=>Object.hasOwn(value,k)&&variants.every(s=>s.properties?.[k]?.enum)):null;const relevant=discriminator?variants.filter(s=>s.properties[discriminator].enum.includes(value[discriminator])):variants;const results=relevant.map(s=>validateStructure(value,s,path,objectId,root));const valid=results.filter(x=>!x.length);return valid.length&&(schema.anyOf||valid.length===1)?[]:[diagnostic('SCHEMA_INVALID',objectId,path,'Value does not match the closed contract')];}
  const fail=message=>diagnostic('SCHEMA_INVALID',objectId,path,message),out=[];
  if(schema.type&&!([].concat(schema.type).some(t=>matchesType(value,t))))return[fail(`Expected ${schema.type}`)];
  if(schema.enum&&!schema.enum.includes(value))out.push(fail('Unregistered value'));
  if(typeof value==='string'&&((schema.pattern&&!new RegExp(schema.pattern).test(value))||(schema.minLength!==undefined&&value.length<schema.minLength)))out.push(fail('Invalid string'));
  if(typeof value==='number'&&schema.minimum!==undefined&&value<schema.minimum)out.push(fail('Integer below minimum'));
  if(Array.isArray(value)){
    if((schema.minItems!==undefined&&value.length<schema.minItems)||(schema.maxItems!==undefined&&value.length>schema.maxItems))out.push(fail('Invalid collection size'));
    if(schema.uniqueItems&&new Set(value.map(x=>JSON.stringify(x))).size!==value.length)out.push(fail('Duplicate collection member'));
    if(schema.items)value.forEach((v,i)=>out.push(...validateStructure(v,schema.items,`${path}/${i}`,v?.id||objectId,root)));
  }
  if(value&&typeof value==='object'&&!Array.isArray(value)&&schema.properties){
    for(const k of schema.required||[])if(!Object.hasOwn(value,k))out.push(diagnostic('SCHEMA_INVALID',objectId,`${path}/${escape(k)}`,'Required field missing'));
    for(const [k,v]of Object.entries(value)){if(Object.hasOwn(schema.properties,k))out.push(...validateStructure(v,schema.properties[k],`${path}/${escape(k)}`,objectId,root));else if(schema.additionalProperties===false)out.push(diagnostic('SCHEMA_INVALID',objectId,`${path}/${escape(k)}`,'Unknown execution field; retain it in preservation'));}
  }
  return out;
}
export function collectIdentities(candidate){
  const result=[];for(const [kind,doc]of Object.entries(candidate||{})){if(!doc||kind==='bundle')continue;result.push({object:doc,path:`/${kind}`});
    for(const key of ['sources','decisions','symbols','nodes','rules','qualityRequirements','uncompiled','scenarios','specs','interfaces','outputTypes','implementations','observers'])for(const [i,object]of(doc[key]||[]).entries()){
      result.push({object,path:`/${kind}/${key}/${i}`});
      for(const nested of ['steps','assertions'])for(const [j,item]of(object[nested]||[]).entries())result.push({object:item,path:`/${kind}/${key}/${i}/${nested}/${j}`});
    }
  }return result;
}
export function validateDomain(domain){const json=inspectJSON(domain);if(json.length)return json;const shape=validateStructure(domain,domainSchema);return shape.length?shape:domainInvariants(domain);}
function domainInvariants(domain){const out=[];for(const [i,s]of(domain?.sources||[]).entries())if(s.span&&s.span.endByte<=s.span.startByte)out.push(diagnostic('SCHEMA_INVALID',s.id,`/sources/${i}/span`,'Source span must be nonempty'));
  for(const [i,s]of(domain?.symbols||[]).entries())if(s.kind==='field'&&s.nonEmpty&&s.valueType?.kind!=='text')out.push(diagnostic('TYPE_MISMATCH',s.id,`/symbols/${i}/nonEmpty`,'nonEmpty applies only to text'));
  const seen=new Set();for(const {object,path}of collectIdentities({domain})){if(seen.has(object.id))out.push(diagnostic('SCHEMA_INVALID',object.id,path,'Duplicate identity'));seen.add(object.id);}return out;
}
export function validateCandidate(candidate){
  const json=inspectJSON(candidate);if(json.length)return json;
  const out=validateStructure(candidate,obj({domain:domainSchema,acceptance:acceptanceSchema,bindings:designBindingSchema,bundle:bundleSchema}));
  if(out.length)return out;
  out.push(...domainInvariants(candidate.domain));const seen=new Map();for(const {object,path}of collectIdentities(candidate)){if(seen.has(object.id))out.push(diagnostic('SCHEMA_INVALID',object.id,path,'Identity must resolve uniquely across bundle documents', 'invalid',[],[seen.get(object.id)]));else seen.set(object.id,path);}
  for(const [kind,doc]of [['acceptance',candidate.acceptance],['bindings',candidate.bindings]])if((typeof doc.domainRef==='string'?doc.domainRef:doc.domainRef.documentId)!==candidate.domain.id)out.push(diagnostic('SCHEMA_INVALID',doc.id,`/${kind}/domainRef`,'Domain document identity mismatch'));
  return out;
}
export function identifyLegacyIR(raw){
  try{if(typeof raw==='string'||Buffer.isBuffer(raw))raw=JSON.parse(String(raw));}catch{return{kind:'unknown',matchedSignals:[],conflictingSignals:[]};}
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return{kind:'unknown',matchedSignals:[],conflictingSignals:[]};
  const engine=[],core=[],requirements=Array.isArray(raw.requirements)?raw.requirements:[];
  if(Object.hasOwn(raw,'sourceRounds'))engine.push('sourceRounds');
  if(requirements.some(x=>Array.isArray(x?.sourceRefs)&&typeof x.primaryRef==='string'))engine.push('requirements.sourceRefs/primaryRef');
  if(requirements.some(x=>Array.isArray(x?.rules)&&x.rules.some(r=>typeof r==='string')&&typeof x.acceptance==='string'))engine.push('string rules/acceptance');
  for(const k of ['project','roles','entities','states','transitions'])if(Object.hasOwn(raw,k))core.push(k);
  if(Array.isArray(raw.rules)&&raw.rules.some(r=>r&&typeof r==='object'&&!Array.isArray(r)))core.push('object rules');
  if(requirements.some(x=>Array.isArray(x?.acceptance)&&x.acceptance.some(a=>a&&typeof a==='object')))core.push('structured acceptance');
  const mixed=engine.length&&core.length;
  const kind=mixed?'ambiguous':engine.length>=3?'engine2':core.length>=7?'core':raw.schema==='aisep-requirement-ir/1'||engine.length||core.length?'ambiguous':'unknown';
  return{kind,matchedSignals:[...engine.map(x=>`engine2:${x}`),...core.map(x=>`core:${x}`)],conflictingSignals:mixed?[...engine.map(x=>`engine2:${x}`),...core.map(x=>`core:${x}`)]:[]};
}

// Bounded candidate-only model loop. It has no filesystem, shell, code or approval capabilities.
import {TOOL_DEFINITIONS_V2,buildComposedRequirementsPatchTool} from '../tools.mjs';
import {ProjectError} from '../dsl/project/revision-store.mjs';
import {modelSchema,requirementModelLanguageSchema} from './model.mjs';
import {expressionSchema,valueTypeSchema,ID_PATTERN} from '../dsl/schema.mjs';
import {readRequirementsModel,readRequirementsSnapshot,readRequirementsContext,performRequirementsAction,proposeRequirementsObligations} from './service.mjs';
import {simulateRequirementModel} from './simulator.mjs';
import {hashBytes} from '../dsl/hash.mjs';
import {createProposalRepair,proposalRepairTools,proposalRepairInstruction,proposalRepairSystem} from './proposal-repair.mjs';
import {requirementObjectHash,requirementObjectPathHashes} from './local-edit.mjs';
import {questionResolutionQuestionHash} from './question-dispositions.mjs';
import {buildCompilationAgendaForView,buildCompilationQuestions} from './compilation-agenda.mjs';
import {buildCompilationWorkPlan,buildCompilationRequestPlan,evaluateNoProgress,toolFailureFingerprint,NO_PROGRESS_SCHEMA,WORK_PLAN_SCHEMA,REQUEST_PLAN_SCHEMA} from './compilation-scheduler.mjs';
import {buildRequirementContext,verifyRequestDelivery} from './context-assembler.mjs';
import {createTransportBudget,summarizeTransportAttempts} from '../model.mjs';
import {proposalExamples,proposalStrategyText} from './proposal-examples.mjs';

const names=['read_requirements_model','patch_requirements_model'];
// ---------------------------------------------------------------------------
// N09 compiler policy versions.
//
//   * `legacy`  — the frozen pre-N09 cadence and byte layout, kept so old sessions and
//     their pinned call-count tests stay reproducible. It is NOT reachable by a new
//     request deciding to downgrade: the HTTP entry never asks for it.
//   * `control` — the new composed default: an explicit control contextPlan is injected
//     into every request and the delivery manifest is verified per request.
//   * `compact` — an explicitly selected variant of the same new policy.
//
// A missing option means `legacy` for direct callers (tests, historical replays); the
// result always reports which policy actually ran.
// ---------------------------------------------------------------------------
const COMPILER_POLICIES=Object.freeze(['legacy','control','compact']);
const ASSEMBLY_POLICIES=Object.freeze(['control','compact']);
function resolveCompilerPolicy({compilerPolicy,contextAssemblyMode}={}){
 if(compilerPolicy!==undefined&&!COMPILER_POLICIES.includes(compilerPolicy))fail('REQUIREMENTS_INPUT_INVALID',`compilerPolicy must be one of ${COMPILER_POLICIES.join('|')}`);
 if(contextAssemblyMode!==undefined&&contextAssemblyMode!==null&&!ASSEMBLY_POLICIES.includes(contextAssemblyMode))fail('REQUIREMENTS_INPUT_INVALID','contextAssemblyMode must be control, compact or null');
 if(compilerPolicy!==undefined&&contextAssemblyMode!==undefined&&contextAssemblyMode!==null&&compilerPolicy!==contextAssemblyMode)fail('REQUIREMENTS_INPUT_INVALID','compilerPolicy and contextAssemblyMode contradict each other; declare exactly one policy');
 const policy=compilerPolicy??(contextAssemblyMode??'legacy');
 return {policy,requestContextPlan:policy!=='legacy',assemblyMode:policy==='compact'?'compact':'control',legacy:policy==='legacy'};
}

const objectCollections=['goals','terms','roles','entities','actions','constraints','qualities','questions','acceptance','scenarios'];
// ---------------------------------------------------------------------------
// Composed-specification integration seam (T06b, N01).
//
// T06a made `state.specification` the single authority and exported
// `buildComposedRequirementsPatchTool()` / `requirementsActionContract()`. The GET
// view intentionally carries only stage/validation/summary.
//
// N01: the compiler no longer opens its own revision store. Every read in this file
// goes through `service.readRequirementsSnapshot`, which maps exactly ONE
// `store.read()` record to `{revision, view, specification, identity, pins}`. A
// per-round decision therefore cannot combine revision A's specification with
// revision B's view/pins. No write ever bypasses `performRequirementsAction`.
// ---------------------------------------------------------------------------
const COMPOSED_VIEWS=Object.freeze(['composition','queries','plans','scenarios','bindings','query','plan','scenario']);
const COMPOSED_DIRECTORY_VIEWS=Object.freeze({queries:'query',plans:'plan',scenarios:'scenario'});
const COMPOSED_OBJECT_VIEWS=Object.freeze({query:'query',plan:'plan',scenario:'scenario'});
const COMPOSED_PATCH_OPS=Object.freeze(['upsert-query','remove-query','upsert-plan','remove-plan','upsert-scenario-v2','remove-scenario-v2','set-bindings']);
const COMPOSED_READ_VIEWS=new Set(COMPOSED_VIEWS);
const COMPOSED_PATCH_OPSET=new Set(COMPOSED_PATCH_OPS);
function composedSpecList(specification,kind){
 if(kind==='query')return Array.isArray(specification?.queryModule?.queries)?specification.queryModule.queries:[];
 if(kind==='plan')return Array.isArray(specification?.semanticPlans)?specification.semanticPlans:[];
 return Array.isArray(specification?.scenarios)?specification.scenarios:[];
}
function composedDirectoryName(kind){return kind==='query'?'queries':kind==='plan'?'plans':'scenarios';}
function composedReadTool(tool){
 const clone=structuredClone(tool),parameters=clone.function.parameters;
 clone.function.description+=' 组合规格会话额外支持：view=composition 读取规格摘要与 query/plan/scenario 目录 hash；view=queries|plans|scenarios 分页读取组合目录；view=query|plan|scenario 以精确 id + offset/limit 精读单个组合对象；view=bindings 读取当前 presentation bindings 精确页。写入组合对象前必须在更早的请求中完整读取当前版本对象（新建先读目录）；同一响应新读取不授权修改。';
 parameters.properties.view.enum=[...new Set([...parameters.properties.view.enum,...COMPOSED_VIEWS])];
 return clone;
}
function composedPage(encoded,offset,limit){
 if(!Number.isSafeInteger(offset)||offset<0)fail('INPUT_INVALID','Use a bounded nonnegative offset');
 if(!Number.isSafeInteger(limit)||limit<1||limit>3000)fail('INPUT_INVALID','Use limit 1..3000 for composed pages');
 if(offset>encoded.length)fail('INPUT_INVALID','Offset exceeds composed content length');
 const end=Math.min(encoded.length,offset+limit);
 return {encoding:'json-fragment',offset,text:encoded.slice(offset,end),nextOffset:end<encoded.length?end:null,totalChars:encoded.length};
}
function composedDirectoryItems(kind,list,offset,limit){
 const capped=Math.min(limit,10),items=[];
 if(offset>list.length)fail('INPUT_INVALID','Offset exceeds composed directory length');
 for(const [index,value] of list.slice(offset,offset+capped).entries()){
  const base={index:offset+index,id:typeof value?.id==='string'?value.id:'',objectHash:requirementObjectHash(value)};
  const item=kind==='query'?{...base,name:String(value?.name??'').slice(0,120),inputFieldIds:(Array.isArray(value?.inputFields)?value.inputFields:[]).map(field=>typeof field==='string'?field:field?.id).filter(id=>typeof id==='string').slice(0,8)}
   :kind==='plan'?{...base,obligationIds:(Array.isArray(value?.obligationIds)?value.obligationIds:[]).map(String).slice(0,8),operationId:typeof value?.operationId==='string'?value.operationId:null,mappingCount:Array.isArray(value?.mappings)?value.mappings.length:0}
   :{...base,stepCount:Array.isArray(value?.steps)?value.steps.length:0,acceptanceIds:(Array.isArray(value?.acceptanceIds)?value.acceptanceIds:[]).map(String).slice(0,8)};
  if(items.length&&JSON.stringify({items:[...items,item]}).length>3000)break;
  items.push(item);
 }
 const end=offset+items.length;
 return {items,nextOffset:end<list.length?end:null};
}
/**
 * Bounded composed read views. This grants no write authority; write gating is
 * re-checked against actually delivered page ranges at patch time.
 *
 * N01: `snapshot` is the SAME single read that produced `modelView`, so the page's
 * `revision`, `stage`, `specHash` and object hashes all belong to one revision.
 */
function readComposedView({snapshot,args,modelView}){
 const specification=snapshot?.specification??null,revision=snapshot?.revision??modelView?.revision??null;
 if(!specification)fail('COMPOSITION_REQUIRED','Composed read views require an explicit migrate-specification candidate');
 if(modelView&&modelView.revision!==undefined&&modelView.revision!==revision)fail('REVISION_CONFLICT','The composed specification and the model view belong to different revisions; refresh instead of mixing snapshots');
 const view=args.view,offset=args.offset??0,limit=args.limit??2000;
 const queries=composedSpecList(specification,'query'),plans=composedSpecList(specification,'plan'),scenarios=composedSpecList(specification,'scenario');
 const bindings=Array.isArray(specification.presentationBindings)?specification.presentationBindings:[];
 const base={initialized:true,revision,sourceCurrent:modelView?.sourceCurrent!==false};
 if(view==='composition'){
  return {...base,view:'composition',schema:'aisep-rdl-composition-read/1',stage:modelView?.composition?.stage??'draft',specHash:modelView?.currentPins?.specHash??modelView?.composition?.validation?.specHash??null,queryModule:{id:specification.queryModule?.id??null},counts:{queries:queries.length,semanticPlans:plans.length,scenarios:scenarios.length,presentationBindings:bindings.length,qualityMeasurements:Array.isArray(specification.qualityMeasurements)?specification.qualityMeasurements.length:0},queries:queries.map(value=>({id:String(value?.id??''),objectHash:requirementObjectHash(value)})).slice(0,64),plans:plans.map(value=>({id:String(value?.id??''),objectHash:requirementObjectHash(value),obligationIds:(Array.isArray(value?.obligationIds)?value.obligationIds:[]).map(String).slice(0,8)})).slice(0,64),scenarios:scenarios.map(value=>({id:String(value?.id??''),objectHash:requirementObjectHash(value),stepCount:Array.isArray(value?.steps)?value.steps.length:0})).slice(0,64),bindingsHash:requirementObjectHash(bindings),note:'Composed specification directory. Read the exact query/plan/scenario/bindings pages before writing; this view grants no read or write authority by itself.'};
 }
 if(Object.hasOwn(COMPOSED_DIRECTORY_VIEWS,view)){
  const kind=COMPOSED_DIRECTORY_VIEWS[view],list=composedSpecList(specification,kind),page=composedDirectoryItems(kind,list,offset,limit);
  return {...base,view,encoding:'json-directory',collection:view,kind,offset,total:list.length,nextOffset:page.nextOffset,items:page.items};
 }
 if(view==='bindings'){
  const encoded=JSON.stringify(bindings);
  return {...base,view:'bindings',id:'bindings',objectHash:requirementObjectHash(bindings),...composedPage(encoded,offset,limit)};
 }
 const kind=COMPOSED_OBJECT_VIEWS[view];
 if(!kind)fail('INPUT_INVALID','Use composition, queries, plans, scenarios, bindings, query, plan or scenario');
 if(typeof args.id!=='string'||!args.id)fail('INPUT_INVALID','Composed object reads require an exact id');
 const value=composedSpecList(specification,kind).find(item=>item?.id===args.id);
 if(!value)fail('COMPOSED_OBJECT_UNKNOWN',`Unknown composed ${kind} ${args.id}`);
 return {...base,view,id:args.id,objectHash:requirementObjectHash(value),...composedPage(JSON.stringify(value),offset,limit)};
}
/** Reject a composed write unless the exact current version was delivered earlier. */
function assertComposedReadAuthority({specification,patches,readDelivered,directoryDelivered}){
 const bindings=Array.isArray(specification.presentationBindings)?specification.presentationBindings:[];
 for(const patch of patches){
  if(!patch||!COMPOSED_PATCH_OPSET.has(patch.op))continue;
  if(patch.op==='set-bindings'){
   const hash=requirementObjectHash(bindings),length=JSON.stringify(bindings).length;
   if(patch.expectedBindingsHash===null&&!bindings.length)continue;
   if(!readDelivered('bindings','bindings',hash,length))fail('COMPOSED_READ_REQUIRED',`Read the exact current presentation bindings page (view=bindings) in a preceding model request before set-bindings; current bindingsHash=${hash}`);
   continue;
  }
  const kind=patch.op.includes('query')?'query':patch.op.includes('plan')?'plan':'scenario';
  const id=patch.op.startsWith('upsert')?patch[kind]?.id:patch.id;
  const directory=composedDirectoryName(kind);
  if(patch.expectedObjectHash===null){
   if(!directoryDelivered(directory))fail('COMPOSED_READ_REQUIRED',`Read the ${directory} directory (view=${directory}) in a preceding model request before creating ${String(id)}; stable IDs and existing objects must be read, not guessed`);
   continue;
  }
  if(typeof id!=='string')continue;
  const current=composedSpecList(specification,kind).find(item=>item?.id===id);
  if(!current)continue; // The service reports COMPOSED_TARGET_UNKNOWN with the precise path.
  const hash=requirementObjectHash(current);
  if(!readDelivered(kind,id,hash,JSON.stringify(current).length))fail('COMPOSED_READ_REQUIRED',`Read the exact current ${kind} page (view=${kind}, id=${id}) in a preceding model request before writing it; current objectHash=${hash}`);
 }
}
const composedSystemInstruction='组合规格已迁移（aisep-rdl-specification/1）。写组合对象用 patch_requirements_model 的组合操作 upsert-query/remove-query/upsert-plan/remove-plan/upsert-scenario-v2/remove-scenario-v2/set-bindings：每个操作必须带目标对象（或 bindings）的精确 hash 作 CAS；新建带 expectedObjectHash:null 且必须先读目录；mode=draft 保存可审候选（publishable=false），mode=validated 重算全部门；action=validate-candidate 可请求校验但没有批准权。读：view=composition 看目录/hash，view=queries|plans|scenarios 分页读目录，view=query|plan|scenario 精读对象。query 不能只当作功能名称：必须给独立 query 场景观察；每个问题必须绑定 obligationIds/objectIds/可观察例与优先级；已有回答、待审来源解释、编译器/工具故障都不是用户政策问题。';

function normalizeObjectRead(args,model){
 if(!args||typeof args!=='object'||Array.isArray(args))return args;
 if(Object.hasOwn(args,'view')){
  if(typeof args.view!=='string')fail('INPUT_INVALID','An explicit read view must be a string');
  return args;
 }
 if(!Object.hasOwn(args,'collection')||!Object.hasOwn(args,'id'))return args;
 if(!objectCollections.includes(args.collection)||typeof args.id!=='string'||!args.id||!model[args.collection].some(item=>item.id===args.id))fail('INPUT_INVALID','A view-free object read requires an exact top-level collection and matching id; specify view explicitly for other reads');
 return {...args,view:'object'};
}
function readWorkset(view,args){
 if(Object.keys(args).some(key=>!['view','objects'].includes(key))||!Array.isArray(args.objects)||args.objects.length<1||args.objects.length>4)fail('INPUT_INVALID','A workset selects 1..4 exact top-level objects without paging fields');
 const ids=new Set();let totalChars=0;
 // Build the complete bounded result before its caller queues any read range.
 const objects=args.objects.map(selection=>{
  if(!selection||typeof selection!=='object'||Array.isArray(selection)||Object.keys(selection).some(key=>!['collection','id','paths'].includes(key))||!objectCollections.includes(selection.collection)||typeof selection.id!=='string'||ids.has(selection.id))fail('INPUT_INVALID','Each workset item needs a distinct semantic collection/id and optional paths');
  const value=view.model[selection.collection].find(object=>object.id===selection.id);
  if(!value)fail('INPUT_INVALID','A workset id must belong to its exact top-level collection');
  ids.add(selection.id);const chars=JSON.stringify(value).length;totalChars+=chars;
  if(totalChars>16000)fail('WORKSET_READ_LIMIT','The complete workset exceeds 16000 raw JSON characters; select fewer objects or use exact object pages');
  return {collection:selection.collection,id:selection.id,objectHash:requirementObjectHash(value),totalChars:chars,value,...(Object.hasOwn(selection,'paths')?{pathHashes:requirementObjectPathHashes(value,selection.paths)}:{})};
 });
 return {initialized:true,revision:view.revision,sourceCurrent:view.sourceCurrent,encoding:'native-json-workset',totalChars,objects};
}
// Shared definitions retain the exact closed contract without repeatedly
// expanding the same recursive expression, typed field and value type syntax.
const fieldSchema=modelSchema.properties.entities.items.properties.fields.items;
const textSchema=modelSchema.properties.title,idSchema=modelSchema.properties.id,idListSchema=modelSchema.properties.goals.items.properties.sourceRefs;
function compactSchema(value){
 if(Array.isArray(value))return value.map(compactSchema);
 if(value&&typeof value==='object'){
  if(value===fieldSchema)return {$ref:'#/$defs/field'};
  if(value===valueTypeSchema)return {$ref:'#/$defs/valueType'};
  if(value===textSchema)return {$ref:'#/$defs/text'};
  if(value===idListSchema)return {$ref:'#/$defs/idList'};
  if(value.type==='string'&&value.pattern===ID_PATTERN&&Object.keys(value).length===2)return {$ref:'#/$defs/id'};
  if(value.$defs?.expression)return {$ref:'#/$defs/expression'};
  return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,compactSchema(item)]));
 }
 return value;
}
const languageSchema={...compactSchema(modelSchema),$defs:{expression:compactSchema(expressionSchema),field:compactSchema({...fieldSchema}),valueType:compactSchema({...valueTypeSchema}),text:textSchema,id:idSchema,idList:compactSchema({...idListSchema})}};
// Lossless factoring of the static grammar; user sources and object pages are untouched.
function packLanguageReferences(schema) {
  const copy = value => structuredClone(value);
  const encoded = value => JSON.stringify(value);
  const node = value => value && typeof value === 'object' && !Array.isArray(value)
    && !Object.hasOwn(value, '$defs') && (typeof value.type === 'string'
      || ['oneOf', 'anyOf', 'enum'].some(key => Array.isArray(value[key]))
      || typeof value.$ref === 'string');
  const maps = new Set(['properties', '$defs', 'definitions', 'patternProperties']);
  const lists = new Set(['oneOf', 'anyOf', 'allOf', 'prefixItems']);
  const children = new Set(['items', 'contains', 'additionalProperties', 'not', 'if', 'then', 'else', 'propertyNames']);
  function walk(value, replace, root = false, documentRoot = false) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return copy(value);
    if (!documentRoot && Object.hasOwn(value, '$defs')) return copy(value);
    const replacement = !root && node(value) ? replace(value) : value;
    if (replacement !== value) return replacement;
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key,
      maps.has(key) ? Object.fromEntries(Object.entries(child).map(([name, item]) => [name, walk(item, replace, key === '$defs' || key === 'definitions')]))
        : lists.has(key) && Array.isArray(child) ? child.map(item => walk(item, replace))
          : children.has(key) && child && typeof child === 'object' ? walk(child, replace)
            : copy(child),
    ]));
  }
  let packed = copy(schema), next = 1;
  for (let iteration = 0; iteration < 64; iteration++) {
    const candidates = new Map();
    walk(packed, value => {
      const key = encoded(value), previous = candidates.get(key);
      candidates.set(key, {value, count: (previous?.count ?? 0) + 1});
      return value;
    }, true, true);
    while (Object.hasOwn(packed.$defs ?? {}, `shared${next}`)) next++;
    const name = `shared${next}`, ref = {$ref: `#/$defs/${name}`};
    let best;
    for (const [key, candidate] of candidates) {
      if (candidate.count < 2) continue;
      const proposed = walk(packed, value => encoded(value) === key ? copy(ref) : value, true, true);
      proposed.$defs = {...proposed.$defs, [name]: copy(candidate.value)};
      const saved = encoded(packed).length - encoded(proposed).length;
      if (saved > 0 && (!best || saved > best.saved || saved === best.saved && key < best.key)) best = {key, saved, proposed};
    }
    if (!best) break;
    packed = best.proposed;
    next++;
  }
  return packed;
}

const packedLanguageSchemaV2=packLanguageReferences(requirementModelLanguageSchema("aisep-requirements-model/2"));
// Bounded empty-candidate first stage: only the intent-skeleton collections are
// offered next to the preserved sources. The server enforces the same subset and
// the shared call/tool/context budget; reaching a valid publish switches this
// session to the ordinary compiler without resetting any budget.
const intentSkeletonCollections=Object.freeze(['goals','roles','acceptance','questions']);
const intentSkeletonMaxUpserts=4;
const intentSkeletonSchema=Object.freeze({
 ...packedLanguageSchemaV2,
 properties:Object.fromEntries(['schema','id','title','sources',...intentSkeletonCollections].map(key=>[key,packedLanguageSchemaV2.properties[key]])),
 required:(packedLanguageSchemaV2.required||[]).filter(key=>['schema','id','title','sources',...intentSkeletonCollections].includes(key)),
});
function questionImpacts(model){
 return model.questions.filter(question=>!question.answer).map(question=>{
  const refs=new Set(question.sourceRefs??[]),affected=[];
  for(const [collection,items] of Object.entries(model).filter(([name,value])=>name!=='sources'&&Array.isArray(value)))for(const item of items)if((item.sourceRefs??[]).some(ref=>refs.has(ref)))affected.push(item.id);
  return {questionId:question.id,text:question.text,affectedObjectIds:[...new Set(affected)].slice(0,16),impactNote:'未回答时，受影响的动作/约束/验收不能认定为可执行或可批准；问题不会删除，也不会自动填入假设答案。'};
 });
}
function requirementSymbolIndex(model){
 const entries=[];
 for(const [collection,items] of Object.entries(model).filter(([name,value])=>name!=='sources'&&Array.isArray(value))){
  for(const item of items){
   entries.push({id:item.id,collection,kind:'top-level',ownerId:null});
   for(const key of ['fields','inputFields'])for(const child of Array.isArray(item[key])?item[key]:[])entries.push({id:child.id,collection,kind:key,ownerId:item.id});
   if(entries.length>=128)return {entries:entries.slice(0,128),truncated:true,note:'已声明顶层与嵌套ID的机械索引，用于避免全局重复；不授予对象精读权，不自动改写ID。'};
  }
 }
 return {entries,truncated:false,note:'已声明顶层与嵌套ID的机械索引，用于避免全局重复；不授予对象精读权，不自动改写ID。'};
}
const intentSkeletonSystem=`你是 AISEP 的需求工程师。当前候选没有任何语义对象，本轮先进入有界的“意图骨架”首阶段。只允许用 patch_requirements_model 提交 upsert，且只允许 goals、roles、acceptance、questions 四个集合；每批 1–4 项，整个首阶段累计最多 4 项 upsert（这是上限，不是必须填满的配额；没有真实新信息就不要为了凑集合制造对象或问题）。禁止 remove、禁止 entities/actions/terms/constraints/qualities/scenarios、禁止编辑已保存回答或批准。只在来源明确支持时落目标、参与者或验收；不要为了填满集合制造对象。只有确实会改变当前来源已明确条款或可观察行为、且不回答就无法保留这些明确内容时，才提出 blocking 问题，问题必须写 answer:null，等待人类回答，不得替用户猜。问题不能仅因实现方式、外部调度、界面细节或编译器能力未定而阻断全部建模；若外部调度本身是当前目标要求且来源缺失，仍应保留并澄清。所有对象必须引用真实 sourceRefs。ID 由字母开头，后续只允许字母数字及._:-，总长最多128；按.、:、-分段后的任何片段都不能是 __proto__、prototype、constructor；不要自动改写模型ID，按规则重写后重新提交。服务端会拒绝超出范围的集合、操作或数量；拒绝不消耗阶段也没有权限提升。发布一笔合法批次后，本会话立即进入普通编译，沿用同一预算（模型调用、工具调用、上下文字符、90 秒总时限均不重置）。顶层模型 schema（只含本阶段允许的集合）如下：
${JSON.stringify(intentSkeletonSchema)}`;
// One-request-only patch contract for the intent skeleton. The shared tool
// definition, v1 and the ordinary stage remain untouched.
function firstStagePatchTool(tool){
 const language=requirementModelLanguageSchema('aisep-requirements-model/2');
 const clone=structuredClone(tool),parameters=clone.function.parameters;
 clone.function.description='意图骨架首阶段：只提交 action=patch，每批1–4项，只允许 goals/roles/acceptance/questions 的 upsert；value 使用对应集合的闭合对象shape。不能remove/edit/set-presentation，不能制造来源、用户答案或批准。';
 parameters.properties.action.enum=['patch'];
 parameters.properties.patches.maxItems=intentSkeletonMaxUpserts;
 parameters.properties.patches.items.oneOf=[{
  type:'object',
  properties:{
   op:{enum:['upsert']},
   collection:{enum:[...intentSkeletonCollections]},
   value:{oneOf:intentSkeletonCollections.map(collection=>structuredClone(language.properties[collection].items))},
  },
  required:['op','collection','value'],
  additionalProperties:false,
 }];
 return clone;
}
const patchExamples=[
 {op:'upsert',collection:'goals',value:{id:'goal.example',text:'明确且有来源的目标',sourceRefs:['source.initial']}},
 {op:'remove',collection:'goals',id:'goal.example'},
 {op:'set-presentation',value:{heading:'需求审查'}},
];
const system=`你是 AISEP 的需求工程师。只进行通用软件需求理解、澄清与规格候选编译。使用项目自己的词汇，不默认销售、Web页面或某种实现技术。先逐段读取全部真实来源；原话、否定条件、例外、用户回答与反馈必须保留。你不能创造用户答案或批准，不能调用代码工具。缺失或冲突的业务政策提出简短blocking问题，等待用户作答；不要替用户猜。每个语义对象必须引用真实sourceRefs。回答的问题保持原样，依据新增答案明确修改相关规则和场景。质量要求保留测量目标与验证计划，不宣称已经实测。不可执行算法、集合、跨实体事务或外部集成的含义必须保留成说明/问题，不能伪装已模拟。模板要求检查目标、参与者、功能、质量及验收；缺少信息就提问。scenarios中的独立固定期望应来自来源中的例子或可审查的显式测试建议，不是实现运行后自动抄写的结果；最终必须人工审查。优先小批量patch，遇类型/引用诊断先修复，避免重复完整上下文。结束用简短中文说明改动和待用户确认事项。只有下面两个工具可用，任何其他工具都被拒绝。
先保存已明确条款与最关键的blocking问题，每批1–4项；不要把整套规格塞进一个巨型patch。系统能力不足不是用户政策缺失：算术、集合、跨实体事务保留为condition:null的说明性约束和后续验证义务；不要创建effects:[]的动作来冒充“数量+1/扣库存/追加记录”已可执行。问题必须具体询问会改变规则的含义，不要求用户批准编译器的能力限制。
续编先读collection目录定位稳定ID，再以object分页完整读取将要修改/移除的现有顶层对象；摘要和目录不是完整对象，同一响应刚请求的读取还不可用于修改。保留原ID，不另造同义对象绕过精读。依赖已有角色、实体、字段时同样先取精确对象。新对象按依赖顺序声明，关联对象可放同一小批次。
初始上下文已给sourceDirectory与objectDirectory完整定位目录，无需再遍历所有collection。先按sourceDirectory并行读取所有source的原话页；answeredQuestions给出问题和答案来源的对应关系，答案原话仍须读取。只精读本轮需要修改/依赖的对象，不要读取全部问题、全部集合或其他无关对象耗尽预算。新增blocking问题成功保存后，系统会结束本轮并等待人类回答；每轮优先1–3个最关键问题。写入工具只回传版本、变更ID、数量和诊断，完整对象与摘要仍可按需读取。
constraints.condition是对所有合法初态和动作前后均成立的纯状态不变量；“完成后变已完成”写effect，“已完成不可再次完成”写guard，授权写allowedRoles/guard，不能写成全局状态必须已完成或全局hasRole。范围排除（无时间/无外部接口）及只改指定字段可写acceptance并核对effects，不要制造无必要的null不变量。显式状态链不得擅加捷径；“能点击的原型”优先作功能验收，不擅造性能阈值问题。candidateCheck是有界候选自检，failed/blocked需定位诊断与动作，不改固定期望来迁就结果；expectations_matched仅指所选候选期望匹配，不是人工验收或语义正确。
所有工具参数必须是严格JSON。写入外壳为{"action":"patch","expectedRevision":当前修订,"patches":[操作]}。三种操作仅接受下列精确字段；upsert的id只在value内部，不得额外放在操作外层。例子为独立形状示范，不要整组照抄执行：${JSON.stringify(patchExamples)}。
每个ID由字母开头，后续只允许字母数字及._:-，总长最多128；按.、:、-分段后的任何片段都不能是__proto__、prototype、constructor，避免goal.cart-prototype这样的ID。
表达式仅有literal{valueType,value}、field{id}、hasRole{roleId}、required/not{arg}、all/any{args}、compare{operator,left,right}、in{arg,options}；每项都带op，compare.operator为eq/ne/lt/lte/gt/gte；in.options为同类型非空字面量数组。valueType为bool/text、integer{unit}、enum{enumId}或entityRef{entityId}，均带kind。数值只能是安全整数；状态/input/expect.state存原始标量，不存表达式或集合；effect只有fieldId与value表达式。问答必须写answer:null等待人类；验收可先用scenarioIds:[]保留人工检查要求。terms.members只在确实枚举可选值时填写，不要把对象的字段名误作枚举值。
以下是完整闭合语法，$ref引用同文档$defs。需要单个集合精确语法时用read_requirements_model {"view":"language","collection":"questions","limit":3000}，替换collection为所需集合，按nextOffset继续；无需反复读取完整语言手册。来源/object页用offset/limit取完全部原文。顶层模型schema如下：
${JSON.stringify(languageSchema)}`;
function compilationSystem(schema){
 if(schema!=='aisep-requirements-model/2')return system;
 const common='首条user中的exactQuestions若存在，已完整逐字交付当前未回答问题，包含原问题、sourceRefs和answer:null；可直接据此提出来源解释，无需重复读取该问题。只有目录或摘要不算完整问题。\n'+system.slice(0,system.indexOf('表达式仅有literal'))
  .replace('三种操作仅接受下列精确字段；','原有三种操作仅接受下列精确字段；')
  .replace('先逐段读取全部真实来源；','先逐段精读全部真实来源；若首条user消息含exactSources，它已逐字交付全部来源，不要再调用来源工具重复读取；否则按sourceDirectory分页精读；')
  .replace('先按sourceDirectory并行读取所有source的原话页；','sourceDirectory.delivery=inline_exact_sources表示原文已在exactSources交付，无须重复工具读取；其余按sourceDirectory并行读取source原话页；')
  .replace('不可执行算法、集合、跨实体事务或外部集成的含义必须保留成说明/问题，不能伪装已模拟。','当前v2支持有界整数算术、记录集合与跨实体原子效果。其他不支持的算法、真实时钟、外部集成保留说明和验证义务，不能伪装已模拟。')
  .replace('系统能力不足不是用户政策缺失：算术、集合、跨实体事务保留为condition:null的说明性约束和后续验证义务；','系统能力不足不是用户政策缺失：本版本支持算术、集合和跨实体原子效果，按下述闭合语法编写；确实不支持的能力保留说明性约束和后续验证义务；')
  +'\n续编先选择一个尚未落实的明确条款。字段声明/类型与动作效果需联动时，优先按objectDirectory用view:workset成组精读相关实体和动作（1至4个完整对象，原JSON总计最多16000字符），再原子提交；不要先分页单个大动作后才寻找数据定义。workset返回完整native value及hash，下一请求实际送达后才可编辑；超限则选更小工作集或精确分页。\n'
 +'首条user与每次成功发布回执中的compilationAgenda是确定性缺口清单（未覆盖动作/待提供信息问题/待人工审查解释），并给出总数与截断；它只提示缺口，不授予读取、修改、验收、批准或正式run权限。请优先补齐missingActions对应的显式场景（场景期望必须来自真实来源、真实回答或明确标注的可审查测试建议，禁止运行实现后把actual当作expect），再依据candidateCheck自检；不得因两个自写场景匹配就宣称动作覆盖已完成。'
 +'\n'+proposalStrategyText+'\n跨领域最小形状示例（仅示语法形状，不导入业务来源，不要照抄业务含义）：'+JSON.stringify(proposalExamples);
 return common+`v2还支持局部edit与propose-resolution。大对象优先用edit，避免整段重写：{"op":"edit","collection":"goals","id":"goal.example","baseObjectHash":"完整object页返回的objectHash","edits":[{"path":"/text","expectedValue":"精读到的原值","value":"新值"}]}。必须在此前已实际发送的请求中完整读完当前版本顶层对象，包含刚新建或本轮刚修改的对象；旧版本页不能授权新版本。object读取用limit:3000按nextOffset取完。路径为对象内JSON Pointer；替换既有值用expectedValue；新增缺失的对象叶键用expectedMissing:true，例如{"path":"/notices","expectedMissing":true,"value":[]}，两种前置条件不能同现，父对象必须已存在，不能新增数组元素。不能改id或重叠路径，每次最多8处、16000字符。数组可作为一个完整替换值。可在深层对象添加字段并同步替换其record类型fields；跨对象的类型与效果变更同一小批提交。依旧执行全部类型、来源、问答和事务校验。
大旧值不要复制重写。object读取可带paths:["/guard","/fields"]，服务返回pathHashes:[{path,valueHash}]；对应edit用{path,expectedValueHash:"该path返回的valueHash",value:新值}。它与expectedValue、expectedMissing三选一，仍必须完整读完当前对象，hash本身不授予精读权限。需要hash时将paths附在当前缺页读取；已完整交付对象单独查hash可用limit:1，不重复整页。先读取需要修改的准确路径，优先在最小子树修改，避免复制旧表达式括号。
若旧未回答问题其实已被精读来源明确消解，保留原问题和answer:null，精读该问题后提出{"op":"propose-resolution","questionId":"q.example","questionHash":"问题对象规范hash","sourceEvidence":[{"sourceId":"来源ID","text":"来源内唯一逐字原话"}],"rationale":"如何由这些原话回答原问题"}。questionHash由questionDirectory给出；唯一引文由服务精确定位UTF16范围，出现多次则显式附start/end选择确切范围。不改写或省略引文内的字词。解释可先单独提交，不与尚未完成的类型变更捆绑。它只新增待人工审查的解释记录，不是用户答案或批准；可继续修改有明确来源的DSL规则，不要再追问同一政策。其余确实缺失信息仍提出blocking问题。最终用户整体审查时显式接受这些解释。
新增明确反馈覆盖与其冲突的旧规则，保留旧来源以供追溯，并核对受影响的guard/effects/constraints/acceptance/scenarios；已经明确的政策不再重复提问。未回答的问题只阻塞其影响条款，其余明确规则先更新；仍保留问题和未完成范围，不宣称已验收。
当前模型为aisep-requirements-model/2。世界state/initialState/expect.state含所有实体声明字段，以全局唯一field ID为键；值为原始JSON标量、列表或记录。effect仍只有fieldId/value，可写任意声明的实体字段，不能写输入；全部读取pre-state并在全部世界不变量通过后原子提交。scenarios可连续执行不同所属实体动作。
动作可选notices:[{status:"allowed"或"denied",condition:bool表达式或null,message:text表达式}]，最多8条，按顺序输出notices:string[]。条件和消息读取本步pre-state/input/actor；拒绝时不改state但仍可给出明确业务提示。blocked不输出消息，notice求值出错整体blocked且保留原state。scenarios.steps.expect可选notices:["精确预期文案"]。提示也是有来源的需求可观察结果，不能只把GUARD_DENIED错误码当业务提示；展示措辞不应用作授权或状态规则。
原话已给出业务提示词时，保留其最短原样标签，不附加未经要求的解释性文案。
新表达式arithmetic{operator:add/subtract/multiply,left,right}；if{condition,then,else}；list{elementType,items}；record{valueType,fields}；get{record,fieldId}；variable{name}；map{collection,as,value}；filter/every/some{collection,as,predicate}；concat{left,right}；count/sum/only{collection}；text{parts}将非空类型text/integer规范十进制串接，最多64段和20000字符。均带op，变量仅绑定体内可见。valueType增加list{elementType}与record{fields:[{id,valueType,nullable,nonEmpty}]}。record类型的fields每项只含id/valueType/nullable/nonEmpty四项，不能复制顶层字段的name/sourceRefs。nonEmpty只适用于text，其他类型必须为false；列表非空用count与比较表达式声明。数量单位1、金额整数cent；day仅用于确实按日计数的时长或日序，加减单位相同，乘法至少一个单位1。原话中的模拟时间作为外部给定输入保留其表示与精度，不能因单位示例自行改成整数天。每一步整数溢出blocked；空sum按元素单位为0，空every=true/some=false；only非唯一阻断。列表上限256、记录64字段、类型深度8、每次表达式最多20000求值步。无真实时钟、外部I/O或业务UI。预期blocked可作反例匹配，但不能当作可执行通过。保留所有已明确答案，系统能力缺口不能再追问用户政策。
以下为当前v2完整闭合语法，$ref引用同文档$defs：
${JSON.stringify(packedLanguageSchemaV2)}`;
}
function fail(code,message){throw new ProjectError(code,message);}
function repairHint(error,schema){
 const message=String(error.message);
 if(schema==='aisep-requirements-model/2'&&error.code==='REQUIREMENT_MODEL_INVALID'){
  const diagnostics=Array.isArray(error.diagnostics)?error.diagnostics:[];
  if(diagnostics.some(d=>d.code==='TYPE_MISMATCH'&&/identical list types/.test(String(d.message))))return {reason:'v2_atomic_record_type_change',message:'记录集合类型与构造该记录的动作仍不一致。先精读诊断指向的动作，在同一事务同步更新字段record类型、record表达式valueType和实际fields；勿只发布实体类型。可先单独保存不依赖该类型的来源解释或guard修正。旧大值可由object paths返回的pathHashes作expectedValueHash，避免复制旧表达式。所有来源及原子校验保持。'};
  const nonEmpty=diagnostics.some(d=>d.code==='TYPE_MISMATCH'&&/^nonEmpty\b/.test(String(d.message)));
  const typeShape=diagnostics.some(d=>d.code==='SCHEMA_INVALID'&&/\/valueType(?:\/|$)/.test(String(d.path)));
  if(nonEmpty||typeShape)return {
   reason:nonEmpty?'v2_nonempty_type':'v2_value_type_shape',
   message:nonEmpty?'nonEmpty只适用于text，其他类型必须设false；列表非空用count与比较表达式声明，不自动修改候选。':'valueType必须匹配闭合语法；若使用record，fields每项只能含id/valueType/nullable/nonEmpty，不能带顶层字段的name/sourceRefs。仅修正类型形状，保留来源及业务含义。',
   valueTypeExample:{kind:'list',elementType:{kind:'record',fields:[{id:'entry.label',valueType:{kind:'text'},nullable:false,nonEmpty:true}]}},
  };
 }
 const reason=error instanceof SyntaxError?'invalid_json':message.includes('Unsupported patch operation or field')?'invalid_patch':error.diagnostics?.some(d=>d.code==='UNSAFE_IDENTIFIER')?'unsafe_identifier':null;
 if(!reason)return null;
 return {reason,message:reason==='invalid_json'?'严格JSON解析失败；修正引号、逗号与括号后仅重试1–4个操作，不接受自动修补。':reason==='invalid_patch'?'upsert仅op/collection/value；remove仅op/collection/id；set-presentation仅op/value。upsert的id只在value内部。':'ID按.、:、-分段，任何片段都不能是__proto__、prototype、constructor；只改候选ID及其引用，保留既有稳定ID。',patchExamples};
}
function accumulate(target,usage){for(const [key,value] of Object.entries(usage??{})){if(typeof value==='number'&&Number.isFinite(value))target[key]=(target[key]??0)+value;else if(value&&typeof value==='object'&&!Array.isArray(value)){target[key]??={};accumulate(target[key],value);}}}
function delivered(ranges,length){let end=0;for(const [a,b] of ranges.sort((a,b)=>a[0]-b[0])){if(a>end)return false;end=Math.max(end,b);}return end>=length;}

// Pure diagnostic replay; never creates approval or persisted acceptance evidence.
function checkCandidate(model){
 try{return boundCandidateCheck(replayCandidate(model));}catch(error){
  const diagnostics=Array.isArray(error?.diagnostics)?error.diagnostics:[];
  const original={code:String(error?.code??'CANDIDATE_CHECK_FAILED'),diagnostics:diagnostics.slice(0,3).map(d=>({code:String(d?.code??''),objectId:String(d?.objectId??'')}))};
  const summary={code:original.code.slice(0,80),diagnostics:original.diagnostics.map(d=>({code:d.code.slice(0,80),objectId:d.objectId.slice(0,128)}))};
  return boundCandidateCheck({mode:'synthetic_candidate_check',acceptanceEvidence:false,approvalGranted:false,status:'not_checked',error:summary,failures:[],...(diagnostics.length>3||JSON.stringify(summary)!==JSON.stringify(original)?{truncated:true}:{})});
 }
}
function boundCandidateCheck(result){
 const oversized=()=>JSON.stringify(result).length>3500;
 if(!oversized())return result;
 result.truncated=true;
 while(oversized()&&result.failures.length>1)result.failures.pop();
 for(const failure of result.failures){
  while(oversized()&&failure.mismatches?.length)failure.mismatches.pop();
  while(oversized()&&failure.diagnostics?.length>1)failure.diagnostics.pop();
 }
 while(oversized()&&result.error?.diagnostics?.length)result.error.diagnostics.pop();
 if(oversized())return {mode:'synthetic_candidate_check',acceptanceEvidence:false,approvalGranted:false,status:result.status,failures:[],truncated:true};
 return result;
}
function replayCandidate(model){
 const selected=[];let checkedSteps=0;
 for(const scenario of model.scenarios){if(selected.length>=6||checkedSteps+scenario.steps.length>24)continue;selected.push(scenario.id);checkedSteps+=scenario.steps.length;}
 const base={mode:'synthetic_candidate_check',acceptanceEvidence:false,approvalGranted:false,checkedScenarios:selected.length,checkedSteps,skippedScenarios:model.scenarios.length-selected.length,partial:selected.length<model.scenarios.length};
 if(!selected.length)return {...base,status:'not_checked',failures:[]};
 const report=simulateRequirementModel(model,{scenarioIds:selected}),failures=[];
 const brief=value=>Array.isArray(value)?value.length>4?{preview:value.slice(0,4).map(brief),truncated:true}:value.map(brief):typeof value==='string'&&value.length>120?{preview:value.slice(0,120),truncated:true}:value;
 let blockedSteps=0,failedSteps=0;
 for(const scenario of report.scenarios){
  if(!scenario.steps.length){failedSteps++;if(failures.length<4)failures.push({scenarioId:scenario.id,diagnostics:[{code:'NO_SCENARIO_STEPS',objectId:scenario.id}]});}
  for(const step of scenario.steps){
   if(step.status==='blocked')blockedSteps++;
   const mismatches=step.assertions.filter(a=>!a.passed);
   if(step.status==='blocked'||step.diagnostics.length||mismatches.length){
    failedSteps++;
    if(failures.length<4)failures.push({scenarioId:scenario.id,stepId:step.id,actionId:step.actionId,expectedStatus:step.assertions.find(a=>a.actualPath==='/status')?.expected,actualStatus:step.status,reasons:step.reasons.slice(0,4),diagnostics:step.diagnostics.slice(0,3).map(d=>({code:d.code,objectId:d.objectId})),mismatches:mismatches.slice(0,2).map(a=>({path:a.actualPath.slice(0,200),expected:brief(a.expected),actual:brief(a.actual)}))});
   }
  }
 }
 const result={...base,status:failedSteps?'failed':base.partial?'partial_match':'expectations_matched',blockedSteps,failedSteps,failures,truncated:failedSteps>failures.length};
 return result;
}

export async function runRequirementCompilation(projectDir,{
 expectedRevision,modelClient,selection={},signal,onEvent=()=>{},maxCalls=10,maxToolCalls=24,maxContextChars=60000,deadlineAt=null,now=()=>Date.now(),maxTransportAttempts=null,contextAssemblyMode=null,compilerPolicy=undefined,
}={}){
 if(!modelClient||typeof modelClient.chat!=='function')fail('MODEL_NOT_CONFIGURED','请先配置模型再梳理需求。');
 if(!Number.isSafeInteger(maxCalls)||maxCalls<1||maxCalls>20||!Number.isSafeInteger(maxToolCalls)||maxToolCalls<1||maxToolCalls>48||!Number.isSafeInteger(maxContextChars)||maxContextChars<1||maxContextChars>120000)fail('REQUIREMENTS_INPUT_INVALID','Invalid compilation bounds');
 const transportAttemptCap=maxTransportAttempts===null?maxCalls*2:maxTransportAttempts;
 if(!Number.isSafeInteger(transportAttemptCap)||transportAttemptCap<1||transportAttemptCap>120)fail('REQUIREMENTS_INPUT_INVALID','Invalid transport attempt budget');

 const resolvedPolicy=resolveCompilerPolicy({compilerPolicy,contextAssemblyMode});
 const requestContextPlan=resolvedPolicy.requestContextPlan,assemblyMode=resolvedPolicy.assemblyMode,compactAssembly=assemblyMode==='compact';
 // N01: ONE read for both the model view and the composed specification.
 const initialSnapshot=readRequirementsSnapshot(projectDir);
 const initial=initialSnapshot.view;
 const initialRevision=initialSnapshot.revision;
 const composed=initialSnapshot.composed;
 const composedPatchTool=composed?buildComposedRequirementsPatchTool():null;
 const initialSpecification=composed?initialSnapshot.specification:null;
 const tools=TOOL_DEFINITIONS_V2.filter(t=>names.includes(t.function.name)).map(tool=>{
  if(initial.model?.schema==='aisep-requirements-model/2'){
   if(tool.function.name==='patch_requirements_model')return composedPatchTool??tool;
   if(tool.function.name!=='read_requirements_model')return tool;
   const read=structuredClone(tool);read.function.description+=' 本v2普通会话优先view=workset成组精读本轮原子修改依赖的实体和动作：objects:[{collection,id,paths?}]，1..4个不同顶层对象，总原JSON最多16000字符。返回完整native value和hash，无需分页。来源必须已送达，同批新读取仍不能授权修改。省略view但给精确collection/id等同view=object。';
   read.function.parameters.properties.view.enum.push('workset');
   read.function.parameters.properties.objects={type:'array',minItems:1,maxItems:4,items:{type:'object',properties:{collection:{type:'string',enum:objectCollections},id:{type:'string'},paths:structuredClone(read.function.parameters.properties.paths)},required:['collection','id'],additionalProperties:false}};
   return composed?composedReadTool(read):read;
  }
  const legacy=structuredClone(tool);
  if(legacy.function.name==='read_requirements_model'){
   delete legacy.function.parameters.properties.paths;
   legacy.function.description=legacy.function.description.replace('v2顶层object可带paths获取指定旧值的pathHashes，不能代替完整对象精读。','');
  }
  if(legacy.function.name==='patch_requirements_model')legacy.function.parameters.properties.patches.items.oneOf=legacy.function.parameters.properties.patches.items.oneOf.filter(shape=>!shape.properties?.op?.enum?.some(op=>['edit','propose-resolution','propose-obligations'].includes(op)));
  return legacy;
 });
 if(initial.revision!==expectedRevision)fail('REVISION_CONFLICT','Refresh current requirements before compiling');
 if(!initial.initialized)fail('REQUIREMENTS_NOT_INITIALIZED','Initialize from real user text first');
 if(!initial.sourceCurrent)fail('REQUIREMENTS_SOURCE_STALE','Review changed imported source first');
 const sourceChars=initial.model.sources.reduce((sum,source)=>sum+source.text.length,0);
 const encodedSourceChars=initial.model.sources.reduce((sum,source)=>sum+JSON.stringify(JSON.stringify(source.text)).length,0);
 const inlineSources=initial.model.schema==='aisep-requirements-model/2'&&!compactAssembly&&sourceChars<=3000&&encodedSourceChars<=6000;
 const sourceDelivery={mode:inlineSources?'inline_exact_sources':'paged_source_tools',sourceCount:initial.model.sources.length,sourceChars,encodedSourceChars};
 const unansweredQuestions=initial.model.questions.filter(question=>!question.answer);
 const questionChars=unansweredQuestions.reduce((sum,question)=>sum+JSON.stringify(question).length,0);
 const encodedQuestionChars=unansweredQuestions.reduce((sum,question)=>sum+JSON.stringify(JSON.stringify(question)).length,0);
 const inlineQuestions=initial.model.schema==='aisep-requirements-model/2'&&unansweredQuestions.length<=8&&questionChars<=3000&&encodedQuestionChars<=6000;
 const questionDelivery={mode:inlineQuestions?'inline_exact_questions':'paged_object_tools',questionCount:unansweredQuestions.length,questionChars,encodedQuestionChars};
  const ranges=new Map(initial.model.sources.map(s=>[s.id,[]]));let queuedReads=[],proposal=null,receiptIndex=null,proposalPins=null;
  const initialObjects=new Map(Object.entries(initial.model).filter(([name,value])=>name!=='sources'&&Array.isArray(value)).flatMap(([,items])=>items.map(item=>[item.id,JSON.stringify(item).length])));
  const objectRanges=new Map([...initialObjects.keys()].map(id=>[id,[]])),startedObjectReads=new Map();let activeContextWriteReserve=false;
 const versionReads=new Map();let queuedVersionReads=[];
 // T12 per-request delivery ledgers. A page counts as delivered only after the
 // tool result that carried it has reached a real provider request boundary.
 const deliveredObjectPages=[];let queuedObjectPages=[];
 const collectionOf=(model,id)=>Object.entries(model).filter(([name,value])=>name!=='sources'&&Array.isArray(value)).find(([,items])=>items.some(item=>item.id===id))?.[0]??null;
 // Composed-object read authority: exact pages/ranges and directory reads are
 // committed only when the request actually reaches the provider, exactly like
 // legacy object pages. A same-batch read never authorizes a composed write.
 const composedVersionReads=new Map();let queuedComposedReads=[];
 const deliveredComposedDirectories=new Set();let queuedComposedDirectories=new Set();
 const composedKey=(kind,id,digest)=>`${kind}:${id}:${digest}`;
 const composedReadDelivered=(kind,id,digest,length)=>delivered(composedVersionReads.get(composedKey(kind,id,digest))??[],length);
 const topObject=(model,id)=>Object.entries(model).filter(([name,value])=>name!=='sources'&&Array.isArray(value)).flatMap(([,items])=>items).find(item=>item.id===id);
 const versionKey=(id,digest)=>`${id}:${digest}`;
 const currentRead=(object)=>!!object&&delivered(versionReads.get(versionKey(object.id,requirementObjectHash(object)))??[],JSON.stringify(object).length);
 const objectReadProgress=object=>{
  if(!object)return null;
  const objectHash=requirementObjectHash(object),key=versionKey(object.id,objectHash),totalChars=JSON.stringify(object).length;
  const pages=[...(versionReads.get(key)??[]),...queuedVersionReads.filter(r=>r[0]===key).map(([,a,b])=>[a,b])];
  if(!pages.some(([a,b])=>b>a)||delivered(pages,totalChars))return null;
  let nextOffset=0;for(const [a,b] of pages.sort((a,b)=>a[0]-b[0])){if(a>nextOffset)break;nextOffset=Math.max(nextOffset,b);}
  return {id:object.id,objectHash,totalChars,nextOffset};
 };
  let revision=initial.revision,calls=0,toolCalls=0,usageKnown=0,usageComplete=0,status='budget_exhausted',summary='已达到本轮预算，可从已保存候选继续。';const usage={},trace=[];let noProgressInfo=null,contextReserveInfo=null;
 let repeatedQuestions=[];
 // Tool failures from the immediately preceding round: a model question that
 // appears right after a compiler/tool failure is a repair task, never a user
 // policy question (T06b question contract).
 let priorToolFailures=[];
 const initialQuestionIds=new Set(initial.model.questions.map(q=>q.id));let candidateCheck=checkCandidate(initial.model);
 const semanticCollections=Object.entries(initial.model).filter(([name,value])=>name!=='sources'&&Array.isArray(value));
 let intentSkeleton=initial.model.schema==='aisep-requirements-model/2'&&semanticCollections.every(([,items])=>items.length===0);
 let intentUpserts=0;let intentSkeletonInfo=intentSkeleton?{schema:'aisep-requirements-compilation-stage/1',stage:'intent_skeleton',allowedCollections:[...intentSkeletonCollections],maxUpserts:intentSkeletonMaxUpserts,upsertsUsed:0,published:false}:null;
 let requestToolSet=intentSkeleton?tools.map(tool=>tool.function.name==='patch_requirements_model'?firstStagePatchTool(tool):tool):tools;
 // Deterministic, bounded gap agenda (v2 only; v1 keeps its original initial request shape).
 const initialAgenda=buildCompilationAgendaForView(initial,composed?{specification:initialSpecification}:{});
 const sessionDeadlineAt=deadlineAt??new Date(now()+90000).toISOString();
 // One shared transport budget for the whole session: logical calls, repairs and
 // continuations all draw from it, so a HTTP retry after the deadline or after
 // the attempt cap cannot create an unaccounted provider request.
 const transportBudget=createTransportBudget({maxAttempts:transportAttemptCap,deadlineAt:sessionDeadlineAt,now,minRemainingMs:10000});
 let lastWorkPlan=buildCompilationWorkPlan({model:initial.model,agenda:initialAgenda,currentStage:intentSkeleton?'intent_skeleton':'normal',now:new Date(now()),deadlineAt:sessionDeadlineAt,limits:{maxCalls,maxToolCalls,maxContextChars},calls:0,toolCalls:0,contextChars:0,composed});
 let lastRequestPlan=buildCompilationRequestPlan({workPlan:lastWorkPlan,composed});
 let questionContract=buildCompilationQuestions({model:initial.model,specification:initialSpecification,questionDispositionEvaluation:initial.questionDispositionEvaluation,sourceObligationEvaluation:initial.sourceObligationEvaluation,agenda:initialAgenda,toolFailures:[]});
 let workPlanMessageIndex=-1;
 const readDelivered=(ledger,id,length,prospective=false)=>delivered([...ledger.get(id),...(prospective?queuedReads.filter(read=>read[0]===id).map(([,a,b])=>[a,b]):[])],length);
 const sourcesDelivered=(prospective=false)=>initial.model.sources.every(s=>readDelivered(ranges,s.id,s.text.length,prospective));
 // Reserve writes only after exact sources and a complete existing object have
 // reached a later model request. A partial/newly queued read never qualifies.
 const canReserveWrites=(prospective=false)=>maxToolCalls>2&&sourcesDelivered(prospective)&&[...initialObjects].some(([id,length])=>readDelivered(objectRanges,id,length,prospective));
 const writeOnly=(prospective=false)=>canReserveWrites(prospective)&&toolCalls>=maxToolCalls-2;
 const budget=()=>({limits:{modelCalls:maxCalls,toolCalls:maxToolCalls},remaining:{modelCalls:maxCalls-calls,toolCalls:maxToolCalls-toolCalls},writeOnly:activeContextWriteReserve||writeOnly()});
 const initialContext=readRequirementsContext(projectDir);
 let initialContextAssembly=null;
 if(initial.model.schema==='aisep-requirements-model/2')initialContextAssembly=buildRequirementContext({model:initial.model,stage:intentSkeleton?'intent_skeleton':'normal',questionDispositionEvaluation:initial.questionDispositionEvaluation,symbolIndex:requirementSymbolIndex(initial.model),sourceRanges:new Map(initial.model.sources.map(source=>[source.id,[[0,source.text.length]]])),deadlineAt:sessionDeadlineAt,limits:{maxChars:maxContextChars},requestId:hashBytes(JSON.stringify(initial.model)),now:new Date(now())});
 const assemblyBlock=kind=>initialContextAssembly?.complete===true?(initialContextAssembly.blocks.find(block=>block.kind===kind)?.entries??null):null;
 const assembledExactSources=(()=>{const entries=assemblyBlock('source_exact');if(!entries||entries.length!==initial.model.sources.length)return null;const byId=new Map(entries.map(entry=>[entry.sourceId,entry]));const ordered=initial.model.sources.map(source=>{const entry=byId.get(source.id);return entry?{id:source.id,kind:source.kind,text:entry.text}:null;});return ordered.every(Boolean)?ordered:null;})();
 const assembledSymbolIndex=(()=>{const entries=assemblyBlock('symbol_index');if(!entries)return null;return {entries:entries.map(entry=>({id:entry.id,collection:entry.collection,kind:entry.kind,ownerId:entry.ownerId})),truncated:false,note:'由 context-assembler 装配的机械索引；不授予对象精读权。'};})();
 const assembledQuestionImpact=(()=>{const entries=assemblyBlock('question_impact');if(!entries||entries.length!==unansweredQuestions.length)return null;return entries.map(entry=>({questionId:entry.questionId,text:entry.text,affectedObjectIds:[...new Set((entry.affectedObjectIds??[]).map(id=>String(id).includes(':')?String(id).split(':').slice(1).join(':'):String(id)))].slice(0,16),impactNote:entry.impactNote}));})();
 if(initial.model.schema==='aisep-requirements-model/2'){
  // The exact directories, complete inline questions and offered tools already
  // carry these fields. Remove only their duplicate summary projection.
  delete initialContext.sources;delete initialContext.navigation;
  if(inlineQuestions)delete initialContext.questions;
 }
 const messages=[{role:'system',content:intentSkeleton?intentSkeletonSystem:compilationSystem(initial.model.schema)},{role:'user',content:JSON.stringify({task:'理解来源，提案或提出澄清问题。仅需求阶段。',current:initialContext,sourceDirectory:initial.model.sources.map(s=>({id:s.id,kind:s.kind,chars:s.text.length,...(initial.model.schema==='aisep-requirements-model/2'?{delivery:sourceDelivery.mode}:{})})),...(inlineSources?{exactSources:assembledExactSources??initial.model.sources.map(({id,kind,text})=>({id,kind,text}))}:{}),objectDirectory:Object.entries(initial.model).filter(([name,value])=>name!=='sources'&&Array.isArray(value)).flatMap(([collection,items])=>items.map(item=>({collection,id:item.id}))),...(initial.model.schema==='aisep-requirements-model/2'?{questionDirectory:unansweredQuestions.map(q=>({id:q.id,questionHash:questionResolutionQuestionHash(q),delivery:questionDelivery.mode})),...(inlineQuestions?{exactQuestions:unansweredQuestions}:{}),questionDispositionEvaluation:initial.questionDispositionEvaluation}:{}),...(initial.model.schema==='aisep-requirements-model/2'?{workPlan:lastWorkPlan,...(maxContextChars>=20000&&initialContextAssembly?{contextAssembly:{schema:initialContextAssembly.schema,complete:initialContextAssembly.complete,status:initialContextAssembly.status,contextHash:initialContextAssembly.contextHash,blockCount:initialContextAssembly.blocks.length,gapCount:initialContextAssembly.gaps.length}}:{}),...(!intentSkeleton?{symbolIndex:assembledSymbolIndex??requirementSymbolIndex(initial.model)}:{})}:{}),...(initial.model.schema==='aisep-requirements-model/2'&&!intentSkeleton?{questionImpact:assembledQuestionImpact??questionImpacts(initial.model)}:{}),answeredQuestions:initial.model.questions.filter(q=>q.answer).map(q=>({id:q.id,text:q.text,answerSourceId:q.answer.sourceId})),templateAsks:initial.templates.questions,candidateCheck,...(intentSkeleton?{compilationStage:{stage:'intent_skeleton',allowedCollections:[...intentSkeletonCollections],maxUpserts:intentSkeletonMaxUpserts,instruction:'只提交 goals/roles/acceptance/questions 的 upsert，每批1–4项；服务端强制限额，发布后进入普通编译，共享同一预算。'}}:{}),...(initialAgenda?{compilationAgenda:initialAgenda}:{}),budget:budget()})}];
 if(composed){
  // The composed specification is additive: the legacy request shape is preserved
  // for non-composed candidates, while a composed session is told which versioned
  // views/operations exist and that writes require a previously delivered exact page.
  messages[0]={role:'system',content:compilationSystem(initial.model.schema)+composedSystemInstruction};
  try{
   const context=JSON.parse(messages[1].content);
   context.compositionView={schema:initial.composition.schema,stage:initial.composition.stage,specHash:initial.currentPins?.specHash??initial.composition.validation?.specHash??null,counts:initial.specification?.counts??null,provenance:{obligations:initial.specification?.hashes?.obligationLedgerHash??null},authority:'state.specification',note:'组合规格已迁移。先用 read_requirements_model view=composition/queries/plans/scenarios 读取目录与 hash；写组合对象需在更早请求完整读取目标（新建先读目录），mode=draft|validated，validate-candidate 不构成批准。'};
   messages[1]={role:'user',content:JSON.stringify(context)};
  }catch{/* keep the original request if the context projection is not valid JSON */}
 }
  const initialRequestChars=JSON.stringify(messages).length+JSON.stringify(requestToolSet).length;
  // One assistant response can request several exact source pages in parallel.
  // Reserve tool capacity for actual proposals instead of assuming one model
  // round per source, which wrongly rejected eight very short history events.
  const pageSize=3000,maxSourcePages=Math.max(1,maxToolCalls-6);
  const sourceBudget={sourceChars,sourceCount:initial.model.sources.length,sourcePages:inlineSources?0:initial.model.sources.reduce((sum,source)=>sum+Math.ceil(source.text.length/pageSize),0),pageSize,maxSourcePages,
   maxSourceChars:inlineSources?3000:Math.max(0,Math.min(maxSourcePages*pageSize,maxContextChars-initialRequestChars-8000)),initialRequestChars};
  // Source text is encoded once inside the tool JSON and again inside the chat
  // message. Quotes/backslashes can therefore exceed the raw-character bound.
  sourceBudget.encodedSourceChars=encodedSourceChars;
  sourceBudget.projectedReadContextChars=initialRequestChars+(inlineSources?0:encodedSourceChars+sourceBudget.sourcePages*500)+4000;
   const result=()=>{const received=initial.model.sources.filter(source=>delivered(ranges.get(source.id),source.text.length)),receivedQuestions=unansweredQuestions.filter(currentRead);return {schema:'aisep-requirements-compilation-run/1',policy:resolvedPolicy.policy,policyLegacy:resolvedPolicy.legacy,status,summary,calls,toolCalls,usage:usageKnown?usage:null,usageKnown,usageComplete,usageMissing:usageComplete<calls,revision,transport:transportBudget.report(),contextDelivery:{schema:'aisep-requirements-context-delivery/1',policy:resolvedPolicy.policy,mode:requestContextPlan?assemblyMode:null,requestContextPlan,requests:trace.map(entry=>({n:entry.n,assemblyHash:entry.contextAssembly?.assemblyHash??null,deliveryManifestHash:entry.contextAssembly?.deliveryManifestHash??null,contentIdentityHash:entry.contextAssembly?.contentIdentityHash??null,deliveryManifest:entry.contextAssembly?.deliveryManifest??[],sentRefCount:entry.contextAssembly?.sentRefCount??0,complete:entry.contextAssembly?.complete??null,status:entry.contextAssembly?.status??null,deliveryVerified:entry.contextAssembly?.deliveryVerified??null,transportAttempts:entry.transportAttempts??0})),note:'Per-request transport ledger (delivery facts + shared transport attempts). Unknown usage is counted separately; no token/cost savings rate is derived.'},limits:{maxCalls,maxToolCalls,maxContextChars},sourceBudget,sourceDelivery:{...sourceDelivery,deliveredSourceCount:received.length,deliveredSourceChars:received.reduce((sum,source)=>sum+source.text.length,0)},...(initial.model.schema==='aisep-requirements-model/2'?{questionDelivery:{...questionDelivery,deliveredQuestionCount:receivedQuestions.length,deliveredQuestionChars:receivedQuestions.reduce((sum,question)=>sum+JSON.stringify(question).length,0)}}:{}),trace,candidateCheck,...(intentSkeletonInfo?{intentSkeleton:intentSkeletonInfo}:{}),workPlan:lastWorkPlan,requestPlan:lastRequestPlan,questionContract,repeatedQuestions,...(composed?{composition:{schema:'aisep-rdl-composition-compilation/1',stage:initial.composition?.stage??null,specHash:initial.currentPins?.specHash??null,composedReadPages:[...composedVersionReads.values()].reduce((sum,list)=>sum+list.length,0),deliveredDirectories:[...deliveredComposedDirectories].sort(),note:'Composed-session work plan and question contract; no approval or acceptance evidence is created.'}}:{}),...(noProgressInfo?{noProgress:noProgressInfo}:{}),...(contextReserveInfo?{contextReserve:contextReserveInfo}:{}),contextAssembly:initialContextAssembly?{schema:initialContextAssembly.schema,complete:initialContextAssembly.complete,status:initialContextAssembly.status,contextHash:initialContextAssembly.contextHash,requestId:initialContextAssembly.requestId,deliveryManifest:initialContextAssembly.deliveryManifest,missingRequiredRefs:initialContextAssembly.missingRequiredRefs,gaps:initialContextAssembly.gaps,budget:initialContextAssembly.budget}:null,deadlineAt:sessionDeadlineAt,...(proposal?.pending?{proposalRepair:proposal.report()}:{}),scope:'requirements_candidate_only',approvalGranted:false};};
  const assertCurrent=()=>{const view=readRequirementsModel(projectDir);if(view.revision!==revision)fail('REVISION_CONFLICT','User changed requirements during compilation; refresh instead of overwriting');if(!view.sourceCurrent||proposalPins&&(view.revision!==proposalPins.revision||hashBytes(JSON.stringify(view.model.sources))!==proposalPins.sourceSnapshotHash))fail('REQUIREMENTS_SOURCE_STALE','Imported source or pending proposal snapshot changed during compilation');};
 const abort=()=>{if(signal?.aborted)fail('stopped','需求梳理已停止，已保存候选仍可审查。');};
 try{
  abort();
  if(initialRequestChars>maxContextChars){summary='语言和摘要已达到上下文预算；请由维护者调整应用预算，或手工编辑规格。';return result();}
  if(sourceBudget.sourceChars>sourceBudget.maxSourceChars||sourceBudget.sourcePages>maxSourcePages||sourceBudget.projectedReadContextChars>maxContextChars){
   status='source_too_large';summary=`本轮来源共 ${sourceBudget.sourceChars} 字符、${sourceBudget.sourcePages} 页，保守预留读取与提案空间后约需 ${sourceBudget.projectedReadContextChars} 上下文字符，超出本轮有界读取预算（原话最多 ${sourceBudget.maxSourceChars} 字符、${maxSourcePages} 页，上下文最多 ${maxContextChars} 字符），未调用模型。请缩小本轮原始输入或手工编辑规格；需要更大输入时可由维护者调整应用预算。`;return result();
  }
 const requestHistory=[];
 while(calls<maxCalls&&toolCalls<maxToolCalls){
   abort();assertCurrent();
   const loopStartRevision=revision;
   const roundPriorToolFailures=priorToolFailures;priorToolFailures=[];
   // N01: one snapshot per round. The agenda, work plan, paging pages and every tool
   // read in this round all belong to `loopSnapshot.revision`.
   const loopSnapshot=readRequirementsSnapshot(projectDir);
   const loopView=loopSnapshot.view;
   const loopSpecification=composed?loopSnapshot.specification:null;
   if(composed&&!loopSpecification)fail('COMPOSITION_REQUIRED','This session lost its composed specification; refresh requirements');
   const loopAgenda=buildCompilationAgendaForView(loopView,composed?{specification:loopSpecification}:{});
   // The work plan and the no-progress baseline must read the same current
   // candidate snapshot. A candidate published by the previous round is then
   // visible to its own dependency work set instead of looking undeclared.
   const deliveredReadSegments=()=>[...ranges.values(),...objectRanges.values(),...versionReads.values(),...composedVersionReads.values()].reduce((sum,list)=>sum+list.length,0)+queuedReads.length+queuedVersionReads.length+queuedComposedReads.length;
   const loopStartReadSegments=deliveredReadSegments();
   const loopStartQuestionIds=new Set(loopView.model.questions.map(question=>question.id));
   const loopStartPendingInterpretations=loopView.questionDispositionEvaluation?.pendingSourceResolutions?.length??0;
   lastWorkPlan=buildCompilationWorkPlan({model:loopView.model,agenda:loopAgenda,proposal,currentStage:intentSkeleton?'intent_skeleton':'normal',now:new Date(now()),deadlineAt:sessionDeadlineAt,limits:{maxCalls,maxToolCalls,maxContextChars},calls,toolCalls,contextChars:JSON.stringify(messages).length,composed});
   lastRequestPlan=buildCompilationRequestPlan({workPlan:lastWorkPlan,composed});
   if(lastWorkPlan.remaining.remainingMs<10000&&(calls>0||deadlineAt!==null)){status='budget_exhausted';summary='剩余时间不足10秒，未开始新的模型调用；已保存候选和待审项保留。';break;}
   // Prospective coverage reserves the last two writes without falsely marking
   // an unsent tool result as delivered when context/CAS prevents this request.
   const ordinaryRequestChars=JSON.stringify(messages).length+JSON.stringify(requestToolSet).length;
   const toolWriteReserve=!proposal?.pending&&writeOnly(true);
   const lowContext=initial.model.schema==='aisep-requirements-model/2'&&!proposal?.pending&&sourcesDelivered(true)&&maxContextChars-ordinaryRequestChars<=12000;
   const finishStarted=initial.model.schema==='aisep-requirements-model/2'&&!proposal?.pending&&sourcesDelivered(true);
   const navigationModel=finishStarted?readRequirementsModel(projectDir).model:null;
   const currentStarted=finishStarted?[...startedObjectReads.keys()].map(id=>topObject(navigationModel,id)).filter(Boolean):[];
   const completionProgress=finishStarted&&!toolWriteReserve?currentStarted.map(objectReadProgress).filter(Boolean):[];
   const completionVersions=new Map(completionProgress.map(o=>[o.id,o.objectHash]));
   const completionObjects=completionProgress.map(({objectHash,...progress})=>progress);
   const readCompletionOnly=completionObjects.length>0;
   // Do not strand an object whose read has started: its last exact page must
   // still reach a later request before context pressure can remove read tools.
   const contextWriteReserve=lowContext&&!toolWriteReserve&&currentStarted.length>0&&!readCompletionOnly;
   const completionTools=()=>requestToolSet.map(t=>t.function.name!=='read_requirements_model'?t:{...t,function:{...t.function,description:'Complete exact pages of already started objects at their next missing offset before opening unrelated navigation. Consecutive pages in one response advance that offset.',parameters:{...t.function.parameters,properties:{...t.function.parameters.properties,view:{type:'string',enum:['object']},id:{type:'string',enum:completionObjects.map(o=>o.id)},offset:{type:'integer',minimum:0}}}}});
   const plannedTools=Array.isArray(lastRequestPlan.tools)&&lastRequestPlan.tools.length&&lastRequestPlan.mode!=='stop'
     ?requestToolSet.filter(tool=>lastRequestPlan.tools.includes(tool.function.name))
     :requestToolSet;
   const requestWriteOnly=toolWriteReserve||contextWriteReserve,requestTools=proposal?.pending?proposalRepairTools:requestWriteOnly?requestToolSet.filter(t=>t.function.name==='patch_requirements_model'):readCompletionOnly?completionTools():plannedTools;
   // A `stop` work plan must not manufacture a new gap-driving request. In the new
   // composed workflow this is strict; non-composed sessions keep the frozen legacy
   // request cadence because existing compiler tests pin their exact call counts.
   if((composed||!resolvedPolicy.legacy)&&!lastRequestPlan.openRequest&&!proposal?.pending&&!readCompletionOnly&&!requestWriteOnly&&queuedReads.length===0&&queuedVersionReads.length===0&&queuedComposedReads.length===0&&calls>0){
    status=revision>initial.revision?'candidate_proposed':'needs_review';
    summary='确定性缺口清单（workPlan.mode=stop）已无工作，未新开 provider 请求；已保存候选与待审项保留。';
    break;
   }
   // Drive the request target from the refreshed work plan (not report-only). The
   // message is replaced in place so accumulated history stays bounded.
   const workPlanInjected=!proposal?.pending&&lastRequestPlan.openRequest&&lastRequestPlan.mode!=='stop'&&lastRequestPlan.mode!=='repair'&&Array.isArray(lastRequestPlan.tools)&&lastRequestPlan.tools.length>0;
   if(workPlanInjected){
    const content=JSON.stringify({compiler_metadata_only:true,workPlan:{schema:REQUEST_PLAN_SCHEMA,mode:lastRequestPlan.mode,priority:lastRequestPlan.priority,reason:lastRequestPlan.reason,...(lastRequestPlan.actionId?{actionId:lastRequestPlan.actionId}:{}),...(lastRequestPlan.queryId?{queryId:lastRequestPlan.queryId}:{}),...(lastRequestPlan.objectIds.length?{objectIds:lastRequestPlan.objectIds}:{}),...(lastRequestPlan.questions.length?{questions:lastRequestPlan.questions.map(item=>item.questionId??item.id).slice(0,8)}:{}),instruction:lastRequestPlan.instruction,budget:budget()}});
    if(workPlanMessageIndex>=0&&messages[workPlanMessageIndex]?.role==='user')messages[workPlanMessageIndex]={role:'user',content};
    else{workPlanMessageIndex=messages.length;messages.push({role:'user',content});}
   }
  if(readCompletionOnly)messages.push({role:'user',content:JSON.stringify({compiler_metadata_only:true,readCompletionOnly:true,objects:completionObjects,budget:budget(),instruction:(lowContext?'上下文接近上限。':'')+'先按nextOffset补完这些已开始对象的精确缺页，再展开其他对象导航。需要pathHashes时将paths附在缺页请求；可先写已完整精读的对象，不得利用同批读取授权修改。'})});
  if(requestWriteOnly)messages.push({role:'user',content:JSON.stringify({budget:{...budget(),writeOnly:true},instruction:contextWriteReserve?'本轮上下文已进入写入预留，停止扩散导航。先保存已明确且已完整读取对象的重要修正；不得跳过来源或对象精读，不得修改未完整读取对象。无法安全写入就如实说明并结束。':'本轮读取预算已结束，剩余工具名额仅供保存候选。基于已完整读取的来源和对象，先保存最重要修正；不得跳过来源或对象精读，不得修改未完整读取对象。无法安全写入就如实说明并结束。'})});
  // T12: assemble THIS request's context ledger from the delivery state actually
  // encoded into the next provider request. Required must-read content is the
  // whole preserved source set; completeness is cumulative coverage of pages that
  // already reached an earlier provider request. A same-batch read grants nothing.
  let requestAssembly=null,deliveryCheck=null;
  if(initial.model.schema==='aisep-requirements-model/2'){
   const assemblyStage=proposal?.pending?'repair':intentSkeleton?'intent_skeleton':'normal';
   const priorSourceRanges=new Map(),currentSourceRanges=new Map();
   for(const source of loopView.model.sources){
    priorSourceRanges.set(source.id,ranges.get(source.id)??[]);
    const queued=queuedReads.filter(([id])=>id===source.id).map(([,start,end])=>[start,end]);
    const inlineCurrent=calls===0&&inlineSources?[[0,source.text.length]]:[];
    currentSourceRanges.set(source.id,[...queued,...inlineCurrent]);
   }
   const pendingObjectGaps=[];
   for(const id of startedObjectReads.keys()){
    const object=topObject(loopView.model,id);if(!object)continue;
    const objectHash=requirementObjectHash(object),totalChars=JSON.stringify(object).length;
    const pages=[...(versionReads.get(versionKey(id,objectHash))??[]),...queuedVersionReads.filter(read=>read[0]===versionKey(id,objectHash)).map(([,start,end])=>[start,end])];
    if(!pages.some(([start,end])=>end>start)||delivered(pages,totalChars))continue;
    let nextOffset=0;for(const [start,end] of pages.slice().sort((left,right)=>left[0]-right[0])){if(start>nextOffset)break;nextOffset=Math.max(nextOffset,end);}
    pendingObjectGaps.push({collection:collectionOf(loopView.model,id),id,objectHash,totalChars,start:0,end:nextOffset,nextOffset});
   }
   requestAssembly=buildRequirementContext({
    model:loopView.model,stage:assemblyStage,mode:assemblyMode,
    questionDispositionEvaluation:loopView.questionDispositionEvaluation,
    symbolIndex:requirementSymbolIndex(loopView.model),
    sourceRanges:currentSourceRanges,priorSourceRanges,
    requiredSourceRanges:new Map(loopView.model.sources.map(source=>[source.id,source.text.length?[[0,source.text.length]]:[]])),
    objectPages:queuedObjectPages.map(({collection,id,objectHash,start,end,textHash,totalChars})=>({collection,id,objectHash,start,end,textHash,totalChars})),
    priorObjectPages:deliveredObjectPages.map(({collection,id,objectHash,start,end,textHash,totalChars})=>({collection,id,objectHash,start,end,textHash,totalChars})),
    objectReadGaps:pendingObjectGaps,
    deadlineAt:sessionDeadlineAt,
    limits:{maxContextChars,contextCharsRemaining:maxContextChars,callsRemaining:Math.max(0,maxCalls-calls),toolCallsRemaining:Math.max(0,maxToolCalls-toolCalls)},
    requestId:`req-${calls+1}`,
    now:new Date(now()),
   });
   if(requestContextPlan){
    const plan=requestAssembly.contextPlan;
    const boundedPlan={schema:plan.schema,mode:plan.mode,stage:plan.stage,requestId:plan.requestId,complete:plan.complete,status:plan.status,assemblyHash:plan.assemblyHash,deliveryManifestHash:plan.deliveryManifestHash,contentIdentityHash:plan.contentIdentityHash,
     blocks:plan.blocks.map(block=>({id:block.id,kind:block.kind,role:block.role,entryCount:block.entryCount,refs:block.refs.slice(0,8)})),
     sentRefCount:plan.sentRefCount,sentRefs:plan.sentRefs.slice(0,12),requiredSourceRefCount:plan.requiredSourceRefCount,requiredSourceRefs:plan.requiredSourceRefs.slice(0,12),
     unreadGapCount:plan.unreadGaps.length,unreadGaps:plan.unreadGaps.slice(0,8),sourceDelivery:plan.sourceDelivery,objectDelivery:plan.objectDelivery,budget:plan.budget,authority:plan.authority,note:plan.note};
    const content=JSON.stringify({compiler_metadata_only:true,contextPlan:boundedPlan});
    const existingIndex=messages.findIndex(message=>{if(message.role!=='user'||typeof message.content!=='string'||!message.content.includes('"contextPlan"'))return false;try{return Boolean(JSON.parse(message.content).contextPlan);}catch{return false;}});
    if(existingIndex>=0)messages[existingIndex]={role:'user',content};else messages.push({role:'user',content});
   }
  }
  const requestChars=JSON.stringify(messages).length+JSON.stringify(requestTools).length;
   if(requestChars>maxContextChars||proposal?.pending&&requestChars+1024>maxContextChars){summary=proposal?.pending?'CONTEXT_RESERVE_LOW：未发布提案修复已达到上下文预留预算。':'已达到上下文预算，请审查已保存候选后继续梳理。';break;}
   // A write-reserved request must not be built on an incomplete must-read
   // snapshot when the missing pages cannot fit the remaining context. Read-only
   // completion requests still proceed (the model may simply end the session).
   if(requestAssembly&&requestWriteOnly&&!proposal?.pending&&requestAssembly.coverage&&!requestAssembly.coverage.complete){
    const unreadChars=requestAssembly.coverage.unreadSourceChars+requestAssembly.coverage.unreadObjectChars;
    if(unreadChars>0&&requestChars+unreadChars>maxContextChars){
     contextReserveInfo={schema:'aisep-requirements-context-reserve/1',reason:'CONTEXT_RESERVE',requestId:requestAssembly.requestId,requestChars,unreadChars,unreadSourceChars:requestAssembly.coverage.unreadSourceChars,unreadObjectChars:requestAssembly.coverage.unreadObjectChars,maxContextChars,assemblyHash:requestAssembly.assemblyHash,missingSourceIds:requestAssembly.coverage.missingSourceIds,unreadObjects:requestAssembly.coverage.unreadObjects,note:'未以缺口快照作为完整依据发起写入；继续需要更大上下文预算或先缩小本轮精读范围。'};
     status='context_reserve';summary=`CONTEXT_RESERVE：剩余上下文放不下必须精读的 ${unreadChars} 字符（来源 ${requestAssembly.coverage.unreadSourceChars}、对象 ${requestAssembly.coverage.unreadObjectChars}），未以缺口快照作为完整依据发起写入。`;break;
    }
   }
   if(requestAssembly){deliveryCheck=verifyRequestDelivery(requestAssembly,{messages,requestId:requestAssembly.requestId});
    if(!deliveryCheck.verified)fail('CONTEXT_DELIVERY_MISMATCH',`Request delivery does not match the context manifest: ${deliveryCheck.problems.slice(0,4).map(problem=>`${problem.ref??'?'}(${problem.reason})`).join(', ')}`);
   }
   const serializedRequest=JSON.stringify({messages,tools:requestTools}),requestHash=hashBytes(serializedRequest);
   if(proposal?.pending)proposal.recordRequest(serializedRequest,calls+1);
   abort();assertCurrent();
   calls++;let response,requestError;const transportStart=transportBudget.attempts.length;
   try{
     activeContextWriteReserve=contextWriteReserve;
     // Commit delivery only at the actual transport boundary, after encoding,
     // context reservation and currentness checks have all succeeded.
     for(const [id,start,end] of queuedReads)(ranges.get(id)??objectRanges.get(id)).push([start,end]);queuedReads=[];
     for(const [key,start,end] of queuedVersionReads){if(!versionReads.has(key))versionReads.set(key,[]);versionReads.get(key).push([start,end]);}queuedVersionReads=[];
     // Object page delivery becomes a cross-request fact only at this boundary.
     for(const page of queuedObjectPages)deliveredObjectPages.push(page);queuedObjectPages=[];
     for(const page of queuedComposedReads){const key=composedKey(page.kind,page.id,page.hash);if(!composedVersionReads.has(key))composedVersionReads.set(key,[]);composedVersionReads.get(key).push([page.start,page.end]);}queuedComposedReads=[];
     for(const directory of queuedComposedDirectories)deliveredComposedDirectories.add(directory);queuedComposedDirectories=new Set();
     if(proposal?.pending){const transported=JSON.parse(serializedRequest);proposal.delivered(JSON.parse(transported.messages[receiptIndex].content));}
    // Only the actual first model request delivers these exact original texts.
    // This grants no read authority for existing objects or later sources.
    if(inlineSources&&calls===1)for(const source of initial.model.sources)ranges.get(source.id).push([0,source.text.length]);
    // These are complete objects in the serialized first user message, not a
    // directory grant. Unsent, stale or future versions receive no authority.
    if(inlineQuestions&&calls===1)for(const question of unansweredQuestions){
     const length=JSON.stringify(question).length;
     objectRanges.get(question.id).push([0,length]);
     versionReads.set(versionKey(question.id,requirementObjectHash(question)),[[0,length]]);
    }
    response=await modelClient.chat(messages,requestTools,{...selection,signal,temperature:0.1,transportBudget,logicalCallId:`logical-${calls}`});
   }catch(error){requestError=error;}
   // Per-attempt settlement is the authoritative transport ledger. `usage` below
   // stays the logical-response aggregation; attempt usage is never added twice.
   const transportAttempts=transportBudget.attempts.slice(transportStart);
   const transportDeltaUsage=summarizeTransportAttempts(transportAttempts);
   const responseUsage=response?.usage&&typeof response.usage==='object'&&!Array.isArray(response.usage)?response.usage:null;
   if(responseUsage&&Object.values(responseUsage).some(value=>typeof value==='number'&&Number.isFinite(value))){usageKnown++;accumulate(usage,responseUsage);}
   if(responseUsage&&['prompt_tokens','completion_tokens'].every(key=>Number.isFinite(responseUsage[key])&&responseUsage[key]>=0))usageComplete++;
   const allCalls=Array.isArray(response?.toolCalls)?response.toolCalls:[],content=String(response?.content??'').slice(0,8000);
    const measured={n:calls,usage:responseUsage,requestChars,requestHash,workPlanMode:lastWorkPlan.mode,workPlanPriority:lastWorkPlan.priority,requestPlanMode:lastRequestPlan.mode,workPlanInjected,...(readCompletionOnly?{readCompletionOnly:true,completionObjects,ordinaryRequestChars}:{}),...(contextWriteReserve?{writeReserve:'context',ordinaryRequestChars}:{}),requestUtf8Bytes:Buffer.byteLength(JSON.stringify(messages)+JSON.stringify(requestTools)),responseChars:response===undefined?0:JSON.stringify(response).length,toolCalls:allCalls.map(c=>({name:c?.name})),stage:intentSkeleton?'intent_skeleton':'requirements',compilationStage:intentSkeleton?'intent_skeleton':'normal',scope:'requirements_candidate_only',...(requestAssembly?{contextAssembly:{schema:requestAssembly.schema,stage:requestAssembly.stage,mode:requestAssembly.mode,requestId:requestAssembly.requestId,assemblyHash:requestAssembly.assemblyHash,deliveryManifestHash:requestAssembly.deliveryManifestHash,contentIdentityHash:requestAssembly.contentIdentityHash,complete:requestAssembly.complete,status:requestAssembly.status,coverage:requestAssembly.coverage,deliveryManifest:requestAssembly.deliveryManifest,sentRefs:requestAssembly.sentRefs,sentRefCount:requestAssembly.sentRefs.length,requiredSourceRefs:requestAssembly.requiredSourceRefs,unreadGaps:requestAssembly.unreadGaps.slice(0,16),authority:requestAssembly.contextPlan.authority,deliveryVerified:deliveryCheck?deliveryCheck.verified:null,deliveryProblems:deliveryCheck?deliveryCheck.problems.slice(0,8):[]}}:{}),transportAttempts:transportAttempts.length,transportUsage:transportDeltaUsage,...(requestError?{error:{code:requestError.code??'MODEL_REQUEST_FAILED',message:String(requestError.message).slice(0,2000)}}:{})};
  trace.push(measured);onEvent('model_response',measured);
   // Accounting precedes cancellation/currentness checks so returned paid usage
   // and failed attempts remain visible in the HTTP run's event fallback.
   if(requestError)throw requestError;
    // Preserve every returned pending-mode input before cancellation, CAS,
    // local shell validation or publication can fail. Paid usage is already in
    // the report even when this mandatory immutable write itself fails.
    if(proposal?.pending)proposal.archiveResponse(response,requestHash);
   abort();assertCurrent();
  if(!allCalls.length){status=revision>initial.revision?'candidate_proposed':'needs_review';summary=content||'本轮结束，请检查候选和待澄清项。';break;}
  if(JSON.stringify(allCalls).length>100000)fail('REQUIREMENTS_RESPONSE_LIMIT','Model tool response exceeds bounded candidate size');
  // A pending proposal accepts one call per batch. Preserve and reject the
  // complete multi-call response before any read/edit executes, even if it
  // contains more calls than the remaining tool budget.
  let pending=proposal?.pending&&allCalls.length>1?allCalls:allCalls.slice(0,maxToolCalls-toolCalls);
  if(!proposal?.pending&&!requestWriteOnly&&canReserveWrites()){
   const readCapacity=Math.max(0,maxToolCalls-2-toolCalls),stop=pending.findIndex((call,index)=>call.name==='read_requirements_model'&&index>=readCapacity);
   if(stop>=0)pending=pending.slice(0,stop);
  }
   const batchStart=messages.length,repairMode=!!proposal?.pending;const batchIntentStage=intentSkeleton;let batchIntentUpserts=0,intentPublishedInBatch=false;let captureError=null,captureTransaction=null,repairedPublished=false,contextPublished=false;
   const repairBatch=repairMode&&pending.some(call=>call.name==='patch_requirements_model');
   messages.push({role:'assistant',content:content||null,tool_calls:pending.map((c,i)=>({id:c.id||`req-${calls}-${i}`,type:'function',function:{name:String(c.name),arguments:typeof c.arguments==='string'?c.arguments:JSON.stringify(c.arguments??{})}}))});
   let batchToolSucceeded=false;const batchFailures=[];
  for(const [index,call] of pending.entries()){
   abort();assertCurrent();toolCalls=Math.min(maxToolCalls,toolCalls+1);let output;
   const operationHash=hashBytes(typeof call.arguments==='string'?call.arguments:JSON.stringify(call.arguments??{}));
   try{
     if(repairMode&&allCalls.length!==1)fail(repairBatch?'PROPOSAL_EDIT_INVALID':'PROPOSAL_READ_INVALID',repairBatch?'Submit a repair edit as a single patch call':'Submit exactly one proposal read per batch');
    if(!requestTools.some(tool=>tool.function.name===call.name))fail('TOOL_FORBIDDEN','Only tools offered for this requirement request are permitted');
     let args;
     try{args=typeof call.arguments==='string'?JSON.parse(call.arguments):call.arguments??{};}
     catch(error){if(!repairMode&&initial.model.schema==='aisep-requirements-model/2'&&allCalls.length===1&&pending.length===1&&call.name==='patch_requirements_model'&&error instanceof SyntaxError)captureError=error;throw error;}
    const obligationPatch=call.name==='patch_requirements_model'&&!repairMode&&!intentSkeleton&&Array.isArray(args?.patches)&&args.patches.some(patch=>patch?.op==='propose-obligations');
    if(obligationPatch){
     if(args.action!=='patch'||!Array.isArray(args.patches)||args.patches.length!==1||args.patches[0].op!=='propose-obligations')fail('PROPOSE_OBLIGATIONS_INVALID','propose-obligations must be a single exact patch operation');
     if(args.expectedRevision!==revision)fail('REVISION_CONFLICT','Use the current session revision');
     const missing=initial.model.sources.filter(source=>!delivered(ranges.get(source.id),source.text.length)).map(source=>source.id);
     if(missing.length)fail('SOURCE_READ_REQUIRED','Retrieve every exact source page before proposing obligations: '+missing.join(', '));
     const applied=await proposeRequirementsObligations(projectDir,{expectedRevision:args.expectedRevision,obligations:args.patches[0].obligations});
     revision=applied.revision;
     output={revision,sourceCurrent:applied.sourceCurrent,changed:[{op:'propose-obligations'}],sourceObligations:{ledgerHash:applied.sourceObligations?.ledgerHash,counts:applied.sourceObligationEvaluation?.counts,assessment:applied.assessment},diagnostics:{total:0,items:[],more:false}};
     onEvent('requirements_model',{revision,action:'propose-obligations'});
    }else if(call.name==='read_requirements_model'){
       // N01: every sub-read for this single tool call comes from ONE snapshot. The object
       // page, its hash, the workset and the composed page all belong to the same revision.
       const readSnapshot=readRequirementsSnapshot(projectDir);
       const readModel=readSnapshot.view.model;
      if(!repairMode&&initial.model.schema==='aisep-requirements-model/2')args=normalizeObjectRead(args,readModel);
      if(readCompletionOnly){
       const progress=args.view==='object'?objectReadProgress(topObject(readModel,args.id)):null;
       if(!progress||completionVersions.get(args.id)!==progress.objectHash||progress.nextOffset!==(args.offset??0))fail('CONTEXT_READ_COMPLETION_REQUIRED','Read only a listed current object at its next missing offset, including earlier successful pages in this batch; attach paths to a missing page rather than repeating it');
      }
      if(!repairMode&&composed&&COMPOSED_READ_VIEWS.has(args.view)){
       output=readComposedView({snapshot:readSnapshot,args,modelView:readSnapshot.view});
       if(output.encoding==='json-fragment'){
        const kind=output.view==='bindings'?'bindings':COMPOSED_OBJECT_VIEWS[output.view];
        queuedComposedReads.push({kind,id:output.id,hash:output.objectHash,start:output.offset,end:output.offset+output.text.length});
       }else if(output.encoding==='json-directory')queuedComposedDirectories.add(output.collection);
      }else if(!repairMode&&initial.model.schema==='aisep-requirements-model/2'&&args.view==='workset'){
       if(!sourcesDelivered())fail('SOURCE_READ_REQUIRED','Deliver all exact sources in a preceding model request before reading a workset');
       output=readWorkset(readSnapshot.view,args);
       for(const object of output.objects){
        startedObjectReads.set(object.id,object.objectHash);
        if(objectRanges.has(object.id))queuedReads.push([object.id,0,object.totalChars]);
        queuedVersionReads.push([versionKey(object.id,object.objectHash),0,object.totalChars]);
        // Native workset values are the complete object, so the delivered page
        // identity is the whole current JSON with its stable object hash.
        queuedObjectPages.push({collection:object.collection,id:object.id,objectHash:object.objectHash,start:0,end:object.totalChars,textHash:object.objectHash,totalChars:object.totalChars});
       }
      }else output=repairMode?proposal.read(args):readRequirementsContext(projectDir,args);
       if(!repairMode&&args.view==='object'&&output.objectHash&&output.text.length&&topObject(readModel,args.id))startedObjectReads.set(args.id,output.objectHash);
       if(!repairMode&&((args.view==='source'&&ranges.has(args.id))||(args.view==='object'&&objectRanges.has(args.id))))queuedReads.push([args.id,output.offset,output.offset+output.text.length]);
       if(!repairMode&&args.view==='object'&&output.objectHash&&topObject(readModel,args.id)){
        queuedVersionReads.push([versionKey(args.id,output.objectHash),output.offset,output.offset+output.text.length]);
        queuedObjectPages.push({collection:collectionOf(readModel,args.id),id:args.id,objectHash:output.objectHash,start:output.offset,end:output.offset+output.text.length,textHash:hashBytes(output.text),totalChars:output.totalChars});
       }
    }else{
      if(repairMode){
       const edited=proposal.edit(args,{requestHash,assistantMessage:messages[batchStart],originalCallId:call.id||`req-${calls}-${index}`});
       if(edited.error)throw edited.error;
       args=edited.parsed;
       if(args?.expectedRevision!==proposalPins.revision)fail('REVISION_CONFLICT','The repaired proposal must retain its original revision');
       abort();assertCurrent();
      }
     const missing=initial.model.sources.filter(s=>!delivered(ranges.get(s.id),s.text.length)).map(s=>s.id);
     if(missing.length)fail('SOURCE_READ_REQUIRED',`Retrieve every exact source page before proposing: ${missing.join(', ')}`);
     // Composed specifications additionally expose the mechanical validate-candidate
     // transition to the model (it never approves) and keep the legacy patch path.
     const modelActionSet=composed?['patch','validate-candidate','migrate-specification']:['patch'];
     if(!modelActionSet.includes(args.action))fail('TOOL_FORBIDDEN','This session is initialized; only candidate patches are permitted');
     if(args.action!=='patch'){
      if(args.expectedRevision!==revision)fail('REVISION_CONFLICT','Use the current session revision');
      const body={action:args.action,expectedRevision:args.expectedRevision,...(args.specHash!==undefined?{specHash:args.specHash}:{}),...(args.sourceSetHash!==undefined?{sourceSetHash:args.sourceSetHash}:{})};
      const applied=await performRequirementsAction(projectDir,body);
      revision=applied.revision;
      const validation=applied.result?.validation??applied.validation??null;
      output={revision,sourceCurrent:applied.sourceCurrent,action:args.action,stage:applied.result?.stage??applied.stage??applied.composition?.stage??'draft',validation:validation?{schema:validation.schema,stage:validation.stage,publishable:validation.publishable===true,failedGates:validation.failedGates??[],specHash:validation.specHash??null}:null};
      onEvent('requirements_model',{revision,action:args.action});
     }else{
      if(batchIntentStage){
       if(batchIntentUpserts>0)fail('INTENT_STAGE_RESTRICTED','首阶段每个响应最多发布一个 patch 批次；已保存成功批次，不要再在同一响应再提交第二笔。');
       const patches=Array.isArray(args.patches)?args.patches:[];
       const invalid=patches.filter(patch=>!patch||patch.op!=='upsert'||!intentSkeletonCollections.includes(patch.collection));
       if(invalid.length)fail('INTENT_STAGE_RESTRICTED','意图骨架首阶段只允许 goals/roles/acceptance/questions 的 upsert；已拒绝 remove、其他集合或非法操作。');
       const upserts=patches.filter(patch=>patch&&patch.op==='upsert');
       if(!upserts.length)fail('INTENT_STAGE_RESTRICTED','意图骨架首阶段必须提交至少一个 upsert。');
       const totalUpserts=intentUpserts+batchIntentUpserts+upserts.length;
       if(totalUpserts>intentSkeletonMaxUpserts)fail('INTENT_STAGE_RESTRICTED','意图骨架首阶段累计最多 '+intentSkeletonMaxUpserts+' 项 upsert；当前批次后才允许进入普通编译。');
      }
     if(args.expectedRevision!==revision)fail('REVISION_CONFLICT','Use the current session revision');
     const unread=Array.isArray(args.patches)?[...new Set(args.patches.filter(p=>p&&['upsert','remove'].includes(p.op)).map(p=>p.op==='upsert'?p.value?.id:p.id).filter(id=>initialObjects.has(id)&&!delivered(objectRanges.get(id),initialObjects.get(id))))]:[];
     if(unread.length)fail('OBJECT_READ_REQUIRED',`Before changing existing stable IDs, retrieve every exact object page with view=object in a preceding model request: ${unread.join(', ')}`);
     // N01: one snapshot authorizes the model check and the composed read authority.
     const authoritySnapshot=readRequirementsSnapshot(projectDir);
     const currentModel=authoritySnapshot.view.model;
     const unreadCurrent=Array.isArray(args.patches)?args.patches.filter(p=>p&&['edit','propose-resolution'].includes(p.op)).filter(p=>{const object=topObject(currentModel,p.op==='edit'?p.id:p.questionId);return !currentRead(object)||(p.op==='edit'?p.baseObjectHash!==requirementObjectHash(object):p.questionHash!==questionResolutionQuestionHash(object));}).map(p=>p.id??p.questionId):[];
     if(unreadCurrent.length)fail('OBJECT_READ_REQUIRED',`Retrieve every exact current-hash top-level object page in a preceding model request before local editing or proposing a source resolution: ${unreadCurrent.join(', ')}`);
     if(composed){
      const composedPatches=Array.isArray(args.patches)?args.patches.filter(patch=>patch&&COMPOSED_PATCH_OPSET.has(patch.op)):[];
      if(composedPatches.length){
       const currentSpecification=authoritySnapshot.specification;
       if(!currentSpecification)fail('COMPOSITION_REQUIRED','This session lost its composed specification; refresh requirements');
       assertComposedReadAuthority({specification:currentSpecification,patches:composedPatches,readDelivered:composedReadDelivered,directoryDelivered:directory=>deliveredComposedDirectories.has(directory)});
      }
     }
     let applied;
     try{applied=await performRequirementsAction(projectDir,args);}
     catch(error){
      if(initial.model.schema==='aisep-requirements-model/2'&&!repairMode&&!batchIntentStage&&Array.isArray(args.patches)&&['REQUIREMENT_MODEL_INVALID','REQUIREMENTS_MODEL_INVALID','MODEL_INVALID'].includes(error.code)&&(error.diagnostics??[]).some(diagnostic=>['DUPLICATE_ID','REFERENCE_UNKNOWN','DUPLICATE_EFFECT'].includes(diagnostic.code)))captureTransaction={text:pending[index]?.arguments??call.arguments,error,originalCallId:call.id||`req-${calls}-${index}`,requestHash,originalRevision:revision};
      throw error;
     }
     revision=applied.revision;candidateCheck=checkCandidate(applied.model);
      // Keep pending repair behavior unchanged; normal v2 publishes get the refreshed deterministic agenda.
      const publishedSpecification=composed?(applied.receiptSpecification??null):null;
      const publishedAgenda=repairMode?null:buildCompilationAgendaForView({model:applied.model,questionDispositionEvaluation:applied.questionDispositionEvaluation,reviewReadiness:applied.reviewReadiness},composed?{specification:publishedSpecification}:{});
      if(!repairMode)questionContract=buildCompilationQuestions({model:applied.model,specification:publishedSpecification,questionDispositionEvaluation:applied.questionDispositionEvaluation,sourceObligationEvaluation:applied.sourceObligationEvaluation??null,agenda:publishedAgenda,toolFailures:batchFailures});
      const composedOps=Array.isArray(args.patches)?args.patches.filter(patch=>patch&&COMPOSED_PATCH_OPSET.has(patch.op)).map(patch=>patch.op):[];
      output={revision,sourceCurrent:applied.sourceCurrent,changed:args.patches.map(p=>({op:p.op,...(p.collection?{collection:p.collection,id:p.op==='upsert'?p.value.id:p.id}:p.questionId?{questionId:p.questionId}:{})})),counts:Object.fromEntries(Object.entries(applied.model).filter(([name,value])=>name!=='sources'&&Array.isArray(value)).map(([name,items])=>[name,items.length])),readiness:{specification:applied.compilation.readiness.specification.ready,simulation:applied.compilation.readiness.simulation.ready},...(applied.questionDispositions.length?{questionDispositions:{pending:applied.questionDispositionEvaluation.pendingSourceResolutions.map(p=>({id:p.id,questionId:p.questionId,proposalHash:p.proposalHash})),needsInformationQuestionIds:applied.questionDispositionEvaluation.needsInformationQuestionIds,reviewReady:applied.reviewReadiness.ready}}:{}),diagnostics:{total:applied.compilation.diagnostics.length,items:applied.compilation.diagnostics.slice(0,6).map(d=>({code:d.code,objectId:d.objectId})),more:applied.compilation.diagnostics.length>6},candidateCheck,...(publishedAgenda?{compilationAgenda:publishedAgenda}:{}),...(composed?{composition:{stage:applied.result?.stage??applied.stage??'draft',specHash:applied.result?.validation?.specHash??publishedSpecification?.identity?.specHash??null,publishable:applied.result?.validation?.publishable===true,composedOps,gateFailed:applied.result?.validation?.failedGates??[]}}:{})};
      if(batchIntentStage){
       batchIntentUpserts+=Array.isArray(args.patches)?args.patches.filter(patch=>patch&&patch.op==='upsert').length:0;
       intentPublishedInBatch=true;
       // Record the successful transaction immediately. A later abort/stale
       // check in this same response must not make the report deny a commit
       // that already reached disk.
       intentSkeletonInfo={...intentSkeletonInfo,stage:'normal',published:true,upsertsUsed:intentUpserts+batchIntentUpserts,switchedAtCall:calls,switchedAtRevision:revision};
      }
     onEvent('requirements_model',{revision,action:'patch'});
      if(repairMode)repairedPublished=true;
      if(contextWriteReserve)contextPublished=true;
     }
    }
    output={ok:true,data:output};batchToolSucceeded=true;
   }catch(error){
    if(repairMode)proposal.setError(error);
    const repair=repairHint(error,initial.model.schema);output={ok:false,code:error.code??'REQUIREMENTS_TOOL_INVALID',error:String(error.message).slice(0,2000),...(error.diagnostics?{diagnostics:error.diagnostics.slice(0,6)}:{}),...(repair?{repair}:{})};
    // Keep only the stable parts of a rejection for the no-progress fingerprint;
    // the free-form message is preserved in the tool result for the model.
    batchFailures.push({ok:false,code:output.code,diagnostics:output.diagnostics,repairReason:repair?.reason,operationHash});
    if(['REVISION_CONFLICT','REQUIREMENTS_SOURCE_STALE','PROPOSAL_ARCHIVE_FAILED','stopped'].includes(error.code)){
     if(repairMode&&error.code!=='PROPOSAL_ARCHIVE_FAILED')proposal.archiveAttempt([...messages.slice(batchStart),{role:'tool',tool_call_id:call.id||`req-${calls}-${index}`,content:JSON.stringify({...output,budget:budget()})}],{requestHash,modelResponse:response});
     throw error;
    }
   }
   output.budget=budget();
   const encoded=JSON.stringify(output);messages.push({role:'tool',tool_call_id:call.id||`req-${calls}-${index}`,content:encoded});
   onEvent('requirements_compiler_tool',{name:call.name,ok:output.ok,resultChars:encoded.length});
  }
   if(intentPublishedInBatch){
    intentUpserts=batchIntentUpserts;
    intentSkeleton=false;
    requestToolSet=tools;
    intentSkeletonInfo={...intentSkeletonInfo,stage:'normal',published:true,upsertsUsed:intentUpserts,switchedAtCall:calls,switchedAtRevision:revision};
    messages[0]={role:'system',content:compilationSystem(initial.model.schema)};
    messages.push({role:'user',content:JSON.stringify({compilationStage:{stage:'normal',instruction:'意图骨架首阶段已完成并保存候选；继续普通编译，沿用同一预算。'}})});
   }
   if(captureTransaction&&captureTransaction.originalRevision===revision&&!proposal){
    const current=readRequirementsModel(projectDir);
    proposalPins={revision,sourceSnapshotHash:hashBytes(JSON.stringify(current.model.sources))};
    proposal=createProposalRepair(projectDir,{schema:current.model.schema,revision,model:current.model,sources:current.model.sources});
    const error=captureTransaction.error;
    proposal.capture({text:captureTransaction.text,error,diagnostic:{code:error.code??'REQUIREMENT_MODEL_INVALID',message:String(error.message).slice(0,300),position:null,diagnostics:(error.diagnostics??[]).slice(0,6)},messagePair:messages.slice(batchStart),originalCallId:captureTransaction.originalCallId,requestHash:captureTransaction.requestHash,originalRequest:JSON.parse(serializedRequest),modelResponse:response});
    messages[0]={role:'system',content:proposalRepairSystem};
    receiptIndex=batchStart;messages.splice(batchStart,messages.length-batchStart,{role:'user',content:JSON.stringify(proposal.compactReceipt())});
   }else if(captureError){
    const current=readRequirementsModel(projectDir);abort();assertCurrent();
    proposalPins={revision,sourceSnapshotHash:hashBytes(JSON.stringify(current.model.sources))};
    proposal=createProposalRepair(projectDir,{schema:current.model.schema,revision,model:current.model,sources:current.model.sources});
    proposal.capture({text:pending[0].arguments,error:captureError,messagePair:messages.slice(batchStart),originalCallId:pending[0].id||`req-${calls}-0`,requestHash,originalRequest:JSON.parse(serializedRequest),modelResponse:response});
    messages[0]={role:'system',content:proposalRepairSystem};
    receiptIndex=batchStart;messages.splice(batchStart,messages.length-batchStart,{role:'user',content:JSON.stringify(proposal.compactReceipt())});
   }else if(repairMode){
    proposal.archiveBatch(messages.slice(batchStart),{requestHash,modelResponse:response});messages.splice(batchStart);
    messages[receiptIndex]={role:'user',content:JSON.stringify(proposal.compactReceipt())};
   }
   if(repairedPublished){status='candidate_proposed';summary=`显式提案文本修复已保存候选修订 ${revision}，仍待人工审查。`;proposalPins=null;break;}
  // N01: the end-of-batch question contract reads ONE snapshot as well.
  const latestSnapshot=readRequirementsSnapshot(projectDir);
  const latestView=latestSnapshot.view,needsInformation=new Set(latestView.questionDispositionEvaluation?.needsInformationQuestionIds??latestView.model.questions.filter(q=>q.blocking&&!q.answer).map(q=>q.id));
  const newQuestions=latestView.model.questions.filter(q=>needsInformation.has(q.id)&&!initialQuestionIds.has(q.id));
  if(batchFailures.length)priorToolFailures=batchFailures.slice(0,4);
  if(newQuestions.length||batchFailures.length){
   const latestSpecification=composed?latestSnapshot.specification:null;
   const latestAgenda=buildCompilationAgendaForView(latestView,composed?{specification:latestSpecification}:{});
   questionContract=buildCompilationQuestions({model:latestView.model,specification:latestSpecification,questionDispositionEvaluation:latestView.questionDispositionEvaluation,sourceObligationEvaluation:latestView.sourceObligationEvaluation,agenda:latestAgenda,toolFailures:[...roundPriorToolFailures,...batchFailures]});
  }
  const newQuestionIds=new Set(newQuestions.map(question=>question.id));
  const classifiedNewQuestions=newQuestions.length?questionContract.items.filter(item=>item.questionId&&newQuestionIds.has(item.questionId)):[];
  const userQuestions=classifiedNewQuestions.filter(item=>item.kind==='missing_policy'&&item.userAnswerRequired===true);
  const nonUserQuestions=classifiedNewQuestions.filter(item=>item.userAnswerRequired!==true);
  if(nonUserQuestions.length)repeatedQuestions=[...repeatedQuestions,...nonUserQuestions.map(item=>({id:item.id,kind:item.kind,questionId:item.questionId,action:item.action,priority:item.priority,summary:item.summary}))];
  if(userQuestions.length){status='needs_clarification';summary=`已保存本轮候选及 ${userQuestions.length} 个来源未回答的关键业务问题。请先回答，再继续细化需求；重复提问、待审解释、编译器/工具故障均不作为用户问题（见 questionContract）。当前候选尚未完成审查。`;break;}
  if(contextPublished){status='candidate_proposed';summary=`已在上下文写入预留内保存候选修订 ${revision}，仍待人工审查。`;break;}
   const latestEvaluation=latestView.questionDispositionEvaluation??{};
   const failureFingerprint=batchFailures.length?toolFailureFingerprint({failures:batchFailures,proposalHash:proposal?.current?.proposalHash??null}):null;
   requestHistory.push({diagnosticKey:failureFingerprint?.key??null,published:revision>loopStartRevision,toolSucceeded:batchToolSucceeded,coverageGrew:deliveredReadSegments()>loopStartReadSegments,newPendingInterpretation:(latestEvaluation.pendingSourceResolutions?.length??0)>loopStartPendingInterpretations,newQuestion:latestView.model.questions.some(question=>!loopStartQuestionIds.has(question.id))});
   // Keep the inherited four-record observation window; stop only when the two
   // most recent rounds share one stable tool-failure identity and neither round
   // showed any progress. Repair mode gets no exemption.
   if(requestHistory.length>=4&&toolCalls<maxToolCalls&&failureFingerprint&&evaluateNoProgress({history:requestHistory}).stop){
    const continueWhen=['读取尚未实际送达的新来源页或对象页','修复另一个对象/路径（操作身份必须不同）','成功发布一个合法候选','新增待审来源解释或新的关键问题','由维护者调整本轮预算后重新发起编译'];
    status='no_progress';
    noProgressInfo={schema:NO_PROGRESS_SCHEMA,diagnosticKey:failureFingerprint.key,code:failureFingerprint.code,...(failureFingerprint.repairReason?{repairReason:failureFingerprint.repairReason}:{}),...(failureFingerprint.diagnosticCode?{diagnosticCode:failureFingerprint.diagnosticCode}:{}),objectId:failureFingerprint.objectId||null,path:failureFingerprint.path||null,proposalHash:failureFingerprint.proposalHash,repeatedRounds:2,publishedRevision:revision,continueWhen};
    summary=`连续两轮相同工具诊断且没有新增精读、没有发布、没有新问题、没有待审来源解释，停止空转并保留已保存候选。诊断：${failureFingerprint.code}${failureFingerprint.diagnosticCode?`/${failureFingerprint.diagnosticCode}`:''}；对象：${failureFingerprint.objectId||'（无）'}；路径：${failureFingerprint.path||'（无）'}。可继续条件：${continueWhen.join('；')}。`;
    break;
   }
 }
  abort();assertCurrent();return result();
 }catch(error){
  status=signal?.aborted||error?.code==='stopped'?'stopped':'failed';
  summary=status==='stopped'?'需求梳理已停止，已保存候选仍可审查。':`需求梳理失败，已保存候选仍可审查：${String(error?.message??error)}`;
  // Keep the original error identity/code for existing CAS and cancellation
  // callers, while exposing accounting collected before the failing check.
  error.compilationReport=result();
  throw error;
 }
}














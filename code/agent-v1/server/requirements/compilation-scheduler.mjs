// Mechanical work-order scheduler. It only orders already-bounded compiler reads
// and patches; it grants no source/object read authority and never fabricates expect.
//
// T06b: the deterministic priority is
//   repair (structure/type rejection) -> declared capability scenarios/observations
//   -> core unmapped obligations/plans -> quality-measurement preparation
//   -> business clarification -> stop.
// `buildCompilationRequestPlan` turns the plan into the exact tool set + instruction
// that the compiler request builder sends with the next provider request; the plan
// is never report-only. `stop` opens no new gap-driving request.
export const WORK_PLAN_SCHEMA='aisep-requirements-compilation-work-plan/1';
export const REQUEST_PLAN_SCHEMA='aisep-requirements-compilation-request-plan/1';
export const NO_PROGRESS_SCHEMA='aisep-requirements-compilation-no-progress/1';
const COLLECTIONS=['goals','terms','roles','entities','actions','constraints','qualities','questions','acceptance','scenarios'];
const missingActions=agenda=>agenda?.missingActions?.items??[];
const missingQueryObservations=agenda=>agenda?.missingQueryObservations?.items??[];
const unmappedClauses=agenda=>agenda?.unmappedClauses?.items??[];
const unmappedPlans=agenda=>agenda?.unmappedPlans?.items??[];
const qualityMeasurementGaps=agenda=>agenda?.qualityMeasurementGaps?.items??[];
const needsInformation=agenda=>agenda?.needsInformation?.items??[];
export function actionDependencyWorkSet(model,actionId,{maxObjects=4,maxChars=16000}={}){
 const byId=new Map();for(const collection of COLLECTIONS)for(const item of model?.[collection]??[])byId.set(item.id,{collection,id:item.id,value:item});
 const action=byId.get(actionId);if(!action)return {objects:[],truncated:false,reason:'action_not_declared'};
 const objects=[],seen=new Set();let truncated=false;
 const add=object=>{if(!object||seen.has(object.id))return;if(objects.length>=maxObjects){truncated=true;return;}objects.push(object);seen.add(object.id);};
 add(action);
 const entity=[...byId.values()].find(item=>item.collection==='entities'&&item.id===action.value.entityId);add(entity);
 for(const role of action.value.allowedRoles??[])add([...byId.values()].find(item=>item.collection==='roles'&&item.id===role));
 for(const expression of [action.value.guard,...(action.value.effects??[]).map(effect=>effect.value),...(action.value.notices??[]).map(notice=>notice.message)]){const stack=[expression];while(stack.length){const current=stack.pop();if(!current||typeof current!=='object')continue;if(current.op==='field'&&current.id)add([...byId.values()].find(item=>item.collection==='entities'&&(item.value.fields??[]).some(fieldDef=>fieldDef.id===current.id)));for(const child of Object.values(current))if(child&&typeof child==='object')stack.push(child);}}
 let chars=JSON.stringify(objects).length;
 while(chars>maxChars&&objects.length>0){objects.pop();truncated=true;chars=JSON.stringify(objects).length;}
 return {objects,truncated,chars,reason:objects.length?'bounded_action_dependency':'object_exceeds_limit'};
}
export function buildCompilationWorkPlan({model,agenda,proposal=null,currentStage='normal',now=new Date(),deadlineAt,limits={maxCalls:10,maxToolCalls:24,maxContextChars:60000},calls=0,toolCalls=0,contextChars=0,composed=false}){
 const nowMs=new Date(now).getTime(),deadlineMs=deadlineAt===undefined?nowMs+90000:new Date(deadlineAt).getTime();
 const remainingMs=Math.max(0,deadlineMs-nowMs);
 const remaining={modelCalls:Math.max(0,(limits.maxCalls??10)-calls),toolCalls:Math.max(0,(limits.maxToolCalls??24)-toolCalls),contextChars:Math.max(0,(limits.maxContextChars??60000)-contextChars),deadlineAt:deadlineAt===undefined?new Date(deadlineMs).toISOString():deadlineAt,remainingMs};
 if(proposal?.pending)return {schema:WORK_PLAN_SCHEMA,mode:'repair',priority:1,actionId:null,workSet:null,questions:[],reason:'repair_before_new_work',remaining,deadlineProtected:remainingMs>=10000};
 if(remainingMs<=0||remaining.modelCalls===0||remaining.toolCalls===0||remaining.contextChars===0)return {schema:WORK_PLAN_SCHEMA,mode:'stop',priority:0,actionId:null,workSet:null,questions:[],reason:'budget_or_deadline_exhausted',remaining,deadlineProtected:false};
 const missing=missingActions(agenda);
 if(missing.length){const workSet=actionDependencyWorkSet(model,missing[0].actionId);const mode=remainingMs<10000?'preserve_partial':'cover_action';return {schema:WORK_PLAN_SCHEMA,mode,priority:2,actionId:missing[0].actionId,workSet,questions:[],objectIds:[missing[0].actionId],reason:mode==='preserve_partial'?'deadline_under_10s':'declared_action_missing_scenario',remaining,deadlineProtected:remainingMs>=10000,...(composed?{composed:true}:{})};}
 const observations=missingQueryObservations(agenda);
 if(observations.length){const first=observations[0];return {schema:WORK_PLAN_SCHEMA,mode:'cover_observation',priority:2,actionId:null,queryId:first.queryId,objectIds:[first.queryId],workSet:null,questions:[],observation:first.observableExample??null,reason:'declared_query_missing_observation',remaining,deadlineProtected:remainingMs>=10000,...(composed?{composed:true}:{})};}
 const unmapped=(unmappedClauses(agenda));
 const plans=(unmappedPlans(agenda));
 if(unmapped.length||plans.length)return {schema:WORK_PLAN_SCHEMA,mode:'cover_clause',priority:3,actionId:null,workSet:null,questions:[],objectIds:[...new Set([...unmapped.map(item=>item.obligationId),...plans.map(item=>item.objectId)].filter(Boolean))].slice(0,8),reason:'unmapped_source_clause_or_plan',remaining,deadlineProtected:remainingMs>=10000,...(composed?{composed:true}:{})};
 const measurements=qualityMeasurementGaps(agenda);
 if(measurements.length)return {schema:WORK_PLAN_SCHEMA,mode:'prepare_measurement',priority:3,actionId:null,workSet:null,questions:[],objectIds:[...new Set(measurements.map(item=>item.qualityId).filter(Boolean))].slice(0,8),reason:'quality_measurement_preparation_incomplete',remaining,deadlineProtected:remainingMs>=10000,...(composed?{composed:true}:{})};
 const questions=needsInformation(agenda);
 if(questions.length)return {schema:WORK_PLAN_SCHEMA,mode:'clarify',priority:4,actionId:null,workSet:null,questions,reason:'necessary_missing_policy',remaining,deadlineProtected:remainingMs>=10000,...(composed?{composed:true}:{})};
 return {schema:WORK_PLAN_SCHEMA,mode:'stop',priority:5,actionId:null,workSet:null,questions:[],reason:'no_ready_work',remaining,deadlineProtected:remainingMs>=10000,...(composed?{composed:true}:{})};
}
const WORK_INSTRUCTIONS=Object.freeze({
 cover_action:'按 workPlan.actionId 先补该已声明动作的独立场景（含来源支持的 expect）。可用 read_requirements_model view=workset 精读 actionId 及其 entity/role/字段依赖；同一响应新读取不授权修改。',
 cover_observation:'按 workPlan.queryId 为该 query 建立独立可观察例：组合场景中的 query 步骤或可执行验收观察。只统计 query 名称/数量不算观察，也不得把运行 actual 回填成 expect。',
 cover_clause:'按 workPlan.objectIds 补齐未映射的来源义务/语义计划 typed 映射；自由文本摘要不能替代结构映射。缺来源就保留缺口，不猜政策。',
 prepare_measurement:'补齐质量测量准备：metric/operator/target/unit/workload/setup/procedure 与来源；status 只能由证据派生，不宣称已实测。',
 clarify:'只有来源未回答的真实业务政策才提出 blocking 问题；已有回答/待审来源解释/编译器或工具故障都不是用户政策问题。先尝试逐字来源解释，再问用户。',
 repair:'先按未发布提案修复工具修复该精确语法/结构错误；工具或结构故障不是用户政策问题，不猜测业务答案。',
});
/**
 * Turn a work plan into the exact provider-request contract. The compiler sends
 * `instruction`/`workPlan` in the next request (not just the report) and uses
 * `tools` to pick the offered tool set. `stop` returns openRequest:false: no new
 * gap-driving request is manufactured.
 */
export function buildCompilationRequestPlan({workPlan,composed=false}={}){
 const mode=workPlan?.mode??'stop';
 const bounded={schema:REQUEST_PLAN_SCHEMA,mode,priority:workPlan?.priority??0,reason:workPlan?.reason??null,actionId:workPlan?.actionId??null,queryId:workPlan?.queryId??null,objectIds:Array.isArray(workPlan?.objectIds)?workPlan.objectIds.slice(0,8):[],questions:Array.isArray(workPlan?.questions)?workPlan.questions.slice(0,8):[]};
 if(mode==='repair')return {...bounded,openRequest:true,tools:['read_requirements_model','patch_requirements_model'],instruction:WORK_INSTRUCTIONS.repair};
 if(mode==='stop')return {...bounded,openRequest:false,tools:[],instruction:'no_ready_work'===workPlan?.reason?'确定性缺口清单已无工作；不要再开缺口驱动请求，只保留已保存候选与待审项。':'预算/时限已耗尽；不要再开请求。'};
 const workModes=['cover_action','cover_observation','cover_clause','prepare_measurement','clarify','preserve_partial'];
 if(!workModes.includes(mode))return {...bounded,openRequest:false,tools:[],instruction:'未知工作模式：保守停止，不新开请求。'};
 return {...bounded,openRequest:true,tools:['read_requirements_model','patch_requirements_model'],instruction:WORK_INSTRUCTIONS[mode]??WORK_INSTRUCTIONS.cover_action};
}
const boundedText=(value,limit)=>typeof value==='string'?value.slice(0,limit):'';
/**
 * Stable identity of this request's failed tool calls. It is built only from the
 * failure code, the bounded diagnostic target (code/objectId/path), the identity
 * of the attempted operation and the unpublished-proposal identity. Error text,
 * timestamps and paid-usage details never enter the key, so repeating the exact
 * same failed edit keeps the same key instead of looking like progress.
 */
export function toolFailureFingerprint({failures=[],proposalHash=null}={}){
 const entries=[];
 for(const failure of Array.isArray(failures)?failures:[]){
  if(!failure||typeof failure!=='object'||failure.ok===true)continue;
  const diagnostic=(Array.isArray(failure.diagnostics)?failure.diagnostics:[]).find(item=>item&&typeof item==='object');
  entries.push({
   code:boundedText(failure.code||'REQUIREMENTS_TOOL_INVALID',80),
   repairReason:boundedText(failure.repairReason??failure.repair?.reason,80),
   diagnosticCode:boundedText(diagnostic?.code,80),
   objectId:boundedText(diagnostic?.objectId,128),
   path:boundedText(diagnostic?.path,200),
   operationHash:/^[a-f0-9]{64}$/.test(String(failure.operationHash??''))?String(failure.operationHash).slice(0,16):'',
  });
 }
 if(!entries.length)return null;
 const identity=entry=>[entry.code,entry.repairReason,entry.diagnosticCode,entry.objectId,entry.path,entry.operationHash].join('|');
 entries.sort((left,right)=>{const a=identity(left),b=identity(right);return a<b?-1:a>b?1:0;});
 const head=entries[0],hash=proposalHash===null||proposalHash===undefined?null:String(proposalHash).slice(0,128);
 return {key:`${identity(head)}#${hash??'-'}`,code:head.code,repairReason:head.repairReason,diagnosticCode:head.diagnosticCode,objectId:head.objectId,path:head.path,proposalHash:hash,failures:entries.length};
}
export function evaluateNoProgress({history=[]}={}){
 const last=history.at(-1),previous=history.at(-2);
 if(!last||!previous)return {stop:false,reason:null};
 const nonprogress=entry=>!entry?.published&&!entry?.coverageGrew&&!entry?.newPendingInterpretation&&!entry?.newQuestion&&!entry?.toolSucceeded;
 // An absent/blank key means this request did not record a stable tool failure;
 // only a repeated, explicitly identified failure may stop the loop.
 const hasKey=entry=>typeof entry?.diagnosticKey==='string'&&entry.diagnosticKey.length>0;
 const same=hasKey(last)&&hasKey(previous)&&last.diagnosticKey===previous.diagnosticKey;
 if(same&&nonprogress(last)&&nonprogress(previous))return {stop:true,reason:'no_progress'};
 return {stop:false,reason:null};
}
export function cancelledContinuation({lastPublishedRevision,nextHttp=false}={}){
 return {cancelled:true,revision:lastPublishedRevision,readAuthorityInherited:false,nextHttpBudgetSeparate:nextHttp,note:'Only saved candidates remain; a new HTTP compile re-reads and re-pays.'};
}

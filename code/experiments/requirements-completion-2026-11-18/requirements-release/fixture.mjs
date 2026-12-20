import {canonicalHash} from '../../../agent-v1/server/requirements/identity.mjs';
import {compileDraft} from '../../../agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {splitInputClauses} from '../../../agent-v1/server/requirements/space/drafting/draft-schema.mjs';
import {materializeCandidate} from '../../../agent-v1/server/requirements/space/materialize.mjs';
import {spaceIdentity} from '../../../agent-v1/server/requirements/space/schema.mjs';

export const WHEN = '2026-11-18T04:00:00.000Z';
const actionId = 'action.receivable.post';
const queryId = 'query.receivable.details';
const fieldId = 'field.receivable.entries';
const role = 'role.accountant';
const source = 'source.specification';
const qualityId = 'quality.receivable.details-latency';
const measureId = 'measure.receivable.details-latency';
const inputField = 'posting.reference';
const pageSize = 'paging.limit';
const acceptanceId = 'acceptance.receivable.readback';
const operationText = '财务人员登记应收单号后可回看该单号。';
const performanceText = '在固定的 4 核 CPU、8 GiB 内存验证环境中，使用 100000 条应收记录和 20 个并发只读用户，应收明细分页查询每页 50 条的 P95 响应时间不超过 2 秒，在实际系统验证阶段使用固定数据集与负载脚本测量并保存报告。';
const inputText = `${operationText}\n${performanceText}`;
const setup = '固定 4 核 CPU、8 GiB 内存验证环境';
const workload = '100000 条应收记录、20 个并发只读用户、每页 50 条';
const method = '在实际系统验证阶段运行固定数据集与负载脚本，记录端到端响应时间 P95 并保存报告';
const quality = {id:qualityId, text:performanceText, target:{metric:'p95-response-time', operator:'lte', value:2, unit:'s'},
  verification:{method:'measurement', procedure:method}, condition:`${setup}，${workload}`, validationStage:'stage.system-validation', sourceIds:[source]};

function plan(clause, obligationId, mappings, operationId) {
  const raw = {sourceId:source, start:clause.start, end:clause.end, text:clause.text};
  const slot = name => mappings.some(mapping => mapping.slot === name) ? [{text:clause.text, sourceSpans:[raw], interpretationIds:[]}] : [];
  return {schema:'aisep-rdl-semantic-plan/1', id:`plan.${obligationId}`, obligationIds:[obligationId], sourceSpans:[raw],
    actorIds:[role], operationId, slots:Object.fromEntries(['allows','writes','preserves','observes','exceptions'].map(name => [name, slot(name)])), mappings};
}

function ui(id, kind, targetObjectId, extra) {
  return {schema:'aisep-rdl-presentation-binding/1', id, kind, controlId:`control.${id}`, targetObjectId,
    actionId:kind === 'command-form' ? targetObjectId : null, queryId:kind === 'query-list' ? targetObjectId : null,
    inputFields:[], resultFields:[], columnFieldIds:[], messageEntries:[], ...extra};
}

export function exampleInput() {
  const spaceResult = compileDraft({
    schema:'aisep-rdl-space-draft/1', title:'应收账款回看', domain:'receivables', summary:operationText,
    inputText, clauses:splitInputClauses(inputText).map((clause,index) => ({text:clause.text,
      kind:index === 0 ? 'behavior' : 'quality', targetStage:index === 0 ? 'behavior' : 'system'})),
    sources:[{id:source, kind:'user_stated', text:inputText}],
    scope:{description:operationText, deliveryCapabilities:['登记应收','回看明细']},
    entities:[{id:'entity.receivable', name:'应收账款', fields:[{id:fieldId, name:'应收明细', type:'list',
      element:{fields:[{id:'reference', type:'text'}]}, default:[]}]}],
    roles:[{id:role, name:'财务人员'}], policyFacts:[],
    capabilities:[{id:'capability.receivable.post', kind:'fact.persist', targetId:'entity.receivable'},
      {id:'capability.receivable.query', kind:'fact.observe', targetId:'entity.receivable'}],
    actions:[{id:actionId, name:'登记应收', entityId:'entity.receivable', allowedRoles:[role],
      inputFields:[{id:inputField, name:'应收单号', type:'text'}],
      effects:[{fieldId, expr:{appendRecord:{reference:{input:inputField}}}}]}],
    queries:[{id:queryId, name:'应收明细', sourceFieldId:fieldId, allowedRoles:[role], orderByFieldId:'reference'}],
    scenarios:[{id:'trajectory.receivable.post', name:'登记应收并回看', initial:{[fieldId]:[]},
      steps:[{id:'step.post', label:'登记 AR-001', actionId, input:{[inputField]:'AR-001'}}]}],
    invariants:[], qualities:[quality], holes:[], knowledge:[], notes:[],
  }, {now:WHEN});
  const {space} = spaceResult;
  if (!space) throw new Error(JSON.stringify(spaceResult.diagnostics));
  const query = space.base.model.queries[0];
  query.inputFields.push({id:pageSize, name:'每页数量', valueType:{kind:'integer',unit:'1'}, nullable:false, nonEmpty:false, sourceRefs:[source]});
  query.window.limitInputId = pageSize;
  space.base.model.acceptance.push({id:acceptanceId, text:'登记 AR-001 后，明细包含该单号；无权限不得查阅。',
    sourceRefs:[source], scenarioIds:[]});
  for (const obligation of space.sourceLedger.obligations) Object.assign(obligation, {status:'confirmed', reviewer:'user', reviewedAt:WHEN});
  refreshLedger(space);
  const candidate = materializeCandidate(space, {});
  const normalize = (slot,targetKind,objectId,path, acceptanceIds=[],observationIds=[]) => ({slot,targetKind,objectId,path,acceptanceIds,observationIds});
  const bindingContent = {title:'应收工作台呈现参考', surface:'登记表单、回看列表及权限拒绝', bindingIds:['bind.receivable.post','bind.receivable.list']};
  return {space, candidate, confirmation:confirmationFor(space), handoff:{
    capabilityIds:['capability.receivable.post', 'capability.receivable.query'],
    capabilityBindings:{'capability.receivable.post':[actionId], 'capability.receivable.query':[queryId]},
    qualityStages:{[measureId]:'actual-system-validation'},
    permissionAcceptance:[{operationId:queryId, obligationId:space.sourceLedger.obligations[0].id,
      acceptanceId, allowedRoleIds:[role], deniedActorRoles:[[]]}],
    presentationReference:{id:'presentation.receivable', version:'1', content:bindingContent, hash:canonicalHash(bindingContent)},
    specification:{
      semanticPlans:[
        plan(space.sourceLedger.clauses[0], space.sourceLedger.obligations[0].id, [
          normalize('writes','command',actionId,'/effects/0',[acceptanceId]),
          normalize('observes','query',queryId,'/projection',[acceptanceId],[queryId]),
        ], actionId),
        plan(space.sourceLedger.clauses[1], space.sourceLedger.obligations[1].id, [
          normalize('observes','quality',qualityId,'/target/value'),
        ], qualityId),
      ],
      scenarios:[{schema:'aisep-rdl-scenario/2', id:'scenario.receivable.post-readback', name:'隔离登记、回看、权限拒绝',
        sourceRefs:[source], acceptanceIds:[acceptanceId], initialWorld:{[fieldId]:[]}, steps:[
          {id:'scenario-step.receivable.post', kind:'command', actionId, actorRoles:[role], input:{[inputField]:'AR-001'},
            expect:{status:'allowed', state:{[fieldId]:[{reference:'AR-001'}]}, reasonCodes:[]}},
          {id:'scenario-step.receivable.read', kind:'query', queryId, actorRoles:[role], actorId:null, input:{[pageSize]:50},
            expect:{status:'allowed', rows:[{reference:'AR-001'}], reasonCodes:[], worldUnchanged:true}},
          {id:'scenario-step.receivable.deny', kind:'query', queryId, actorRoles:[], actorId:null, input:{[pageSize]:50},
            expect:{status:'denied', rows:null, reasonCodes:['ROLE_DENIED'], worldUnchanged:true}},
        ]}],
      presentationBindings:[
        ui('bind.receivable.post','command-form',actionId,{inputFields:[{controlId:'control.receivable.reference', inputFieldId:inputField, control:'text'}]}),
        ui('bind.receivable.list','query-list',queryId,{inputFields:[{controlId:'control.receivable.page-size', inputFieldId:pageSize, control:'number'}],
          resultFields:[{controlId:'control.receivable.reference-column',fieldId:'reference', control:'text'}],columnFieldIds:['reference']}),
      ],
      qualityMeasurements:[{schema:'aisep-rdl-quality-measurement/1', id:measureId, qualityId,
        metric:quality.target.metric, operator:'lte', target:2, unit:'s',
        workload, setup, procedure:method,
        environmentEvidence:[], sourceRefs:[source], status:'pending_implementation_validation'}],
      provenance:{schema:'aisep-rdl-provenance/1', obligations:null, interpretations:[], sourceRelations:[]},
    },
  }};
}

export function addOutsidePackagingScenario({space, handoff}) {
  const outsideField = 'field.packaging.entries';
  const outsideAction = 'action.packaging.record';
  const outsideInput = 'packaging.reference';
  const model = space.base.model;
  const entity = structuredClone(model.entities[0]);
  Object.assign(entity, {id:'entity.packaging', name:'包装'});
  entity.fields[0].id = outsideField;
  model.entities.push(entity);
  const action = structuredClone(model.actions[0]);
  Object.assign(action, {id:outsideAction, name:'登记包装', entityId:entity.id});
  action.inputFields[0].id = outsideInput;
  const replace = value => JSON.parse(JSON.stringify(value).replaceAll(fieldId, outsideField).replaceAll(inputField, outsideInput));
  action.effects = replace(action.effects);
  model.actions.push(action);
  const outsideAcceptance = 'acceptance.packaging.record';
  model.acceptance.push({...structuredClone(model.acceptance[0]), id:outsideAcceptance, text:'Packaging record is stored.'});
  const initialWorld = {[fieldId]:[], [outsideField]:[]};
  handoff.specification.scenarios[0].initialWorld = structuredClone(initialWorld);
  const step = replace(handoff.specification.scenarios[0].steps[0]);
  Object.assign(step, {id:'scenario-step.packaging.record', actionId:outsideAction});
  handoff.specification.scenarios.push({schema:'aisep-rdl-scenario/2', id:'scenario.packaging.record',
    name:'登记包装', sourceRefs:[source], acceptanceIds:[outsideAcceptance], initialWorld, steps:[step]});
}

export function confirmationFor(space, id = 'baseline.receivables.1') {
  return {id, acceptedBy:'user', confirmedAt:WHEN, workingRevision:space.revision, workingHash:spaceIdentity(space).spaceHash};
}

export function refreshLedger(space) {
  const {inputTextHash, clauses, obligations} = space.sourceLedger;
  space.sourceLedger.coverageHash = canonicalHash({inputTextHash, clauses, obligations});
}



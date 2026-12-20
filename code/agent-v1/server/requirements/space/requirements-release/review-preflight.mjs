import {ID_PATTERN,inspectJSON,validateStructure} from '../../../dsl/schema.mjs';
import {canonicalHash} from '../../identity.mjs';
import {modelSchemaV2} from '../../model.mjs';
import {validatePresentationBindings} from '../../presentation-bindings.mjs';
import {validateQualityMeasurements} from '../../quality-measurement.mjs';
import {validateQueryExpression} from '../../query-expressions.mjs';
import {scenarioV2Schema} from '../../scenario-v2.mjs';
import {validateSemanticPlans} from '../../semantic-plan.mjs';
import {validateRequirementSpecification} from '../../specification.mjs';
import {candidateDefaults,isHoleActive} from '../materialize.mjs';
import {FUTURE_STAGE,futureValidationFor,indexById,list,qualityFor,record,same,scopeFor,sourceFor,releaseSourceLedger,releaseSemanticObligationIds} from './contracts.mjs';
import {checkPermissionAcceptance} from './permissions.mjs';
import {resolveScenarioApplicability} from './scenario-applicability.mjs';
import {checkConditionalScenarioCoverage} from './scenario-coverage.mjs';

const id = {type:'string',pattern:ID_PATTERN};
const text = {type:'string',minLength:1,pattern:'\\S'};
const array = items => ({type:'array',items});
const ids = {...array(id),uniqueItems:true};
const closed = (properties,optional = []) => ({type:'object',properties,additionalProperties:false,
  required:Object.keys(properties).filter(key => !optional.includes(key))});
const futureEntry = closed({id,kind:{enum:['production-persistence','external-integration','concurrent-load','deployment-performance']},
  targetIds:{...ids,minItems:1},sourceIds:{...ids,minItems:1},sourceObligationIds:{...ids,minItems:1},environment:text,method:text,criterion:text},['sourceObligationIds']);
const permissionEntry = closed({operationId:id,obligationId:id,acceptanceId:id,access:{enum:['restricted','public']},
  allowedRoleIds:ids,deniedActorRoles:{...array(ids),uniqueItems:true}},['access']);
const proposalSchema = closed({acceptance:{...array(modelSchemaV2.properties.acceptance.items),minItems:1,maxItems:128},
  capabilityIds:{...ids,minItems:1},capabilityBindings:{type:'object',additionalProperties:{...ids,minItems:1}},
  specification:closed({semanticPlans:{type:'array'},scenarios:{type:'array'},presentationBindings:{type:'array'},
    qualityMeasurements:{type:'array'},provenance:{type:'object'}}),
  permissionAcceptance:array(permissionEntry),sourceInputText:text,sourceClassifications:{type:'object'},
  interactionRecords:{type:'array'},futureValidation:array(futureEntry),referenceReview:{type:'object'}},
['capabilityBindings','permissionAcceptance','sourceInputText','sourceClassifications','interactionRecords','futureValidation','referenceReview']);
const pointer = key => String(key).replaceAll('~','~0').replaceAll('/','~1');
const specPath = path => `/specification${path ?? ''}`;
const reviewCodes = new Set(['RELEASE_SOURCE_REVIEW_REQUIRED','RELEASE_PERMISSION_PUBLIC_REVIEW_REQUIRED',
  'RELEASE_PERMISSION_POLICY_REVIEW_REQUIRED','RELEASE_REFERENCE_UNRESOLVED_REVIEW_REQUIRED']);
const blankProvenance = {schema:'aisep-rdl-provenance/1',obligations:null,interpretations:[],sourceRelations:[]};

function addNative(diagnostics,add,prefix = '') {
  for (const issue of diagnostics) if (issue.severity !== 'warning') add(issue.code,`${prefix}${issue.path ?? ''}`,issue.message,
    issue.objectId ? {objectId:issue.objectId} : {});
}

function checkValues(entries,fields,path,add,{requireAll = false} = {}) {
  if (!record(entries)) return;
  const byId = indexById(fields);
  for (const [key,value] of Object.entries(entries)) {
    const field = byId.get(key);
    const fieldPath = `${path}/${pointer(key)}`;
    if (!field) add('REVIEW_FIELD_UNKNOWN',fieldPath,`Unknown field ${key}`);
    else if (value === null) {
      if (!field.nullable) add('REVIEW_VALUE_INVALID',fieldPath,`Field ${key} does not allow null.`);
    } else {
      const result = validateQueryExpression({op:'literal',valueType:field.valueType,value});
      if ((field.nonEmpty && (value === '' || (Array.isArray(value) && value.length === 0)))
        || result.diagnostics.some(issue => issue.severity !== 'warning')) add('REVIEW_VALUE_INVALID',fieldPath,`Field ${key} must declare a value matching type ${field.valueType.kind}`);
    }
  }
  if (requireAll) for (const {id} of fields) if (!Object.hasOwn(entries,id)) add('REVIEW_FIELD_REQUIRED',`${path}/${pointer(id)}`,`Explicit field required: ${id}`);
}

export function checkScenarios(specification,add) {
  const {model,queryModule,scenarios} = specification;
  const sourceIds = new Set(model.sources.map(source => source.id));
  const roles = new Set(model.roles.map(role => role.id));
  const acceptance = new Set(model.acceptance.map(item => item.id));
  const actions = indexById(model.actions);
  const queries = indexById(list(queryModule?.queries));
  const fields = model.entities.flatMap(entity => entity.fields);
  const stepSchemas = scenarioV2Schema.properties.steps.items.oneOf;
  const known = (values,index,path,label) => list(values).forEach((value,offset) => {
    if (!index.has(value)) add('REVIEW_REFERENCE_UNKNOWN',`${path}/${offset}`,`Unknown ${label} ${String(value)}`);
  });
  for (const [index,scenario] of scenarios.entries()) {
    const path = `/specification/scenarios/${index}`;
    const steps = list(scenario?.steps);
    const shape = validateStructure(record(scenario) && Array.isArray(scenario.steps) ? {...scenario,steps:[]} : scenario,scenarioV2Schema,path);
    addNative(shape,add);
    if (shape.length) continue;
    if (!steps.length || steps.length > scenarioV2Schema.properties.steps.maxItems) add('REVIEW_SCENARIO_STEPS_INVALID',`${path}/steps`,"Declare between 1 and 256 explicit steps.");
    if (!scenario.acceptanceIds.length || !scenario.sourceRefs.length) add('REVIEW_SCENARIO_BASIS_REQUIRED',path,"A scenario requires independent acceptance entries and original sources.");
    known(scenario.acceptanceIds,acceptance,`${path}/acceptanceIds`,"acceptance");
    known(scenario.sourceRefs,sourceIds,`${path}/sourceRefs`,"source");
    checkValues(scenario.initialWorld,fields,`${path}/initialWorld`,add);
    for (const [offset,step] of steps.entries()) {
      const base = `${path}/steps/${offset}`;
      if (!['command','query'].includes(step?.kind)) {
        add('REVIEW_SCENARIO_STEP_KIND_INVALID',`${base}/kind`,"The step kind must be command or query.");
        continue;
      }
      const command = step.kind === 'command';
      addNative(validateStructure(step,stepSchemas[command ? 0 : 1],base),add);
      const key = command ? 'actionId' : 'queryId';
      const operation = (command ? actions : queries).get(step[key]);
      if (!operation) add('REVIEW_REFERENCE_UNKNOWN',`${base}/${key}`,`Unknown ${command ? "command" : "query"} ${String(step[key])}`);
      else checkValues(step.input,operation.inputFields,`${base}/input`,add,{requireAll:true});
      known(step.actorRoles,roles,`${base}/actorRoles`,"role");
      if (command) checkValues(step.expect?.state,fields,`${base}/expect/state`,add);
      else if (record(step.expect)) {
        const {status,rows,worldUnchanged} = step.expect;
        if ((status === 'allowed' && !Array.isArray(rows)) || (['blocked','denied'].includes(status) && rows !== null))
          add('REVIEW_SCENARIO_ROWS_INVALID',`${base}/expect/rows`,"allowed requires an explicit result list; denied or blocked requires null.");
        if (worldUnchanged === false) add('REVIEW_QUERY_PURITY_INVALID',`${base}/expect/worldUnchanged`,"Query expectations must preserve the original world state.");
        if (Array.isArray(rows) && operation?.resultType?.elementType?.kind === 'record') {
          for (const [rowIndex,row] of rows.entries()) checkValues(row,operation.resultType.elementType.fields,
            `${base}/expect/rows/${rowIndex}`,add,{requireAll:true});
        }
      }
    }
  }
}

function checkOuterReferences({space,suggestion,add}) {
  const {ledger, reference} = releaseSourceLedger(space, suggestion);
  for (const {code,message,...details} of reference.diagnostics) add(code,'/referenceReview',message,details);
  const clauses = indexById(list(ledger?.clauses));
  const obligations = indexById(list(ledger?.obligations));
  const sourceIds = new Set(space.sources.filter(source => source.kind !== 'transcript_archive').map(source => source.id));
  for (const [index,entry] of list(suggestion.futureValidation).entries()) {
    if (!record(entry)) continue;
    for (const [offset,sourceId] of list(entry.sourceIds).entries()) if (!sourceIds.has(sourceId))
      add('REVIEW_REFERENCE_UNKNOWN',`/futureValidation/${index}/sourceIds/${offset}`,`Unknown source ${sourceId}`);
    for (const [offset,id] of list(entry.sourceObligationIds).entries()) if (!obligations.has(id))
      add('REVIEW_REFERENCE_UNKNOWN',`/futureValidation/${index}/sourceObligationIds/${offset}`,`Unknown source obligation ${id}`);
  }
  const typed = new Set(list(suggestion.specification?.semanticPlans).flatMap(plan => list(plan?.obligationIds)));
  for (const obligation of obligations.values()) {
    const classification = suggestion.sourceClassifications?.[obligation.clauseId];
    if (classification && ['policy','quality','scope','goal','exception'].includes(obligation.kind)) {
      add('RELEASE_SOURCE_CLASSIFICATION_CONFLICT',`/sourceClassifications/${pointer(obligation.clauseId)}`,
        `Source obligation ${obligation.id} currently has kind ${obligation.kind}. Preserve its business-obligation mapping or explicitly correct the ledger in the workbench.`,{objectId:obligation.id});
    } else if (!obligation.referenceContext && !obligation.unresolved && !suggestion.specification?.provenance?.obligations && !classification && !typed.has(obligation.id)) {
      add('RELEASE_SOURCE_MAPPING_REQUIRED','/specification/semanticPlans',`Source obligation ${obligation.id} requires a typed mapping to the same source.`,
        {objectId:obligation.id,clauseId:obligation.clauseId});
    }
  }
  for (const clauseId of Object.keys(suggestion.sourceClassifications ?? {})) if (!clauses.has(clauseId))
    add('REVIEW_REFERENCE_UNKNOWN',`/sourceClassifications/${pointer(clauseId)}`,`Unknown source clause ${clauseId}`);
}

function checkScopedSetup({space,candidate,specification,scoped,add}) {
  const defaults = candidateDefaults(space,candidate);
  const fields = specification.model.entities.flatMap(entity => entity.fields);
  const operations = new Set(scoped.scope.operationIds);
  for (const [index,scenario] of specification.scenarios.entries()) {
    const scopeOnly = scenario.steps.every(step => operations.has(step.actionId ?? step.queryId));
    for (const {id} of fields) {
      if (Object.hasOwn(scenario.initialWorld,id)) continue;
      const mayInherit = scopeOnly && !scoped.objects.has(id) && Object.hasOwn(defaults,id)
        && !scenario.steps.some(step => Object.hasOwn(step.expect.state ?? {},id));
      if (!mayInherit) add('REVIEW_SCENARIO_INITIAL_FIELD_REQUIRED',`/specification/scenarios/${index}/initialWorld/${pointer(id)}`,
        `This scenario must declare the initial state of field ${id}.`);
    }
  }
}

function localPath(code,details,suggestion) {
  const indexOf = (items,key) => list(items).findIndex(entry => entry?.[key] === details.objectId);
  if (code.includes('PERMISSION')) {
    const index = indexOf(suggestion.permissionAcceptance,'operationId');
    return index < 0 ? '/permissionAcceptance' : `/permissionAcceptance/${index}`;
  }
  if (code.includes('QUALITY')) {
    const index = indexOf(suggestion.specification.qualityMeasurements,'id');
    return index < 0 ? '/specification/qualityMeasurements' : `/specification/qualityMeasurements/${index}`;
  }
  if (code.includes('FUTURE')) {
    const index = indexOf(suggestion.futureValidation,'id');
    return index < 0 ? '/futureValidation' : `/futureValidation/${index}`;
  }
  if (code.includes('CAPABILITY_BINDING')) return `/capabilityBindings/${pointer(details.objectId)}`;
  if (code.includes('CAPABILITY') || code.includes('SCOPE')) return '/capabilityIds';
  if (code.includes('SOURCE_CLASSIFICATION') && details.objectId) return `/sourceClassifications/${pointer(details.objectId)}`;
  if (code.includes('SOURCE_INTERACTION')) return '/interactionRecords';
  return '/specification/semanticPlans';
}

/** Prepare only a review suggestion; publish gates independently verify actual approval and execution. */
export function prepareRequirementsReviewSuggestion({space,candidate,suggestion,scenarioApplicabilityBindings} = {}) {
  const diagnostics = [];
  const reviewRequired = [];
  const add = (code,path,message,details = {}) => diagnostics.push({code,path,message,...details});
  const finish = contract => ({ok:diagnostics.length === 0,contract:diagnostics.length ? null : structuredClone(contract),diagnostics,reviewRequired});
  if (!space || !candidate?.valid || !record(candidate.specification) || !record(suggestion)) {
    add('REVIEW_INPUT_INVALID','',"Provide the current materialized candidate and a JSON-object suggestion.");
    return finish(null);
  }
  const json = inspectJSON(suggestion);
  addNative(json,add);
  if (json.length) return finish(null);
  const shape = validateStructure(suggestion,proposalSchema);
  addNative(shape,add);
  const declarations = suggestion.specification;
  if (!record(declarations) || !Array.isArray(suggestion.acceptance) || suggestion.acceptance.some(item => !record(item))
    || !['semanticPlans','scenarios','qualityMeasurements','presentationBindings'].every(key => Array.isArray(declarations[key]))) return finish(null);
  const acceptance = new Map(candidate.model.acceptance.map(item => [item.id,item]));
  const proposedIds = new Set();
  for (const [index,item] of suggestion.acceptance.entries()) {
    if (proposedIds.has(item.id)) add('DUPLICATE_ID',`/acceptance/${index}/id`,`Acceptance ${item.id} is duplicated.`);
    proposedIds.add(item.id);
    acceptance.set(item.id,item);
  }
  const sidecar = Object.fromEntries(['semanticPlans','scenarios','presentationBindings','qualityMeasurements','provenance']
    .filter(key => Object.hasOwn(declarations,key)).map(key => [key,declarations[key]]));
  const declared = {...candidate.specification,...sidecar,model:{...candidate.model,acceptance:[...acceptance.values()]}};
  const acceptedByHash = new Set([canonicalHash(blankProvenance),canonicalHash(candidate.specification.provenance)]);
  const legitimateProvenance = record(declarations.provenance) && acceptedByHash.has(canonicalHash(declarations.provenance));
  if (!legitimateProvenance) {
    add('REVIEW_PROVENANCE_INVALID','/specification/provenance',"Use blank provenance or the exact existing provenance of the server candidate.");
  }
  const staticCheck = validateRequirementSpecification(declared);
  const modelAcceptanceIndices = new Map([...acceptance.keys()].map((id,index) => [index,suggestion.acceptance.findIndex(item => item.id === id)]));
  for (const issue of staticCheck.diagnostics.filter(issue => issue.severity !== 'warning')) {
    const match = /^\/model\/acceptance\/(\d+)(.*)$/.exec(issue.path ?? '');
    const proposedIndex = match ? modelAcceptanceIndices.get(Number(match[1])) : -1;
    add(issue.code,proposedIndex >= 0 ? `/acceptance/${proposedIndex}${match[2]}` : specPath(issue.path),issue.message,
      issue.objectId ? {objectId:issue.objectId} : {});
  }
  checkScenarios(declared,add);
  let projection;
  if (scenarioApplicabilityBindings !== undefined) {
    projection = resolveScenarioApplicability({space,candidate,scenarios:declared.scenarios,bindings:scenarioApplicabilityBindings});
    for (const {code,path,message,objectId} of projection.diagnostics) add(code,path,message,{objectId});
    if (!projection.ok) return finish(null);
    if (scenarioApplicabilityBindings.length && !same(declared.model.acceptance,candidate.model.acceptance)) {
      add('RELEASE_SCENARIO_BINDING_STALE','/acceptance',"Save the release acceptance before reviewing conditional-scenario associations.");
      return finish(null);
    }
  }
  const specification = projection ? {...declared,scenarios:projection.activeScenarios} : declared;
  checkOuterReferences({space,suggestion,add});
  const semantic = validateSemanticPlans(specification,{obligationIds:releaseSemanticObligationIds(space,specification,suggestion)});
  addNative(semantic.diagnostics,add,'/specification');
  const presentation = validatePresentationBindings(specification.presentationBindings,{specification});
  addNative(presentation.diagnostics,add,'/specification');
  const qualityStages = Object.fromEntries(specification.qualityMeasurements.filter(item => record(item) && typeof item.id === 'string')
    .map(item => [item.id,FUTURE_STAGE]));
  const queries = indexById(list(specification.queryModule?.queries));
  const permissionAcceptance = list(suggestion.permissionAcceptance).map(item => record(item) && queries.has(item.operationId)
    && item.access === undefined ? {...item,access:'restricted'} : item);
  const prepared = {...suggestion,qualityStages,permissionAcceptance};
  const releaseIssue = (code,message,{diagnostics:native = [],...details} = {}) => {
    const path = localPath(code,details,suggestion);
    if (reviewCodes.has(code)) reviewRequired.push({code,path,message,...details});
    else add(code,path,message,details);
    addNative(native,add,'/specification');
  };
  const measurements = validateQualityMeasurements(specification.qualityMeasurements,{model:specification.model});
  addNative(measurements.diagnostics,add,'/specification');
  if (measurements.valid) qualityFor({specification,qualityStages,add:releaseIssue});
  if (!shape.length && legitimateProvenance && staticCheck.valid && semantic.ready && presentation.valid && measurements.valid
    && !diagnostics.some(item => item.path.startsWith('/specification/scenarios'))) {
    const scoped = scopeFor({space,candidate,specification,handoff:prepared,add:releaseIssue});
    if (scoped) {
      checkScopedSetup({space,candidate,specification,scoped,add});
      for (const [index,entry] of list(suggestion.futureValidation).entries()) {
        for (const [offset,id] of entry.targetIds.entries()) if (!scoped.objects.has(id)) {
          add('REVIEW_FUTURE_TARGET_UNKNOWN',`/futureValidation/${index}/targetIds/${offset}`,`Validation target ${id} does not resolve to a scoped semantic object.`);
        }
      }
      const sourceMappings = sourceFor({space,candidate,specification,declaredScenarios:declared.scenarios,scoped,handoff:prepared,add:releaseIssue});
      checkConditionalScenarioCoverage({projection,bindings:scenarioApplicabilityBindings,sourceMappings,specification,scoped,add:releaseIssue});
      const declarations = permissionAcceptance.map(item => queries.has(item.operationId)
        ? {...item,queryPolicyHash:canonicalHash(queries.get(item.operationId))} : item);
      checkPermissionAcceptance({specification,scoped,sourceMappings,declarations,add:releaseIssue});
      futureValidationFor({space,specification,scoped,sourceMappings,contracts:suggestion.futureValidation ?? [],add:releaseIssue});
      for (const operationId of scoped.scope.operationIds) {
        if (!specification.scenarios.some(scenario => scenario.steps.some(step => (step.actionId ?? step.queryId) === operationId
          && step.expect.status === 'allowed' && (step.kind === 'query' || Object.keys(step.expect.state).length)))) {
          add('RELEASE_SCENARIO_COVERAGE_REQUIRED','/specification/scenarios',`Scoped operation ${operationId} needs an independent scenario with an explicit allowed result.`,{objectId:operationId});
        }
        if (!specification.presentationBindings.some(binding => binding?.targetObjectId === operationId
          && ['command-form','query-list'].includes(binding.kind))) {
          add('RELEASE_PRESENTATION_BINDING_REQUIRED','/specification/presentationBindings',`Scoped operation ${operationId} lacks a presentation binding.`,{objectId:operationId});
        }
      }
    }
  }
  for (const [index,item] of list(suggestion.permissionAcceptance).entries()) if (record(item) && ['restricted','public',undefined].includes(item.access)) {
    reviewRequired.push({code:'REVIEW_QUERY_POLICY_CONFIRMATION_REQUIRED',path:`/permissionAcceptance/${index}`,
      message:"Before release, the user must independently confirm this query access policy, roles, row scope and sources.",objectId:item.operationId,obligationId:item.obligationId});
  }
  for (const hole of space.holes) if (hole.status === 'undecided' && isHoleActive(hole,candidate.assignment)) {
    reviewRequired.push({code:'REVIEW_ACTIVE_DECISION_PENDING',path:'/capabilityIds',message:"This decision still needs review of its release impact.",objectId:hole.id});
  }
  return finish(prepared);
}

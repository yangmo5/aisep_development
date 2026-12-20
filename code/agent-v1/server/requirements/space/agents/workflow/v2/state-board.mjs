import {canonicalHash} from '../../../../identity-core.mjs';
import {currentDecision} from '../../../stage.mjs';
import {validateNewRecurringQuestions} from '../../../hci/recurring-clarification.mjs';
import {workflowError} from '../contracts.mjs';
import {validateWorkflowEvidence} from '../packets.mjs';
import {buildClauseDirectory,flatExpressionNodes,indexSpecObjects} from './context-slices.mjs';

export {buildClauseDirectory};

const sorted = values => [...new Set(values)].sort();
function compactType(valueType) {
  const {kind:type} = valueType;
  if (type==='integer') return {type,unit:valueType.unit ?? '1'};
  if (type==='enum') return {type,enumId:valueType.enumId};
  if (type==='entityRef') return {type,entityId:valueType.entityId};
  if (type==='record') return {type,fields:(valueType.fields ?? []).map(fieldSignature)};
  if (type==='list') return {type,element:compactType(valueType.elementType)};
  return {type};
}

function fieldSignature(field) {
  const valueType = field.valueType ?? {kind:field.type,unit:field.unit,
    ...(field.element ? {elementType:{kind:'record',fields:field.element.fields}} : {})};
  return {id:field.id,...compactType(valueType),...(Number.isSafeInteger(field.minimum) ? {minimum:field.minimum} : {}),
    ...(field.nullable===true ? {nullable:true} : {}),...(field.nonEmpty===true ? {nonEmpty:true} : {})};
}

function nestedFieldReads(expressions, appendTarget) {
  const fields = new Set();
  const visit = expression => {
    if (!expression || typeof expression!=='object') return;
    if (expression.op==='literal' || Object.hasOwn(expression,'literal')) return;
    if (appendTarget && Object.hasOwn(expression,'appendRecord')) fields.add(appendTarget);
    if (typeof expression.field==='string') fields.add(expression.field);
    if (expression.op==='field' && typeof expression.id==='string') fields.add(expression.id);
    for (const value of Object.values(expression)) visit(value);
  };
  visit(expressions);
  return [...fields];
}

function expressionReads(entry, expressions, appendTarget) {
  if (!entry.unit?.nodes) return nestedFieldReads(expressions,appendTarget);
  const nodes = flatExpressionNodes(entry,Array.isArray(expressions) ? expressions : [expressions]);
  const fields = nodes.filter(node=>node.op==='field').map(node=>node.fieldId);
  if (appendTarget && nodes.some(node=>node.op==='appendRecord')) fields.push(appendTarget);
  return fields;
}

export function projectCompactSpecView(context = {}) {
  const entries = [...indexSpecObjects(context).values()];
  const view = {entities:[],roles:[],holes:[],actions:[],queries:[],invariants:[],scenarios:[]};
  const keyColumns = new Map();
  for (const {kind,object} of entries) {
    if (kind!=='query') continue;
    const sourceFieldId = object.sourceFieldId ?? nestedFieldReads(object.source)[0] ?? null;
    const columns = object.businessKey?.columns ?? [];
    if (sourceFieldId && columns.length) {
      if (!keyColumns.has(sourceFieldId)) keyColumns.set(sourceFieldId,columns);
      else if (!sameValue(keyColumns.get(sourceFieldId),columns)) keyColumns.set(sourceFieldId,null);
    }
    view.queries.push({id:object.id,sourceFieldId,allowedRoles:[...(object.allowedRoles ?? [])]});
  }
  for (const entry of entries) {
    const {kind,object,unitId=null} = entry;
    const {id} = object;
    if (kind==='entity') view.entities.push({id,fields:(object.fields ?? []).map(field=>{
      const keyCols = keyColumns.get(field.id) ?? field.keyCols;
      return {...fieldSignature(field),...(keyCols?.length ? {keyCols:[...keyCols]} : {})};
    })});
    if (kind==='role') view.roles.push(id);
    if (kind==='hole') view.holes.push({id,defaultOptionId:object.defaultOptionId ?? object.provisionalAlternativeId ?? null,
      optionIds:(object.options ?? object.alternatives ?? []).map(option=>option.id)});
    if (kind==='action') {
      const inputs = (object.inputFields ?? []).map(fieldSignature);
      const inputIds = new Set(inputs.map(input=>input.id));
      const effects = object.effects ?? [];
      const reads = [...expressionReads(entry,[object.guard,...(object.notices ?? []).map(notice=>notice.condition)]),
        ...effects.flatMap(effect=>expressionReads(entry,effect.expr ?? effect.value,effect.fieldId))];
      view.actions.push({id,unitId,allowedRoles:[...(object.allowedRoles ?? [])],inputs,reads:sorted(reads.filter(fieldId=>!inputIds.has(fieldId))),
        writes:sorted(effects.map(effect=>effect.fieldId))});
    }
    if (kind==='invariant') view.invariants.push({id,unitId,kind:object.invariantKind ?? object.kind ?? 'invariant',
      referencedFields:sorted(expressionReads(entry,object.condition ?? object.predicate))});
    if (kind==='scenario') {
      const steps = object.steps ?? [];
      view.scenarios.push({id,stepsCount:steps.length,exercisedActionIds:sorted(steps.map(step=>step.actionId).filter(Boolean))});
    }
  }
  return view;
}

const closedExtraction = status => status === 'covered' || status === 'irrelevant';

// This is a prompt projection. The full board and native tool inputs retain their original records.
export function compactStateBoardProjection({clauseDirectory, obligationLedger, modelingPlan, compactSpecView}) {
  const closedClauses = new Set(clauseDirectory.filter(clause => closedExtraction(clause.extractionStatus))
    .map(clause => clause.clauseId));
  const obligationLinkGroups = [];
  const groupIndexes = new Map();
  const ledger = obligationLedger.map(obligation => {
    const {obligationId, clauseIds, linkedIds, status} = obligation;
    if (status === 'open' || status === 'blocked_by_gap' || clauseIds.some(id => !closedClauses.has(id))) return obligation;
    const key = JSON.stringify(linkedIds);
    if (!groupIndexes.has(key)) {
      groupIndexes.set(key, obligationLinkGroups.length);
      obligationLinkGroups.push(linkedIds);
    }
    return {obligationId, clauseIds, status, linkGroup: groupIndexes.get(key)};
  });
  const retainUnit = unit => unit.status === 'accepted' ? {unitId: unit.unitId, status: unit.status} : unit;
  return {
    clauseDirectory: clauseDirectory.map(clause => {
      const {clauseId, extractionStatus, charLen} = clause;
      return closedClauses.has(clauseId) ? {clauseId, extractionStatus, charLen} : clause;
    }),
    obligationLedger: ledger,
    ...(obligationLinkGroups.length ? {obligationLinkGroups} : {}),
    modelingPlan: {...modelingPlan, domainUnits: modelingPlan.domainUnits.map(retainUnit),
      propertyUnits: modelingPlan.propertyUnits.map(retainUnit)},
    compactSpecView: {
      ...compactSpecView,
      entities: compactSpecView.entities.map(({id, fields}) => ({id, fieldIds: fields.map(field => field.id)})),
      actions: compactSpecView.actions.map(({id, unitId, allowedRoles, inputs}) =>
        ({id, unitId, allowedRoles, inputIds: inputs.map(input => input.id)})),
      invariants: compactSpecView.invariants.map(({id, unitId, kind}) => ({id, unitId, kind})),
    },
    stateBoardView: 'Use obligationLinkGroups[linkGroup] for a compact obligation’s linked IDs, read_spec_details for exact native objects, and read_source_clauses for original text.',
  };
}

function sameValue(left,right) {
  return canonicalHash(left)===canonicalHash(right);
}

const navigationStatuses = new Map([['covered','unparsed'],['uncovered','unparsed'],['ambiguous','blocked'],['irrelevant','context']]);
const emptyEvidence = () => ({sources:[],clauses:[],interactionContext:[]});
const copy = value => structuredClone(value);

export function projectNativeResolvedDecisions(space, sourceBundleHash) {
  const decisions = [];
  for (const hole of space?.holes ?? []) {
    const active = currentDecision(space,hole);
    if (active) decisions.push({id:active.id,holeId:hole.id,decision:active.value,
      basis:active.origin==='ai-decided' ? 'delegated' : 'user_answer',sourceBundleHash,valid:true});
  }
  return decisions;
}

export function isGapCardReady(gap, evidence) {
  try {
    validateNewRecurringQuestions([{id:gap.id,text:gap.question,required:gap.required,
      ...(gap.options===undefined?{}:{options:gap.options})}],(evidence?.sources??[]).map(source=>source.text).join('\n'));
    return true;
  } catch {return false;}
}

export function createStateBoard({intent=null,evidence=emptyEvidence(),workingSpace=null,scope=null,limits={},
  sourceBundleHash,workingHash} = {}) {
  const nativeEvidence = validateWorkflowEvidence(evidence);
  const nativeSpace = copy(workingSpace);
  const nativeScope = copy(scope);
  const sourceBodies = new Map(nativeEvidence.sources.map(({id,text})=>[id,text]));
  const directory = buildClauseDirectory(nativeEvidence).map(clause=>({
    ...clause,preview:sourceBodies.get(clause.sourceId).slice(clause.start,Math.min(clause.start+100,clause.end))
      .replace(/[\uD800-\uDBFF]$/u,''),
  }));
  const scopeTarget = nativeScope?.workset?.target ?? nativeScope?.target ?? null;
  const initialBudget = {calls:limits.maxCalls ?? null,ms:limits.maxMs ?? limits.timeoutMs ?? null};
  const obligations = new Map();
  const gaps = new Map();
  const clauseStatuses = new Map();
  const decisions = new Map();
  const domain = new Map();
  const properties = new Map();
  let declarations = null;
  let declarationsHash = null;
  let repairHint = null;
  let auditRepairHints = [];
  let verifierRepairRoutes = [];
  let extraction = null;
  let verification = null;
  let audit = null;
  let currentSpace = null;
  let draft = null;
  let sourceHash = sourceBundleHash ?? canonicalHash(nativeEvidence);
  let working = workingHash ?? (nativeSpace ? canonicalHash(nativeSpace) : null);

  for (const decision of projectNativeResolvedDecisions(nativeSpace,sourceHash)) decisions.set(decision.id,decision);

  function clearReceipts() {
    auditRepairHints = [];
    verifierRepairRoutes = [];
    verification = null;
    audit = null;
    currentSpace = null;
    draft = null;
  }

  function isAudited() {
    return verification?.ok===true && audit?.ok===true && Boolean(verification.spaceHash && verification.specificationHash)
      && audit.spaceHash===verification.spaceHash && audit.specificationHash===verification.specificationHash;
  }

  function getObligations() {
    const linked = new Map();
    for (const [groups,sectionKeys,isProperty] of [[domain,['actions','queries'],false],[properties,['invariants','scenarios'],true]]) {
      for (const {unit,obligationIds} of groups.values()) {
        const objectIds = sectionKeys.flatMap(key=>(unit[key] ?? []).map(object=>object.id));
        if (!objectIds.length) continue;
        for (const id of obligationIds) {
          const link = linked.get(id) ?? {linkedIds:new Set(),property:false};
          for (const objectId of objectIds) link.linkedIds.add(objectId);
          link.property ||= isProperty;
          linked.set(id,link);
        }
      }
    }
    return [...obligations.values()].map(obligation=>{
      const {id:obligationId,clauseIds,summary,kind} = obligation;
      const relation = linked.get(obligationId);
      const linkedIds = [...(relation?.linkedIds ?? [])];
      const blocked = clauseIds.some(id=>clauseStatuses.get(id)==='ambiguous');
      const status = blocked ? 'blocked_by_gap' : !linkedIds.length ? 'open'
        : isAudited() ? 'verified' : relation.property ? 'property_defined' : 'modeled';
      return {obligationId,clauseIds,summary,kind,status,linkedIds};
    });
  }

  function getDirectory(ledger) {
    const byClause = new Map();
    for (const obligation of ledger) for (const id of obligation.clauseIds) {
      const statuses = byClause.get(id) ?? [];
      statuses.push(obligation.status);
      byClause.set(id,statuses);
    }
    return directory.map(clause=>{
      const statuses = byClause.get(clause.clauseId) ?? [];
      const extractionStatus = clauseStatuses.get(clause.clauseId) ?? 'unparsed';
      let status = navigationStatuses.get(extractionStatus) ?? clause.status;
      if (statuses.includes('blocked_by_gap')) status = 'blocked';
      else if (statuses.length && statuses.every(item=>item==='verified')) status = 'verified';
      else if (statuses.length && !statuses.includes('open')) status = 'formalized';
      return {...clause,status,extractionStatus};
    });
  }

  function getVerificationState() {
    return {
      lastVerifiedSpaceHash:verification?.ok ? verification.spaceHash ?? null : null,
      lastVerifiedSpecificationHash:verification?.ok ? verification.specificationHash ?? null : null,
      validationPolicy:verification?.validationPolicy ?? null,
      formalVerifier:verification ? verification.ok===true ? 'passed' : 'failed' : 'not_run',
      activeCounterexamples:(verification?.counterexamples ?? []).map(counterexample=>({id:counterexample.id,
        checkName:counterexample.checkName ?? counterexample.kind,summary:counterexample.summary ?? counterexample.diagnostics?.[0]?.message ?? null,
        culpritIds:sorted([...(counterexample.culpritUnitIds ?? []),...(counterexample.touchedActionIds ?? []),
          ...(counterexample.violatedObjectId ? [counterexample.violatedObjectId] : [])])})),
      lastAuditedSpaceHash:isAudited() ? audit.spaceHash : null,
      lastAuditedSpecificationHash:isAudited() ? audit.specificationHash : null,
      semanticAudit:audit ? isAudited() ? 'passed' : 'failed' : 'not_run',
      openGaps:[...gaps.values()].map(gap=>({id:gap.id,kind:gap.kind,questionSummary:gap.question,
        required:gap.required,cardReady:isGapCardReady(gap,nativeEvidence)})),
    };
  }

  function getModelingPlan() {
    return {
      declarationsHash,
      domainUnits:(declarations?.units ?? []).map(({id,clauseIds=[],dependsOn=[],actionIds=[],queryIds=[]})=>({
        unitId:id,clauseIds,dependsOn,actionIds,queryIds,status:domain.has(id) ? 'accepted' : 'pending',
      })),
      propertyUnits:(declarations?.propertyUnits ?? []).map(({id,clauseIds=[],invariantIds=[],scenarioIds=[]})=>({
        unitId:id,clauseIds,invariantIds,scenarioIds,status:properties.has(id) ? 'accepted' : 'pending',
      })),
    };
  }

  function snapshot({budgetRemaining=initialBudget,compactView=false} = {}) {
    const ledger = getObligations();
    const directory = getDirectory(ledger);
    const {lastVerifiedSpaceHash,formalVerifier,activeCounterexamples,semanticAudit,openGaps} = getVerificationState();
    const state = {schema:'aisep-coordinator-state/1',request:{intent,workingHash:working,scopeTarget,budgetRemaining},
      clauseDirectory:directory,obligationLedger:ledger,modelingPlan:getModelingPlan(),
      ...(repairHint ? {repairHint} : {}),
      ...(auditRepairHints.length ? {auditRepairHints} : {}),
      ...(verifierRepairRoutes.length ? {verifierRepairRoutes} : {}),
      compactSpecView:projectCompactSpecView({space:currentSpace ?? nativeSpace,
        draft,declarations,units:[...domain.values(),...properties.values()].map(record=>record.unit)}),
      verificationState:{lastVerifiedSpaceHash,formalVerifier,activeCounterexamples,semanticAudit,openGaps},resolvedDecisions:[...decisions.values()]};
    return copy(compactView ? {...state, ...compactStateBoardProjection(state)} : state);
  }

  function applyExtraction(result) {
    const accepted = copy(result);
    if (sameValue(extraction,accepted)) return;
    extraction = accepted;
    for (const item of accepted.obligations ?? []) obligations.set(item.id,item);
    for (const gap of accepted.gaps ?? []) gaps.set(gap.id,gap);
    for (const {clauseId,status} of accepted.clauseStatuses ?? []) {
      // Only server-owned modeling and receipts can mark a clause formalized or verified.
      if (navigationStatuses.has(status)) clauseStatuses.set(clauseId,status);
    }
    for (const item of accepted.decisions ?? []) {
      const decision = item.decision ?? item.text;
      const id = item.id ?? `decision.${canonicalHash(decision)}`;
      decisions.set(id,{id,decision,basis:item.basis ?? 'model_assumption',sourceBundleHash:sourceHash,valid:true});
    }
    clearReceipts();
  }

  function applyDeclarations(result) {
    const nextHash = result === null ? null : canonicalHash(result);
    if (declarationsHash===nextHash) return;
    declarations = copy(result);
    declarationsHash = nextHash;
    repairHint = null;
    domain.clear();
    properties.clear();
    clearReceipts();
  }

  function applyModelOutput(groups,unit,{obligationIds=[]} = {}) {
    if (typeof unit?.unitId!=='string') throw workflowError('WORKFLOW_CONTEXT_INVALID','A model output requires its accepted unit ID.');
    if(repairHint?.unitId===unit.unitId) repairHint=null;
    const previous = groups.get(unit.unitId) ?? null;
    const next = {unit,obligationIds:[...new Set(obligationIds)]};
    if (sameValue(previous,next)) return;
    groups.set(unit.unitId,copy(next));
    clearReceipts();
  }

  function applyVerification(receipt,{validationPolicy,draft:acceptedDraft=null,space=null,verifierRepairRoutes:routes=[]} = {}) {
    verification = copy({...receipt,...(validationPolicy===undefined ? {} : {validationPolicy})});
    audit = null;
    auditRepairHints = [];
    verifierRepairRoutes = copy(routes);
    draft = copy(acceptedDraft);
    currentSpace = copy(space);
  }

  function applyAudit(result,{spaceHash=result.spaceHash ?? null,specificationHash=result.specificationHash ?? null,repairHints=[]} = {}) {
    audit = copy({...result,spaceHash,specificationHash});
    auditRepairHints = copy(repairHints);
  }

  function invalidateStale(nextSourceHash=sourceHash,nextWorkingHash=working) {
    if (nextSourceHash===sourceHash && nextWorkingHash===working) return;
    sourceHash = nextSourceHash;
    working = nextWorkingHash;
    extraction = null;
    clauseStatuses.clear();
    decisions.clear();
    clearReceipts();
  }

  return Object.freeze({snapshot,applyExtraction,applyDeclarations,setRepairHint(hint) {repairHint=copy(hint);},
    clearAuditRepairHints() {auditRepairHints=[];},
    clearVerifierRepairRoutes() {verifierRepairRoutes=[];},
    applyUnit:(unit,options)=>applyModelOutput(domain,unit,options),
    applyProperties:(unit,options)=>applyModelOutput(properties,unit,options),applyVerification,applyAudit,invalidateStale,
    get state() {return snapshot();},
    get evidence() {return copy(nativeEvidence);},
    get workingSpace() {return copy(nativeSpace);},
    get scope() {return copy(nativeScope);},
    get sourceBundleHash() {return sourceHash;},
    get workingHash() {return working;},
    get declarations() {return copy(declarations);},
    get domainUnits() {return copy([...domain.values()].map(record=>record.unit));},
    get propertyUnits() {return copy([...properties.values()].map(record=>record.unit));},
    get clauseDirectory() {return getDirectory(getObligations());},
    get obligationLedger() {return copy(getObligations());},
    get resolvedDecisions() {return copy([...decisions.values()]);},
    get verificationState() {return copy(getVerificationState());},
    get verificationReceipt() {return copy(verification);},
    get auditReceipt() {return copy(audit);},
    get extraction() {return copy(extraction);},
    get extractedObligations() {return copy([...obligations.values()]);},
    get openGaps() {return copy([...gaps.values()]);},
    get artifacts() {return {evidence:this.evidence,workingSpace:this.workingSpace,scope:this.scope,declarations:this.declarations,
      domainUnits:this.domainUnits,propertyUnits:this.propertyUnits,extraction:this.extraction,verification:this.verificationReceipt,
      audit:this.auditReceipt,extractedObligations:this.extractedObligations,openGaps:this.openGaps,
      draft:copy(draft),currentSpace:copy(currentSpace)};},
  });
}

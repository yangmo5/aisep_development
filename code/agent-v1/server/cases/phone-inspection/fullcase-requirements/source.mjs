// Engineering composition imports recorded model ASTs; it does not author grading rules.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {canonicalHash} from '../../../requirements/identity.mjs';
import {compileDraft} from '../../../requirements/space/drafting/draft-compiler.mjs';
import {splitInputClauses} from '../../../requirements/space/drafting/draft-schema.mjs';
import {checkCanonicalNarrative} from '../../../requirements/space/drafting/draft-language.mjs';
import {materializeCandidate} from '../../../requirements/space/materialize.mjs';
import {ECOATM_STANDARD, ECOATM_SOURCE_DESCRIPTORS, ECOATM_POLICIES, OBSERVATION_ENUMS, COMPONENT_SOURCE_PAGES, validateSourceLedger} from '../../phone-inspection-v2/standard-contract.mjs';
import {list, reject} from './common.mjs';
import {independentFullcaseScenarios} from './scenarios.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
export const FULLCASE_COMPONENTS = Object.freeze(['power', 'lcd', 'mechanical', 'alpha']);
export const FULLCASE_IDS = Object.freeze(Object.fromEntries(FULLCASE_COMPONENTS.map(component => [component, {
  action: 'action.inspection.assess-' + component,
  query: 'query.inspection.' + component + '-reports',
  field: 'field.inspection.' + component + 'Reports',
  acceptance: 'acceptance.' + component + '.generated-contract',
}])));

// Only exact input identifiers and scenario step identifiers are renamed.
// Business literals, source excerpts and every expression operation remain unchanged.
export function namespaceComponentDraft(component, original) {
  if (!FULLCASE_COMPONENTS.includes(component)) reject('FULLCASE_COMPONENT_INVALID', 'Unknown inspection component.');
  const inputMap = Object.fromEntries(list(original.actions).flatMap(action => list(action.inputFields).map(field => [field.id, component + '.' + field.id])));
  const stepMap = Object.fromEntries([...list(original.scenarios), ...(original.trajectory ? [original.trajectory] : [])]
    .flatMap(scenario => list(scenario.steps).map(step => [step.id, 'step.' + component + '.' + step.id.replace(/^step\./u, '')])));
  const mappings = {...inputMap, ...stepMap};
  function rewrite(value) {
    if (typeof value === 'string') return mappings[value] ?? value;
    if (Array.isArray(value)) return value.map(rewrite);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) => [mappings[key] ?? key, rewrite(child)]));
    return value;
  }
  // Sources/inputText/clauses are independently archived verbatim, never rewritten.
  const draft = Object.fromEntries(Object.entries(original).map(([key, value]) => [key,
    ['sources', 'inputText', 'clauses'].includes(key) ? structuredClone(value) : rewrite(value)]));
  return {draft, inputMap, stepMap};
}

function mergeUnique(target, values, label) {
  for (const value of list(values)) {
    const prior = target.find(item => item.id === value.id);
    if (!prior) target.push(structuredClone(value));
    else if (canonicalHash(prior) !== canonicalHash(value)) reject('FULLCASE_IMPORT_CONFLICT', 'Component definitions disagree about a shared ' + label + '.', {objectId: value.id});
  }
}
const componentSourceIds = component => ['source.ecoatm.' + component + '.snapshot'];
const sourceSnapshots = () => FULLCASE_COMPONENTS.map(component => ({id: componentSourceIds(component)[0], kind: 'knowledge',
  text: ECOATM_SOURCE_DESCRIPTORS.filter(source => COMPONENT_SOURCE_PAGES[component].includes(source.pdfPage)).map(source => source.text).join('\n')}));

export function composeFullcaseDraft(records) {
  validateSourceLedger();
  for (const component of FULLCASE_COMPONENTS) if (!records[component]?.draft) reject('FULLCASE_COMPONENT_MISSING', 'Every component needs an archived model-generated draft.', {component});
  const imported = Object.fromEntries(FULLCASE_COMPONENTS.map(component => [component, namespaceComponentDraft(component, records[component].draft)]));
  const statements = FULLCASE_COMPONENTS.map(component => ({
    text: 'Import the recorded ' + component + ' assessment command and report query with their original model-generated decision rules under this recorded role policy: only inspectors may assess and only inspectors and viewers may query ' + component + ' reports.',
    objectRefs: [FULLCASE_IDS[component].action, FULLCASE_IDS[component].query, FULLCASE_IDS[component].field],
  }));
  const inputText = statements.map(item => item.text).join('\n');
  const parts = splitInputClauses(inputText);
  const statementForPart = part => statements.find(statement => statement.text.includes(part.text));
  if (parts.some(part=>!statementForPart(part))) reject('FULLCASE_COMPOSITION_INVALID', 'The engineering composition clauses must remain deterministic.');
  const draft = {schema: 'aisep-rdl-space-draft/1', title: 'Galaxy phone quality inspection', domain: 'phone-inspection',
    summary: 'Inspect Power, LCD and Mechanical quality and derive the ecoATM alpha grade from current reviewed component results.',
    scope: {description: 'The bounded ecoATM inspection case with generated assessment rules and trusted evidence, review and export services.'},
    entities: [], roles: [], actions: [], queries: [], holes: [], scenarios: [], inputText,
    sources: [{id: 'source.fullcase.composition', kind: 'imported', text: inputText}, ...sourceSnapshots()],
    clauses: parts.map(part => ({text: part.text, kind: 'policy', interpretation: part.text, objectRefs: statementForPart(part).objectRefs})),
  };
  for (const component of FULLCASE_COMPONENTS) {
    const item = imported[component].draft;
    for (const entity of list(item.entities)) {
      const prior = draft.entities.find(value => value.id === entity.id);
      const fields = list(entity.fields).map(field => ({...field, sourceIds: componentSourceIds(component)}));
      if (!prior) draft.entities.push({...structuredClone(entity), fields});
      else {if (prior.name !== entity.name) reject('FULLCASE_IMPORT_CONFLICT', 'Shared entity labels disagree.'); mergeUnique(prior.fields, fields, 'field');}
    }
    for (const key of ['roles', 'actions', 'queries', 'holes', 'scenarios', 'invariants', 'qualities', 'capabilities']) {
      if (!item[key]?.length) continue;
      draft[key] ??= [];
      mergeUnique(draft[key], item[key], key);
    }
    if (item.trajectory) mergeUnique(draft.scenarios, [item.trajectory], 'scenario');
    for (const id of [FULLCASE_IDS[component].action, FULLCASE_IDS[component].query, FULLCASE_IDS[component].field]) {
      if (!JSON.stringify(draft).includes('"' + id + '"')) reject('FULLCASE_COMPONENT_CONTRACT_MISMATCH', 'A model draft does not expose the frozen component interface.', {component, objectId: id});
    }
  }
  const narrative = checkCanonicalNarrative(draft);
  if (narrative.length) reject('FULLCASE_ENGLISH_INVALID', 'The imported DSL narrative must remain English.', {diagnostics: narrative});
  return {draft, imported};
}

function bindPreciseSources(space) {
  const idsFor = id => FULLCASE_COMPONENTS.find(component => Object.values(FULLCASE_IDS[component]).includes(id));
  for (const collection of ['actions', 'queries', 'constraints', 'qualities']) for (const object of list(space.base.model[collection])) {
    const component = idsFor(object.id);
    if (component) object.sourceRefs = [...componentSourceIds(component), 'source.fullcase.composition'];
  }
  for (const entity of space.base.model.entities) {
    entity.sourceRefs = FULLCASE_COMPONENTS.flatMap(componentSourceIds);
    for (const field of entity.fields) {const component = idsFor(field.id); if (component) field.sourceRefs = componentSourceIds(component);}
  }
}

const defaultRun = {
  power: 'experiments/yinhe-phone-inspection/2026-11-23-model-draft-probe/runs/live-03',
  mechanical: 'experiments/yinhe-phone-inspection/2026-11-23-component-model-probe/mechanical/runs/live-01',
};
async function loadRecordedComponent(component, options) {
  const runDir = path.resolve(root, options?.runDir ?? defaultRun[component] ?? 'missing-' + component);
  if (!fs.existsSync(path.join(runDir, 'generated-draft.json'))) reject('FULLCASE_COMPONENT_MISSING', 'A successful recorded model draft is required.', {component, runDir});
  const record = read(path.join(runDir, 'run-record.json'));
  const newHarness = ['recorded-component-v2.mjs', 'recorded-component-v3.mjs'].find(name => record.dependencies?.some(entry => entry.file === 'experiments/yinhe-phone-inspection/2026-11-24-complete-case/' + name));
  const moduleFile = newHarness ? '2026-11-24-complete-case/' + newHarness : component === 'power' ? '2026-11-23-model-draft-probe/provenance.mjs'
    : component === 'alpha' ? '2026-11-24-complete-case/component-runner.mjs' : '2026-11-23-component-model-probe/provenance.mjs';
  const verifier = await import(pathToFileURL(path.join(root, 'experiments/yinhe-phone-inspection', moduleFile)).href);
  const provenance = newHarness ? await verifier.verifyRecordedComponentProvenance(runDir, component)
    : component === 'alpha' ? await verifier.verifyAlphaProvenance(runDir) : await verifier.verifySavedRunProvenance(runDir);
  if (!provenance.ok || !provenance.generatedDslAuthentic) reject('FULLCASE_PROVENANCE_INVALID', 'The recorded provider output failed independent native replay.', {component, provenance});
  const draft = read(path.join(runDir, 'generated-draft.json'));
  const action = draft.actions.find(item => item.id === FULLCASE_IDS[component].action);
  const interfaceContract = fs.existsSync(path.join(runDir, 'contract.json')) ? read(path.join(runDir, 'contract.json')) : {
    schema: 'galaxy-component-contract/1', component, entityId: action.entityId, rowsId: FULLCASE_IDS[component].field,
    actionId: action.id, queryId: FULLCASE_IDS[component].query, writerRole: action.allowedRoles[0],
    readerRoles: draft.queries.find(item => item.id === FULLCASE_IDS[component].query).allowedRoles,
    inputPrefix: 'assess.', inputNames: action.inputFields.map(field => field.id.replace(/^assess\./u, '')),
    inputTypes: Object.fromEntries(action.inputFields.map(field => [field.id.replace(/^assess\./u, ''), field.type])),
    inputEnums: structuredClone(OBSERVATION_ENUMS[component] ?? {}), resultColumn: component, resultEnum: ['Y', 'N', 'unknown'],
    requiredColumns: draft.entities.flatMap(entity => entity.fields).find(field => field.id === FULLCASE_IDS[component].field).element.fields.map(field => field.id),
    interfaceOrigin: 'native-action-projection-with-source-ledger-input-enums',
  };
  return {component, runDir, draft,
    bundle: read(path.join(runDir, 'source-bundle.json')),
    interface: interfaceContract,
    provenance, draftSha256: digest(path.join(runDir, 'generated-draft.json'))};
}

export async function buildGalaxyFullcaseDevelopmentSource({now = new Date().toISOString(), components = {}} = {}) {
  const entries = await Promise.all(FULLCASE_COMPONENTS.map(async component => [component, await loadRecordedComponent(component, components[component])]));
  const records = Object.fromEntries(entries), {draft, imported} = composeFullcaseDraft(records);
  const trustedSources = new Map(draft.sources.filter(source => ['knowledge','imported'].includes(source.kind)).map(source => [source.id, source]));
  const compiled = compileDraft(draft, {now, trustedSources});
  if (!compiled.space || compiled.diagnostics.length) reject('FULLCASE_DSL_INVALID', 'The composed definitions failed the existing compiler.', {diagnostics: compiled.diagnostics});
  const space = compiled.space;
  bindPreciseSources(space);
  const capabilityIds = FULLCASE_COMPONENTS.flatMap(component => ['capability.' + component + '.assess', 'capability.' + component + '.query']);
  space.base.capabilities = capabilityIds.map(id => ({id, kind: id.endsWith('.query') ? 'fact.observe' : 'fact.persist', targetId: 'entity.inspection', basis: componentSourceIds(id.split('.')[1])}));
  space.scope.deliveryCapabilityIds = capabilityIds;
  space.base.model.acceptance = FULLCASE_COMPONENTS.map(component => ({id: FULLCASE_IDS[component].acceptance,
    text: 'The generated ' + component + ' command and query preserve the recorded DSL classification, reason, evidence identity, append-only state and role policy under independent scenarios.',
    sourceRefs: [...componentSourceIds(component), 'source.fullcase.composition'], scenarioIds: []}));
  const candidate = materializeCandidate(space, {});
  if (!candidate.valid) reject('FULLCASE_CANDIDATE_INVALID', 'The existing materializer rejected the full-case specification.', {diagnostics: candidate.diagnostics});
  const componentContracts = Object.fromEntries(FULLCASE_COMPONENTS.map(component => [component, {
    ...FULLCASE_IDS[component], ownership: 'generated', inputMap: imported[component].inputMap,
    sourceIds: [...componentSourceIds(component), 'source.fullcase.composition'], pages: COMPONENT_SOURCE_PAGES[component],
    actionHash: canonicalHash(candidate.model.actions.find(action => action.id === FULLCASE_IDS[component].action)),
    queryHash: canonicalHash(candidate.queryModule.queries.find(query => query.id === FULLCASE_IDS[component].query)),
    interface: records[component].interface,
  }]));
  const contract = {schema: 'aisep-galaxy-fullcase-contract/1', version: 1, standard: structuredClone(ECOATM_STANDARD),
    sourceLedger: structuredClone(ECOATM_SOURCE_DESCRIPTORS),
    compositionOrigin: {kind:'imported',authority:'engineering-interface-policy',
      description:'Imports the archived component interfaces and their existing inspector/viewer role policies; this is not a supplier criterion or a user-stated quotation.'},
    sourceSnapshots: sourceSnapshots().map(snapshot => ({...snapshot, hash: canonicalHash(snapshot),
      pageSourceIds: ECOATM_SOURCE_DESCRIPTORS.filter(source => COMPONENT_SOURCE_PAGES[snapshot.id.split('.')[2]].includes(source.pdfPage)).map(source => source.id)})),
    policies: structuredClone(ECOATM_POLICIES), components: componentContracts,
    platformOperations: [
      {id: 'platform.evidence.create', ownership: 'platform', purpose: 'Persist immutable uploaded images and physical observations with actor, method, tool, timestamp and evidence identity.'},
      {id: 'platform.evidence.replace', ownership: 'platform', purpose: 'Persist a new evidence revision and invalidate dependent candidates and judgments.'},
      {id: 'platform.inspection.candidate', ownership: 'platform', purpose: 'Bind generated component output to the current compatible evidence revision.'},
      {id: 'platform.inspection.review', ownership: 'platform', purpose: 'Append a real human decision and invalidate dependent alpha results when inputs change.'},
      {id: 'platform.inspection.alpha', ownership: 'platform', purpose: 'Invoke generated alpha rules only after current reviewed known components and compatible session evidence.'},
      {id: 'platform.inspection.export', ownership: 'platform', purpose: 'Export only a complete eligible report with immutable evidence and human judgment references.'},
    ],
    originals: Object.fromEntries(FULLCASE_COMPONENTS.map(component => [component, {
      inputText: records[component].draft.inputText, sources: records[component].draft.sources, clauses: records[component].draft.clauses,
      originalDraft: records[component].draft, sourceBundle: records[component].bundle,
      archivedDraftSha256: records[component].draftSha256, archivedDraftHash: canonicalHash(records[component].draft),
      runDir: records[component].runDir, provenance: records[component].provenance,
      transformations: {inputMap: imported[component].inputMap, stepMap: imported[component].stepMap},
    }])),
    reviewStatus: 'pending_review', businessAcceptance: false,
  };
  contract.hash = canonicalHash(contract);
  const capabilityBindings = Object.fromEntries(FULLCASE_COMPONENTS.flatMap(component => [
    ['capability.' + component + '.assess', [FULLCASE_IDS[component].action]], ['capability.' + component + '.query', [FULLCASE_IDS[component].query]],
  ]));
  const semanticPlans = space.sourceLedger.obligations.flatMap(obligation => {
    const component = FULLCASE_COMPONENTS.find(component=>obligation.objectRefs?.includes(FULLCASE_IDS[component].action));
    const clause = space.sourceLedger.clauses.find(clause=>clause.id===obligation.clauseId);
    const span = {sourceId:clause.sourceIds[0],start:clause.start,end:clause.end,text:clause.text};
    return [['writes','command',FULLCASE_IDS[component].action,'/effects/0'],['observes','query',FULLCASE_IDS[component].query,'/projection']].map(([slot,targetKind,operationId,astPath])=>({
      schema:'aisep-rdl-semantic-plan/1',id:'plan.fullcase.'+component+'.'+targetKind,obligationIds:[obligation.id],sourceSpans:[span],actorIds:['role.inspector'],operationId,
      slots:Object.fromEntries(['allows','writes','preserves','observes','exceptions'].map(name=>[name,name===slot?[{text:clause.text,sourceSpans:[span],interpretationIds:[]}]:[]])),
      mappings:[{slot,targetKind,objectId:operationId,path:astPath,acceptanceIds:[FULLCASE_IDS[component].acceptance],observationIds:targetKind==='query'?[operationId]:[]}],
    }));
  });
  const ui=(id,kind,target,extra)=>({schema:'aisep-rdl-presentation-binding/1',id,kind,controlId:'control.'+id,targetObjectId:target,
    actionId:kind==='command-form'?target:null,queryId:kind==='query-list'?target:null,inputFields:[],resultFields:[],columnFieldIds:[],messageEntries:[],...extra});
  const presentationBindings=FULLCASE_COMPONENTS.flatMap(component=>{
    const action=candidate.model.actions.find(item=>item.id===FULLCASE_IDS[component].action),query=candidate.queryModule.queries.find(item=>item.id===FULLCASE_IDS[component].query);
    const columns=query.resultType.elementType.fields.map(field=>field.id);
    return [ui('binding.'+component+'.assess','command-form',action.id,{inputFields:action.inputFields.map(field=>({controlId:'control.'+field.id,inputFieldId:field.id,control:'text'}))}),
      ui('binding.'+component+'.reports','query-list',query.id,{resultFields:columns.map(field=>({controlId:'control.result.'+component+'.'+field,fieldId:field,control:'text'})),columnFieldIds:columns})];
  });
  const handoff = {capabilityIds, capabilityBindings, qualityStages: {},
    permissionAcceptance:FULLCASE_COMPONENTS.map(component=>({operationId:FULLCASE_IDS[component].query,
      obligationId:space.sourceLedger.obligations.find(obligation=>obligation.objectRefs?.includes(FULLCASE_IDS[component].query) && /only inspectors/u.test(obligation.text)).id,
      acceptanceId:FULLCASE_IDS[component].acceptance,allowedRoleIds:['role.inspector','role.viewer'],deniedActorRoles:[[]]})),
    specification: {
    semanticPlans, scenarios: independentFullcaseScenarios({space,contract}), presentationBindings, qualityMeasurements: [],
    provenance: {schema: 'aisep-rdl-provenance/1', obligations: null, interpretations: [], sourceRelations: []},
  }};
  const source = {draft, space, candidate, specification: candidate.specification, handoff, contract,
    pins: {draftHash: canonicalHash(draft), contractHash: contract.hash,
      components: Object.fromEntries(FULLCASE_COMPONENTS.map(component => [component, {runDir: records[component].runDir, draftSha256: records[component].draftSha256}]))},
    provenance: Object.fromEntries(FULLCASE_COMPONENTS.map(component => [component, records[component].provenance])),
    scope: {generated: ['Power, LCD, Mechanical and alpha classification commands and report queries'],
      reused: ['Immutable evidence storage', 'Human review', 'Evidence revision invalidation', 'Report eligibility and export'], businessAcceptance: false}};
  source.runtimeContract = buildFullcaseRuntimeContract(source);
  return source;
}

export function buildFullcaseRuntimeContract(source) {
  return {schema: 'galaxy-fullcase-runtime-contract/1', sourceHash: canonicalHash(source.draft),
    contractHash: source.contract.hash, standard: source.contract.standard,
    components: Object.fromEntries(FULLCASE_COMPONENTS.map(component => [component, {
      contract: structuredClone(source.contract.components[component].interface),
      inputMap: structuredClone(source.contract.components[component].inputMap),
      ruleSetHash: source.contract.components[component].actionHash,
      sourcePages: source.contract.components[component].pages.slice(),
    }])), provenance: structuredClone(source.provenance)};
}

import fs from 'node:fs';
import {runDrafting} from '../drafting/draft-runner.mjs';
import {saveDraftTranslations} from './dsl-translations.mjs';
import {buildCandidates, candidateDefaults} from '../materialize.mjs';
import {chooseWorkingCandidate} from './projection.mjs';

const composer = new URL('../incremental-composition.mjs', import.meta.url);
export async function proposeRequirementSlice({projectDir, space, input, sliceId, context, compactRecovery}) {
  if (!fs.existsSync(composer)) {
    return {status: 'unknown', diagnostics: [{code: 'CHANGE_SLICE_UNAVAILABLE', message: "The service has not loaded the business-slice composer."}], retryable: true};
  }
  const {composeRequirementSlice} = await import(composer.href);
  const base = context.sliceKnowledgeBase?.(projectDir, space) ?? {raw: space};
  const candidate = chooseWorkingCandidate(buildCandidates(base.raw), base.raw);
  if (!candidate) return {status: 'invalid', diagnostics: [{code: 'CHANGE_SLICE_BASE_INVALID', message: "The current requirements cannot be materialized; shared objects cannot be verified."}]};
  const defaults = candidateDefaults(base.raw, candidate);
  const requested = new Set(input.sourceText.match(/[A-Za-z0-9][A-Za-z0-9._:-]*/gu) ?? []);
  const roles = candidate.model.roles.map(({id, name}) => ({id, name}));
  const entities = candidate.model.entities.map(({id, name, fields}) => ({id, name,
    fields: fields.map(({id: fieldId, name: fieldName}) => ({id: fieldId, name: fieldName}))}));
  const bindings = candidate.model.entities.flatMap(entity => entity.fields.filter(field => requested.has(field.id)).map(field => ({
    entityId: entity.id, id: field.id, name: field.name, valueType: field.valueType, nullable: field.nullable,
    ...(Object.hasOwn(defaults, field.id) ? {default: defaults[field.id]} : {}),
  })));
  const scope = {index: {roles, entities}, bindings};
  const drafted = await runDrafting({text: input.sourceText, modelClient: context.modelClient, selection: context.selection,
    requireProposedAssignment: true, compactRecovery, sliceContext: scope, canonicalNarrative: context.canonicalNarrative === true,
    narrativeGate: context.narrativeGate ?? 'strict'});
  if (!drafted.ok) return {status: 'invalid', diagnostics: drafted.validation?.diagnostics?.length ? drafted.validation.diagnostics : drafted.blockers,
    retryable: true, rejectedDraft: drafted.draft, attempts: drafted.attempts, meta: drafted.meta};
  const result = composeRequirementSlice({space: base.raw, sliceSpace: drafted.space, sliceId, bindings: drafted.sliceBindings});
  if (result.status === 'review' && base.reproject) {
    const knowledge = base.reproject(result.candidateSpace);
    if (knowledge.status !== 'review') return knowledge;
    result.candidateSpace = knowledge.candidateSpace;
    result.knowledgeProjection = knowledge.projection;
  }
  if (result.status === 'review' && drafted.presentationTranslations) saveDraftTranslations(projectDir, drafted.draft, drafted.presentationTranslations);
  return {...result, title: drafted.draft.title, meta: drafted.meta, attempts: drafted.attempts, retryable: result.status === 'unknown'};
}

import {currentDecision} from '../stage.mjs';

const valueSemantics = new Set(['current-value', 'recorded-value']);

/** Find unambiguous project evidence for the promised field, without taking a new decision. */
export function projectReadbackBinding(space, candidates, binding, basis) {
  const relatedToSource = hole => hole.basis.some(id => basis.includes(id));
  const choices = space.holes.filter(hole => hole.kind === 'value' && hole.valueType === 'enum'
    && hole.domain.length === valueSemantics.size && hole.domain.every(entry => valueSemantics.has(entry.value))
    && (relatedToSource(hole) || hole.affects.some(id => space.observers.some(observer => observer.id === id
      && observer.projection.observes?.some(item => item.fieldId === binding.fieldId)))));
  const choice = choices.length === 1 ? choices[0] : null;
  const stages = {...binding.stages};
  if (choice) stages.behavior = choice.targetStageId;
  const writers = space.trajectories.flatMap(trajectory => trajectory.steps.filter(step => step.kind === 'action'
    && candidates.every(candidate => candidate.model.actions.some(action => action.id === step.actionId && action.entityId === binding.entityId
      && action.effects.some(effect => effect.fieldId === binding.fieldId))))
    .map(step => ({trajectoryId: trajectory.id, stepId: step.id})));
  const specific = writers.filter(write => space.observers.some(observer => observer.kind === 'trajectory'
    && observer.includeIn.includes(stages.behavior) && observer.projection.trajectoryId === write.trajectoryId
    && observer.projection.observes.some(item => item.fieldId === binding.fieldId && item.stepId === write.stepId)));
  const available = specific.length ? specific : writers;
  return {...binding, stages, ...(choice ? {choiceHoleId: choice.id} : {}), ...(available.length === 1 ? {writeScenario: available[0]} : {})};
}

export function summarizeProjectReadbackBinding(space, binding) {
  const {id, entityId, fieldId, scopeId, audienceId} = binding;
  const field = space.base.model.entities.find(item => item.id === entityId)?.fields.find(item => item.id === fieldId);
  const trajectory = space.trajectories.find(item => item.id === binding.writeScenario?.trajectoryId);
  const step = trajectory?.steps.find(item => item.id === binding.writeScenario.stepId);
  const hole = space.holes.find(item => item.id === binding.choiceHoleId);
  const decision = currentDecision(space, hole);
  const sourceIds = [...new Set([...(field?.sourceRefs ?? []), ...(hole?.basis ?? [])])];
  return {id, entityId, fieldId, scopeId, audienceId, fieldName: field?.name ?? fieldId,
    sources: space.sources.filter(item => sourceIds.includes(item.id)).map(({id, text}) => ({id, text})),
    writeScenario: step ? {...binding.writeScenario, name: trajectory.name, stepLabel: step.label, actionId: step.actionId} : null,
    valueSemantics: hole ? {holeId: hole.id, question: hole.question, decisionId: decision?.id ?? null, value: decision?.value ?? null,
      options: hole.domain.map(({value, label}) => ({value, label}))} : null};
}

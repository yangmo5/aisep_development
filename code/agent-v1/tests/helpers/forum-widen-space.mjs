// A compiled forum Space used by the deterministic record-column migration tests.
// The topic store is written by one action and read by one query, so widening it
// still needs the ordinary model-authored component rewrites. The tag store has
// no writer and no readback: only historical trajectories seed its rows, which
// isolates the recordColumnDefaults migration from every other component edit.
import {compileDraft} from '../../server/requirements/space/drafting/draft-compiler.mjs';

export const WIDEN_NOW = '2026-12-13T00:00:00.000Z';
export const TAG_FIELD_ID = 'field.tag.rows';
export const TOPIC_FIELD_ID = 'field.topic.rows';

const inputText = [
  'Each topic has a unique topicId and a non-empty title.',
  'Each tag has a tagId and a label.',
  'A member can start a topic and both roles can list topics.',
].join('\n');

function draft() {
  return {
    schema: 'aisep-rdl-space-draft/1',
    title: 'Forum widening fixture',
    domain: 'forum',
    summary: 'Forum widening fixture',
    inputText,
    clauses: [
      {text: 'Each topic has a unique topicId and a non-empty title.', kind: 'policy', targetStage: 'behavior'},
      {text: 'Each tag has a tagId and a label.', kind: 'policy', targetStage: 'behavior'},
      {text: 'A member can start a topic and both roles can list topics.', kind: 'behavior', targetStage: 'behavior'},
    ],
    sources: [{id: 'source.user.1', kind: 'user_stated', text: inputText}],
    scope: {description: 'Forum widening fixture', deliveryCapabilities: ['Start a topic', 'List topics']},
    entities: [
      {id: 'entity.topic', name: 'Topic', fields: [
        {id: TOPIC_FIELD_ID, name: 'Topic records', type: 'list', default: [],
          element: {fields: [{id: 'topicId', type: 'text'}, {id: 'title', type: 'text'}]}},
      ]},
      {id: 'entity.tag', name: 'Tag', fields: [
        {id: TAG_FIELD_ID, name: 'Tag records', type: 'list', default: [{tagId: 'G-0', label: 'Default'}],
          element: {fields: [{id: 'tagId', type: 'text'}, {id: 'label', type: 'text'}]}},
      ]},
    ],
    roles: [{id: 'role.member', name: 'Member'}, {id: 'role.moderator', name: 'Moderator'}],
    policyFacts: [],
    capabilities: [{id: 'capability.topic.persist', kind: 'fact.persist', targetId: 'entity.topic'},
      {id: 'capability.tag.persist', kind: 'fact.persist', targetId: 'entity.tag'}],
    actions: [
      {id: 'action.topic.create', name: 'Start a topic', entityId: 'entity.topic',
        allowedRoles: ['role.member', 'role.moderator'],
        inputFields: [{id: 'create.topicId', name: 'Topic ID', type: 'text'},
          {id: 'create.title', name: 'Title', type: 'text'}],
        effects: [{fieldId: TOPIC_FIELD_ID, expr: {appendRecord: {topicId: {input: 'create.topicId'},
          title: {input: 'create.title'}}}}]},
    ],
    queries: [
      {id: 'query.topic.list', name: 'Topic list', sourceFieldId: TOPIC_FIELD_ID,
        allowedRoles: ['role.member', 'role.moderator'], orderByFieldId: 'topicId'},
    ],
    scenarios: [
      {id: 'scenario.forum.main', name: 'Create one topic', initial: {[TOPIC_FIELD_ID]: [], [TAG_FIELD_ID]: []},
        steps: [{id: 'step.create', actionId: 'action.topic.create',
          input: {'create.topicId': 'T-1', 'create.title': 'Welcome'}}]},
      {id: 'scenario.tag.seeded', name: 'Create a topic while tags are seeded',
        initial: {[TOPIC_FIELD_ID]: [], [TAG_FIELD_ID]: [{tagId: 'G-1', label: 'Seeded'}]},
        steps: [{id: 'step.create-seeded', actionId: 'action.topic.create',
          input: {'create.topicId': 'T-2', 'create.title': 'Second'}}]},
      {id: 'scenario.tag.empty', name: 'Create a topic while tags are empty',
        initial: {[TOPIC_FIELD_ID]: [], [TAG_FIELD_ID]: []},
        steps: [{id: 'step.create-empty', actionId: 'action.topic.create',
          input: {'create.topicId': 'T-3', 'create.title': 'Third'}}]},
    ],
    invariants: [], qualities: [], holes: [], knowledge: [], notes: [],
  };
}

/**
 * The compiled baseline Space. Every call returns a fresh deep copy. The draft
 * compiler emits expectation-free steps; an installed V1 Space carries explicit
 * `expect` objects, so the fixture restores that exact shape for every step.
 */
export function forumWidenSpace() {
  const compiled = compileDraft(draft(), {now: WIDEN_NOW});
  if (!compiled.space) throw new Error('The forum widening fixture did not compile: ' + JSON.stringify(compiled.diagnostics));
  const space = compiled.space;
  for (const trajectory of space.trajectories) for (const step of trajectory.steps) step.expect = {status: 'allowed'};
  return space;
}

/** Append one column to a list-of-record field without touching any other component. */
export function widenField(space, fieldId, column) {
  const field = space.base.model.entities.flatMap(entity => entity.fields).find(entry => entry.id === fieldId);
  if (!field) throw new Error('Unknown field ' + fieldId);
  const widened = structuredClone(field);
  widened.valueType.elementType.fields.push(structuredClone(column));
  return {field, widened};
}

/**
 * Reproduce the latent V1 defect this plan calls out: a step that declares
 * `status: 'denied'` while `actorRolesByAction: 'auto'` executes the action with
 * its own allowedRoles, so the observed status is `allowed`.
 */
export function withLatentRoleDenialFailure(space, {trajectoryId = 'scenario.forum.main', stepId = 'step.create'} = {}) {
  const broken = structuredClone(space);
  const trajectory = broken.trajectories.find(item => item.id === trajectoryId);
  const step = trajectory?.steps.find(item => item.id === stepId);
  if (!step) throw new Error('Unknown trajectory step ' + trajectoryId + '/' + stepId);
  step.actorRolesByAction = 'auto';
  delete step.actorRoles;
  if (step.expect) delete step.expect.state;
  step.expect = {status: 'denied', worldUnchanged: true};
  return broken;
}

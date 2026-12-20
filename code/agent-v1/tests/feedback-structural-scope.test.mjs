import test from 'node:test';
import assert from 'node:assert/strict';

import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {relatedStructuralScopeTargets} from '../server/requirements/space/hci/feedback-structural-scope.mjs';

const NOW = '2026-12-13T00:00:00.000Z';

function forumSpaceWithSeededTrajectory() {
  const inputText = [
    'Each topic has a unique non-empty topicId and a non-empty title.',
    'Each reply belongs to a topic and can be hidden by a moderator.',
    'Both roles can list all topics.',
  ].join('\n');
  const draft = {
    schema: 'aisep-rdl-space-draft/1',
    title: 'Seeded trajectory scope test',
    domain: 'forum',
    summary: 'Seeded trajectory scope test',
    inputText,
    clauses: [
      {text: 'Each topic has a unique non-empty topicId and a non-empty title.', kind: 'policy', targetStage: 'behavior'},
      {text: 'Each reply belongs to a topic and can be hidden by a moderator.', kind: 'policy', targetStage: 'behavior'},
      {text: 'Both roles can list all topics.', kind: 'observation', targetStage: 'behavior'},
    ],
    sources: [{id: 'source.user.1', kind: 'user_stated', text: inputText}],
    scope: {description: 'Forum scope test', deliveryCapabilities: ['Create topic', 'Hide reply', 'List topics']},
    entities: [
      {id: 'entity.forum', name: 'Forum', fields: [
        {id: 'field.forum.topics', name: 'Topics', type: 'list', default: [],
          element: {fields: [{id: 'topicId', type: 'text'}, {id: 'title', type: 'text'}]}},
        {id: 'field.forum.replies', name: 'Replies', type: 'list', default: [],
          element: {fields: [{id: 'replyId', type: 'text'}, {id: 'topicId', type: 'text'}, {id: 'hidden', type: 'bool'}]}},
      ]},
    ],
    roles: [{id: 'role.member', name: 'Member'}, {id: 'role.moderator', name: 'Moderator'}],
    policyFacts: [],
    capabilities: [{id: 'capability.forum.persist', kind: 'fact.persist', targetId: 'entity.forum'}],
    actions: [
      {id: 'action.topic.create', name: 'Create topic', entityId: 'entity.forum',
        allowedRoles: ['role.member', 'role.moderator'],
        inputFields: [{id: 'create.topicId', name: 'Topic ID', type: 'text'}, {id: 'create.title', name: 'Title', type: 'text'}],
        effects: [{fieldId: 'field.forum.topics', expr: {appendRecord: {topicId: {input: 'create.topicId'}, title: {input: 'create.title'}}}}]},
      {id: 'action.reply.hide', name: 'Hide reply', entityId: 'entity.forum',
        allowedRoles: ['role.moderator'],
        inputFields: [{id: 'hide.replyId', name: 'Reply ID', type: 'text'}],
        effects: [{fieldId: 'field.forum.replies', expr: {field: 'field.forum.replies'}}]},
    ],
    queries: [
      {id: 'query.topic.list', name: 'List topics', sourceFieldId: 'field.forum.topics',
        allowedRoles: ['role.member', 'role.moderator'], orderByFieldId: 'topicId'},
    ],
    scenarios: [
      {id: 'scenario.forum.main', name: 'Main flow',
        initial: {'field.forum.topics': [], 'field.forum.replies': []},
        steps: [{id: 'step.create', actionId: 'action.topic.create', input: {'create.topicId': 'T-1', 'create.title': 'One'}}]},
      {id: 'scenario.forum.hide-seeded-topic', name: 'Hide reply on seeded topic',
        initial: {'field.forum.topics': [{topicId: 'T-1', title: 'Seeded'}], 'field.forum.replies': []},
        steps: [{id: 'step.hide', actionId: 'action.reply.hide', input: {'hide.replyId': 'R-1'}}]},
      {id: 'scenario.forum.hide-empty-topics', name: 'Hide reply with empty topic list',
        initial: {'field.forum.topics': [], 'field.forum.replies': []},
        steps: [{id: 'step.hide2', actionId: 'action.reply.hide', input: {'hide.replyId': 'R-2'}}]},
    ],
    invariants: [], qualities: [], holes: [], knowledge: [], notes: [],
  };
  const compiled = compileDraft(draft, {now: NOW});
  assert.ok(compiled.space, JSON.stringify(compiled.diagnostics));
  return compiled.space;
}

test('relatedStructuralScopeTargets includes trajectories whose initial state seeds a targeted record field', () => {
  const space = forumSpaceWithSeededTrajectory();
  const related = relatedStructuralScopeTargets(space, [{kind: 'query', id: 'query.topic.list'}]);
  const trajectoryIds = related.filter(item => item.kind === 'trajectory').map(item => item.id);
  assert.ok(trajectoryIds.includes('scenario.forum.main'), 'directly consuming trajectory stays eligible');
  assert.ok(trajectoryIds.includes('scenario.forum.hide-seeded-topic'),
    'trajectory seeding non-empty rows for field.forum.topics must be eligible');
  assert.equal(trajectoryIds.includes('scenario.forum.hide-empty-topics'), false,
    'unrelated trajectory with empty initial rows stays excluded');
});

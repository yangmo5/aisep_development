// S1: a Markdown section heading or a bare document title is structural layout.
// Re-labelling one between the non-executable source categories must not block the
// review with REVIEW_SOURCE_CATEGORIES_PENDING, while genuine business
// corrections keep their explicit human-review gate.
import test from 'node:test';
import assert from 'node:assert/strict';

import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {workingIdentity} from '../server/requirements/space/hci/governance.mjs';
import {suggestRequirementsReview} from '../server/requirements/space/hci/review-suggestion.mjs';
import {readReleaseSuggestion} from '../server/requirements/space/hci/release-workbench.mjs';
import {createTempDir, removeTempDir} from './helpers.mjs';

const NOW = '2026-12-12T00:00:00.000Z';
const TITLE = '# Tier 0 Minimal Forum';
const SUMMARY = 'Build a minimal forum.';
const HEADING = '### Data Rules';
const RULE = 'Each topic has a unique topicId.';
const inputText = [TITLE, SUMMARY, HEADING, RULE].join('\n');

function fixtureSpace() {
  const result = compileDraft({
    schema: 'aisep-rdl-space-draft/1', title: 'Direct release heading fixture', domain: 'forum', summary: SUMMARY,
    inputText,
    clauses: [
      {text: TITLE, kind: 'goal', targetStage: 'behavior'},
      {text: SUMMARY, kind: 'goal', targetStage: 'behavior'},
      {text: HEADING, kind: 'unknown', targetStage: 'interaction'},
      {text: RULE, kind: 'policy', targetStage: 'behavior'},
    ],
    sources: [{id: 'source.user.1', kind: 'user_stated', text: inputText}],
    scope: {description: SUMMARY, deliveryCapabilities: ['Start a topic']},
    entities: [{id: 'entity.forum', name: 'Forum', fields: [{id: 'field.forum.topics', name: 'Topics', type: 'list',
      element: {fields: [{id: 'topicId', type: 'text'}, {id: 'title', type: 'text'}]}, default: []}]}],
    roles: [{id: 'role.member', name: 'Member'}], policyFacts: [],
    capabilities: [{id: 'capability.forum.topic', kind: 'fact.persist', targetId: 'entity.forum'}],
    actions: [{id: 'action.topic.create', name: 'Start a topic', entityId: 'entity.forum', allowedRoles: ['role.member'],
      inputFields: [{id: 'create.topicId', name: 'Topic ID', type: 'text'}, {id: 'create.title', name: 'Title', type: 'text'}],
      effects: [{fieldId: 'field.forum.topics', expr: {appendRecord: {topicId: {input: 'create.topicId'}, title: {input: 'create.title'}}}}]}],
    queries: [], scenarios: [{id: 'trajectory.forum.create', name: 'Start a topic', initial: {'field.forum.topics': []},
      steps: [{id: 'step.create', label: 'Create T-1', actionId: 'action.topic.create', input: {'create.topicId': 'T-1', 'create.title': 'Hello'}}]}],
    invariants: [], qualities: [], holes: [], knowledge: [], notes: [],
  }, {now: NOW});
  if (!result.space) throw new Error(JSON.stringify(result.diagnostics));
  return result.space;
}

function modelClientFor(changes) {
  const calls = [];
  return {calls, client: {
    name: 's1-source-classification-script',
    async chat(messages, tools, options = {}) {
      calls.push({messages, options});
      return {content: JSON.stringify({changes}), usage: {prompt_tokens: 10, completion_tokens: 5, total_tokens: 15}};
    },
  }};
}

async function runReview(t, changes) {
  const space = fixtureSpace();
  const projectDir = createTempDir('s1-heading-');
  t.after(() => removeTempDir(projectDir));
  createSpaceRecord(projectDir, {...space, events: [], decisions: [], evidence: [], artifacts: []});
  const working = workingIdentity(space);
  const model = modelClientFor(changes);
  const outcome = await suggestRequirementsReview(projectDir, {modelClient: model.client,
    selection: {provider: 'test', model: 'script', reasoningEffort: 'off'},
    workingRevision: working.revision, workingHash: working.hash, sourceOnly: true});
  return {outcome, model, projectDir};
}

const obligationFor = (space, clauseText) => {
  const clause = space.sourceLedger.clauses.find(item => item.text === clauseText);
  return space.sourceLedger.obligations.find(item => item.clauseId === clause?.id);
};

test('Markdown heading re-labelling between non-executable categories does not block the review', async t => {
  const space = fixtureSpace();
  const title = obligationFor(space, TITLE);
  const heading = obligationFor(space, HEADING);
  assert.equal(title.kind, 'goal');
  assert.equal(heading.kind, 'unknown');
  const {outcome} = await runReview(t, [
    {obligationId: title.id, kind: 'interaction_request', reason: 'Heading supplies context, not a goal.'},
    {obligationId: heading.id, kind: 'interaction_request', reason: 'Section heading supplies context only.'},
  ]);
  assert.equal(outcome.ok, true, JSON.stringify(outcome.blockers ?? outcome));
  assert.deepEqual(outcome.sourceCorrections, []);
  assert.equal(outcome.structuralCorrections?.length, 2, 'the filtered structural proposals are retained as a normal record');
  assert.deepEqual(outcome.structuralCorrections.map(item => item.from), ['goal', 'unknown']);
});

test('a genuine business correction on a non-heading clause keeps the native blocking gate', async t => {
  const space = fixtureSpace();
  const rule = obligationFor(space, RULE);
  assert.equal(rule.kind, 'policy');
  const {outcome, projectDir} = await runReview(t, [
    {obligationId: rule.id, kind: 'quality', reason: 'Uniqueness is a measurable quality requirement.'},
  ]);
  assert.equal(outcome.ok, false);
  assert.equal(outcome.blockers[0].code, 'REVIEW_SOURCE_CATEGORIES_PENDING');
  assert.deepEqual(outcome.sourceCorrections.map(item => item.obligationId), [rule.id]);
  const stored = readReleaseSuggestion(projectDir, outcome.suggestion.hash);
  assert.equal(stored.evidence.structuralCorrections, undefined,
    'no structural proposal is recorded when the model proposed only a business correction');
});

test('a heading proposal that crosses into an executable category still blocks', async t => {
  const space = fixtureSpace();
  const heading = obligationFor(space, HEADING);
  const {outcome} = await runReview(t, [
    {obligationId: heading.id, kind: 'behavior', reason: 'The heading carries an executable rule.'},
  ]);
  assert.equal(outcome.ok, false);
  assert.equal(outcome.blockers[0].code, 'REVIEW_SOURCE_CATEGORIES_PENDING');
  assert.deepEqual(outcome.sourceCorrections.map(item => item.obligationId), [heading.id]);
});

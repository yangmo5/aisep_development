// Query filter contract: prompt declaration + filters compilation + real execution.
//
// The closed draft schema and the compiler already accepted `queries[].filters`; the
// drafting prompt never described it, so a model could only emit an unfiltered
// `predicate: {literal: true}` query. These tests pin all three layers:
//   1. the prompt states the filters contract (schema + structural rule 3 + sample);
//   2. validateDraft accepts mixed {fieldId, inputFieldId} and {fieldId, equals} filters
//      and rejects ambiguous or unresolvable ones;
//   3. compileDraft emits `predicate: {op:'all', args:[...]}` with the query input field,
//      and executeQuery really filters by input + literal and sorts by orderBy.
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {buildDraftMessages, buildSystemPrompt, PROMPT_VERSION} from '../server/requirements/space/drafting/draft-prompt.mjs';
import {splitInputClauses, validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {buildCandidates} from '../server/requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../server/requirements/space/hci/projection.mjs';
import {candidateSpecification} from '../server/requirements/space/projectors.mjs';
import {computeImplementationHash} from '../server/requirements/identity.mjs';
import {executeQuery} from '../server/requirements/query-executor.mjs';

const INPUT_TEXT = 'Members and moderators start topics with a unique topicId; the topic list is ordered by topicId. '
  + 'Members and moderators post replies to an existing topic and every new reply is visible; '
  + 'only a moderator hides an existing visible reply. The visible reply list for one topic returns only visible replies ordered by replyId.';

function forumDraft({filters} = {}) {
  const replyKey = {from: {field: 'field.reply.rows'}, key: {replyId: {input: 'hide.replyId'}}};
  return {
    schema: 'aisep-rdl-space-draft/1',
    title: 'Minimal forum topics and replies',
    summary: 'Members and moderators start topics and post replies; only moderators hide replies and the visible reply list is scoped to one topic.',
    inputText: INPUT_TEXT,
    clauses: splitInputClauses(INPUT_TEXT).map(entry => ({text: entry.text, kind: 'behavior', targetStage: 'behavior'})),
    sources: [{id: 'source.user.1', kind: 'user_stated', text: INPUT_TEXT}],
    entities: [
      {id: 'entity.topic', name: 'Topic', fields: [{id: 'field.topic.rows', name: 'Topic records', type: 'list', default: [],
        element: {fields: [{id: 'topicId', type: 'text'}, {id: 'topicTitle', type: 'text'}, {id: 'topicBody', type: 'text'}, {id: 'topicAuthorName', type: 'text'}]}}]},
      {id: 'entity.reply', name: 'Reply', fields: [{id: 'field.reply.rows', name: 'Reply records', type: 'list', default: [],
        element: {fields: [{id: 'replyId', type: 'text'}, {id: 'replyTopicId', type: 'text'}, {id: 'replyBody', type: 'text'}, {id: 'replyAuthorName', type: 'text'}, {id: 'replyHidden', type: 'bool'}]}}]},
    ],
    roles: [{id: 'role.member', name: 'Member'}, {id: 'role.moderator', name: 'Moderator'}],
    actions: [
      {id: 'action.topic.create', name: 'Start a topic', entityId: 'entity.topic', allowedRoles: ['role.member', 'role.moderator'],
        inputFields: [{id: 'create.topicId', type: 'text'}, {id: 'create.topicTitle', type: 'text'}, {id: 'create.topicBody', type: 'text'}, {id: 'create.topicAuthorName', type: 'text'}],
        guard: {not: {hasKey: {from: {field: 'field.topic.rows'}, key: {topicId: {input: 'create.topicId'}}}}},
        effects: [{fieldId: 'field.topic.rows', expr: {appendRecord: {topicId: {input: 'create.topicId'}, topicTitle: {input: 'create.topicTitle'},
          topicBody: {input: 'create.topicBody'}, topicAuthorName: {input: 'create.topicAuthorName'}}}}]},
      {id: 'action.reply.create', name: 'Post a reply', entityId: 'entity.reply', allowedRoles: ['role.member', 'role.moderator'],
        inputFields: [{id: 'reply.replyId', type: 'text'}, {id: 'reply.topicId', type: 'text'}, {id: 'reply.replyBody', type: 'text'}, {id: 'reply.replyAuthorName', type: 'text'}],
        guard: {and: [
          {hasKey: {from: {field: 'field.topic.rows'}, key: {topicId: {input: 'reply.topicId'}}}},
          {not: {hasKey: {from: {field: 'field.reply.rows'}, key: {replyId: {input: 'reply.replyId'}}}}},
        ]},
        effects: [{fieldId: 'field.reply.rows', expr: {appendRecord: {replyId: {input: 'reply.replyId'}, replyTopicId: {input: 'reply.topicId'},
          replyBody: {input: 'reply.replyBody'}, replyAuthorName: {input: 'reply.replyAuthorName'},
          replyHidden: {literal: {type: 'bool', value: false}}}}}]},
      {id: 'action.reply.hide', name: 'Hide a reply', entityId: 'entity.reply', allowedRoles: ['role.moderator'],
        inputFields: [{id: 'hide.replyId', type: 'text'}],
        guard: {if: [
          {hasKey: {from: {field: 'field.reply.rows'}, key: {replyId: {input: 'hide.replyId'}}}},
          {compare: ['eq', {readByKey: {...replyKey, fieldId: 'replyHidden'}}, {literal: {type: 'bool', value: false}}]},
          {literal: {type: 'bool', value: false}},
        ]},
        effects: [{fieldId: 'field.reply.rows', expr: {updateByKey: {...replyKey, fields: {replyHidden: {literal: {type: 'bool', value: true}}}}}}]},
    ],
    holes: [],
    queries: [
      {id: 'query.topic.list', name: 'All topics by topicId', sourceFieldId: 'field.topic.rows',
        allowedRoles: ['role.member', 'role.moderator'], orderByFieldId: 'topicId',
        businessKey: {scope: 'entity.topic', columns: ['topicId']}},
      {id: 'query.reply.visible', name: 'Visible replies for one topic by replyId', sourceFieldId: 'field.reply.rows',
        allowedRoles: ['role.member', 'role.moderator'], orderByFieldId: 'replyId',
        businessKey: {scope: 'entity.reply', columns: ['replyId']},
        ...(filters === undefined ? {} : {filters})},
    ],
    trajectory: {id: 'trajectory.forum', name: 'Start a topic, reply, then hide', steps: [
      {id: 'step.topic.create', actionId: 'action.topic.create', input: {'create.topicId': 't-1', 'create.topicTitle': 'First topic',
        'create.topicBody': 'First body', 'create.topicAuthorName': 'alice'}},
      {id: 'step.reply.create', actionId: 'action.reply.create', input: {'reply.replyId': 'r-1', 'reply.topicId': 't-1',
        'reply.replyBody': 'First reply', 'reply.replyAuthorName': 'bob'}},
      {id: 'step.reply.hide', actionId: 'action.reply.hide', input: {'hide.replyId': 'r-1'}},
    ]},
  };
}

const MIXED_FILTERS = [
  {fieldId: 'replyTopicId', inputFieldId: 'query.reply.topicId'},
  {fieldId: 'replyHidden', equals: false},
];

function diagnosticsFor(draft) {
  try {
    return validateDraft(draft).diagnostics;
  } catch (error) {
    return [{code: 'THREW', message: String(error?.message ?? error)}];
  }
}

test('the drafting prompt declares the closed queries[].filters contract in the schema, rule 3 and a sample', () => {
  for (const {label, compact} of [{label: 'default', compact: false}, {label: 'compact', compact: true}]) {
    const system = buildSystemPrompt({compact, canonicalNarrative: true});
    assert.match(system, /Prompt version: space-draft-prompt\/15/u, `${label}: prompt version stays compatible`);
    assert.ok(system.includes('"filters":[{"fieldId":"scalar element-field ID", "inputFieldId":'), `${label}: the closed queries schema lists filters`);
    assert.ok(system.includes('"equals":"optional scalar literal (mutually exclusive with inputFieldId)"'), `${label}: the schema marks the two filter forms exclusive`);
    assert.ok(system.includes('"businessKey":{"scope":"optional entity ID", "columns":["immutable element-field ID"]}'), `${label}: the schema lists businessKey beside filters`);
    assert.ok(system.includes('Declare queries[].filters for every caller-parameter or fixed visibility/status condition'), `${label}: rule 3 requires filters`);
    assert.ok(system.includes('a condition-bearing query must not be an unfiltered full scan'), `${label}: rule 3 forbids unfiltered full scans`);
    assert.ok(system.includes('{"fieldId":"hidden","equals":false}'), `${label}: rule 3 carries a literal filter example`);
  }
  const compact = buildSystemPrompt({compact: true, canonicalNarrative: true});
  assert.ok(compact.includes('Filtered query example: "filters":[{"fieldId":"done","equals":false}]'), 'the query example section shows a fixed filter');
  assert.ok(compact.includes('"filters":[{"fieldId":"caseNumber","inputFieldId":"query.case.number"}]'), 'the query example section shows a caller-supplied filter');
  // Step-1 budget guard: the filters contract is an incremental addition, not a rewrite.
  assert.ok(compact.length < 34_000, `compact prompt grew beyond the step-1 budget (${compact.length} chars)`);
  assert.ok(buildSystemPrompt({canonicalNarrative: true}).length < 36_000, 'default prompt grew beyond the step-1 budget');
  const messages = buildDraftMessages({text: INPUT_TEXT, assembleSources: true, canonicalNarrative: true});
  assert.ok(messages[0].content.includes('Declare queries[].filters'), 'the single-author assemble-sources prompt carries the contract');
  assert.equal(PROMPT_VERSION, 'space-draft-prompt/15');
});

test('validateDraft accepts mixed inputFieldId + equals filters and rejects ambiguous or unresolvable ones', () => {
  assert.deepEqual(diagnosticsFor(forumDraft({filters: MIXED_FILTERS})), [], 'a mixed filter list validates');

  const ambiguous = diagnosticsFor(forumDraft({filters: [
    {fieldId: 'replyTopicId', inputFieldId: 'query.reply.topicId', equals: 't-1'},
  ]}));
  assert.ok(ambiguous.some(item => item.code === 'DRAFT_SCHEMA_INVALID' && /exactly one of inputFieldId or equals/u.test(item.message)),
    JSON.stringify(ambiguous));

  const empty = diagnosticsFor(forumDraft({filters: [{fieldId: 'replyTopicId'}]}));
  assert.ok(empty.some(item => item.code === 'DRAFT_SCHEMA_INVALID' && /exactly one of inputFieldId or equals/u.test(item.message)),
    JSON.stringify(empty));

  const unknownColumn = diagnosticsFor(forumDraft({filters: [{fieldId: 'replyUnknown', equals: 'x'}]}));
  assert.ok(unknownColumn.some(item => item.code === 'DRAFT_REFERENCE_UNKNOWN' && /scalar element field/u.test(item.message)),
    JSON.stringify(unknownColumn));

  const duplicateInput = diagnosticsFor(forumDraft({filters: [{fieldId: 'replyTopicId', inputFieldId: 'create.topicId'}]}));
  assert.ok(duplicateInput.length > 0, 'a query input ID may not collide with an action input ID');
});

test('compileDraft turns mixed filters into an all-predicate, one query input field and ascending orderBy', () => {
  const compiled = compileDraft(forumDraft({filters: MIXED_FILTERS}), {now: '2026-12-12T00:00:00.000Z'});
  assert.deepEqual(compiled.diagnostics, []);
  assert.ok(compiled.space, 'the filtered draft compiles to a space');
  const declaration = compiled.space.base.model.queries.find(query => query.id === 'query.reply.visible');

  assert.equal(declaration.predicate.op, 'all', 'two filters compile to a compound predicate, not a literal true');
  assert.notEqual(declaration.predicate.op, 'literal');
  assert.equal(declaration.predicate.args.length, 2);
  const [topicComparison, hiddenComparison] = declaration.predicate.args;
  assert.equal(topicComparison.op, 'compare');
  assert.equal(topicComparison.operator, 'eq');
  assert.deepEqual(topicComparison.left, {op: 'get', record: {op: 'variable', name: 'row'}, fieldId: 'replyTopicId'});
  assert.deepEqual(topicComparison.right, {op: 'field', id: 'query.reply.topicId'});
  assert.equal(hiddenComparison.op, 'compare');
  assert.equal(hiddenComparison.left.fieldId, 'replyHidden');
  assert.deepEqual(hiddenComparison.right, {op: 'literal', valueType: {kind: 'bool'}, value: false});

  assert.deepEqual(declaration.inputFields.map(field => field.id), ['query.reply.topicId']);
  assert.equal(declaration.inputFields[0].valueType.kind, 'text', 'the query input type is inferred from the element field');
  assert.equal(declaration.inputFields[0].nullable, false);
  assert.deepEqual(declaration.orderBy, [{fieldId: 'replyId', direction: 'asc', nulls: 'last'}]);
  assert.deepEqual(declaration.businessKey, {scope: 'entity.reply', columns: ['replyId']});

  const unfiltered = compileDraft(forumDraft({}), {now: '2026-12-12T00:00:00.000Z'}).space.base.model.queries
    .find(query => query.id === 'query.reply.visible');
  assert.deepEqual(unfiltered.predicate, {op: 'literal', valueType: {kind: 'bool'}, value: true}, 'the legacy unfiltered shape is unchanged');
  assert.deepEqual(unfiltered.inputFields, []);

  const single = compileDraft(forumDraft({filters: [MIXED_FILTERS[1]]}), {now: '2026-12-12T00:00:00.000Z'}).space.base.model.queries
    .find(query => query.id === 'query.reply.visible');
  assert.equal(single.predicate.op, 'compare', 'one filter stays a single comparison');
});

test('executeQuery filters by the query input and the literal, then sorts by orderBy ascending', () => {
  const compiled = compileDraft(forumDraft({filters: MIXED_FILTERS}), {now: '2026-12-12T00:00:00.000Z'});
  assert.ok(compiled.space);
  const space = compiled.space;
  const candidate = chooseWorkingCandidate(buildCandidates(space, {implementationHash: computeImplementationHash()}), space);
  assert.ok(candidate?.valid, 'the compiled space materializes a valid candidate');
  const {specification, specIdentity} = candidateSpecification(candidate);

  const world = {
    'field.topic.rows': [
      {topicId: 't-1', topicTitle: 'First topic', topicBody: 'First body', topicAuthorName: 'alice'},
      {topicId: 't-2', topicTitle: 'Second topic', topicBody: 'Second body', topicAuthorName: 'carol'},
    ],
    'field.reply.rows': [
      {replyId: 'r-3', replyTopicId: 't-1', replyBody: 'Hidden reply', replyAuthorName: 'dave', replyHidden: true},
      {replyId: 'r-2', replyTopicId: 't-1', replyBody: 'Second reply', replyAuthorName: 'bob', replyHidden: false},
      {replyId: 'r-1', replyTopicId: 't-1', replyBody: 'First reply', replyAuthorName: 'alice', replyHidden: false},
      {replyId: 'r-t2', replyTopicId: 't-2', replyBody: 'Other topic reply', replyAuthorName: 'eve', replyHidden: false},
    ],
  };
  const result = executeQuery('query.reply.visible', {specification, world, specIdentity,
    input: {'query.reply.topicId': 't-1'}, actorRoles: ['role.member']});
  assert.equal(result.status, 'allowed', JSON.stringify(result.diagnostics));
  assert.deepEqual(result.rows.map(row => row.replyId), ['r-1', 'r-2'],
    'only visible replies of t-1 survive, in replyId ascending order');
  for (const row of result.rows) {
    assert.deepEqual(Object.keys(row).sort(), ['replyAuthorName', 'replyBody', 'replyHidden', 'replyId', 'replyTopicId']);
    assert.equal(row.replyTopicId, 't-1');
    assert.equal(row.replyHidden, false);
  }

  const otherTopic = executeQuery('query.reply.visible', {specification, world, specIdentity,
    input: {'query.reply.topicId': 't-2'}, actorRoles: ['role.moderator']});
  assert.equal(otherTopic.status, 'allowed');
  assert.deepEqual(otherTopic.rows.map(row => row.replyId), ['r-t2'], 'the scope never leaks across topics');

  const missingInput = executeQuery('query.reply.visible', {specification, world, specIdentity, actorRoles: ['role.member']});
  assert.equal(missingInput.status, 'blocked', 'the topic parameter is a required query input');
  assert.ok(missingInput.reasonCodes.includes('INPUT_INVALID'), JSON.stringify(missingInput.reasonCodes));
  assert.equal(missingInput.rows, null);

  const denied = executeQuery('query.reply.visible', {specification, world, specIdentity,
    input: {'query.reply.topicId': 't-1'}, actorRoles: []});
  assert.equal(denied.status, 'denied', 'a caller outside the allowed roles sees no rows');
  assert.equal(denied.rows, null);
});

test('scenario replay prepares an isolated specification once and never shares an answer across actors, inputs or state',async()=>{
 const {prepareQueryReplay}=await import('../server/requirements/query-executor.mjs');
 const {space}=compileDraft(forumDraft({filters:MIXED_FILTERS}));
 const candidate=chooseWorkingCandidate(buildCandidates(space,{implementationHash:computeImplementationHash()}),space);
 const seed=structuredClone(candidateSpecification(candidate));const {specification,specIdentity}=seed;
 const replay=prepareQueryReplay(specification,specIdentity),query='query.reply.visible';
 const world={'field.topic.rows':[],'field.reply.rows':[{replyId:'A',replyTopicId:'T',replyBody:'R',replyAuthorName:'B',replyHidden:false}]};
 const opts={world,input:{'query.reply.topicId':'T'},actorRoles:['role.member']};
 const direct=executeQuery(query,{specification,specIdentity,...opts});assert.equal(direct.status,'allowed');assert.equal(direct.rows.length,1);
 assert.deepEqual(replay(query,opts),direct);assert.equal(replay(query,{...opts,actorRoles:[]}).status,'denied');
 assert.equal(replay(query,{...opts,input:{}}).status,'blocked');world['field.reply.rows'][0].replyHidden=true;
 assert.deepEqual(replay(query,opts).rows,[]);world['field.reply.rows'][0].replyHidden=false;
 specification.queryModule.queries=[];assert.deepEqual(replay(query,opts),direct);
 assert.equal(prepareQueryReplay(specification,specIdentity)(query,opts).status,'blocked');
});

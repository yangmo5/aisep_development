// Offline DSL fixtures for the Tier 0 forum (`--dsl-only`).
//
// Two variants of the same business draft, compiled by the real
// validateDraft → compileDraft pipeline:
//
//   withFilters: true   queries.reply.visible declares
//                       filters [{replyTopicId, inputFieldId}, {replyHidden, equals:false}],
//                       which the compiler turns into a compound `all` predicate plus one
//                       query input field (the contract this plan fixes).
//   withFilters: false  the historical shape recorded by run 20261212-173232: no filters,
//                       i.e. `predicate: {literal: true}` and `inputFields: []`.
//
// The two fixtures differ only in `queries[].filters`, so the black-box DSL checks
// (D-01..D-04) isolate exactly that variable.
import {splitInputClauses} from '../../../agent-v1/server/requirements/space/drafting/draft-schema.mjs';

export const FORUM_INPUT_TEXT = 'Members and moderators start topics with a unique topicId; the topic list is ordered by topicId. '
  + 'Members and moderators post replies to an existing topic and every new reply is visible; '
  + 'only a moderator hides an existing visible reply. The visible reply list for one topic returns only visible replies ordered by replyId.';

const CLAUSE_KINDS = ['behavior', 'behavior', 'behavior'];

function forumClauses() {
  const split = splitInputClauses(FORUM_INPUT_TEXT);
  if (split.length !== CLAUSE_KINDS.length) {
    throw new Error(`Tier0 forum fixture clause count changed: ${split.length} (expected ${CLAUSE_KINDS.length})`);
  }
  return split.map((entry, index) => ({text: entry.text, kind: CLAUSE_KINDS[index], targetStage: 'behavior'}));
}

export function tier0ForumDraft({withFilters = true} = {}) {
  const replyTopicKey = {from: {field: 'field.reply.rows'}, key: {replyId: {input: 'hide.replyId'}}};
  return {
    schema: 'aisep-rdl-space-draft/1',
    title: 'Minimal forum topics and replies',
    summary: 'Members and moderators start topics and post replies; only moderators hide replies and the visible reply list is scoped to one topic.',
    inputText: FORUM_INPUT_TEXT,
    clauses: forumClauses(),
    sources: [{id: 'source.user.1', kind: 'user_stated', text: FORUM_INPUT_TEXT}],
    scope: {description: 'A minimal local forum of topics and replies with moderator-only hiding.', deliveryCapabilities: ['Start a topic', 'Post a reply']},
    entities: [
      {
        id: 'entity.topic',
        name: 'Topic',
        fields: [{
          id: 'field.topic.rows',
          name: 'Topic records',
          type: 'list',
          element: {fields: [
            {id: 'topicId', type: 'text'},
            {id: 'topicTitle', type: 'text'},
            {id: 'topicBody', type: 'text'},
            {id: 'topicAuthorName', type: 'text'},
          ]},
          default: [],
        }],
      },
      {
        id: 'entity.reply',
        name: 'Reply',
        fields: [{
          id: 'field.reply.rows',
          name: 'Reply records',
          type: 'list',
          element: {fields: [
            {id: 'replyId', type: 'text'},
            {id: 'replyTopicId', type: 'text'},
            {id: 'replyBody', type: 'text'},
            {id: 'replyAuthorName', type: 'text'},
            {id: 'replyHidden', type: 'bool'},
          ]},
          default: [],
        }],
      },
    ],
    roles: [{id: 'role.member', name: 'Member'}, {id: 'role.moderator', name: 'Moderator'}],
    capabilities: [
      {id: 'capability.forum.start-topic', kind: 'commitment.accept', targetId: 'entity.topic'},
      {id: 'capability.forum.post-reply', kind: 'commitment.accept', targetId: 'entity.reply'},
    ],
    actions: [
      {
        id: 'action.topic.create',
        name: 'Start a topic',
        entityId: 'entity.topic',
        allowedRoles: ['role.member', 'role.moderator'],
        inputFields: [
          {id: 'create.topicId', name: 'Topic ID', type: 'text'},
          {id: 'create.topicTitle', name: 'Title', type: 'text'},
          {id: 'create.topicBody', name: 'Body', type: 'text'},
          {id: 'create.topicAuthorName', name: 'Author name', type: 'text'},
        ],
        guard: {not: {hasKey: {from: {field: 'field.topic.rows'}, key: {topicId: {input: 'create.topicId'}}}}},
        effects: [{fieldId: 'field.topic.rows', expr: {appendRecord: {
          topicId: {input: 'create.topicId'},
          topicTitle: {input: 'create.topicTitle'},
          topicBody: {input: 'create.topicBody'},
          topicAuthorName: {input: 'create.topicAuthorName'},
        }}}],
      },
      {
        id: 'action.reply.create',
        name: 'Post a reply',
        entityId: 'entity.reply',
        allowedRoles: ['role.member', 'role.moderator'],
        inputFields: [
          {id: 'reply.replyId', name: 'Reply ID', type: 'text'},
          {id: 'reply.topicId', name: 'Topic ID', type: 'text'},
          {id: 'reply.replyBody', name: 'Body', type: 'text'},
          {id: 'reply.replyAuthorName', name: 'Author name', type: 'text'},
        ],
        guard: {and: [
          {hasKey: {from: {field: 'field.topic.rows'}, key: {topicId: {input: 'reply.topicId'}}}},
          {not: {hasKey: {from: {field: 'field.reply.rows'}, key: {replyId: {input: 'reply.replyId'}}}}},
        ]},
        effects: [{fieldId: 'field.reply.rows', expr: {appendRecord: {
          replyId: {input: 'reply.replyId'},
          replyTopicId: {input: 'reply.topicId'},
          replyBody: {input: 'reply.replyBody'},
          replyAuthorName: {input: 'reply.replyAuthorName'},
          replyHidden: {literal: {type: 'bool', value: false}},
        }}}],
      },
      {
        id: 'action.reply.hide',
        name: 'Hide a reply',
        entityId: 'entity.reply',
        allowedRoles: ['role.moderator'],
        inputFields: [{id: 'hide.replyId', name: 'Reply ID', type: 'text'}],
        guard: {if: [
          {hasKey: {from: {field: 'field.reply.rows'}, key: {replyId: {input: 'hide.replyId'}}}},
          {compare: ['eq', {readByKey: {...replyTopicKey, fieldId: 'replyHidden'}}, {literal: {type: 'bool', value: false}}]},
          {literal: {type: 'bool', value: false}},
        ]},
        effects: [{fieldId: 'field.reply.rows', expr: {updateByKey: {...replyTopicKey, fields: {
          replyHidden: {literal: {type: 'bool', value: true}},
        }}}}],
      },
    ],
    invariants: [],
    holes: [],
    queries: [
      {
        id: 'query.topic.list',
        name: 'All topics by topicId',
        sourceFieldId: 'field.topic.rows',
        allowedRoles: ['role.member', 'role.moderator'],
        orderByFieldId: 'topicId',
        businessKey: {scope: 'entity.topic', columns: ['topicId']},
      },
      {
        id: 'query.reply.visible',
        name: 'Visible replies for one topic by replyId',
        sourceFieldId: 'field.reply.rows',
        allowedRoles: ['role.member', 'role.moderator'],
        orderByFieldId: 'replyId',
        businessKey: {scope: 'entity.reply', columns: ['replyId']},
        ...(withFilters ? {filters: [
          {fieldId: 'replyTopicId', inputFieldId: 'query.reply.topicId'},
          {fieldId: 'replyHidden', equals: false},
        ]} : {}),
      },
    ],
    trajectory: {
      id: 'trajectory.forum',
      name: 'Start a topic, reply, then hide',
      steps: [
        {id: 'step.topic.create', actionId: 'action.topic.create', input: {
          'create.topicId': 't-1', 'create.topicTitle': 'First topic', 'create.topicBody': 'First body', 'create.topicAuthorName': 'alice'}},
        {id: 'step.reply.create', actionId: 'action.reply.create', input: {
          'reply.replyId': 'r-1', 'reply.topicId': 't-1', 'reply.replyBody': 'First reply', 'reply.replyAuthorName': 'bob'}},
        {id: 'step.reply.hide', actionId: 'action.reply.hide', input: {'hide.replyId': 'r-1'}},
      ],
    },
    notes: ['Fixture for the zero-LLM DSL acceptance; it is not a live model output.'],
  };
}

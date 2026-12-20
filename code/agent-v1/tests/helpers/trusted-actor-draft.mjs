// Neutral synthetic unit fixture. These actors are replay metadata, not human approval.
export const ACTOR_REVIEW_TEXT = 'Different reviewers submit independent opinions and each reviewer votes at most once.';
export function trustedActorDraft() {
  return {
    schema: 'aisep-rdl-space-draft/1', title: 'Independent review identity', domain: 'review',
    inputText: ACTOR_REVIEW_TEXT,
    clauses: [{text: ACTOR_REVIEW_TEXT, kind: 'policy', targetStage: 'behavior', interpretation: ACTOR_REVIEW_TEXT}],
    sources: [{id: 'source.review', kind: 'user_stated', text: ACTOR_REVIEW_TEXT}],
    entities: [{id: 'entity.review', name: 'Review', fields: [
      {id: 'field.review.votes', name: 'Review history', type: 'list', element: {fields: [
        {id: 'author', type: 'text'}, {id: 'result', type: 'text'},
      ]}, default: []},
    ]}],
    roles: [{id: 'role.reviewer', name: 'Reviewer'}],
    actions: [{id: 'action.review.vote', name: 'Record opinion', entityId: 'entity.review',
      inputFields: [{id: 'input.reviewerId', name: 'Untrusted reviewer label', type: 'text'},
        {id: 'input.result', name: 'Opinion', type: 'text'}],
      allowedRoles: ['role.reviewer'],
      guard: {not: {some: {from: {field: 'field.review.votes'}, as: 'vote', where: {
        compare: ['eq', {get: {record: {var: 'vote'}, fieldId: 'author'}}, {actorId: true}],
      }}}},
      effects: [{fieldId: 'field.review.votes', expr: {appendRecord: {
        author: {actorId: true}, result: {input: 'input.result'},
      }}}],
    }],
    queries: [{id: 'query.review.votes', name: 'Review history', sourceFieldId: 'field.review.votes',
      allowedRoles: ['role.reviewer'], orderByFieldId: 'author'}],
    holes: [],
    scenarios: [{id: 'scenario.independent', name: 'Different reviewers agree', steps: [
      {id: 'step.review.first', actionId: 'action.review.vote', actorId: 'reviewer.alpha',
        input: {'input.reviewerId': 'forged.first', 'input.result': 'agree'}},
      {id: 'step.review.repeat', actionId: 'action.review.vote', actorId: 'reviewer.alpha',
        input: {'input.reviewerId': 'forged.second', 'input.result': 'agree'}},
      {id: 'step.review.second', actionId: 'action.review.vote', actorId: 'reviewer.beta',
        input: {'input.reviewerId': 'forged.third', 'input.result': 'agree'}},
    ]}],
  };
}

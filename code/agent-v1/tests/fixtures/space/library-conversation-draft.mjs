import {DRAFT_EXAMPLE} from '../../../server/requirements/space/drafting/draft-prompt.mjs';

export function libraryConversationDraft({withIntake = false} = {}) {
  const draft = structuredClone(DRAFT_EXAMPLE);
  delete draft.inputText;
  delete draft.sources;
  delete draft.clauses;
  draft.title = 'Library Loans';
  draft.summary = 'Readers borrow and return books. The response to exceeding the maximum remains undecided.';
  draft.scope.description = 'Borrowing through return, excluding reservations.';
  draft.scope.deliveryCapabilities = ['Borrow books', 'Return books'];
  const [book] = draft.entities;
  book.name = 'Book';
  ['Available copies', 'Borrowed copies', 'Limit exceeded'].forEach((label, index) => {book.fields[index].name = label;});
  draft.roles[0].name = 'Reader';
  draft.actions[0].name = 'Borrow books';
  draft.actions[0].inputFields[0].name = 'Borrow quantity';
  draft.actions[1].name = 'Return books';
  draft.actions[1].inputFields[0].name = 'Return quantity';
  const [hole] = draft.holes;
  hole.title = 'Loan limit enforcement';
  hole.question = 'When the maximum of 3 books is exceeded, should borrowing be rejected or allowed with a flag?';
  const policySourceId = withIntake ? 'source.user.intakeAnswers' : 'source.user.1';
  hole.sourceIds = [policySourceId];
  hole.defaultOptionBasis = {kind: 'model_assumption', sourceRefs: [policySourceId], rationale: 'Enforce the limit for the trial until the policy is decided.'};
  hole.options[0].label = 'Enforce the limit';
  hole.options[0].consequence = 'Reject borrowing above the limit without changing the number of available or borrowed copies.';
  hole.options[1].label = 'Allow and flag';
  hole.options[1].consequence = 'Allow borrowing above the limit and set a flag for follow-up.';
  draft.policyFacts[0].sourceId = policySourceId;
  draft.trajectory.name = 'Borrow twice then return';
  ['Borrow 3 books', 'Borrow 2 more books', 'Return 1 book'].forEach((label, index) => {draft.trajectory.steps[index].label = label;});
  draft.notes = ['The two options produce different results on the same trial trajectory.'];
  draft.clauseKinds = [
    {kind: 'goal', targetStage: 'interaction', interpretation: 'Build a library loan system.', objectRefs: ['goal.main']},
    {kind: 'scope', targetStage: 'interaction', interpretation: 'Cover borrowing through return. Exclude reservations from the first phase.', objectRefs: ['scope']},
    {kind: 'behavior', targetStage: 'behavior', interpretation: 'Readers may record book loans and returns.', objectRefs: ['action.book.borrow', 'action.book.return']},
    {kind: 'policy', targetStage: 'behavior', interpretation: 'At most 3 books may be borrowed simultaneously for each title. What happens above the limit is undecided.', objectRefs: ['hole.borrowLimit']},
  ];
  if (!withIntake) draft.clauseKinds = draft.clauseKinds.slice(2);
  return draft;
}

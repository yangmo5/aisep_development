/** Explicit trial expectations for the library fixture's proposed enforce default. */
export function withLibraryTrajectoryExpectations(nativeDraft) {
  const draft = structuredClone(nativeDraft);
  delete draft.trajectory;
  draft.scenarios = [{id: 'scenario.library.borrow-return', name: 'Borrow within the limit and return one copy', steps: [
    {id: 'step.library.success.borrow', actionId: 'action.book.borrow', input: {'borrow.quantity': 3},
      expect: {status: 'allowed', state: {'field.book.stock': 2, 'field.book.borrowed': 3, 'field.book.overLimit': false}}},
    {id: 'step.library.success.return', actionId: 'action.book.return', input: {'return.quantity': 1},
      expect: {status: 'allowed', state: {'field.book.stock': 3, 'field.book.borrowed': 2, 'field.book.overLimit': false}}},
  ]}, {id: 'scenario.library.excess-proposal', name: 'Proposed enforce default denies borrowing above three', steps: [
    {id: 'step.library.limit.borrow', actionId: 'action.book.borrow', input: {'borrow.quantity': 3},
      expect: {status: 'allowed', state: {'field.book.stock': 2, 'field.book.borrowed': 3, 'field.book.overLimit': false}}},
    {id: 'step.library.limit.excess', actionId: 'action.book.borrow', input: {'borrow.quantity': 2},
      expect: {status: 'denied', worldUnchanged: true,
        state: {'field.book.stock': 2, 'field.book.borrowed': 3, 'field.book.overLimit': false}}},
  ]}];
  return draft;
}

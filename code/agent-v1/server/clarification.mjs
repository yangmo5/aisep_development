/** 反馈阶段重新获得澄清预算；不修改初始阶段。 */
export function resetClarificationForFeedback(current = {}) {
  const previous = current && typeof current === 'object' ? current : {};
  return {
    ...previous,
    asked: 0,
    max: 5,
    closed: false,
    pendingQuestionId: null,
    phase: 'feedback',
    feedbackRound: (Number(previous.feedbackRound) || 0) + 1,
  };
}

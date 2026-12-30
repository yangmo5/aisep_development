// The selected target is a reference for understanding the change. It is only
// passed as a legacy appearance instruction after a presentation-only decision.
export function buildChangeContext({ text, resume, answers, selection, selectedTarget, referenceContext } = {}) {
  const submitted = [...(Array.isArray(resume?.priorReplies) ? resume.priorReplies : []),
    ...(Array.isArray(resume?.replies) ? resume.replies : Array.isArray(answers) ? answers : [])];
  const actualAnswers = submitted.map(value => typeof value === 'string' ? value : value?.text)
    .filter(value => typeof value === 'string' && value.trim())
    .map(value => ({ text: value }));
  return {
    text: typeof text === 'string' ? text : '',
    answers: actualAnswers,
    ...(selection && { selection }),
    ...(selectedTarget && { selectedTarget }),
    ...(referenceContext && { referenceContext }),
  };
}

export function changeRequest(context) {
  return [context.text, ...context.answers.map(answer => answer.text)].filter(value => value?.trim()).join('\n');
}

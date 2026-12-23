// The local workbench has three sample formats. This is not a natural-language classifier.
// Review and build use the same read-only plan. Only the build may record observations.
export function deliveryPlan({ kind, rules } = {}) {
  if (!rules || !['board', 'music', 'price'].includes(kind)) return null
  const reason =
    kind === 'board'
      ? 'visibility'
      : kind === 'music'
        ? 'shared'
        : rules.threshold > 0
          ? 'threshold'
          : 'stateless'
  const direct = reason === 'stateless'
  return {
    method: direct ? 'direct' : 'contract',
    reason,
    steps: [...(direct ? [] : ['preflight']), 'generate', 'verify', 'package'],
    cases: expectations(reason, rules),
  }
}

function expectations(reason, rules) {
  const check = (id, expected) => ({ id, expected })
  if (reason === 'visibility')
    return [
      check('control', 'visible'),
      check('author', 'visible'),
      check('teacher', 'visible'),
      check('peer', rules.review ? 'hidden' : 'visible'),
      ...(rules.review ? [check('approved', 'visible')] : []),
      check('teacherPost', rules.review === true ? 'hidden' : 'visible'),
      check('otherDelete', 'denied'),
      check('retained', 'visible'),
    ]
  if (reason === 'shared')
    return [
      check('first', 'ok'),
      check('overlap', 'denied'),
      check('unchanged', 'intact'),
      check('adjacent', 'ok'),
    ]
  if (reason !== 'threshold') return []
  // Independent money oracle. Values are integer cents and rates here are whole percentages.
  const min = rules.threshold * 100
  const due = (amount, off) =>
    Math.max(0, Math.floor((amount * (100 - rules.rate) + 50) / 100) - off)
  const rebate = rules.rebate * 100
  return [
    { id: 'below', amount: min - 1, expected: due(min - 1, 0) },
    { id: 'at', amount: min, expected: due(min, rebate) },
    { id: 'above', amount: min + 1000, expected: due(min + 1000, rebate) },
  ]
}

import { term, validCaption } from '../../agent-v1/ui/shared/kernel-vocabulary.js'

export const ACCESS_SCOPE_CONFLICT = 'ACCESS_SCOPE_CONFLICT'
const unproven = 'ACCESS_SCOPE_UNPROVEN'

export function accessScopeOf(check) {
  const details = check?.accessScope
  const code = check?.revisionError ?? details?.code
  if (code !== unproven && code !== ACCESS_SCOPE_CONFLICT) return
  if (!details || (details.code && details.code !== code)) return { code }

  const { query, scenario, step, direction, actor, creator, creators } = details
  // Legacy payloads may keep the comparison in the main list. Only join the
  // exact query step. A denial or another query in the same case is separate.
  const disagreement = details.disagreement ?? check.disagreements?.find((item) =>
    query && scenario && Number.isSafeInteger(step) && item.query === query &&
    item.scenario === scenario && item.step === step,
  )
  return {
    code, direction, creator, creators, disagreement,
    query: query ?? disagreement?.query,
    scenario: scenario ?? disagreement?.scenario,
    step: step ?? disagreement?.step,
    actor: actor ?? disagreement?.actor,
  }
}

export function recordedLabel(labels, group, id, zh) {
  const source = labels?.[group]?.[id]
  return term(labels, group, id, zh, validCaption(source) ? source.trim() : '')
}

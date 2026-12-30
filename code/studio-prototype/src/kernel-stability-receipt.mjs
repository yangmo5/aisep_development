// A scope receipt is not a general project or acceptance verdict. In particular,
// passed:false also describes an unresolved scope, not necessarily a violation.
export function stabilityReceiptView(receipt, t) {
  if (!receipt || typeof receipt !== 'object') return null
  const known = ['PASS', 'UNKNOWN_SCOPE', 'BLOCKED_SCOPE_VIOLATION']
  const verdict = known.includes(receipt.verdict) ? receipt.verdict : 'UNRECORDED'
  const label = {
    PASS: t('变更范围核验通过', 'Change scope verified'),
    UNKNOWN_SCOPE: t('变更范围待核实', 'Change scope needs review'),
    BLOCKED_SCOPE_VIOLATION: t('发现已知越界或校验问题', 'Known scope violation or check issue'),
    UNRECORDED: t('稳定性结果未记录', 'Stability result not recorded'),
  }[verdict]

  let frozenText = null
  if (verdict === 'PASS' && Array.isArray(receipt.frozenReport)) {
    const checked = receipt.frozenReport.filter((item) => typeof item?.intact === 'boolean')
    const intact = checked.filter((item) => item.intact === true).length
    if (checked.length) {
      frozenText = t(`范围外核验完好 ${intact}/${checked.length} 项`, `Frozen artifacts intact ${intact}/${checked.length}`)
    } else if (receipt.frozenReport.length === 0) {
      frozenText = t('范围外核验 0 项', 'Frozen artifacts checked: 0')
    }
  }

  const audit = Array.isArray(receipt.overrideAudit) ? receipt.overrideAudit : []
  const preserved = audit.filter((item) => item?.status === 'SURVIVED_EXACT').length
  const styleText = audit.length
    ? t(`样式记忆精确保留 ${preserved}/${audit.length} 条`, `Style overrides exactly preserved ${preserved}/${audit.length}`)
    : null
  return { verdict, label, frozenText, styleText }
}

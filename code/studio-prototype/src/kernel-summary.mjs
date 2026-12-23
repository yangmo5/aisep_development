import { renderKernelSummary, understanding } from '../../agent-v1/ui/studio/kernel-understanding.js'
import { accessScopeOf, ACCESS_SCOPE_CONFLICT, recordedLabel } from './kernel-access-scope.mjs'

const summaryOptions = { originalDesign: true }

function showAccessScope(card, spec, t) {
  if (!card) return
  const scope = accessScopeOf(spec?.verification)
  const existing = card.querySelector('[data-kernel-scope-note]')
  if (!scope) {
    existing?.remove()
    return
  }

  const name = recordedLabel(spec.labels, 'queries', scope.query, t(true, false))
  const message = scope.code === ACCESS_SCOPE_CONFLICT
    ? t(
      `${name ? `「${name}」的` : ''}可见范围修正与已有业务要求冲突，需要核对谁应当看到同一笔记录。`,
      `The proposed visibility change${name ? ` for “${name}”` : ''} conflicts with the recorded requirements, so who should see the same record needs review.`,
    )
    : t(
      `${name ? `「${name}」中，` : ''}同一笔记录能否让同角色的另一人看到仍待确认。`,
      `${name ? `For “${name}”, whether` : 'Whether'} another person in the same role should see the same record is still unconfirmed.`,
    )
  const note = existing ?? card.ownerDocument.createElement('p')
  note.textContent = message
  if (existing) return

  note.dataset.kernelScopeNote = ''
  const heading = card.querySelector(':scope > [data-kernel-disagreements] > strong')
  if (heading) heading.after(note)
  else {
    note.className = 'kernel-changes'
    card.querySelector(':scope > .kernel-heading')?.after(note)
  }
}

export function renderWorkspaceSummary(log, kernel, t, locate) {
  renderKernelSummary(log, kernel, t, locate, summaryOptions)
  const comparing = kernel.preview && !kernel.preview.presentationOnly
  const versions = new Map([...kernel.history, ...(comparing ? [kernel.current] : [])]
    .map((spec) => [String(spec.number), spec]))
  for (const detail of log.querySelectorAll('[data-kernel-history]')) {
    const panel = detail.querySelector(':scope > .kernel-summary')
    const spec = versions.get(detail.dataset.kernelHistory)
    showAccessScope(panel, spec, t)
  }
  const panel = log.querySelector('[data-kernel-current]')
  const spec = comparing ? kernel.preview : kernel.current
  showAccessScope(panel, spec, t)
}

export function renderWorkspaceReview(spec, t, previous, preview, options) {
  const panel = understanding(spec, t, previous, preview, { ...options, ...summaryOptions })
  showAccessScope(panel, spec, t)
  return panel
}

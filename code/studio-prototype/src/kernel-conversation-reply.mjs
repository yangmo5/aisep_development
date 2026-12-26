import { independentStatus } from '../../shared/independent-status.js'
import { term } from '../../shared/kernel-vocabulary.js'
import { kernelReply } from '../../shared/studio/kernel-understanding.js'

// The journal stores the preview prompt at the end of result.message. The
// workbench owns its current status, which can change after that turn.
const previewFooter = /(?:^|\r?\n\r?\n)改动已生成，可在右侧试用并决定是否采用。$/u

function prototypeReply(turn, kernel, message, t) {
  if (independentStatus(turn.result?.verification).unresolved)
    return t(
      '原型可以试了。有些规则的实测结果和预期不同，我在下面标出了差异。',
      'The prototype is ready to try. I’ve marked the differences between expected and observed results below.',
    )
  const first = [...(kernel?.history || []), kernel?.current].find(
    (v) => v?.request === turn.requestId,
  )
  if (first?.startEvidence?.unreachable?.length)
    return t(
      '这个版本缺少首次操作，打开空白项目后没法开始。需要补上创建第一条记录的步骤。',
      'This version is missing a way to create the first record in a new project.',
    )
  if (message) return message

  const step = first?.design?.flow?.[0]
  const group = step?.query ? 'queries' : 'commands'
  const action = step
    ? first.contract[group].find(
        (c) => c.id === (step.command ?? step.query) && c.roles.includes(step.role),
      )
    : first?.contract?.commands.find((c) => !c.target)
  const name = action && term(first.labels, group, action.id, t(true, false), '')
  const roleId = step?.role ?? action?.roles[0]
  const role =
    first?.contract?.roles.length > 1 &&
    roleId &&
    term(first.labels, 'roles', roleId, t(true, false), '')
  if (name && role)
    return t(
      `第一版可以试了。先用「${role}」身份试试「${name}」。`,
      `The first version is ready. Try “${name}” as ${role}.`,
    )
  return name
    ? t(
        `第一版可以试了。先试试「${name}」，看看是否顺手。`,
        `The first version is ready. Try “${name}” and see how it feels.`,
      )
    : t(
        '第一版可以试了。试试右侧的操作，告诉我哪里需要调整。',
        'Try the first version on the right and tell me what to change.',
      )
}

export function replyForTurn(turn, kernel, t, turns = [], { hasVersionFootnote = false } = {}) {
  const { status, requestId, result } = turn
  if (status === 'blocked')
    return kernelReply(turn, kernel, t) || t('这次没能完成要求。', 'I couldn’t complete this request.')

  const message = typeof result?.message === 'string' ? result.message.trim() : ''
  if (status === 'note') {
    const note = message.replace(previewFooter, '')
    const livePreview = kernel?.preview?.request === requestId
    const mixedPreview = livePreview && result?.presentationOnly === true &&
      kernel.preview.presentationOnly !== true &&
      (kernel.preview.changes?.length > 0 || result?.preview?.steps?.length > 1)
    if (note && !livePreview && hasVersionFootnote) {
      return note
    }
    const receipt = mixedPreview
      ? kernelReply(turn, kernel, t, turns)
      : note && livePreview
        ? t('你可以在右侧试一下，满意后点「采用」即可生效。', 'Try it on the right, and click Adopt whenever it looks good.')
        : kernelReply(turn, kernel, t, turns)
    return [note, receipt].filter(Boolean).join('\n\n')
  }
  if (status === 'prototype') return prototypeReply(turn, kernel, message, t)
  if (status === 'clarification' && !message) {
    const count = (result?.intake ?? result?.clarification)?.questions?.length
    if (count === 1) return t('有一条规则想和你确认。', 'One rule to check with you.')
    if (count > 1)
      return t(`有 ${count} 个问题会影响实际操作。`, `I have ${count} questions about how this should work.`)
    return t('有几项需要确认。', 'A few things need clarification.')
  }
  return message
}

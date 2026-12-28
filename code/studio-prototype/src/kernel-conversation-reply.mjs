import { independentStatus } from '../../shared/independent-status.js'
import { term } from '../../shared/kernel-vocabulary.js'
import { kernelReply } from '../../shared/studio/kernel-understanding.js'

// The journal stores the preview prompt at the end of result.message. The
// workbench owns its current status, which can change after that turn.
const previewFooter = /(?:^|\r?\n\r?\n)改动已生成，可在右侧试用并决定是否采用。$/u

const TARGET_PART_PREFIX_ZH = [
  ['View Header', '页头'],
  ['View Title', '页标题'],
  ['Card Header', '卡片头部'],
  ['Card Title', '卡片标题'],
  ['Card Subtitle', '卡片副标题'],
  ['Column Header', '表头'],
  ['Table Header', '表格头部'],
  ['Chart Title', '图表标题'],
  ['Chart Canvas', '图表画布'],
  ['Chart Grid', '图表网格'],
  ['Donut Total', '环形图总计'],
  ['Donut Canvas', '环形图画布'],
  ['Series Line', '折线系列'],
  ['Metric Label', '指标名称'],
  ['Metric Value', '指标数值'],
  ['Progress Label', '进度名称'],
  ['Progress Value', '进度数值'],
  ['Progress Bar', '进度条'],
  ['Workflow State', '流程状态'],
  ['Workflow Title', '流程标题'],
  ['Callout Title', '提示标题'],
  ['Callout Body', '提示正文'],
  ['Tree Node', '树节点'],
  ['Diff Comparison', '差异对比'],
  ['Diff Before', '对比前'],
  ['Diff After', '对比后'],
  ['App Brand', '应用品牌'],
  ['Sidebar Navigation', '左侧导航栏'],
  ['Top Navigation', '顶部导航栏'],
  ['Subsystem Bar', '子系统切换栏'],
  ['App Canvas', '应用画布'],
  ['Y Axis', '纵轴'],
  ['X Axis', '横轴'],
  ['Subsystem', '子系统'],
  ['Checkbox', '复选框'],
  ['Progress', '进度卡'],
  ['Workflow', '流程条'],
  ['Stepper', '步骤条'],
  ['Callout', '提示卡'],
  ['Metrics', '指标组'],
  ['Trigger', '弹窗按钮'],
  ['Column', '数据列'],
  ['Legend', '图例'],
  ['Submit', '提交按钮'],
  ['Button', '按钮'],
  ['Action', '操作按钮'],
  ['Metric', '指标卡'],
  ['Chart', '图表'],
  ['Table', '表格'],
  ['Badge', '状态徽章'],
  ['Label', '字段标签'],
  ['Input', '输入框'],
  ['Stack', '布局容器'],
  ['Point', '数据点'],
  ['Slice', '扇区'],
  ['Value', '数值'],
  ['Card', '卡片'],
  ['Form', '表单'],
  ['Grid', '网格布局'],
  ['Tabs', '标签页组'],
  ['Step', '步骤'],
  ['Tree', '树形列表'],
  ['Text', '文本'],
  ['List', '列表'],
  ['Nav', '导航项'],
  ['Tab', '标签页'],
  ['Bar', '柱条'],
]

const TARGET_PART_MAP = new Map(TARGET_PART_PREFIX_ZH)
const TARGET_PART_PATTERN = new RegExp(
  `(?<![A-Za-z0-9_])(${TARGET_PART_PREFIX_ZH.map(([en]) => en.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('|')})(?=\\s*·\\s*|\\s*[」】”"']|$)`,
  'gu',
)

export function localizeTargetLabels(text, zh = true) {
  if (!text || !zh) return text || ''
  return String(text).replace(TARGET_PART_PATTERN, (match) => TARGET_PART_MAP.get(match) ?? match)
}

function stripInternalCompilerNoise(text) {
  if (!text) return ''
  return String(text)
    .replace(/^规则本身不变[：:]\s*/u, '')
    .replace(/[。；]?\s*本轮修正了[^。\n]+[。]?/gu, '')
    .replace(/[。；]?\s*下一步按核验结果安排页面[。]?/gu, '')
    .trim()
}

function structuredPrototypeReply(first, message, t) {
  const zh = t(true, false)
  const contract = first?.contract
  const labels = first?.labels || {}
  const title = first?.presentation?.brandTitle || first?.design?.title || ''
  const ver = first?.number ? `V${first.number}` : ''

  const roles = (contract?.roles || []).map((r) => term(labels, 'roles', r, zh, r)).filter(Boolean)
  const entities = (contract?.entities || []).map((e) => term(labels, 'entities', e.id, zh, e.id)).filter(Boolean)
  const cmdCount = contract?.commands?.length || 0

  const step = first?.design?.flow?.[0]
  const group = step?.query ? 'queries' : 'commands'
  const action = step
    ? contract?.[group]?.find((c) => c.id === (step.command ?? step.query) && c.roles.includes(step.role))
    : contract?.commands?.find((c) => !c.target)
  const actionName = action ? term(labels, group, action.id, zh, '') : ''
  const roleId = step?.role ?? action?.roles?.[0]
  const roleName = contract?.roles?.length > 1 && roleId ? term(labels, 'roles', roleId, zh, '') : ''

  const lines = []
  const heading = title
    ? (zh ? `**${title}**${ver ? `（${ver}）` : ''} 可交互原型已就绪，可以直接在右侧试用：` : `**${title}** ${ver} is ready to try on the right:`)
    : (zh ? `第一版可交互原型${ver ? `（${ver}）` : ''}已就绪，可以直接在右侧试用：` : `Your interactive prototype ${ver} is ready on the right:`)
  lines.push(heading)

  const bullets = []
  if (roles.length) {
    bullets.push(zh ? `- **参与角色**：${roles.join(' · ')}` : `- **Roles**: ${roles.join(' · ')}`)
  }
  if (entities.length) {
    bullets.push(zh
      ? `- **核心台账**：${entities.join('、')}${cmdCount ? `（含 ${cmdCount} 项业务操作）` : ''}`
      : `- **Core Modules**: ${entities.join(', ')}${cmdCount ? ` (${cmdCount} actions)` : ''}`)
  }
  if (roleName && actionName) {
    bullets.push(zh ? `- **建议首步**：切换到「${roleName}」身份，点击「${actionName}」体验首笔流转` : `- **Start here**: Switch to ${roleName} and try “${actionName}”`)
  } else if (actionName) {
    bullets.push(zh ? `- **建议首步**：点击「${actionName}」体验首笔操作` : `- **Start here**: Try “${actionName}” first`)
  } else if (roleName) {
    bullets.push(zh ? `- **建议首步**：在右上角切换「${roleName}」等身份即可分权试用全部流程` : `- **Start here**: Switch roles in the top bar to test permissions`)
  }
  if (bullets.length) lines.push(bullets.join('\n'))

  const cleanMsg = stripInternalCompilerNoise(message)
  if (cleanMsg && cleanMsg.length <= 160) {
    lines.push(cleanMsg)
  } else if (cleanMsg && !bullets.length) {
    lines.push(cleanMsg)
  }
  return lines.join('\n\n')
}

function prototypeReply(turn, kernel, message, t, developer = false) {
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
  if (first && !developer) return structuredPrototypeReply(first, message, t)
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

export function replyForTurn(turn, kernel, t, turns = [], { hasVersionFootnote = false, developer = false } = {}) {
  const { status, requestId, result } = turn
  if (status === 'blocked')
    return kernelReply(turn, kernel, t) || t('这次没能完成要求。', 'I couldn’t complete this request.')

  const zh = t(true, false)
  const rawMessage = typeof result?.message === 'string' ? result.message.trim() : ''
  const message = localizeTargetLabels(rawMessage, zh)
  if (status === 'note') {
    const rawNote = message.replace(previewFooter, '')
    const note = developer ? rawNote : stripInternalCompilerNoise(rawNote)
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
  if (status === 'prototype') return prototypeReply(turn, kernel, message, t, developer)
  if (status === 'clarification' && !message) {
    const count = (result?.intake ?? result?.clarification)?.questions?.length
    if (count === 1) return t('有一条规则想和你确认。', 'One rule to check with you.')
    if (count > 1)
      return t(`有 ${count} 个问题会影响实际操作。`, `I have ${count} questions about how this should work.`)
    return t('有几项需要确认。', 'A few things need clarification.')
  }
  return message
}

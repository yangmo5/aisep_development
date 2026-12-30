import { independentStatus } from '../../shared/independent-status.js'
import { kernelReply } from '../../shared/studio/kernel-understanding.js'
import { accessScopeOf, ACCESS_SCOPE_CONFLICT, recordedLabel } from './kernel-access-scope.mjs'
import { isGenerationFailure, issue } from './kernel-client.mjs'
import { buildProjectUnderstanding } from './project-understanding-model.mjs'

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
    .replace(/[。；]?\s*下一步按核验结果安排页面[。]?/gu, '')
    .trim()
}

// A recorded preview can later be adopted or discarded. Keep its uncertainty
// while deriving the actionable status from the currently open version.
function stripRecordedPreviewAdvice(text, live, developer) {
  const recordedScope = /(?:以下)?候选变化的范围尚未核实[，,]\s*请(?:在|从)右侧(?:查看|核对|试用)后决定是否采用/u.test(text)
  if (recordedScope && developer) return String(text).trim()
  let cleaned = text
    .replace(
      /(?:以下)?候选变化的范围尚未核实[，,]\s*请(?:在|从)右侧(?:查看|核对|试用)后决定是否采用(?=[：:。！？!?\n]|$)/gu,
      live ? '以下候选变化的范围尚未核实' : '本轮变化的范围当时尚未核实',
    )
    .replace(/(?:^|\s+)(?:please\s+)?(?:review|check|try)\s+(?:the\s+)?(?:preview|changes)\s+on\s+the\s+right\s+before\s+deciding\s+whether\s+to\s+adopt\s+(?:it|them)[.!?]?/giu, '')
  if (recordedScope && !developer) {
    // These are generated technical diffs, not business conclusions. Keep the
    // surrounding business text and scope warning; the journal is untouched.
    const internalDiff = /^\s*[-*]\s*(?:调整|新增|移除|删除)(?:页面外壳|页面属性|页面|控件|角色|对象|动作|查询|约束|质量要求|场景|样式)\s+[A-Za-z_][\w:.-]*(?:\s|[：:]|$)/u
    const remainingDiffs = /^\s*[-*]\s*另有\s*\d+\s*项变化[，,].*$/u
    cleaned = cleaned.split(/\r?\n/u).filter((line) =>
      !internalDiff.test(line) && !remainingDiffs.test(line),
    ).join('\n')
    cleaned = cleaned.replace(/(以下候选变化的范围尚未核实|本轮变化的范围当时尚未核实)[：:](?=\s*(?:\n\s*\n|$))/gu, '$1。')
    if (/^(?:以下候选变化的范围尚未核实|本轮变化的范围当时尚未核实)[：:]\s*$/u.test(cleaned.trim())) {
      cleaned = cleaned.trim().replace(/[：:]$/u, '。')
    }
  }
  return cleaned
}

// Summarise only role and viewing changes derived from this turn's own
// version. A discarded or unlinked preview has no version to describe.
function recordedBusinessChanges(turn, kernel, live, t) {
  const zh = t(true, false)
  const versions = [...(kernel?.history || []), kernel?.current].filter(Boolean)
  const spec = live ? kernel?.preview : versions.find((item) => item.request === turn.requestId)
  const previous = live ? kernel?.current : versions
    .filter((item) => Number.isFinite(item.number) && item.number < spec?.number)
    .sort((a, b) => b.number - a.number)[0]
  if (!spec?.contract || !previous?.contract) return ''
  const model = buildProjectUnderstanding({ spec, previous, zh, isPreview: live })
  const readable = (value) => typeof value === 'string' && value.trim() &&
    !/\b(?:sources|roles|effects|where|modifies)\b|[A-Za-z]+_[A-Za-z0-9_]+|[a-z][A-Z]/u.test(value)
  const lines = model.changeStories.flatMap((story) => {
    if (!['role', 'queryScope'].includes(story.kind)) return []
    const name = story.actionLabel || story.queryLabel
    const value = story.after?.text
    if (!readable(name) || !readable(value)) return []
    if (story.kind !== 'role') return [t(`- ${name}：${value}。`, `- ${name}: ${value}.`)]
    const action = model.actions.find((item) => item.id === story.actionId)
    const outcomes = (action?.rows || []).filter((row) => action.roleIds.includes(row.role) &&
      !row.unavailable && readable(row.roleName) && readable(row.result))
    if (outcomes.length === action?.roleIds.length && new Set(outcomes.map((row) => row.result)).size > 1) {
      return [t(`- ${name}：${outcomes.map((row) => `${row.roleName}${row.result}`).join('；')}。`,
        `- ${name}: ${outcomes.map((row) => `${row.roleName}: ${row.result}`).join('; ')}.`)]
    }
    return [t(`- ${name}的参与角色：${value}。`, `- ${name} roles: ${value}.`)]
  }).slice(0, 3)
  if (!lines.length) return ''
  const roleScope = model.changeStories.some((story) => story.kind === 'queryScope')
    ? t('查看范围按单一角色展示；多人兼有角色时，还需结合实际授权核对。', 'View scopes are shown for one role at a time; combined roles require checking actual authorization.') : ''
  return [live ? t('预览规则：', 'Preview rules:') : t('该版本的规则：', 'Rules in this version:'),
    ...lines, ...(roleScope ? ['', roleScope] : [])].join('\n')
}

// Old recorded replies can describe page generation as a future step even
// though the version now exists. Keep business results and cautions intact.
function prototypeMessage(message, unresolved, developer) {
  let text = (developer ? String(message || '').trim() : stripInternalCompilerNoise(message))
    .replace(/(?:接下来|下一步)(?:会|将|先|再|我们|我|可以|，|,|\s)(?:核验|核对|检查)[^。！？!?，,；;\n]*[，,]\s*(?:并|再|然后|据此|根据[^，,。！？!?；;\n]{0,12})*[^。！？!?，,；;\n]*?(?:生成|绘制|制作|构建)[^。！？!?，,；;\n]*?(?:页面|原型)(?:[。！？!?]|[，,；;]\s*)?/gu, '')
    .replace(/(?:接下来|下一步)(?:会|将|先|再|我们|我|可以|，|,|\s)[^。！？!?，,；;\n]*?(?:生成|绘制|制作|构建)[^。！？!?，,；;\n]*?(?:页面|原型)(?:[。！？!?]|[，,；;]\s*)?/gu, '')
    .replace(/\b(?:Next|I(?:'ll| will)|We(?:'ll| will))\b[^.!?,;\n]*?(?:generate|build|create|draw)[^.!?,;\n]*?(?:page|prototype)(?:[.!?]|[,;]\s*)?/giu, '')
  if (unresolved) text = text
    .replace(/(?:所有|全部)[^。！？!?\n]*(?:检查|核对|验证)[^。！？!?\n]*(?:通过|成功|符合)[^。！？!?\n]*[。！？!?]?/gu, '')
    .replace(/(?:all|every)[^.!?\n]*(?:checks?|tests?|verification)[^.!?\n]*(?:pass|succeed)[^.!?\n]*[.!?]?/giu, '')
  return text.trim()
}

function prototypeReply(turn, kernel, message, t, developer = false) {
  const first = [...(kernel?.history || []), kernel?.current].find(
    (v) => v?.request === turn.requestId,
  )
  // The version snapshot is the authoritative evidence for that version. Old
  // turns do not always repeat it, and newer versions must not lend it theirs.
  const verification = first?.verification ?? turn.result?.verification
  const { unresolved, count } = independentStatus(verification)
  const observedMismatch = verification?.disagreements?.some?.((entry) =>
    entry && Object.hasOwn(entry, 'expected') && Object.hasOwn(entry, 'actual'))
  const scope = accessScopeOf(verification)
  const missingStart = first?.startEvidence?.unreachable?.length
  const live = first && kernel?.current?.request === turn.requestId && !kernel?.preview
  const version = first?.number ? `V${first.number}` : ''
  const lines = []
  if (missingStart) lines.push(t(
      '这个版本缺少首次操作，打开空白项目后没法开始。需要补上创建第一条记录的步骤。',
      'This version is missing a way to create the first record in a new project.',
    ))
  else if (!developer || !message) lines.push(live
    ? t(`${version ? `${version} ` : '当前版本'}原型可以在右侧试用。`, `The ${version || 'current'} prototype is ready to try on the right.`)
    : version ? t(`${version} 原型已生成。`, `The ${version} prototype was created.`)
      : t('本轮已生成原型。', 'A prototype was created in this turn.'))
  if (unresolved && (!scope || verification?.disagreements?.length > 1)) lines.push(observedMismatch ? t(
    '有些规则的实测结果和预期不同，尚不能确认全部规则符合预期。',
    'Some observed results differ from expectations, so not all rules are confirmed.',
  ) : t(
    '有些规则尚未通过核对，不能确认全部规则符合预期。',
    'Some rules have not yet passed the check, so not all rules are confirmed.',
  ))
  if (scope) {
    const name = scope.query && recordedLabel(first?.labels, 'queries', scope.query, t(true, false))
    const actorRoles = Array.isArray(scope.actor?.roles) ? scope.actor.roles : []
    const sameRolePeer = scope.creators?.some?.((entry) => entry?.creator?.id && scope.actor?.id &&
      entry.creator.id !== scope.actor.id && entry.creator.roles?.some?.((role) => actorRoles.includes(role)))
    const context = count ? t(`已记录的检查通过 ${count} 项。`, `${count} recorded checks passed.`) : ''
    const detail = scope.code === ACCESS_SCOPE_CONFLICT ? t(
      `${name ? `「${name}」的` : ''}查看范围修改与已有要求冲突，仍需核对。`,
      `The proposed viewing scope${name ? ` for “${name}”` : ''} conflicts with recorded requirements and needs review.`,
    ) : sameRolePeer ? t(
      `${name ? `「${name}」中，` : ''}同一笔记录能否让同角色的另一人看到仍待确认。`,
      `${name ? `For “${name}”, whether` : 'Whether'} another person in the same role should see the same record is still unconfirmed.`,
    ) : t(
      `${name ? `「${name}」的` : ''}查看范围尚未核实。`,
      `The viewing scope${name ? ` for “${name}”` : ''} has not been verified.`,
    )
    lines.push([context, detail].filter(Boolean).join(' '))
  }
  const clean = prototypeMessage(message, unresolved, developer)
  if (clean) lines.push(clean)
  return lines.join('\n\n')
}

export function replyForTurn(turn, kernel, t, turns = [], { hasVersionFootnote = false, developer = false } = {}) {
  const { status, requestId, result } = turn
  if (status === 'blocked') {
    const gap = result?.unimplemented
    if (!gap) return kernelReply(turn, kernel, t) || t('这次没能完成要求。', 'I couldn’t complete this request.')
    const reason = gap.code === 'UNVERIFIED_CHANGE'
      ? t('这次改动未能通过核对，尚未生效。', 'This change could not be verified and was not applied.')
      : isGenerationFailure(gap.code)
        ? `${issue(gap.code, t)} ${t('这次改动未生效。', 'The change was not applied.')}`
        : t('这次还有要求未落实，改动未生效。', 'Some requirements remain unimplemented; the change was not applied.')
    const location = gap.unlocated > 0
      ? t('有些内容尚未能定位到原话。', 'Some items could not be matched to the original request.') : ''
    const kept = gap.revision
      ? t(`当时保留 V${gap.revision} 和试用记录。`, `V${gap.revision} and the trial data were kept at that point.`) : ''
    return [reason, location, kept].filter(Boolean).join(' ')
  }

  const zh = t(true, false)
  const rawMessage = typeof result?.message === 'string' ? result.message.trim() : ''
  const message = localizeTargetLabels(rawMessage, zh)
  if (status === 'note') {
    const livePreview = kernel?.preview?.request === requestId
    const recordedScope = /候选变化的范围尚未核实/u.test(message)
    const rawNote = stripRecordedPreviewAdvice(message.replace(previewFooter, ''), livePreview, developer)
    const associatedVersion = [...(kernel?.history || []), kernel?.current].some((spec) =>
      spec?.request === requestId || spec?.appearances?.includes(requestId))
    const note = livePreview || associatedVersion
      ? prototypeMessage(rawNote, false, developer)
      : developer ? rawNote : stripInternalCompilerNoise(rawNote)
    const mixedPreview = livePreview && result?.presentationOnly === true &&
      kernel.preview.presentationOnly !== true &&
      (kernel.preview.changes?.length > 0 || result?.preview?.steps?.length > 1)
    const recordedChange = livePreview || associatedVersion || result?.presentationOnly === true || !!result?.preview
    if (note && !recordedChange && hasVersionFootnote) {
      return note
    }
    const receipt = mixedPreview
      ? kernelReply(turn, kernel, t, turns)
      : note && livePreview
        ? t('你可以在右侧试一下，满意后点「采用」即可生效。', 'Try it on the right, and click Adopt whenever it looks good.')
        : kernelReply(turn, kernel, t, turns)
    const businessChanges = recordedScope && !developer
      ? recordedBusinessChanges(turn, kernel, livePreview, t) : ''
    return [note, businessChanges, receipt && !note.includes(receipt) ? receipt : ''].filter(Boolean).join('\n\n')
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

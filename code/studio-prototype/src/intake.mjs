import { changes, inputKind } from './model.mjs'

// The local examples only accept a complete change to one of their exposed
// settings. A keyword hit alone never authorizes dropping the rest of a turn.
const number = '[一二两三四五六七八九0-9]+'
const option = {
  music: [
    new RegExp(`^(?:每人)?(?:每天|单日|每日)(?:最多|只能)?(?:预约|约)?${number}(?:次|个时段)$`),
    new RegExp(`^(?:每次|单次)?(?:最长|最多|不超过)?${number}个?小时$`),
    /^\d+ (?:hours?(?: per booking)?|bookings? per day)$/i,
  ],
  price: [
    /^(?:默认)?(?:优惠|折扣|打)?\d{1,3}[%％]$/,
    /^(?:默认)?打?[一二两三四五六七八九0-9]{1,2}折$/,
    /^(?:原价)?满\d+元?再?减\d+元?$/,
    /^取消满减$/,
    /^\d+% (?:off|discount)$/i,
    /^spend ¥?\d+ (?:and )?save (?:another )?¥?\d+$/i,
    /^remove (?:extra )?discount$/i,
  ],
  board: [
    /^(?:留言|新留言|发布)?(?:需要|要|等)?(?:老师|教师)?(?:审核|审批)(?:通过)?(?:后(?:全班)?(?:才)?(?:能看到|可见|公开))?$/,
    /^(?:取消审核|不用审核?|不需要审核?|不要审核?|无需审核?|不审核|直接发|直接公开|立即公开|发布后立即可见)$/,
    /^(?:只审核?学生|(?:老师|教师)(?:以后)?(?:自己)?(?:新发|发)?的?(?:留言)?(?:就)?(?:免审|不需要审核?|不用审核?|无需审核?|直接(?:让全班看|公开|可见)|立即(?:公开|可见))吧?)$/,
    /^(?:teacher approval|immediate|no review|disable review|teachers? (?:post immediately|skip review))$/i,
  ],
}
export function samplePatch(kind, text) {
  const patch = {}
  const chunks = text
    .replace(/(\d)\.(?=\s|$)/g, '$1。')
    .split(/[。！!，,、；;\n]|\.$/)
    .map((s) => s.trim())
    .filter(Boolean)
  for (const part of chunks) {
    const value = /[a-z]/i.test(part)
      ? part
      : part.replace(/\s/g, '').replace(/^(?:请)?(?:把)?(?:改成|改为|设为|设置为|调整为)?/, '')
    if (kind === 'price' && patch.threshold && /^(?:门槛看原价|按原价判断)$/.test(value)) continue
    if (
      kind === 'board' &&
      patch.review === 'students' &&
      /^(?:现在排队的|原有待审的|学生的)也?照旧$/.test(value)
    )
      continue
    if (!option[kind]?.some((pattern) => pattern.test(value))) return null
    const result = changes(kind, value)
    if (!Object.keys(result).length || Object.keys(result).some((k) => Object.hasOwn(patch, k)))
      return null
    Object.assign(patch, result)
  }
  return Object.keys(patch).length ? patch : null
}
export function sampleStart(text) {
  const kind = inputKind(text),
    raw = text.trim().replace(/[。.！!]$/, '')
  if (!kind) return ''
  const name = raw
    .replace(
      /^(?:我想|请帮我|帮我|我要)?(?:做|建|创建|开发)?(?:一个|个|一款)?(?:轻量的|简单的)?/,
      '',
    )
    .replace(/^(?:build |make |create )?(?:a )?(?:lightweight )?/i, '')
  const known = {
    board: /^(?:班级留言板(?:软件)?|class message board)$/i,
    music: /^(?:琴房预约(?:系统|软件)?|piano room booking(?: system)?)$/i,
    price: /^(?:折扣计算器|discount calculator)$/i,
  }
  return known[kind].test(name) ? kind : ''
}
export const isInquiry = (text) =>
  /^(?:(?:现在|当前|目前|这里)?(?:谁|什么|几|多少|多长|多久|如何|怎么)|how |who |what |when |can i |is there )[^。！!，,；;\n]*[?？]?$/i.test(
    text,
  ) && !/(改为|改成|加上|新增|修改|change |add )/i.test(text)

// Older browser sessions have the fallback reply but no stored disposition.
// Preserve the original text. A later, independent change cannot settle it.
export function pendingChanges(p) {
  if (!p.kind) return []
  return (p.turns || []).flatMap((turn, index) => {
    if (turn.status === 'withdrawn') return []
    const scope =
      !turn.status &&
      turn.v === 1 &&
      p.kind === 'board' &&
      !/班级|class message board/i.test(turn.text)
    const previousFallback =
      !turn.status && !turn.v && /^(这个界面样例支持修改|这个样例可以改)/.test(turn.reply?.[0])
    const unimplemented =
      (turn.status === 'unsupported' ||
        (!turn.status && turn.reply?.[0]?.startsWith('这版界面原型能试'))) &&
      !isInquiry(turn.text)
    return scope || previousFallback || unimplemented || turn.status === 'pending'
      ? [{ index, text: turn.text, scope }]
      : []
  })
}
export function withdrawChange(p, index) {
  if (p.preview || !pendingChanges(p).some((x) => x.index === index)) return p
  return {
    ...p,
    turns: p.turns.map((turn, i) => (i === index ? { ...turn, status: 'withdrawn' } : turn)),
  }
}

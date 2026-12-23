import {
  activeRules,
  descriptions,
  differences,
  sampleStory,
  visibleMessages,
  changes,
  questionSet,
  tr,
} from './model.mjs'
import { quoteFields, quoteTotal } from './calculator.mjs'

// A rule owns only the settings that change its outcome. In particular, exempting
// teachers does not change how students publish.
const keys = {
  post: ['review'],
  review: ['review'],
  book: ['daily', 'hours'],
  discount: ['rate'],
  total: ['threshold', 'rebate'],
}
export function ruleChanges(kind, id, before, after, t) {
  if (!before) return []
  if (id === 'post' && !!before.review === !!after.review) return []
  const part = Object.fromEntries((keys[id] || []).map((k) => [k, after[k]]))
  return differences(kind, before, part, t)
}
export function ruleLines(kind, r, t) {
  const rows = descriptions(kind, r, t)
  function rule(id, group, line, action, condition, result) {
    return { id, group, line, flow: [rows[group][0], action, condition, result] }
  }
  if (kind === 'board')
    return [
      rule(
        'post',
        0,
        rows[0][1],
        t('发留言', 'Post'),
        r.review ? t('老师通过', 'Teacher approval') : t('无需审核', 'No review'),
        t('全班可见', 'Class can read'),
      ),
      rule(
        'remove',
        0,
        rows[0][2],
        t('删除', 'Delete'),
        t('本人发布', 'Own post'),
        t('移除留言', 'Post removed'),
      ),
      rule(
        'review',
        1,
        rows[1][1],
        t('发留言', 'Post'),
        r.review === true ? t('审核通过', 'Approved') : t('无需审核', 'No review'),
        t('全班可见', 'Class can read'),
      ),
      rule(
        'access',
        2,
        rows[2][1],
        t('访问', 'Open'),
        t('非班级成员', 'Not in class'),
        t('拒绝访问', 'Access denied'),
      ),
    ]
  if (kind === 'music')
    return [
      rule(
        'book',
        0,
        rows[0][1],
        t('预约', 'Book'),
        t(`每天 ≤ ${r.daily} 次，每次 ≤ ${r.hours} 小时`, `≤ ${r.daily}/day, ≤ ${r.hours} h each`),
        t('占用空档', 'Slot held'),
      ),
      rule(
        'overlap',
        0,
        t('预约时段不能重叠。', 'No overlapping bookings.'),
        t('选时段', 'Pick time'),
        t('时段重叠', 'Overlaps'),
        t('保留原预约', 'Keep original'),
      ),
      rule(
        'cancel',
        0,
        t('可以取消自己的预约。', 'Can cancel their own bookings.'),
        t('取消', 'Cancel'),
        t('本人预约', 'Own booking'),
        t('释放时段', 'Free slot'),
      ),
      rule(
        'staff',
        1,
        rows[1][1],
        t('代取消', 'Cancel'),
        t('已有预约', 'Booked slot'),
        t('释放时段', 'Free slot'),
      ),
    ]
  return [
    rule(
      'discount',
      0,
      rows[0][1],
      t('试算', 'Calculate'),
      t(`默认优惠 ${r.rate}%`, `${r.rate}% off by default`),
      t('折后金额', 'Discounted price'),
    ),
    rule(
      'total',
      0,
      rows[0][2],
      t('算总价', 'Get total'),
      r.threshold
        ? t(`原价满 ${r.threshold} 元`, `List ≥ ¥${r.threshold}`)
        : t('输入单价和数量', 'Price and quantity'),
      r.threshold
        ? t(`再减 ${r.rebate} 元`, `Save ¥${r.rebate} more`)
        : t('应付与节省', 'Due and saved'),
    ),
  ]
}
export function isSample(kind, turn) {
  if (turn.sample != null) return turn.sample
  const story = sampleStory(kind)[turn.v - 1]
  return !!story && !turn.answers && story[0] === turn.text && story[1][0] === turn.reply?.[0]
}
export function ruleSources(p, id, version, preview = false) {
  const sources = [],
    remaining = new Set(keys[id])
  for (let i = p.turns.length - 1; i >= 0; i--) {
    const turn = p.turns[i],
      draft = preview && !!p.preview && i === p.turns.length - 1
    if (!draft && (!turn.v || turn.v > version)) continue
    const sample = isSample(p.kind, turn),
      before = draft ? p.rules : p.versions[turn.v - 2],
      after = draft ? p.preview.rules : p.versions[turn.v - 1]
    const add = (source, text) => sources.push({ source, text, index: i })
    if (sample && ((id === 'overlap' && turn.v === 1) || (id === 'staff' && turn.v === 2)))
      add('sample', turn.text)
    if (before && !ruleChanges(p.kind, id, before, after, tr(false)).length) continue
    const supplied = changes(p.kind, turn.text)
    let quote = false
    for (const key of remaining) {
      if (before && before[key] === after[key]) continue
      const answer = turn.answers?.find(([title, , field]) =>
        field
          ? field === key
          : [tr(false), tr(true)].some((t) =>
              questionSet(p.kind, t).some((q) => q.key === key && q.title === title),
            ),
      )
      if (answer) add('answer', answer[0] + ' ' + answer[1])
      else if (turn.edit || (Object.hasOwn(supplied, key) && supplied[key] === after[key]))
        quote = true
      remaining.delete(key)
    }
    if (quote) add(sample ? 'sample' : turn.edit ? 'edit' : 'quote', turn.text)
  }
  return sources
}
export function currentQuote(p) {
  const fields = quoteFields(p),
    rules = activeRules(p),
    total = quoteTotal(fields, rules)
  if (!total) return null
  const factor = (10000 - Math.round(+fields.rate * 100)) / 10000
  const extra = total.extra ? ` − ${total.extra / 100}` : ''
  return {
    ...total,
    fields,
    formula: `${total.amount / 100} × ${factor}${extra} ＝ ${(total.net / 100).toFixed(2)}`,
  }
}
export function trialPost(p, id) {
  const rows = visibleMessages(p)
  if (id === 'remove') return rows.find((m) => m.owner === p.actor)
  if (id === 'review' && p.actor === 't') return rows.find((m) => !m.approved)
  if (id === 'post') return rows.find((m) => m.owner !== 't' && !m.approved)
}

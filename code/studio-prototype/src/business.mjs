export const uuid = () => crypto.randomUUID()
export const tr = (en) => (zh, english) => (en ? english : zh)
export const time = (n) => `${String(n).padStart(2, '0')}:00`
export function dateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export function week(offset = 0) {
  const d = new Date()
  d.setHours(12, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offset * 7)
  return Array.from(
    { length: 7 },
    (_, i) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, 12),
  )
}
export const activeRules = (p) => p.preview?.rules ?? p.rules
export const records = (p) => p.preview?.rows ?? p.rows
export function trial(p, rows) {
  return p.preview ? { ...p, preview: { ...p.preview, rows } } : { ...p, rows }
}
export function checkBooking(p, { date, start, end }) {
  const { hours, daily } = activeRules(p),
    day = records(p).filter((row) => row.date === date && !row.cancelled)
  if (isStaff(p)) return 'role'
  if (!date || start < 8 || end > 22 || start >= end) return 'range'
  if (end - start > hours) return 'duration'
  if (day.some((row) => row.start < end && row.end > start)) return 'overlap'
  if (day.filter((row) => row.owner === p.actor).length >= daily) return 'daily'
  return ''
}
export const visibleMessages = (p) =>
  p.actor === 'x' ? [] : records(p).filter((r) => isTeacher(p) || r.owner === p.actor || r.approved)
export function differences(kind, prev, r, t) {
  if (!prev) return []
  const value = (key, v) =>
    key === 'threshold' || key === 'rebate'
      ? v
        ? `¥${v}`
        : t('无', 'None')
      : v === 'students'
        ? t('只审学生', 'Students only')
        : key === 'hours'
          ? t(`${v} 小时`, `${v} h`)
          : key === 'daily'
            ? t(`${v} 次`, `${v}`)
            : key === 'rate'
              ? `${v}%`
              : v
                ? t('审核后公开', 'After approval')
                : t('立即公开', 'Immediate')
  const labels = {
    daily: t('每日上限', 'Daily limit'),
    hours: t('单次时长', 'Duration'),
    review: t('留言可见', 'Visibility'),
    threshold: t('原价门槛', 'Threshold'),
    rebate: t('额外减免', 'Extra savings'),
    rate: t('默认优惠', 'Discount'),
  }
  return Object.keys(r)
    .filter((k) => prev[k] !== r[k])
    .map((k) => [labels[k], value(k, prev[k]), value(k, r[k])])
}

export const isStaff = (p) => (p.live ? p.live.roles.includes('staff') : p.actor === 't')
export const isTeacher = (p) => (p.live ? p.live.roles.includes('teacher') : p.actor === 't')
export const needsReview = (p) =>
  activeRules(p).review === true || (activeRules(p).review === 'students' && !isTeacher(p))

export function libraryText(value, t) {
  return Array.isArray(value) ? t(value[0], value[1]) : value
}

export function searchPractices(catalog, query, edition) {
  const terms = query.normalize('NFKC').toLocaleLowerCase().trim().split(/\s+/u).filter(Boolean)
  return (catalog?.entries ?? []).filter((row) => {
    if (edition === 'ui' && row.category !== 'ui') return false
    if (edition !== 'all' && edition !== 'ui' && edition !== 'current' && row.version !== edition) return false
    if (edition === 'current' && row.version && row.version !== catalog.current) return false
    if (!terms.length) return true
    const content = [row.id, row.version, row.title, row.scope, row.guidance, row.exceptions,
      row.check, row.basis, row.source, ...(row.sources ?? []).flatMap(({ label, url }) => [label, url])]
      .flat().filter(Boolean).join(' ').normalize('NFKC').toLocaleLowerCase()
    return terms.every((term) => content.includes(term))
  })
}

export const practiceKey = ({ id, version, source }) => `${id}@${version ?? source}`

export function catalogEntry(catalog, pin) {
  if (!pin?.version) return undefined
  return catalog.entries.find(row => row.id === pin.id && row.version === pin.version && (!pin.hash || row.hash === pin.hash))
}

export function roundTime(at, t) {
  if (!at || !Number.isFinite(Date.parse(at))) return ''
  return new Intl.DateTimeFormat(t('zh-CN', 'en-US'), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(at))
}

export function fileGroups(files) {
  const groups = new Map()
  for (const file of files) {
    const folder = file.path.includes('/') ? file.path.split('/')[0] : ''
    if (!groups.has(folder)) groups.set(folder, [])
    groups.get(folder).push(file)
  }
  return ['', 'ui', 'extern', 'tests', 'runtime', 'app'].flatMap(folder => groups.has(folder) ? [[folder, groups.get(folder)]] : [])
}

export function packageRelation(item, revision) {
  if (item.integrity === 'changed' || item.integrity === 'incomplete') return item.integrity
  if (!revision || item.number !== revision.number || item.hash !== revision.hash) return 'otherRevision'
  if (item.pageHash !== revision.pageHash) return 'otherPage'
  if (item.matches && revision.state !== 'preview' && ['verified', 'legacy'].includes(item.integrity)) return 'exact'
  return revision.state === 'preview' ? 'previewBytes' : 'otherBundle'
}

export function deliveryPackages(releases, revision) {
  const exact = [], other = []
  for (const item of releases ?? []) {
    (packageRelation(item, revision) === 'exact' ? exact : other).push(item)
  }
  return { exact, other }
}

export const ruleKinds = ['commands', 'queries', 'entities', 'invariants', 'roles']

export function ruleLocation(focus, locations) {
  const path = typeof focus.path === 'string' ? focus.path : ''
  const parts = path.match(/^\/?(commands|queries|entities|invariants|roles)[./\[]([\w]+)(?:\b|\])/u)
  const kind = ruleKinds.includes(focus.kind) ? focus.kind : parts?.[1]
  const id = focus.id ?? parts?.[2]
  return locations?.find(line => line.kind === kind && line.id === id)
    ?? (!focus.id && /^\d+$/u.test(id ?? '') ? locations?.find(line => line.kind === kind && line.index === Number(id)) : undefined)
}

export function changedLines(before, after) {
  const lines = text => text.replace(/\r\n/gu, '\n').split('\n')
  const older = lines(before), newer = lines(after)
  let start = 0, end = 0
  while (start < Math.min(older.length, newer.length) && older[start] === newer[start]) start++
  while (end < Math.min(older.length, newer.length) - start && older.at(-1 - end) === newer.at(-1 - end)) end++
  const range = length => start < length - end ? { start: start + 1, end: length - end } : undefined
  return { before: range(older.length), after: range(newer.length) }
}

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

export function templateCategoryCode(category) {
  if (typeof category !== 'string') return ''
  const match = category.trim().match(/^([A-E])(?:\b|\.)/u)
  return match ? match[1] : category.trim().toUpperCase()
}

export function searchTemplates(templateCatalog, query = '', category = 'all', layer = 'all') {
  const terms = String(query || '').normalize('NFKC').toLocaleLowerCase().trim().split(/\s+/u).filter(Boolean)
  const entries = Array.isArray(templateCatalog?.entries) ? templateCatalog.entries : []
  return entries.filter((row) => {
    if (category && category !== 'all' && templateCategoryCode(row.category) !== category) return false
    if (layer && layer !== 'all' && row.layer !== layer) return false
    if (!terms.length) return true
    const extraText = Array.isArray(row.extraClauses)
      ? row.extraClauses.flatMap((c) => (typeof c === 'string' ? [c] : [c?.id, c?.slug, c?.heading]))
      : []
    const content = [
      row.id, row.title, row.category, row.categoryLabel, row.layer, row.consumption, row.scope, row.appliesWhen,
      ...(Array.isArray(row.sections) ? row.sections : []),
      ...extraText,
    ].flat().filter(Boolean).join(' ').normalize('NFKC').toLocaleLowerCase()
    return terms.every((term) => content.includes(term))
  })
}

export function uiPatternEntries(uiPatternCatalog) {
  if (Array.isArray(uiPatternCatalog)) return uiPatternCatalog
  if (Array.isArray(uiPatternCatalog?.patterns)) return uiPatternCatalog.patterns
  if (Array.isArray(uiPatternCatalog?.entries)) return uiPatternCatalog.entries
  return []
}

export function searchUiPatterns(uiPatternCatalog, query = '') {
  const terms = String(query || '').normalize('NFKC').toLocaleLowerCase().trim().split(/\s+/u).filter(Boolean)
  const rows = uiPatternEntries(uiPatternCatalog)
  if (!terms.length) return rows
  return rows.filter((row) => {
    const content = [
      row.id, row.version, row.title, row.titleEn, row.navigation, row.themePreset,
      row.accent, row.density, row.radius, row.appliesWhen,
      ...(Array.isArray(row.layoutGuidelines) ? row.layoutGuidelines : []),
    ].flat().filter(Boolean).join(' ').normalize('NFKC').toLocaleLowerCase()
    return terms.every((term) => content.includes(term))
  })
}

export function summarizeGuidanceLayers(guidancePack, templateCatalog, uiPatternCatalog) {
  const layers = guidancePack?.layers ?? {}
  const l1 = layers.L1 ?? {}
  const l2 = layers.L2 ?? {}
  const l3 = layers.L3 ?? {}
  const l4 = layers.L4 ?? {}
  const patternList = uiPatternEntries(uiPatternCatalog)
  const matchedTemplates = Array.isArray(l2.matchedTemplates) ? l2.matchedTemplates : []
  const excludedTemplates = Array.isArray(l2.excludedTemplates) ? l2.excludedTemplates : []
  const matchedPractices = Array.isArray(l2.matchedPractices) ? l2.matchedPractices : []
  const activePractices = matchedPractices.filter((item) => item?.status !== 'excluded')
  const excludedPractices = matchedPractices.filter((item) => item?.status === 'excluded')
  const matchedUiPractices = Array.isArray(l2.matchedUiPractices) ? l2.matchedUiPractices : []
  const matchedUiPattern = l2.matchedUiPattern ?? null
  const localRules = Array.isArray(l3.localRules) ? l3.localRules : []
  const matchedCurated = Array.isArray(l4.matchedCurated) ? l4.matchedCurated : []

  return {
    L1: {
      totalTemplates: l1.totalTemplates ?? templateCatalog?.total ?? (Array.isArray(templateCatalog?.entries) ? templateCatalog.entries.length : 59),
      totalPractices: l1.totalPractices ?? 24,
      totalUiPractices: l1.totalUiPractices ?? 4,
      totalUiPatterns: l1.totalUiPatterns ?? (patternList.length || 6),
      totalSkills: l1.totalSkills ?? 13,
    },
    L2: {
      matchedTemplatesCount: matchedTemplates.length,
      excludedTemplatesCount: excludedTemplates.length,
      matchedPracticesCount: activePractices.length,
      excludedPracticesCount: excludedPractices.length,
      matchedUiPracticesCount: matchedUiPractices.length,
      matchedUiPatternId: matchedUiPattern?.patternId ?? matchedUiPattern?.id ?? guidancePack?.slices?.uiHints?.patternId ?? null,
    },
    L3: {
      round: Number.isInteger(l3.round) ? l3.round : (Number.isInteger(guidancePack?.round) ? guidancePack.round : 0),
      covered: l3.summary?.covered ?? 0,
      missing: l3.summary?.missing ?? 0,
      conflict: l3.summary?.conflict ?? 0,
      localRuleCount: localRules.length,
    },
    L4: {
      libraryEdition: l4.libraryEdition ?? guidancePack?.sources?.curatedEdition ?? 1,
      matchedCuratedCount: matchedCurated.length,
    },
  }
}

export function summarizeGuidanceMatrix(guidancePack) {
  const cov = guidancePack?.moduleCoverage
  const slices = guidancePack?.slices ?? {}
  const intakeItems = cov?.intake?.items ?? (Array.isArray(slices.intakeChecks) ? slices.intakeChecks : [])
  const contractItems = cov?.contract?.items ?? (Array.isArray(slices.contractRules) ? slices.contractRules : [])
  const verifyItems = cov?.verification?.items ?? (Array.isArray(slices.verificationChecks) ? slices.verificationChecks : [])
  const uiHints = slices.uiHints ?? {}
  const uiItems = cov?.ui?.items ?? (Array.isArray(uiHints.layoutGuidelines) ? uiHints.layoutGuidelines : [])
  const uiPatterns = cov?.ui?.patterns ?? (Array.isArray(uiHints.patterns) ? uiHints.patterns : [])
  const processHints = slices.processHints ?? {}
  const signals = cov?.orchestration?.methodologySignals ?? (Array.isArray(processHints.methodologySignals) ? processHints.methodologySignals : [])
  const templateEdges = cov?.orchestration?.templateEdges ?? (Array.isArray(processHints.templateEdges) ? processHints.templateEdges : [])
  const deliveryEvidence = cov?.orchestration?.deliveryEvidence ?? (Array.isArray(processHints.deliveryEvidence) ? processHints.deliveryEvidence : [])
  const criteriaByComponent = cov?.orchestration?.taskCriteriaByComponent ?? (processHints.taskCriteriaByComponent && typeof processHints.taskCriteriaByComponent === 'object' ? processHints.taskCriteriaByComponent : {})
  const criteriaCount = cov?.orchestration?.criteriaCount ?? Object.values(criteriaByComponent).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0)

  return [
    {
      key: 'intake',
      code: 'Module A-1',
      labelZh: '澄清复核',
      labelEn: 'Intake & review',
      active: cov?.intake?.active ?? intakeItems.length > 0,
      count: cov?.intake?.count ?? intakeItems.length,
      items: intakeItems,
    },
    {
      key: 'contract',
      code: 'Module A-2',
      labelZh: '契约起草',
      labelEn: 'Contract drafting',
      active: cov?.contract?.active ?? contractItems.length > 0,
      count: cov?.contract?.count ?? contractItems.length,
      items: contractItems,
    },
    {
      key: 'verification',
      code: 'Module A-3',
      labelZh: '独立验收',
      labelEn: 'Independent verification',
      active: cov?.verification?.active ?? verifyItems.length > 0,
      count: cov?.verification?.count ?? verifyItems.length,
      items: verifyItems,
    },
    {
      key: 'ui',
      code: 'Module A-4',
      labelZh: '原生 UI 模式',
      labelEn: 'Native UI pattern',
      active: cov?.ui?.active ?? Boolean(uiHints.patternId || uiHints.themePreset || uiItems.length || uiPatterns.length),
      count: cov?.ui?.count ?? (uiItems.length + uiPatterns.length + (uiHints.patternId ? 1 : 0)),
      patternId: cov?.ui?.patternId ?? uiHints.patternId ?? null,
      layoutMode: cov?.ui?.layoutMode ?? uiHints.layoutMode ?? (uiHints.preservedLayout ? 'user-preserved' : 'suggested'),
      preservedLayout: cov?.ui?.preservedLayout ?? uiHints.preservedLayout ?? null,
      lockShell: cov?.ui?.lockShell ?? (uiHints.lockShell === true),
      themePreset: cov?.ui?.themePreset ?? uiHints.themePreset ?? null,
      accent: cov?.ui?.accent ?? uiHints.accent ?? null,
      density: cov?.ui?.density ?? uiHints.density ?? null,
      navigationHint: cov?.ui?.navigationHint ?? uiHints.navigationHint ?? null,
      patterns: uiPatterns,
      items: uiItems,
    },
    {
      key: 'orchestration',
      code: 'Module B/C',
      labelZh: '过程与 E_template',
      labelEn: 'Process & E_template',
      active: cov?.orchestration?.active ?? (signals.length > 0 || templateEdges.length > 0 || criteriaCount > 0 || deliveryEvidence.length > 0),
      count: cov?.orchestration?.count ?? (signals.length + templateEdges.length + criteriaCount + deliveryEvidence.length),
      methodologySignals: signals,
      templateEdges,
      activeWorkflowTemplateEdges: cov?.orchestration?.activeWorkflowTemplateEdges ?? 0,
      criteriaCount,
      taskCriteriaByComponent: criteriaByComponent,
      deliveryEvidence,
    },
  ]
}

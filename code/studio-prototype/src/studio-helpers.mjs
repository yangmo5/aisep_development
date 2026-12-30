export const tr = (en) => (zh, eng) => (en ? eng : zh)

export const trialAliasNames = {
  a: '林夏',
  b: '陈晨',
  c: '周宁',
  d: '苏晴',
  e: '许言',
  t: '王老师',
  x: '访客',
}

export function openingTitle(text) {
  if (typeof text !== 'string') return ''
  const first = text.trim().split(/[\r\n。！？!?]/u)[0].trim()
  const title = first.replace(/^(?:(?:我|我们)?(?:想|希望|要)(?:做|建|开发|制作)|帮我(?:做|建|开发|制作)|(?:做|建|开发|制作))(?:一个|一款|一套)?/u, '').trim()
  return [...(title || first)].slice(0, 32).join('')
}

export function openingTitleFromTurns(turns) {
  if (!Array.isArray(turns)) return ''
  const first = turns.find((turn) => turn?.initial && typeof turn.text === 'string' && turn.text.trim())
    ?? turns.find((turn) => typeof turn?.text === 'string' && turn.text.trim())
  return openingTitle(first?.text)
}

export function needsOpeningTitle(project) {
  return ['prototype', 'provider', 'ai', 'opening'].includes(project?.titleSource) &&
    typeof project?.title === 'string' && [...project.title.trim()].length > 0 && [...project.title.trim()].length <= 2
}

export function projectTitle(p, t) {
  const title = typeof p?.title === 'string' ? p.title.trim() : ''
  if (needsOpeningTitle(p)) {
    const opening = p?.openingTitle || openingTitle(p?.openingText)
    if ([...opening].length > [...title].length) return opening
  }
  return title || t('新项目', 'New project')
}

export function createProject(text = '') {
  return {
    id: crypto.randomUUID(),
    backend: 'kernel',
    title: '',
    drafts: text ? { start: { text } } : {},
  }
}

export function initialWorkspace() {
  const first = createProject()
  return {
    en: false,
    developer: false,
    collapsed: false,
    width: null,
    kernelWorkspace: true,
    current: first.id,
    projects: [{ ...first, welcome: true }],
  }
}

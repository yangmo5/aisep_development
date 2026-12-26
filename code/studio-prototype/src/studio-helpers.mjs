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

export const projectTitle = (p, t) => p?.title || t('新项目', 'New project')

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

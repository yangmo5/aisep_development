import { useEffect, useState } from 'react'
import { api, base } from './kernel-client.mjs'
import { sourceRequest } from './kernel-rules.mjs'

export function useRuleSource(projectId, revision, stamp, file, enabled) {
  const requestId = sourceRequest(revision)
  const params = new URLSearchParams({ view: 'sources' })
  if (requestId) params.set('requestId', requestId)
  if (file) params.set('file', file)
  const url = enabled && projectId && requestId !== null && `${base(projectId)}/kernel?${params}`
  const expected = revision?.requestId
  const key = url && JSON.stringify([url, expected, stamp])
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (!url) return
    const abort = new AbortController()
    api(url, { signal: abort.signal }).then((value) => {
      if (abort.signal.aborted) return
      const responseRequest = value?.revision?.requestId ?? value?.requestId
      if ((expected && responseRequest && responseRequest !== expected) ||
        (file ? value?.path !== file || typeof value.text !== 'string' : !Array.isArray(value?.files))) {
        setResult({ key, status: 'unavailable' })
        return
      }
      setResult({ key, status: 'ready', value })
    }).catch(() => {
      if (!abort.signal.aborted) setResult({ key, status: 'unavailable' })
    })
    return () => abort.abort()
  }, [url, key, expected, file])
  if (!url) return { status: 'unavailable' }
  return result?.key === key ? result : { status: 'loading' }
}

export function compareFiles(before, after) {
  if (!Array.isArray(before) || !Array.isArray(after)) return null
  const snapshot = (files) => new Map(files.filter((file) => typeof file?.path === 'string' && file.change !== 'removed' && file.available !== 'expected')
    .map((file) => [file.path, file]))
  const previous = snapshot(before), next = snapshot(after)
  return [...new Set([...previous.keys(), ...next.keys()])].map((path) => {
    const old = previous.get(path), current = next.get(path)
    const status = !old ? 'added' : !current ? 'removed' : !old.hash || !current.hash ? 'unmeasured'
      : old.hash === current.hash ? 'unchanged' : 'changed'
    return { path, old, current, status }
  }).sort((a, b) => Number(a.status === 'unchanged') - Number(b.status === 'unchanged') || a.path.localeCompare(b.path))
}

export function pageObservation(manifest) {
  const { pageCheck, revision } = manifest ?? {}
  if (!pageCheck?.requestId || !pageCheck.pageHash || pageCheck.requestId !== revision?.requestId ||
    pageCheck.pageHash !== revision.pageHash) return null
  return pageCheck
}

// Use the JSON structure to map a pointer to its file lines. The same field name
// or value can occur elsewhere in the snapshot.
export function jsonSourceRange(text, path) {
  if (!path?.startsWith('/')) return null
  try { JSON.parse(text) } catch { return null }
  const parts = path.slice(1).split('/').map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'))
  const tokens = /"(?:[^"\\]|\\[\s\S])*"|[{}\[\]:,]|[^\s{}\[\]:,"]+/g
  let token = tokens.exec(text), span
  function advance() { token = tokens.exec(text) }
  function read(depth) {
    const start = token.index
    const value = token[0]
    if (value === '{' || value === '[') {
      const object = value === '{', end = object ? '}' : ']'
      let index = 0
      advance()
      while (token[0] !== end) {
        const key = object ? JSON.parse(token[0]) : String(index++)
        if (object) { advance(); advance() }
        read(depth >= 0 && key === parts[depth] ? depth + 1 : -1)
        if (token[0] === ',') advance()
      }
      if (depth === parts.length) span = [start, token.index]
    } else if (depth === parts.length) span = [start, token.index + value.length - 1]
    advance()
  }
  read(0)
  return span?.map((offset) => text.slice(0, offset).split('\n').length) ?? null
}

export function pageBinding(html, entry) {
  if (!['commands', 'queries'].includes(entry?.kind) || typeof html !== 'string') return null
  const attribute = entry.kind === 'commands' ? 'data-aisep-command' : 'data-aisep-query'
  // A template remains detached and inert. Inspect only declared markup.
  const template = document.createElement('template')
  template.innerHTML = html
  const found = [...template.content.querySelectorAll(`[${attribute}]`)]
    .some((node) => !node.closest('script, style, template') && node.getAttribute(attribute) === entry.id)
  if (found) return `${attribute}="${entry.id}"`

  // Native pages carry an inert JSON payload. Only inspect the P tree and
  // renderer-supported node slots; contract/scenario text is not a binding.
  const scripts = template.content.querySelectorAll('script#aisep-native-spec')
  if (scripts.length !== 1 || scripts[0].getAttribute('type')?.toLowerCase() !== 'application/json') return null
  let presentation
  try { presentation = JSON.parse(scripts[0].textContent)?.presentation } catch { return null }
  if (presentation?.version !== 'aisep-p/1' || !Array.isArray(presentation.views)) return null
  const nodes = [], counts = new Map()
  const property = entry.kind === 'commands' ? 'command' : 'query'
  const types = entry.kind === 'commands' ? ['button', 'form', 'checkbox']
    : ['table', 'repeat', 'tree', 'metric', 'chart', 'workflow', 'progress', 'text', 'badge']
  const visit = (node, path, view) => {
    if (!node || typeof node !== 'object' || Array.isArray(node) || typeof node.id !== 'string' || !node.id.trim()) return
    counts.set(node.id, (counts.get(node.id) || 0) + 1)
    if (types.includes(node.type) && node[property] === entry.id &&
      (!['text', 'badge'].includes(node.type) || typeof node.field === 'string' && node.field)) {
      nodes.push({ viewId: view.id, viewTitle: view.title || '', id: node.id, type: node.type, path, property, value: entry.id })
    }
    const children = (key) => {
      if (Array.isArray(node[key])) node[key].forEach((child, index) => visit(child, `${path}/${key}/${index}`, view))
    }
    if (['stack', 'grid', 'card'].includes(node.type)) children('children')
    if (node.type === 'card') children('headerActions')
    if (node.type === 'table') children('rowActions')
    if (node.type === 'repeat') visit(node.item, `${path}/item`, view)
    if (['modal', 'drawer'].includes(node.type)) visit(node.content, `${path}/content`, view)
    for (const [type, slot] of [['tabs', 'items'], ['stepper', 'steps']]) {
      if (node.type === type && Array.isArray(node[slot])) node[slot].forEach((item, index) =>
        visit(item?.content, `${path}/${slot}/${index}/content`, view))
    }
  }
  presentation.views.forEach((view, index) => {
    if (view && typeof view.id === 'string' && view.id.trim()) visit(view.root, `/presentation/views/${index}/root`, view)
  })
  const unambiguous = nodes.filter((node) => counts.get(node.id) === 1)
  return unambiguous.length ? { kind: 'presentation', nodes: unambiguous } : null
}

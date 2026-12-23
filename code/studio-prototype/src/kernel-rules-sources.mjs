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
    .some((node) => node.getAttribute(attribute) === entry.id)
  return found ? `${attribute}="${entry.id}"` : null
}

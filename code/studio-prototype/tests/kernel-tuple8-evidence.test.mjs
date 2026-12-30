import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformSync } from 'esbuild'

const hooks = registerHooks({
  load(url, env, next) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (!url.endsWith('.jsx')) return next(url, env)
    return { format: 'module', shortCircuit: true, source: transformSync(readFileSync(fileURLToPath(url), 'utf8'), {
      format: 'esm', loader: 'jsx',
    }).code }
  },
})
const { KernelTuple8View } = await import('../src/KernelTuple8View.jsx')
hooks.deregister()

const render = (contract, t = (zh) => zh) => renderToStaticMarkup(React.createElement(KernelTuple8View, {
  context: { t, revision: { spec: { number: 1, contract } } },
}))

test('missing diagnostics and quality measurements do not become proof of success', () => {
  const html = render({ scenarios: [{ id: 'scenario', steps: [{}] }] })
  assert.match(html, /Schema: 未记录/u)
  assert.match(html, /诊断缺口未记录/u)
  assert.match(html, /未记录质量契约/u)
  assert.match(html, /1 步场景预期/u)
  assert.doesNotMatch(html, /编译通过|自动采集|可执行验证/u)
  const en = render({}, (_zh, english) => english)
  assert.match(en, /Diagnostic gaps not recorded/u)
  assert.match(en, /No quality contracts recorded/u)
})

test('an empty gaps array is a recorded count, not a compilation receipt', () => {
  const html = render({ version: 'rdl-k/1', gaps: [] })
  assert.match(html, /记录的诊断缺口 0 项/u)
  assert.doesNotMatch(html, /编译通过|闸门通过/u)
  assert.match(render({ gaps: [{}] }), /记录的诊断缺口 1 项/u)
})

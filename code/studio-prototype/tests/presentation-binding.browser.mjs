import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'

test('page binding distinguishes inert native P declarations from unrelated text and static markup', async (t) => {
  const { outputFiles } = await build({
    stdin: { contents: "import { pageBinding } from './src/kernel-rules-sources.mjs'; window.inspectBinding = pageBinding", resolveDir: import.meta.dirname + '/..' },
    bundle: true, write: false, platform: 'browser', format: 'iife',
  })
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-sync'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.addScriptTag({ content: outputFiles[0].text })
  const inspect = (html, kind, id) => page.evaluate(([source, rule]) => window.inspectBinding(source, rule), [html, { kind, id }])
  const native = (payload) => `<script id="aisep-native-spec" type="application/json">${JSON.stringify(payload)}</script>`
  const presentation = { version: 'aisep-p/1', views: [{ id: 'review', title: '审核', root: { id: 'root', type: 'stack', children: [
    { id: 'pending', type: 'table', query: 'listPending', rowActions: [{ id: 'allow', type: 'button', label: '通过', command: 'approve' }] },
  ] } }] }
  const source = native({ contract: { commands: [{ id: 'decoy' }] }, presentation })
  const binding = await inspect(source, 'commands', 'approve')
  assert.equal(binding.kind, 'presentation')
  assert.deepEqual(binding.nodes, [{ viewId: 'review', viewTitle: '审核', id: 'allow', type: 'button',
    path: '/presentation/views/0/root/children/0/rowActions/0', property: 'command', value: 'approve' }])
  const query = await inspect(source, 'queries', 'listPending')
  assert.equal(query.nodes[0].id, 'pending')
  assert.equal(query.nodes[0].property, 'query')
  assert.equal(await inspect(source, 'commands', 'decoy'), null)
  assert.equal(await inspect(native({ presentation: { ...presentation, views: [{ ...presentation.views[0], root: {
    id: 'text', type: 'text', text: 'approve', command: 'approve', children: [{ id: 'fake', type: 'button', command: 'approve' }],
  } }] } }), 'commands', 'approve'), null)
  assert.equal(await inspect(native({ presentation: { ...presentation, views: [{ ...presentation.views[0], root: {
    id: 'root', type: 'stack', note: { id: 'fake', type: 'button', command: 'approve' }, children: [],
  } }] } }), 'commands', 'approve'), null)
  assert.equal(await inspect(native({ presentation: { ...presentation, version: 'other' } }), 'commands', 'approve'), null)
  assert.equal(await inspect(`<script>const s='<button data-aisep-command="approve">'</script><!-- <button data-aisep-command="approve"> -->`, 'commands', 'approve'), null)
  assert.equal(await inspect(`<script data-aisep-command="approve">ignored</script><style data-aisep-command="approve"></style>`, 'commands', 'approve'), null)
  assert.equal(await inspect(native({ presentation }) + native({ presentation }), 'commands', 'approve'), null)
  assert.equal(await inspect('<script id="aisep-native-spec" type="application/json">{bad</script>', 'commands', 'approve'), null)
  assert.equal(await inspect('<button data-aisep-command="approve">Approve</button>', 'commands', 'approve'), 'data-aisep-command="approve"')
  assert.equal(await inspect('<div data-aisep-query="listPending"></div>', 'queries', 'listPending'), 'data-aisep-query="listPending"')
})

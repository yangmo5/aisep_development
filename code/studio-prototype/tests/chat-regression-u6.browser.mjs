import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { studioKernel } from '../local/kernel-service.mjs'
import { postJson } from '../../kernel/test/kernel-library-fixture.mjs'

const studio = resolve(import.meta.dirname, '..')
const sources = {
  free: resolve(studio, '../../proposal/evidence/2026-12-30-goal/free-ui/live-after/projects/p_20261229_ac3730'),
  failed: resolve(studio, '../../tmp/goal-20261230/evolution-v2/browser-studio/projects/p_20261229_77bed7'),
  preview: resolve(studio, '../../proposal/evidence/2026-12-30-goal/free-ui/synthetic-studio/projects/p_20261229_5faeaa'),
  board: resolve(studio, '../../tmp/goal-20261230/board-round3/studio/projects/p_20261229_758d69'),
}
const evidence = process.env.AISEP_CHAT_REGRESSION_EVIDENCE
const hashes = (root, dir = root) => readdirSync(dir, { withFileTypes:true }).flatMap(entry => {
  const file = join(dir, entry.name)
  return entry.isDirectory() ? hashes(root,file) : [[relative(root,file),createHash('sha256').update(readFileSync(file)).digest('hex')]]
}).sort(([a],[b]) => a.localeCompare(b))

test('real archived synthetic projects keep concise version-correct chat and recover an unverified change', {timeout:120_000}, async t => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-u6-chat-'))
  if (evidence) mkdirSync(evidence,{recursive:true})
  const before = Object.fromEntries(Object.entries(sources).map(([key,source]) => [key,hashes(source)]))
  const { outputFiles } = await build({ absWorkingDir:studio, entryPoints:['src/main.jsx'], bundle:true,
    outdir:'assets', platform:'browser', write:false, loader:{'.woff2':'dataurl'} })
  const assets = new Map(outputFiles.map(file => ['/assets/' + basename(file.path),file.contents]))
  const html = readFileSync(join(studio,'index.html'),'utf8')
    .replace('</head>','<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx','/assets/main.js')
  let modelCalls=0, titleCalls=0
  const app = studioKernel({ options:{ dataRoot:temp.path, engine:'v2', loadEnv:false, env:{}, newTrialBackend:'kernel',
    titleModelClient:{ async chat() { titleCalls++; throw Error('Unexpected title request') } } },
    modelClient:{ async chat() { modelCalls++; throw Error('Unexpected model request') } } })
  const server = createServer((req,res) => app.handler(req,res,() => {
    const path = new URL(req.url,'http://localhost').pathname
    if (path === '/') return res.writeHead(200,{'content-type':'text/html'}).end(html)
    if (assets.has(path)) return res.writeHead(200,{'content-type':path.endsWith('.css') ? 'text/css' : 'text/javascript'}).end(assets.get(path))
    res.writeHead(path === '/favicon.ico' ? 204 : 404).end()
  }))
  server.listen(0,'127.0.0.1'); await once(server,'listening')
  let browser
  t.after(async () => { await browser?.close(); await app.close(); await new Promise(done => server.close(done)) })
  const origin = `http://127.0.0.1:${server.address().port}`
  assert.notEqual(server.address().port,4761)
  async function copyProject(key) {
    const source=sources[key]
    const {project} = await postJson(origin+'/api/projects',{title:`U6 isolated ${key}`}).then(response => response.json())
    const target=join(temp.path,'projects',project.id)
    cpSync(source,target,{recursive:true,filter:file => file === source ||
      (basename(file) !== 'project.json' && !/\.sqlite(?:-wal|-shm)?$/u.test(file))})
    for (const [name] of before[key].filter(([name]) => name.endsWith('.sqlite'))) {
      const dest=join(target,name); mkdirSync(dirname(dest),{recursive:true})
      const db=new DatabaseSync(join(source,name),{readOnly:true})
      try { await backup(db,dest) } finally { db.close() }
      const copy=new DatabaseSync(dest,{readOnly:true})
      try { assert.equal(copy.prepare('PRAGMA quick_check').get().quick_check,'ok') } finally { copy.close() }
    }
    const projectFile=JSON.parse(readFileSync(join(source,'project.json'),'utf8'))
    writeFileSync(join(target,'project.json'),JSON.stringify({...projectFile,id:project.id},null,2))
    return project.id
  }
  const free=await copyProject('free'), failed=await copyProject('failed'), preview=await copyProject('preview'), board=await copyProject('board')
  browser=await chromium.launch({channel:'chrome',headless:true,
    args:['--disable-background-networking','--disable-component-update','--disable-sync']})
  const context=await browser.newContext({viewport:{width:1440,height:900},locale:'zh-CN',serviceWorkers:'block'})
  await context.route('**/*',route => ['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort())
  const page=await context.newPage(), errors=[], shots=[]
  page.on('pageerror',error => errors.push(error.message))
  page.setDefaultTimeout(15_000)
  async function shot(name) {
    if (evidence) await page.screenshot({path:join(evidence,name),animations:'disabled'})
    shots.push(name)
  }
  await page.goto(`${origin}/?project=${free}`)
  const frame=page.frameLocator('iframe[data-kernel-frame]')
  await frame.getByRole('heading',{name:'折叠标记计算工具'}).waitFor()
  await page.getByTestId('kernel-frame-loading').waitFor({state:'detached'})
  const reply=page.locator('.k-turns .reply').first()
  assert.match(await reply.innerText(),/V1.*右侧.*试用/u)
  assert.match(await reply.innerText(),/只有 1 到 9.*拒绝/u)
  assert.doesNotMatch(await reply.innerText(),/核心台账|参与角色|建议首步|点击「我的历史」|接下来|生成首屏页面/u)
  await shot('free-ready-1440.png')
  await page.setViewportSize({width:1280,height:800})
  await shot('free-ready-1280.png')
  const draft='试用完成后保留这段草稿'
  await page.locator('.composer textarea').fill(draft)
  const scale=frame.locator('#scale'), save=frame.locator('#saveBtn')
  const count=await frame.locator('[data-aisep-entity="foldRecord"]').count()
  await scale.evaluate(el => { el.value='0'; el.dispatchEvent(new Event('input',{bubbles:true})) })
  await save.click()
  await frame.locator('#banner').filter({hasText:/1 到 9|输入格式/u}).waitFor()
  assert.equal(await scale.inputValue(),'0')
  assert.equal(await frame.locator('[data-aisep-entity="foldRecord"]').count(),count)
  await scale.evaluate(el => { el.value='4'; el.dispatchEvent(new Event('input',{bubbles:true})) })
  await save.click()
  await frame.locator('[data-aisep-entity="foldRecord"]').nth(count).waitFor()
  await frame.locator('[data-aisep-entity="foldRecord"]').nth(count).locator('[data-aisep-field="triple"]').getByText('12',{exact:true}).waitFor()
  assert.equal(await frame.locator('[data-aisep-entity="foldRecord"]').count(),count+1)
  await page.reload()
  await frame.locator('[data-aisep-entity="foldRecord"] [data-aisep-field="triple"]').getByText('12',{exact:true}).last().waitFor()
  assert.equal(await page.locator('.composer textarea').inputValue(),draft)

  await page.setViewportSize({width:1440,height:900})
  await page.goto(`${origin}/?project=${preview}`)
  const oldCandidates=page.locator('.k-turns .turn').filter({hasText:'把页面改成纵向布局'})
  await oldCandidates.first().waitFor()
  assert.equal(await oldCandidates.count(),2)
  await page.getByTestId('kernel-frame-loading').waitFor({state:'detached'})
  await shot('preview-history-1440.png')
  for (const candidate of await oldCandidates.all()) {
    const reply=await candidate.locator('.reply').innerText()
    assert.match(reply,/范围.*尚未核实/u)
    assert.doesNotMatch(reply,/请在右侧查看后决定是否采用/u)
    assert.match(await candidate.innerText(),/未采用|当前工作版|历史只读|界面已更新|纳入工作版/u)
  }

  // The P6 board screenshot exposed a long, generated JSON diff in an adopted
  // round. Test the archived journal through the real Studio without rewriting it.
  await page.goto(`${origin}/?project=${board}`)
  const boardRound=page.locator('.k-turns .turn').filter({hasText:'我们班用的，只有班里的人能进'})
  await boardRound.waitFor()
  const boardReply=boardRound.locator('.reply')
  await boardReply.waitFor()
  await page.getByTestId('kernel-frame-loading').waitFor({state:'detached'})
  const userBoardReply=await boardReply.innerText()
  assert.match(userBoardReply,/作者只能删除自己的留言/u)
  assert.match(userBoardReply,/范围.*尚未核实/u)
  assert.doesNotMatch(userBoardReply,/"(?:steps|status|guard)"|nonMemberCannotEnter/u)
  await boardRound.scrollIntoViewIfNeeded()
  await shot('board-json-clean-1440.png')
  await page.setViewportSize({width:1280,height:800})
  await shot('board-json-clean-1280.png')
  await page.getByTestId('open-profile-settings').click()
  await page.locator('[data-role-choice="developer"]').click()
  await page.getByRole('button',{name:'关闭设置'}).click()
  assert.match(await boardReply.innerText(),/nonMemberCannotEnter/u)
  await page.getByTestId('open-profile-settings').click()
  await page.locator('[data-role-choice="user"]').click()
  await page.getByRole('button',{name:'关闭设置'}).click()
  assert.doesNotMatch(await boardReply.innerText(),/nonMemberCannotEnter/u)

  await page.goto(`${origin}/?project=${failed}`)
  await page.getByTestId('understanding-pill-current').waitFor()
  const data=await (await fetch(`${origin}/api/projects/${failed}/requirement-space/conversation`)).json()
  const blocked=data.turns.findLast(turn => turn.status === 'blocked' && turn.result?.unimplemented?.code === 'UNVERIFIED_CHANGE')
  assert.ok(blocked)
  const actor=await page.getByTestId('kernel-actor').inputValue()
  await page.waitForFunction(id => JSON.parse(localStorage.getItem('aisep.studio.design.4'))?.projects.some(project => project.remoteId === id),failed)
  // Recreate the persisted browser state from a failed submission. The companion
  // recovery test exercises the actual POST/409 and transport-reconciliation path.
  await page.waitForTimeout(400)
  await page.evaluate(({id,actor,blocked}) => {
    const key='aisep.studio.design.4', state=JSON.parse(localStorage.getItem(key))
    const project=state.projects.find(item => item.remoteId === id)
    project.error='UNVERIFIED_CHANGE'
    project.failed={requestId:blocked.requestId,owner:actor,text:blocked.text}
    project.drafts={...project.drafts,[actor]:{...project.drafts?.[actor],text:blocked.text}}
    localStorage.setItem(key,JSON.stringify(state))
  },{id:failed,actor,blocked})
  await page.reload()
  const notice=page.locator('.k-error')
  await notice.filter({hasText:'独立核对'}).waitFor()
  await page.getByTestId('kernel-frame-loading').waitFor({state:'detached'})
  assert.match(await notice.innerText(),/V1.*保持原样/u)
  assert.doesNotMatch(await notice.innerText(),/修改原话|再发送/u)
  assert.equal(await page.locator('.composer textarea').inputValue(),blocked.text)
  const outstanding=page.getByRole('region',{name:'未落实的要求'})
  assert.equal(await outstanding.getByText(blocked.text,{exact:true}).isVisible(),false)
  await outstanding.getByText('查看未落实内容',{exact:true}).click()
  assert.equal(await outstanding.getByText(blocked.text,{exact:true}).isVisible(),true)
  await outstanding.getByText('查看未落实内容',{exact:true}).click()
  assert.equal(await page.locator('.k-turns .reply').filter({hasText:'这次改动未能通过核对'}).count(),0)
  await shot('unverified-ready-1440.png')
  await page.setViewportSize({width:1280,height:800})
  await shot('unverified-ready-1280.png')
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
  await page.getByTestId('project-understanding-view').getByRole('button',{name:'返回试用工作台'}).click()
  assert.equal(await page.getByTestId('kernel-actor').inputValue(),actor)
  assert.equal(await page.locator('.composer textarea').inputValue(),blocked.text)
  assert.equal(modelCalls,0); assert.equal(titleCalls,0); assert.deepEqual(errors,[])
  for (const [key,source] of Object.entries(sources)) assert.deepEqual(hashes(source),before[key],`${key} source archive changed`)
  if (evidence) writeFileSync(join(evidence,'archive-browser-facts.json'),JSON.stringify({
    sources:{free:'synthetic user scenario originally generated with a real model',
      failed:'synthetic user scenario originally generated with a real model',
      preview:'synthetic archive produced with a model stub',
      board:'synthetic scenario originally generated with a real model; archived journal is read only'},
    chrome:browser.version(), port:server.address().port, modelCalls,titleCalls, errors, shots,
    failedBrowserState:'reconstructed from archived failed turn; companion test performs POST/409',
  },null,2))
})

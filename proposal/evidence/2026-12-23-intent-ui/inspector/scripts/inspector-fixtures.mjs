// In-memory responses for the real Studio entry point. No project directory or server.
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'

const quote = '未经本人同意，不能公开交接人的姓名。'
const request = `做一本值班交接簿，记录交接事项。${quote}`
const answers = ['只有我能查看。', '提交后保留原记录。']
const questions = ['交接事项由谁查看？', '交接后如何处理原记录？'].map((text, i) => ({
  id: `q${i}`, text,
  options: [answers[i], i === 0 ? '所有值班人都能查看。' : '交接后移除原记录。']
    .map((value, index) => ({ id: `o${index}`, text: value })),
  recommendation: { optionId: 'o0', kind: 'ai', reason: i ? '便于以后核对。' : '减少无关人员看到交接内容的机会。' },
}))
const reason = '用户原话涉及这项参考的适用场景。'
const card = {
  requestId: 'handoff-card', status: 'clarification', text: request,
  result: {
    productDraft: '按事项交接，保留记录便于核对。\n? 交接内容的查看范围\n@ 交接 | 身份',
    brief: '值班人写下待交接的事项，提交后可以确认是否已保存。',
    intake: { requestId: 'handoff-card', confirmedByRequestId: 'handoff-reply', questions },
    understanding: {
      facts: [request], concepts: ['交接事项', '查看范围'], inferences: ['交接内容可以与姓名分开显示。'],
      suggestions: ['把最近一条放在最前面。'],
      choices: [
        { text: '是否展示交接人姓名', disposition: 'given', quote, reason: quote },
        { text: '交接内容的查看范围', disposition: 'asked', question: 1 },
        { text: '原记录的保留方式', disposition: 'asked', question: 2 },
        { text: '交接顺序', disposition: 'design', reason: '按提交时间排列，方便找到最近的事项。' },
      ],
    },
    knowledge: [
      { id: 'author', title: '作者身份', purpose: 'check', status: 'provided', reason },
      { id: 'reader', title: '查看范围', purpose: 'check', status: 'provided', reason },
      { id: 'retention', title: '保留原始条目', purpose: 'recommend', status: 'provided', version: '1.1.0' },
      { id: 'external', title: '外部通知', purpose: 'check', status: 'excluded', reason: '本次只记录交接内容。' },
    ],
  },
}
const reply = {
  requestId: 'handoff-reply', status: 'prototype', initial: true, intakeRequestId: card.requestId,
  answers: questions.map(({ id }, i) => ({ questionId: id, text: answers[i] })),
  result: { stageSummary: { uiAttempts: 1 }, visualReview: {
    focus: '最近的交接事项', action: '写下交接内容', feedback: '保存后在顶部显示新事项。', mood: '平静、清晰',
    practices: ['把最近一条放在最前面。', '失败时保留输入。'],
    sizes: [
      { width: 1440, height: 900, issues: [] },
      { width: 480, height: 720, issues: ['control-small-target · 扩大控件实际可点击的区域。'] },
    ],
    limitations: [
      '使用隔离的 Chrome 页面和合成记录，嵌入尺寸模拟 Studio 中 iframe 的可用空间。',
      '观察初始化和调整尺寸后的界面，指针检查限于当前视口内的采样点。',
      '滚动后、交互后出现的界面和完整键盘流程需要另行走查。',
      '760×720 达到检查数量上限，结果仅包含部分元素或问题。',
    ],
  } },
}
const stock = {
  requestId: 'materials', status: 'prototype', initial: true, text: 'Make a list of materials for my workshop.',
  result: { stageSummary: { uiAttempts: 1 }, understanding: { concepts: ['Materials'] },
    visualReview: { limitations: ['未提供完整的桌面测量。'] } },
}
const change = {
  requestId: 'shared-materials', status: 'note', text: 'Let the entire team see the materials.',
  result: { stageSummary: { uiAttempts: 0 }, visualReview: {
    focus: 'Shared material list', sizes: [{ width: 1440, height: 900, issues: [] }],
  } },
}
function version(turn, number = 1) {
  const handoff = turn === reply
  const label = handoff ? '交接事项' : '材料'
  const shared = turn === change
  return {
    number, request: turn.requestId,
    labels: { roles: { member: handoff ? '值班人' : '成员' }, entities: { item: label },
      commands: { add: `登记${label}` }, queries: { list: `查看${label}` }, fields: { 'item.title': label } },
    changes: shared ? [{ group: 'queries', id: 'list', kind: 'changed' }] : [],
    verification: { aligned: true, passed: 2, total: 2, disagreements: [], actions: [
      { group: 'commands', role: 'member', id: 'add', success: 1 },
      { group: 'queries', role: 'member', id: 'list', visible: 1 },
    ] },
    contract: {
      version: 'rdl-k/1', roles: ['member'], entities: [{ id: 'item', fields: [{ id: 'title', type: 'text', required: true }] }],
      sources: [{ id: 'start', text: handoff ? request : stock.text }, { id: 'read', text: handoff ? answers[0] : turn.text },
        ...(handoff ? [{ id: 'keep', text: answers[1] }] : [])],
      commands: [{ id: 'add', roles: ['member'], input: [{ id: 'title', type: 'text', required: true }], guard: true,
        effects: [{ op: 'insert', entity: 'item', set: { title: ['input', 'title'] } }],
        modifies: ['item.title'], ensures: [], sources: handoff ? ['start', 'keep'] : ['start'] }],
      queries: [{ id: 'list', roles: ['member'], entity: 'item', fields: ['_id', 'title'], input: [],
        where: shared || ['eq', ['row', '_createdBy'], ['actor.id']], sources: ['read'] }],
      invariants: [], scenarios: [], gaps: [],
    },
  }
}
const projects = [
  { id: 'p_20261223_aaaaaa', title: '值班交接簿 · 离线模拟', turns: [card, reply], items: ['交接投影设备', '核对仓库钥匙'] },
  { id: 'p_20261223_bbbbbb', title: 'Workshop · Offline fixture', turns: [stock, change], items: ['Walnut', 'Oak'] },
]
function frame(project) {
  const zh = project === projects[0]
  return `<!doctype html><meta charset="utf-8"><style>
    body{font:15px/1.65 system-ui;margin:0;padding:8%;color:#173743;background:#f8faf9}
    small{color:#527268}h1{margin:6px 0 30px;font-size:26px}p{padding:16px;border:1px solid #d9e4dd;border-radius:8px;background:white}
  </style><small>${zh ? '离线模拟数据' : 'Offline sample data'}</small><h1>${zh ? '我的交接事项' : 'Materials'}</h1>
  <main></main><script>
    addEventListener('message', ({data}) => {
      if(data.type !== 'aisep:response' || data.seq !== 2) return
      for (const row of data.value.rows) {
        const line = document.createElement('p'); line.textContent = row.title; document.querySelector('main').append(line)
      }
      parent.postMessage({type:'aisep:form-ready'}, '*')
    })
    parent.postMessage({type:'aisep:request',seq:1,method:'caps'},'*')
    parent.postMessage({type:'aisep:request',seq:2,method:'query',id:'list',input:{}},'*')
  </script>`
}
export async function fixtures(studio) {
  const { build } = createRequire(join(studio, 'package.json'))('esbuild')
  const { outputFiles } = await build({
    absWorkingDir: studio, entryPoints: ['src/main.jsx'], outdir: 'assets', bundle: true,
    loader: { '.woff2': 'dataurl' }, write: false, minify: true, platform: 'browser',
  })
  const html = (await readFile(join(studio, 'index.html'), 'utf8'))
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')
  const assets = new Map(outputFiles.map(({ path, contents }) => [`/assets/${basename(path)}`, Buffer.from(contents)]))
  return function mock(path, id, action, method) {
    if (path === '/') return { contentType: 'text/html; charset=utf-8', body: html }
    if (assets.has(path)) return { contentType: path.endsWith('.js') ? 'application/javascript' : 'text/css', body: assets.get(path) }
    if (path === '/favicon.ico') return { status: 204 }
    if (path === '/api/projects') return { json: { projects: projects.map(({ id, title }) => ({ id, title, trialBackend: 'kernel' })) } }
    const project = projects.find((item) => item.id === id)
    if (!project) throw Error('Unknown offline project')
    if (action === 'conversation') return { json: { turns: project.turns, prototypeTitle: project.title } }
    if (action === 'workbench') {
      const first = project === projects[0]
      const current = first ? version(reply) : version(change, 2)
      return { json: { kernel: {
        current, history: first ? [] : [version(stock)], session: `offline-${id}`,
        working: { revision: current.number, hash: (first ? 'a' : 'b').repeat(64) },
        actors: [1, 2].map((i) => ({ id: `member-${i}`, roles: ['member'] })),
      } } }
    }
    if (action === 'kernel-frame') return { contentType: 'text/html; charset=utf-8', body: frame(project) }
    if (action === 'kernel' && method === 'caps') return { json: { commands: [], queries: [{ id: 'list' }] } }
    if (action === 'kernel' && method === 'query') return { json: { status: 'ok', rows: project.items.map((title, i) => ({ _id: i + 1, title })) } }
    throw Error('No matching fixture')
  }
}

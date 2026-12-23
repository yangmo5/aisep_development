import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { cp, mkdir, readFile, writeFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { exportApplication } from '../../kernel/export/index.mjs'
import { replay } from '../../kernel/runtime/replay.mjs'
import { validateSnapshot, contractFor } from './contracts.mjs'
import { render } from './rebuild.mjs'
import { deliveryPlan } from '../src/delivery-plan.mjs'
import { checkBeforeGeneration } from './preflight.mjs'
const exec = promisify(execFile)
const here = fileURLToPath(new URL('./', import.meta.url)),
  modules = join(here, '../node_modules'),
  src = join(here, '../src')
const read = (file) => readFile(file, 'utf8')
const pretty = (o) => JSON.stringify(o, null, 2) + '\n'
const product = { board: 'Board', music: 'Music', price: 'Price' }

async function createSources(spec, base) {
  const out = join(base, 'src')
  await mkdir(out, { recursive: true })
  const component = product[spec.kind]
  await Promise.all(
    [
      component + '.jsx',
      'Standalone.jsx',
      'ui.jsx',
      'business.mjs',
      ...(spec.kind === 'price' ? ['calculator.mjs'] : []),
    ].map((file) => cp(join(src, file), join(out, file))),
  )
  const { kind, number, rules, en, title } = spec
  const css = (
    await Promise.all(
      ['tokens', 'controls', 'dialogs', 'product'].map((name) => read(join(src, name + '.css'))),
    )
  )
    .join('\n')
    .replace(/@font-face\s*{[^}]+}/g, '')
  const pkg = JSON.parse(await read(join(here, '../package.json')))
  const deps = ['react', 'react-dom', '@phosphor-icons/react', 'esbuild']
  const dependencies = Object.fromEntries(deps.map((key) => [key, pkg.dependencies[key]]))
  const license = await Promise.all(
    ['react', 'react-dom', '@phosphor-icons/react', 'scheduler'].map(async (name) => {
      const dir = join(modules, name),
        file = (await readdir(dir)).find((f) => /^license(\.\w+)?$/i.test(f))
      return name + '\n' + (await read(join(dir, file)))
    }),
  )
  await Promise.all([
    writeFile(join(base, 'release.json'), pretty({ title, kind, number, en, rules })),
    writeFile(join(base, 'LICENSES.txt'), license.join('\n\n')),
    writeFile(
      join(base, 'package.json'),
      pretty({
        private: true,
        type: 'module',
        scripts: {
          start: 'node app/server.mjs',
          test: 'node tests/acceptance.mjs',
          build: 'node rebuild.mjs',
        },
        devDependencies: dependencies,
      }),
    ),
    cp(join(here, 'rebuild.mjs'), join(base, 'rebuild.mjs')),
    writeFile(join(out, 'rules.mjs'), `// ${kind} · V${number}\nexport const rules = ${pretty(rules)}`),
    writeFile(
      join(out, 'main.jsx'),
      `import { ${component} } from './${component}.jsx'\nimport { mount } from './Standalone.jsx'\nimport { rules } from './rules.mjs'\n\nmount(${component}, {kind:'${kind}', en:${en}, rules})\n`,
    ),
    writeFile(
      join(out, 'app.css'),
      css +
        `\nbody{display:flex;flex-direction:column;background:#f5f6f9;padding:0}#root{height:auto;flex:1;min-height:0;container-type:inline-size;width:100%;max-width:${kind === 'board' ? 900 : 1300}px;margin:auto;background:white}#local-session button{padding:4px 12px;border:1px solid var(--line-strong);border-radius:8px}.live-notice{position:fixed;bottom:26px;left:50%;transform:translateX(-50%);padding:9px 17px;border-radius:10px;background:#191b23;color:white}`,
    ),
  ])
  return render(base, out, [modules])
}
export async function buildRelease(raw, dir, onProgress = () => {}) {
  const spec = validateSnapshot(raw),
    dest = join(dir, 'application'),
    base = join(dir, 'source'),
    price = spec.kind === 'price'
  const step = async (stage, details = {}) => onProgress({ stage, ...details })
  const contract = !price && contractFor(spec)
  const plan = deliveryPlan(spec)
  const preflight = checkBeforeGeneration(spec, contract)
  await step('generate', { plan, preflight })
  if (preflight && !preflight.passed) throw Error('Preflight failed')
  const html = await createSources(spec, base)
  if (price) {
    for (const folder of ['ui', 'app', 'tests']) await mkdir(join(dest, folder), { recursive: true })
    await writeFile(join(dest, 'ui/index.html'), html)
    await cp(join(here, 'calculator-server.mjs'), join(dest, 'app/server.mjs'))
    await cp(join(here, 'calculator-checks.mjs'), join(dest, 'tests/acceptance.mjs'))
    await writeFile(
      join(dest, 'README.md'),
      '# Discount calculator\n\nNode.js 24. Run `node app/server.mjs` to start, or open `ui/index.html` locally. `node tests/acceptance.mjs` runs the checks. Calculations stay in the browser.\n',
    )
  } else {
    exportApplication({ contract, number: spec.number, html }, dest)
    const css = join(dest, 'ui/aisep-base.css')
    await writeFile(css, '@layer kernel {\n' + (await read(css)) + '\n}\n')
    const login = join(dest, 'app/login.html'),
      pages = join(dest, 'app/pages.mjs')
    if (spec.en) {
      const phrases = [
        ['zh-CN', 'en'],
        ['账号或密码不正确，请重新输入。', 'Check the username and password.'],
        ['登录失败，请稍后重试。', 'Sign-in failed. Please try again.'],
        ['无法连接，请检查服务后重试。', 'Could not connect. Please retry.'],
        ['退出登录', 'Sign out'],
        ['退出失败，请重试', 'Failed to sign out. Please retry.'],
        ['账号', 'Username'],
        ['密码', 'Password'],
        ['登录', 'Sign in'],
      ]
      for (const file of [login, pages])
        await writeFile(
          file,
          phrases.reduce((text, [a, b]) => text.replaceAll(a, b), await read(file)),
        )
    }
    const name = spec.title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    const intro = spec.en ? 'Sign in with your local account.' : '使用此应用的本机账号登录。'
    const style = `body{background:#f4f6f9;font-family:Inter,"Microsoft YaHei UI",system-ui,sans-serif}main{width:390px;border-radius:18px;border:1px solid #e4e7ed;padding:36px;box-shadow:0 6px 28px #1b284108}h1{font-size:23px;font-weight:630;line-height:1.45;letter-spacing:-.02em;margin:0 0 6px}p{font-size:14px;color:var(--muted);margin-bottom:24px}label{font-weight:520;font-size:13px}input,button.primary{min-height:42px;border-radius:9px}button.primary{background:#20222b}p[role=status]:empty{display:none}`
    const markup = (await read(login))
      .replace('</style>', style + '</style>')
      .replace(/<h1>[^<]+<\/h1>/, () => `<h1>${name}</h1><p>${intro}</p>`)
      .replace(/<title>[^<]+<\/title>/, () => `<title>${name}</title>`)
    await writeFile(login, markup)
  }
  await cp(base, dest, { recursive: true })
  await writeFile(
    join(dest, 'README.md'),
    '\n## UI source\n\nRun `npm install` and `npm run build` to rebuild the UI. Application rules are fixed at export. Generate a new version in Studio to change them.\n',
    { flag: 'a' },
  )
  const files = [
    'src/rules.mjs',
    price ? 'src/calculator.mjs' : 'contract.json',
    'src/main.jsx',
    'src/' + product[spec.kind] + '.jsx',
    'src/business.mjs',
    'src/ui.jsx',
    'src/Standalone.jsx',
    'src/app.css',
    'app/server.mjs',
    'tests/acceptance.mjs',
    'README.md',
    'release.json',
  ]
  await step('verify', { files })
  if (contract && !replay(contract).passed) throw Error('Rule replay failed')
  const { stdout } = await exec(process.execPath, ['tests/acceptance.mjs'], {
    cwd: dest,
    timeout: 90000,
    windowsHide: true,
  })
  const report = JSON.parse(stdout)
  if (!report.passed) throw Error('Application checks failed')
  const checks = contract
    ? contract.scenarios.map((s) => ({ id: s.id, steps: s.steps.length }))
    : [
        { id: 'discount', steps: 5 },
        { id: 'input', steps: 3 },
        { id: 'open', steps: 1 },
      ]
  if (report.independent) checks.push({ id: 'access', steps: report.independent })
  await step('package', { checks, report })
  const zip = join(dir, 'source.zip')
  if (process.platform === 'win32')
    await exec('tar.exe', ['-a', '-cf', zip, '-C', dest, '.'], { windowsHide: true })
  else await exec('zip', ['-qr', zip, '.'], { cwd: dest })
  const size = (await stat(zip)).size
  return { stage: 'ready', files, checks, report, size, plan, preflight }
}

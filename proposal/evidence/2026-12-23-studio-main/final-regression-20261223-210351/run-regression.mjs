import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, openSync } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { release } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = process.cwd()
const evidence = fileURLToPath(new URL('./', import.meta.url))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const timestamp = () => new Date().toISOString()
const windows = process.platform === 'win32'
const npm = windows ? 'npm.cmd' : 'npm'
const omitted = [
  'code/data', 'code/agent-v1/data', 'code/studio-prototype/dist',
  'code/tmp', 'code/experiments',
]
const ignore = (path, name) =>
  omitted.includes(path) || name.startsWith('.g3-') || name.startsWith('inspector-offline-') ||
  ['node_modules', '.git', '.tmp', '.vite', '.npmrc'].includes(name) ||
  (name.startsWith('.env') && name !== '.env.example')

async function enumerate(dir, skip) {
  const files = []
  for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
    const name = entry.name
    const path = dir + '/' + name
    if (skip(path, name)) continue
    if (entry.isDirectory()) files.push(...await enumerate(path, skip))
    if (entry.isFile()) files.push(path)
  }
  return files
}

async function fingerprint(paths, namespace) {
  const files = {}
  for (const path of paths.sort()) {
    const bytes = await readFile(join(root, path))
    files[path] = { sha256: sha(bytes), bytes: bytes.length }
  }
  const manifest = JSON.stringify(files, null, 2) + '\n'
  const digest = sha(manifest)
  try { await writeFile(join(evidence, namespace + '-' + digest + '.json'), manifest, { flag: 'wx' }) }
  catch (error) { if (error.code !== 'EEXIST') throw error }
  return { sha256: digest, fileCount: paths.length }
}

async function sourceFingerprint() {
  return fingerprint(['AGENTS.md', 'start-aisep.ps1', ...await enumerate('code', ignore)], 'source')
}

async function distFingerprint() {
  return fingerprint(await enumerate('code/studio-prototype/dist', () => false), 'dist')
}

const version = (file) => readFile(join(root, file), 'utf8').then(JSON.parse).then((pkg) => pkg.version)
const npmVersion = spawnSync(windows ? 'cmd.exe' : npm, windows ? ['/d', '/c', npm, '--version'] : ['--version'], { encoding: 'utf8', windowsHide: true })
const environment = {
  root,
  startUtc: timestamp(),
  platform: process.platform,
  osRelease: release(),
  arch: process.arch,
  node: process.version,
  npm: npmVersion.stdout?.trim(),
  vite: await version('code/studio-prototype/node_modules/vite/package.json'),
  playwright: await version('code/node_modules/playwright/package.json'),
  chrome: process.env.AISEP_REGRESSION_CHROME_VERSION ?? null,
  chromeSelection: process.env.CHROME_PATH ? 'CHROME_PATH' : 'record-composition.browser.mjs platform default',
}

const initial = await sourceFingerprint()
const tests = JSON.parse(await readFile(join(evidence, 'source-' + initial.sha256 + '.json'), 'utf8'))
const commandTargets = Object.keys(tests)
const testEntries = {
  kernel: commandTargets.filter((file) => /^code\/kernel\/test\/[^/]+\.test\.mjs$/u.test(file)),
  code: commandTargets.filter((file) => /^code\/(test|agent-v1\/tests|kernel\/test)\/[^/]+\.test\.mjs$/u.test(file)),
  studio: commandTargets.filter((file) => /^code\/studio-prototype\/tests\/[^/]+\.test\.mjs$/u.test(file)),
  sites: ['code/studio-prototype/tests/sites-worker.test.mjs'],
  chrome: ['code/kernel/test/record-composition.browser.mjs'],
}
const npmScripts = {}
for (const path of ['code/package.json', 'code/studio-prototype/package.json']) {
  npmScripts[path] = JSON.parse(await readFile(join(root, path), 'utf8')).scripts
}
await writeFile(join(evidence, 'inputs.json'), JSON.stringify({ environment, initial, npmScripts, testEntries, omitted }, null, 2) + '\n')
console.log('Candidate ' + initial.sha256 + ' (' + initial.fileCount + ' files)')

async function stage(id, cwd, command, args, fingerprintBuild = false) {
  const before = await sourceFingerprint()
  const distBefore = fingerprintBuild ? await distFingerprint() : undefined
  const started = timestamp()
  const stdoutPath = join(evidence, id + '.stdout.log')
  const stderrPath = join(evidence, id + '.stderr.log')
  const out = openSync(stdoutPath, 'wx')
  const err = openSync(stderrPath, 'wx')
  const usesCmd = windows && command === npm
  console.log('Running ' + id + ' from ' + cwd + ' | ' + [command, ...args].join(' '))
  const status = await new Promise((resolve) => {
    try {
      const child = spawn(usesCmd ? 'cmd.exe' : command, usesCmd ? ['/d', '/c', command, ...args] : args, {
        cwd: join(root, cwd), stdio: ['ignore', out, err], windowsHide: true,
      })
      child.once('error', (error) => resolve({ spawnError: error.message }))
      child.once('close', (exitCode, signal) => resolve({ exitCode, signal }))
    } finally {
      closeSync(out)
      closeSync(err)
    }
  })
  const finished = timestamp()
  const distAfter = fingerprintBuild ? await distFingerprint() : undefined
  const after = await sourceFingerprint()
  const [stdout, stderr] = await Promise.all([readFile(stdoutPath), readFile(stderrPath)])
  const counts = Object.fromEntries([...stdout.toString('utf8').matchAll(/^(?:ℹ|#) (tests|pass|fail|cancelled|skipped) (\d+)\s*$/gmu)]
    .map(([, name, count]) => [name, Number(count)]))
  const result = {
    id, cwd, command: [command, ...args], started, finished, ...status, counts, before, after, distBefore, distAfter,
    logs: { stdout: { sha256: sha(stdout), bytes: stdout.length }, stderr: { sha256: sha(stderr), bytes: stderr.length } },
  }
  await writeFile(join(evidence, id + '.json'), JSON.stringify(result, null, 2) + '\n')
  console.log('Finished ' + id + ' | ' + JSON.stringify({ ...status, counts, changed: before.sha256 !== after.sha256 }))
  return result
}

async function codeSuites() {
  const kernel = await stage('10-kernel', 'code', npm, ['run', 'test:kernel'])
  const code = await stage('20-code', 'code', npm, ['test'])
  return [kernel, code]
}

async function studioSuites() {
  const build = await stage('30-studio-build', 'code/studio-prototype', npm, ['run', 'build'])
  if (build.exitCode !== 0) return [build]
  const built = await distFingerprint()
  await writeFile(join(evidence, 'studio-build-output.json'), JSON.stringify(built, null, 2) + '\n')
  const studio = await stage('40-studio-test', 'code/studio-prototype', npm, ['test'], true)
  const sites = await stage('50-sites', 'code/studio-prototype', npm, ['run', 'test:sites'], true)
  return [build, studio, sites]
}

const groups = await Promise.allSettled([
  codeSuites(),
  studioSuites(),
  stage('60-composition-chrome', 'code', process.execPath,
    ['--test', '--test-concurrency=1', '--test-reporter=spec', 'kernel/test/record-composition.browser.mjs']),
])
const final = await sourceFingerprint()
await writeFile(join(evidence, 'results.json'), JSON.stringify({
  initial, final, groups: groups.map((result) => result.status === 'fulfilled' ? result : { status: result.status, error: String(result.reason) }),
  endUtc: timestamp(),
}, null, 2) + '\n')
console.log('Final ' + final.sha256 + ' (' + final.fileCount + ' files)')
const stages = groups.flatMap((result) => result.status === 'fulfilled' ? result.value : [])
if (stages.length !== 6 || stages.some((result) => result.exitCode !== 0)) process.exitCode = 1

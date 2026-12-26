import assert from 'node:assert/strict'
import { mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'

const code = resolve(process.argv[2] ?? join(import.meta.dirname, '../../../../../code'))
const load = (file) => import(pathToFileURL(join(code, file)))
const [{ createKernelTrial }, { openKernel }, { startTrial }, { digest }] = await Promise.all([
  load('agent-v1/server/core/kernel-trial.mjs'), load('kernel/runtime/runtime.mjs'),
  load('kernel/gen/change.mjs'), load('kernel/runtime/storage.mjs'),
])
const archive = new URL('../../studio/expense/requests/97b82c3a-bf2c-469c-b4ff-b006c5e6f815/generation/', import.meta.url)
const contract = JSON.parse(readFileSync(new URL('contract.json', archive), 'utf8'))
const design = JSON.parse(readFileSync(new URL('design.json', archive), 'utf8'))
assert.equal(digest(contract), '1697c8055301ffa125a6286c5b6d0b3c5c359a84975eb76f3493291577e04fef')
assert.ok([...contract.commands, ...contract.queries].every(({ impl }) => !impl))

using scratch = mkdtempDisposableSync(join(tmpdir(), 'expense-read-proof-'))
const root = join(scratch.path, 'kernel')
mkdirSync(root)
const database = join(root, 'working.sqlite')
openKernel(contract, { filename: database }).close()
startTrial(database, { contract, extern: {}, design, html: '<main>Expense fixture</main>' })
const journal = () => readdirSync(root).sort()
const before = readFileSync(database)
const names = journal()
const trial = createKernelTrial(scratch.path, { modelClient: {}, designReview: false })
try {
  const { kernel } = trial.view()
  const request = { session: kernel.session, actor: 'colleague-1' }
  const caps = trial.action({ ...request, method: 'caps' })
  assert.deepEqual(caps.queries.map(({ id }) => id), ['myClaims'])
  assert.deepEqual(trial.action({ ...request, method: 'query', id: 'myClaims', input: {} }),
    { status: 'ok', rows: [] })
  assert.ok(before.equals(readFileSync(database)), 'SQLite file was modified')
  assert.deepEqual(journal(), names, 'A persistent file or directory was added')
  console.log(JSON.stringify({
    contractHash: kernel.working.hash, actor: 'colleague-1',
    caps: true, query: 'myClaims', workingSqliteByteForByteUnchanged: true,
    persistentEntriesUnchanged: true,
  }, null, 2))
} finally {
  trial.close()
}

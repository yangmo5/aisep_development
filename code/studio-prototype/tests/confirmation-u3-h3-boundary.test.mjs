import assert from 'node:assert/strict'
import { existsSync, mkdtempDisposableSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createApp } from '../../server/index.mjs'
import { journal, postJson, seedLibrary } from '../../kernel/test/kernel-library-fixture.mjs'

test('an approval for removed provisional items cannot authorize a different empty review', { timeout: 45_000 }, async () => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-u3-approval-boundary-'))
  let modelCalls = 0
  const app = createApp({ dataRoot: temp.path, engine: 'v2', newTrialBackend: 'kernel', loadEnv: false,
    modelClient: { async chat() { modelCalls++; throw Error('Unexpected model request') } } })
  try {
    await app.listen({ host: '127.0.0.1', port: 0 })
    const project = (await (await postJson(app.baseUrl + '/api/projects', { title: '合成审阅竞态' })).json()).project
    const fixture = seedLibrary(app.store.projectDir(project.id))
    fixture.turns[1].result.aiDefaults = [{ id: 'temporary', label: '暂定事项', summary: '合成内容', ruleRefs: ['queries.own'] }]
    journal(fixture)
    const endpoint = `${app.baseUrl}/api/projects/${project.id}/requirement-space`
    const { kernel } = await (await fetch(endpoint + '/workbench')).json()
    const base = { method: 'export', session: kernel.session, number: kernel.current.number, hash: kernel.working.hash }
    const reviewResponse = await postJson(endpoint + '/kernel', { ...base, reviewOnly: true })
    assert.equal(reviewResponse.status, 200)
    const review = (await reviewResponse.json()).deliveryReview
    assert.deepEqual(review.items.map(item => item.id), ['temporary'])
    delete fixture.turns[1].result.aiDefaults
    journal(fixture)
    const response = await postJson(endpoint + '/kernel', { ...base, confirmed: true, runAcceptance: false,
      defaultsApproval: { confirmed: true, version: review.version, hash: review.hash,
        reviewDigest: review.digest, reviewedIds: ['temporary'] } })
    assert.equal(modelCalls, 0)
    assert.equal(response.status, 409, 'changed review must be rejected even when its current item list is empty')
    assert.equal(existsSync(join(fixture.directory, 'exports')), false, 'a stale approval must not create an export')
  } finally {
    await app.close()
    temp.remove()
  }
})

test('export cannot silently exclude an active provisional item without removing it in a new working version', { timeout: 45_000 }, async () => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-u3-exclude-boundary-'))
  const app = createApp({ dataRoot: temp.path, engine: 'v2', newTrialBackend: 'kernel', loadEnv: false,
    modelClient: { async chat() { throw Error('Unexpected model request') } } })
  try {
    await app.listen({ host: '127.0.0.1', port: 0 })
    const project = (await (await postJson(app.baseUrl + '/api/projects', { title: '排除项必须经预览落盘' })).json()).project
    const fixture = seedLibrary(app.store.projectDir(project.id))
    fixture.turns[1].result.aiDefaults = [
      { id: 'profile.avatar', label: '更换预设头像', summary: '允许本人选择预设头像。', ruleRefs: ['commands.create'] },
      { id: 'profile.selfRename', label: '本人修改昵称', summary: '允许本人修改昵称。', ruleRefs: ['commands.change'] },
    ]
    journal(fixture)
    const endpoint = `${app.baseUrl}/api/projects/${project.id}/requirement-space`
    const { kernel } = await (await fetch(endpoint + '/workbench')).json()
    const base = { method: 'export', session: kernel.session, number: kernel.current.number, hash: kernel.working.hash }
    const review = (await (await postJson(endpoint + '/kernel', { ...base, reviewOnly: true })).json()).deliveryReview
    assert.deepEqual(review.items.map(i => i.id).sort(), ['profile.avatar', 'profile.selfRename'])

    // Attempting to approve only half or declare excludedIds at export time without removing the command must fail closed (409)
    const partial = await postJson(endpoint + '/kernel', {
      ...base, confirmed: true, runAcceptance: false,
      defaultsApproval: {
        confirmed: true, version: review.version, hash: review.hash, reviewDigest: review.digest,
        reviewedIds: ['profile.avatar'], excludedIds: ['profile.selfRename'],
      },
    })
    assert.equal(partial.status, 409, 'cannot export with excludedIds while the excluded command is still callable in the working version')
    const fakeFullWithExclude = await postJson(endpoint + '/kernel', {
      ...base, confirmed: true, runAcceptance: false,
      defaultsApproval: {
        confirmed: true, version: review.version, hash: review.hash, reviewDigest: review.digest,
        reviewedIds: ['profile.avatar', 'profile.selfRename'], excludedIds: ['profile.selfRename'],
      },
    })
    assert.equal(fakeFullWithExclude.status, 409, 'any non-empty excludedIds must block export until removed via a new version')
    assert.equal(existsSync(join(fixture.directory, 'exports')), false)
  } finally {
    await app.close()
    temp.remove()
  }
})

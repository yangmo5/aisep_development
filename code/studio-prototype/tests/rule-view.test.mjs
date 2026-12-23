import test from 'node:test'
import assert from 'node:assert/strict'
import { create, tr } from '../src/model.mjs'
import { ruleLines, ruleSources, currentQuote, trialPost, ruleChanges } from '../src/rule-view.mjs'
const t = tr(false)
test('only the applicable rule claims the sample wording and the changed version', () => {
  const p = create('board', true)
  const rules = ruleLines(p.kind, p.rules, t)
  assert.equal(rules.find((x) => x.id === 'post').flow.length, 4)
  assert.equal(ruleSources(p, 'post', 2)[0].text, p.turns[1].text)
  assert.equal(ruleSources(p, 'post', 2)[0].source, 'sample')
  assert.equal(ruleSources(p, 'remove', 2).length, 0)
  assert.equal(ruleSources(p, 'post', 1).length, 0)
  assert.equal(ruleChanges(p.kind, 'post', p.versions[0], p.rules, t).length, 1)
  assert.deepEqual(ruleChanges(p.kind, 'remove', p.versions[0], p.rules, t), [])
  const next = { ...p.rules, review: 'students' }
  assert.equal(ruleChanges(p.kind, 'post', p.rules, next, t).length, 0)
  assert.equal(ruleChanges(p.kind, 'review', p.rules, next, t).length, 1)
})
test('locating a post never projects another identity’s private contents or an unrelated role', () => {
  const p = create('board', true)
  assert.equal(trialPost(p, 'post'), undefined)
  assert.equal(trialPost({ ...p, actor: 'x' }, 'post'), undefined)
  assert.equal(trialPost({ ...p, actor: 'b' }, 'post').id, p.rows[0].id)
  assert.equal(trialPost({ ...p, actor: 't' }, 'review').id, p.rows[0].id)
  assert.equal(trialPost({ ...p, actor: 'a' }, 'review'), undefined)
})
test('calculator follows current input, threshold on original amount and isolated preview', () => {
  const p = { ...create('price', true), quote: { price: '110', count: '1' } }
  const next = {
    ...p,
    preview: { rules: { rate: 15, threshold: 100, rebate: 15 }, rows: [] },
    quoteDraft: p.quote,
  }
  assert.equal(currentQuote(p).net, 9350)
  assert.equal(currentQuote(next).formula, '110 × 0.85 − 15 ＝ 78.50')
  assert.equal(currentQuote({ ...next, quoteDraft: { price: 99.99, count: 1 } }).net, 8499)
  assert.equal(currentQuote({ ...next, quoteDraft: { price: 100, count: 1 } }).net, 7000)
  assert.equal(currentQuote({ ...next, quoteDraft: { price: '', count: 1 } }), null)
})

test('board observations require an actual read of the same id and a visible control for absence', async () => {
  const { recordRead, observedPost } = await import('../src/observations.mjs')
  const p = create('board', true),
    first = { id: 'trial', owner: 'a', approved: false, body: 'PRIVATE TRIAL', trialEntry: true }
  p.rows.unshift(first)
  const seen = (actor, ids, all = true) => recordRead(state, { ...p, actor }, ids, all)
  let state
  state = seen('a', ['trial'])
  assert.equal(observedPost(state, p).proof.pending.author, 'visible')
  assert.equal(observedPost(state, p).proof.pending.peer, undefined)
  state = seen('b', [])
  state = seen('b', [p.rows[2].id], false)
  assert.equal(observedPost(state, p).proof.pending.peer, undefined)
  state = seen('b', [p.rows[2].id])
  assert.equal(observedPost(state, p).proof.pending.peer, 'hidden')
  assert.notEqual(observedPost(state, { ...p, actor: 'b' })?.row.id, 'trial')
  assert.equal(observedPost(state, { ...p, actor: 'x' }), undefined)
  assert.doesNotMatch(JSON.stringify(state), /PRIVATE TRIAL/)
  state = seen('t', ['trial'])
  p.rows[0] = { ...first, approved: true }
  state = seen('t', ['trial'])
  assert.equal(observedPost(state, p).proof.approved.peer, undefined)
  state = seen('b', ['trial'])
  const post = observedPost(state, { ...p, actor: 'b' })
  assert.equal(post.row.id, 'trial')
  assert.equal(post.proof.pending.peer, 'hidden')
  assert.equal(post.proof.approved.peer, 'visible')
  assert.equal(post.proof.approved.author, undefined)
  assert.equal(observedPost(state, { ...p, id: 'different' }), undefined)
  assert.equal(
    observedPost(state, { ...p, preview: { id: 'other', rows: p.rows, rules: p.rules } }),
    undefined,
  )
  assert.equal(observedPost(state, { ...p, rules: { review: false } }), undefined)
  assert.equal(observedPost(state, { ...p, rows: [] }), undefined)
})

test('same trial stays selected while the next reader can see only their own unrelated pending example', async () => {
  const { recordRead, observedPost } = await import('../src/observations.mjs')
  const p = create('board', true),
    old = p.rows[0],
    control = p.rows[1]
  let state = recordRead(null, { ...p, actor: 'b' }, [old.id, control.id], true)
  assert.equal(observedPost(state, { ...p, actor: 'b' }).row.id, old.id)
  const fresh = { id: 'pin', owner: 'a', trialEntry: true, approved: false, body: 'private A' }
  p.rows.unshift(fresh)
  state = recordRead(state, p, [fresh.id, control.id], true)
  assert.equal(observedPost(state, p).row.id, fresh.id)
  state = recordRead(state, { ...p, actor: 'b' }, [old.id, control.id], true)
  assert.equal(observedPost(state, { ...p, actor: 'b' }), undefined)
  assert.equal(observedPost(state, p).proof.pending.peer, 'hidden')
  state = recordRead(state, { ...p, actor: 't' }, [fresh.id, old.id, control.id], true)
  assert.equal(observedPost(state, { ...p, actor: 't' }).row.id, 'pin')
  p.rows[0] = { ...fresh, approved: true }
  state = recordRead(state, { ...p, actor: 'b' }, [fresh.id, old.id, control.id], true)
  assert.equal(observedPost(state, { ...p, actor: 'b' }).row.id, 'pin')
  assert.equal(observedPost(state, { ...p, actor: 'b' }).proof.approved.peer, 'visible')
})

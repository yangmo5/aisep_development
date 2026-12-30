import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stabilityReceiptView } from '../src/kernel-stability-receipt.mjs'

const zh = (chinese) => chinese
const en = (_chinese, english) => english

test('the recorded verdict, not the boolean alone, determines the outcome', () => {
  assert.equal(stabilityReceiptView(null, zh), null)
  const unknown = stabilityReceiptView({ verdict: 'UNKNOWN_SCOPE', passed: false,
    frozenReport: [{ intact: true }] }, zh)
  assert.equal(unknown.verdict, 'UNKNOWN_SCOPE')
  assert.equal(unknown.label, '变更范围待核实')
  assert.equal(unknown.frozenText, null)
  assert.equal(stabilityReceiptView({ verdict: 'BLOCKED_SCOPE_VIOLATION', passed: true }, zh).label,
    '发现已知越界或校验问题')
  assert.equal(stabilityReceiptView({ passed: true }, zh).label, '稳定性结果未记录')
  assert.equal(stabilityReceiptView({ verdict: 'NEW_FUTURE_VERDICT', passed: true }, zh).label, '稳定性结果未记录')
  assert.equal(stabilityReceiptView({ verdict: 'PASS', passed: false }, en).label, 'Change scope verified')
})

test('a passing receipt counts actual checked frozen artifacts, not graph or legacy counts', () => {
  const receipt = { verdict: 'PASS', frozenScope: { count: 99 },
    frozenReport: [{ intact: true }, { intact: true }, { intact: false }, { id: 'unrecorded' }] }
  assert.equal(stabilityReceiptView(receipt, zh).frozenText, '范围外核验完好 2/3 项')
  assert.equal(stabilityReceiptView(receipt, en).frozenText, 'Frozen artifacts intact 2/3')
  assert.equal(stabilityReceiptView({ verdict: 'PASS', frozenReport: [] }, zh).frozenText, '范围外核验 0 项')
  assert.equal(stabilityReceiptView({ verdict: 'PASS' }, zh).frozenText, null)
  assert.equal(stabilityReceiptView({ verdict: 'PASS', frozenReport: [{}] }, zh).frozenText, null)
  assert.equal(stabilityReceiptView({ ...receipt, verdict: 'BLOCKED_SCOPE_VIOLATION' }, zh).frozenText, null)
})

test('only exact style survival counts as preserved, including in an unresolved audit', () => {
  const receipt = { verdict: 'UNKNOWN_SCOPE', overrideAudit: [
    { status: 'SURVIVED_EXACT' }, { status: 'REMOVED_IN_SCOPE' },
    { status: 'ANCHOR_UNVERIFIED' }, { status: 'TARGET_UNVERIFIED' },
    { status: 'ORPHANED_UNRESOLVED' }, { status: 'ORPHANED_BLOCKED' },
  ], overridesSurvived: 42 }
  assert.equal(stabilityReceiptView(receipt, zh).styleText, '样式记忆精确保留 1/6 条')
  assert.equal(stabilityReceiptView(receipt, en).styleText, 'Style overrides exactly preserved 1/6')
  assert.equal(stabilityReceiptView({ verdict: 'PASS', overrideAudit: [] }, zh).styleText, null)
  assert.equal(stabilityReceiptView({ verdict: 'PASS', overridesSurvived: 42 }, zh).styleText, null)
})

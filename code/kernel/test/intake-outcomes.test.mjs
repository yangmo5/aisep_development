import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checked, receive } from '../gen/contract-helpers.mjs';
import { readIntake, reviewProduct, validateOutcomeReview } from '../gen/product-intake.mjs';
import { productDraftPrompt, productReviewPrompt } from '../gen/product-review.mjs';
import { buildContractPrompt } from '../gen/prompts.mjs';

test('intake outcome audit keeps only complete source quotes and does not invent legacy evidence', () => {
  const text = '如果任务已完成，只有负责人可以结算；否则不得结算。';
  const item = { quote: text, kind: 'permission', effect: '负责人可结算', when: '任务已完成', condition: '否则不得结算' };
  assert.deepEqual(validateOutcomeReview(text, [item]), [{ ...item, basis: 'model-interpretation' }]);
  assert.equal(validateOutcomeReview(text, [{ ...item, basis: 'user-confirmed' }])[0].basis, 'model-interpretation');
  assert.equal(validateOutcomeReview(text, undefined), undefined);
  assert.deepEqual(readIntake({ brief: '记录结果。', decisions: [] }, '记录结果。'),
    { brief: '记录结果。', decisions: [], evidence: [] });
  for (const bad of [
    { ...item, quote: '只有负责人可以结算' },
    { ...item, quote: '任务完成后所有人可以结算。' },
    { ...item, kind: 'confirmed-by-user' },
    { ...item, effect: '' },
  ]) assert.throws(() => validateOutcomeReview(text, [bad]), { code: 'OUTCOME_REVIEW_INVALID' });
});

test('English evidence cannot clip the condition or silently claim a suggested outcome', () => {
  const text = 'Only the owner may close the case, unless it is under review. The total is updated when a case is closed.';
  const audit = [
    { quote: 'Only the owner may close the case, unless it is under review.', kind: 'permission', effect: 'Owner can close', condition: 'unless under review' },
    { quote: 'The total is updated when a case is closed.', kind: 'cumulative', effect: 'Update total', when: 'case closed', scope: 'case owner' },
  ];
  assert.deepEqual(validateOutcomeReview(text, audit), audit.map(item => ({ ...item, basis: 'model-interpretation' })));
  assert.throws(() => validateOutcomeReview(text, [{ ...audit[0], quote: 'Only the owner may close the case' }]),
    { code: 'OUTCOME_REVIEW_INVALID' });
});

test('blank optional outcome fields are omitted rather than forcing an extra call', () => {
  const text = 'When an entry is submitted, update the total.';
  assert.deepEqual(validateOutcomeReview(text, [{ quote: text, kind: 'cumulative', effect: 'Update the total',
    when: '  ', condition: null, scope: ' per owner ' }]), [{
    quote: text, basis: 'model-interpretation', kind: 'cumulative', effect: 'Update the total', scope: 'per owner',
  }]);
  assert.throws(() => validateOutcomeReview(text, [{ quote: text, kind: 'event', effect: 'Update', when: false }]),
    { code: 'OUTCOME_REVIEW_INVALID' });
});

test('existing review retries invalid outcome citations and forwards only verbatim evidence', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aisep-intake-outcome-'));
  try {
    const text = '提交时累计工时，每条记录保留创建人。';
    const calls = [];
    const ask = async (stage, prompt, data, retry = 0) => {
      calls.push({ stage, prompt, data, retry });
      if (stage === 'productDraft') return '记录工时。\n@ 工时';
      const quote = retry ? '提交时累计工时' : '凭建议累计工时';
      return JSON.stringify({ brief: '提交后按记录累计工时。', decisions: [], choices: [],
        outcomes: [{ quote, kind: 'cumulative', effect: '累计工时', when: '提交时' }] });
    };
    const result = await reviewProduct({ ask, dir, text, checked, receive });
    assert.deepEqual(calls.map(call => call.stage), ['productDraft', 'productReview', 'productReview']);
    assert.equal(calls[2].data.failure.path, 'outcomes[0].quote');
    assert.deepEqual(result.evidence, ['提交时累计工时']);
    assert.deepEqual(result.understanding.facts, [text]);
    assert.deepEqual(result.understanding.outcomes, [
      { quote: '提交时累计工时', basis: 'model-interpretation', kind: 'cumulative', effect: '累计工时', when: '提交时' },
    ]);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'intake.json'), 'utf8')).understanding.outcomes,
      result.understanding.outcomes);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('draft, independent review and compiler address the outcome without requiring a fixed business schema', () => {
  for (const prompt of [productDraftPrompt, productReviewPrompt]) {
    assert.match(prompt, /原话/u);
    assert.match(prompt, /触发/u);
    assert.match(prompt, /累计/u);
    assert.match(prompt, /区分实际执行、登记/u);
  }
  assert.match(productReviewPrompt, /outcomes/u);
  assert.match(productReviewPrompt, /另一对象/u);
  assert.match(productReviewPrompt, /暂定/u);
  const compiler = buildContractPrompt({ includeClarification: false });
  assert.match(compiler, /两笔/u);
  assert.match(compiler, /另一对象/u);
  assert.match(compiler, /单据字段/u);
  assert.match(compiler, /实际回答/u);
  assert.match(compiler, /不能以登记或状态变化冒充实际执行/u);
  assert.doesNotMatch(compiler, /必须创建物料表|必须创建库存表/u);
});

test('simulated plain utility and unresolved payment eligibility keep their different review outcomes', async () => {
  const samples = [
    { text: '做个个人温度换算工具，输入摄氏度，显示对应华氏度。',
      draft: '输入摄氏度，计算并显示华氏度。',
      output: { brief: '输入摄氏度，显示华氏度。', decisions: [], outcomes: [] } },
    { text: '员工提交报销，付款后通知员工。', draft: '? 谁执行付款？',
      output: { brief: '员工提交报销，付款后收到通知。',
        decisions: [{ text: '谁负责付款？', options: ['由指定负责人付款', '由报销人付款'], reason: '指定负责人便于核对付款。' }],
        choices: [{ n: 1, question: 1 }],
        outcomes: [{ quote: '付款后通知员工。', kind: 'event', effect: '付款后通知员工', when: '付款后' }] } },
  ];
  for (const sample of samples) {
    const dir = mkdtempSync(join(tmpdir(), 'aisep-intake-sample-'));
    try {
      const calls = [];
      const result = await reviewProduct({ dir, text: sample.text, checked, receive,
        ask: async (stage, _prompt, data) => {
          calls.push({ stage, data });
          return stage === 'productDraft' ? sample.draft : JSON.stringify(sample.output);
        },
      });
      assert.deepEqual(calls.map(call => call.stage), ['productDraft', 'productReview']);
      assert.equal(result.decisions.length, sample.output.decisions.length);
      if (result.decisions.length) {
        assert.equal(Object.hasOwn(result.decisions[0], 'answer'), false);
        assert.deepEqual(result.understanding.facts, [sample.text]);
        assert.equal(result.understanding.outcomes[0].basis, 'model-interpretation');
      } else {
        assert.deepEqual(result.evidence, []);
        assert.doesNotMatch(result.brief, /历史|累计|付款|负责人/u);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

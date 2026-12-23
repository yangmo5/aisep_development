import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { generateCandidate } from '../../kernel/gen/pipeline.mjs';
import { tempFile } from '../../kernel/test/database.mjs';
import { adviseQuestions, productReviewContext } from '../server/knowledge/decision-guidance.mjs';
import { selectPractices } from '../server/knowledge/practices.mjs';
import { retrieveForProductReview } from '../server/knowledge/product-review-retrieval.mjs';

const practice = (context, id) => context.practices.find(p => p.id === id);

test('a decision practice prompts a conditional check and permits zero questions', () => {
  const context = productReviewContext('我想做一个乒乓球记分器，左右各点一下就加一分，可以清零。');
  assert.equal(context.decisionGuidance.length, 1);
  const [{ instruction, ...reference }] = context.decisionGuidance;
  assert.deepEqual(reference, {
    basis: 'game-winning-score',
    practice: 'game-scoring-rules',
  });
  assert.match(instruction, /只有[^。]*适用[^。]*尚未决定[^。]*同一[^。]*操作[^。]*不同[^。]*结果[^。]*才提问/u);
  assert.match(instruction, /合并[^。]*重复问题/u);
  assert.match(instruction, /允许[^。]*零题/u);
  assert.doesNotMatch(instruction, /必须提出一题/u);
  assert.equal(context.practices[0].decisionBasis, 'game-winning-score');
});
const traceEntry = (context, id) => context.trace.find(entry => entry.id === id);
const diagnostics = (text, concepts) => retrieveForProductReview(text, concepts).diagnostics;

test('an explicit read boundary reaches review as discovery knowledge', () => {
  const text = '每个记录人只能查看自己的测量记录，督导只看汇总。';
  assert.ok(selectPractices(text).some(p => p.id === 'scoped-visibility'));
  const context = productReviewContext(text);
  const reference = practice(context, 'scoped-visibility');
  assert.ok(reference, 'the selector hit must reach product review');
  assert.equal(reference.reviewOnly, true);
  assert.equal(reference.decisionBasis, undefined);
  const hit = traceEntry(context, 'scoped-visibility');
  assert.equal(hit.status, 'provided');
  assert.equal(hit.purpose, 'check');
  assert.equal(hit.version, reference.version);
  assert.match(hit.title, /\p{Script=Han}/u);
  assert.equal(traceEntry(context, 'visibility').status, 'provided');
  assert.equal(traceEntry(context, 'resource-conflict'), undefined);
  assert.deepEqual(Object.keys(context).sort(), ['checks', 'practices', 'trace']);
  assert.equal(context.diagnostics, undefined);
  assert.equal(context.trace.filter(entry => entry.status === 'provided').length,
    context.practices.length + context.checks.length);
  for (const { id, version, title, purpose, status, reason, ...unexpected } of context.trace) {
    assert.ok(id && title.trim() && reason.trim());
    assert.ok(['check', 'recommend'].includes(purpose));
    assert.ok(['provided', 'excluded'].includes(status));
    assert.deepEqual(unexpected, {});
  }
  const detail = diagnostics(text);
  assert.equal(detail.practices.find(p => p.id === 'scoped-visibility').hash, reference.hash);
  assert.deepEqual(detail.checks.find(c => c.id === 'visibility').matchedBy, ['text']);
  assert.doesNotMatch(JSON.stringify(context.trace), /每个记录人只能查看自己的测量记录/);
});

test('free Chinese and English concepts retrieve published scope as candidates', () => {
  const text = '这批条目涉及货币和出勤。';
  const initial = productReviewContext(text);
  assert.deepEqual(initial.practices, []);
  assert.ok(initial.checks.length > 0 && initial.checks.length < 7);

  const concepts = ['  Currency settlement ', 'currency settlement', '事件名单快照', '概念无关例子', null];
  const context = productReviewContext(text, { concepts });
  assert.deepEqual(context.practices.map(p => p.id).sort(), ['money-boundaries', 'snapshot-membership']);
  const detail = diagnostics(text, concepts);
  for (const [id, concept] of [['money-boundaries', 'Currency settlement'], ['snapshot-membership', '事件名单快照']]) {
    assert.equal(practice(context, id).reviewOnly, true);
    assert.equal(practice(context, id).decisionBasis, undefined);
    assert.equal(traceEntry(context, id).purpose, 'check');
    assert.equal(traceEntry(context, id).status, 'provided');
    const hit = detail.practices.find(p => p.id === id);
    assert.equal(hit.status, 'candidate');
    assert.deepEqual(hit.matchedBy, ['concepts']);
    assert.deepEqual(hit.matchedConcepts, [concept]);
  }
  assert.equal(traceEntry(context, 'quantities').status, 'provided');
  assert.deepEqual(detail.checks.find(c => c.id === 'quantities').practiceIds, ['money-boundaries']);
  assert.equal(traceEntry(context, 'visibility'), undefined);
  assert.doesNotMatch(JSON.stringify(context), /Currency settlement|事件名单快照|matchedConcepts/i);
});

test('concepts do not revive excluded operations or turn a removable filter into access policy', () => {
  const text = '保存估算结果，不做库存预占，也不做预约排期。默认只看自己的条目，过滤可以取消。';
  const concepts = ['stock reservations', 'time slots', 'scoped visibility'];
  const context = productReviewContext(text, { concepts });
  const detail = diagnostics(text, concepts);
  for (const id of ['reserve-release', 'interval-policy', 'scoped-visibility']) {
    assert.equal(practice(context, id), undefined, id);
    const hit = traceEntry(context, id);
    assert.equal(hit.status, 'excluded', id);
    assert.equal(hit.purpose, 'check', id);
    assert.match(hit.reason, /原话|筛选/);
    const match = detail.practices.find(p => p.id === id);
    assert.equal(match.reason, 'excluded-by-text', id);
    assert.ok(match.matchedBy.includes('concepts'), id);
  }
  assert.ok(!context.checks.some(check => check.includes('稀缺资源')));
});

test('an initial filter stays separate from a read boundary even when a concept suggests permissions', () => {
  const concepts = ['scoped visibility', 'access control'];
  for (const text of ['默认筛选我登记的记录，任何人都可以清除该筛选。',
    '默认只能看到自己的记录，但可清除筛选。', 'Start with a removable filter for my own notes.']) {
    const filtered = productReviewContext(text, { concepts });
    assert.equal(practice(filtered, 'scoped-visibility'), undefined, text);
    assert.equal(traceEntry(filtered, 'scoped-visibility').status, 'excluded', text);
    assert.equal(traceEntry(filtered, 'visibility').status, 'excluded', text);
  }

  const limited = productReviewContext('默认筛选我登记的记录。审核员只能看到汇总。', { concepts });
  assert.equal(practice(limited, 'scoped-visibility').reviewOnly, true);
  assert.equal(traceEntry(limited, 'visibility').status, 'provided');
});

test('a generic topic stays excluded from checks even when the concepts repeat it', () => {
  const context = productReviewContext('保存名单，不做名额分配，不设人数上限。', {
    concepts: ['available slots', 'quantity limits'],
  });
  assert.equal(traceEntry(context, 'resource-conflict').status, 'excluded');
  assert.equal(traceEntry(context, 'quantities').status, 'excluded');
  assert.equal(traceEntry(context, 'first-data').status, 'provided');
  assert.equal(traceEntry(context, 'open-decisions').status, 'provided');
  assert.equal(traceEntry(context, 'correction'), undefined);
});

test('a broad measurement concept adds a units check without assuming an editable drawing', () => {
  const text = '登记每次的读数，按月算差值。';
  const concepts = ['测量单位'];
  const context = productReviewContext(text, { concepts });
  assert.equal(practice(context, 'coordinate-units'), undefined);
  assert.equal(traceEntry(context, 'quantities').status, 'provided');
  const check = diagnostics(text, concepts).checks.find(c => c.id === 'quantities');
  assert.deepEqual(check.matchedBy, ['concepts']);
  assert.deepEqual(check.practiceIds, []);
});

test('ordinary record entry reports the implementation match without making it a product decision', () => {
  const text = '记录每天的感想。';
  const context = productReviewContext(text);
  assert.ok(selectPractices(text).some(p => p.id === 'form-errors'));
  assert.equal(practice(context, 'form-errors'), undefined);
  const hit = traceEntry(context, 'form-errors');
  assert.equal(hit.status, 'excluded');
  assert.equal(hit.purpose, 'check');
  assert.match(hit.reason, /实现/u);
  const match = diagnostics(text).practices.find(p => p.id === 'form-errors');
  assert.equal(match.reason, 'implementation-detail');
  assert.deepEqual(match.matchedBy, ['text']);
});

test('lexical concept matches cannot provide implementation-only references or checks', () => {
  const text = 'Help me organize this material.';
  const concepts = ['editable controls', 'retry transaction'];
  const context = productReviewContext(text, { concepts });
  assert.deepEqual(context.practices, []);
  const detail = diagnostics(text, concepts);
  for (const [id, phrase] of [['form-errors', concepts[0]], ['stock-retry', concepts[1]]]) {
    const hit = traceEntry(context, id);
    assert.equal(hit.status, 'excluded');
    assert.equal(hit.purpose, 'check');
    assert.match(hit.title, /^[A-Z]/u);
    assert.match(hit.reason, /implementation/iu);
    const match = detail.practices.find(p => p.id === id);
    assert.deepEqual(match.matchedBy, ['concepts']);
    assert.deepEqual(match.matchedConcepts, [phrase]);
    assert.equal(match.reason, 'implementation-detail');
  }
  assert.equal(traceEntry(context, 'completion'), undefined);
  assert.deepEqual(context.checks, productReviewContext(text).checks);
});

test('review limits the practice list and records actual matches left out of the payload', () => {
  const text = '记录员只能看到自己的材料。按日期安排轮换，处理退款、货币、录音、流水和出勤。';
  const concepts = ['overlapping shifts', 'allocate a finite total', 'currency settlement', 'audio annotations', 'reconcile tables', 'roster snapshots'];
  const context = productReviewContext(text, { concepts });
  assert.equal(context.practices.length, 4);
  assert.ok(practice(context, 'scoped-visibility'), 'direct evidence outlasts speculative concepts');
  const omitted = diagnostics(text, concepts).practices.filter(p => p.reason === 'review-budget');
  assert.ok(omitted.length >= 2);
  assert.ok(omitted.every(p => p.status === 'not-selected' && p.matchedConcepts.length && !traceEntry(context, p.id)));
  assert.deepEqual(context, productReviewContext(text, { concepts }));
});

test('an unrelated request exposes only the two base checks', () => {
  const context = productReviewContext('帮我写点东西。', { concepts: ['a completely unrelated label'] });
  assert.deepEqual(context.practices, []);
  assert.deepEqual(context.trace.map(({ id, purpose, status }) => ({ id, purpose, status })), [
    { id: 'first-data', purpose: 'check', status: 'provided' },
    { id: 'open-decisions', purpose: 'check', status: 'provided' },
  ]);
});

test('the review pipeline sends retrieved context and records the display trace separately', async t => {
  const text = 'Each contributor can only read their own observations.';
  const draft = 'A private list for each contributor.\n@ scoped visibility | editable controls';
  const brief = 'Each contributor sees their private list.';
  const decisions = [{
    text: 'Who makes the first entry?',
    options: ['The contributor', 'A designated recorder'],
    reason: 'Contributors can start independently.',
  }];
  const calls = [];
  const dir = dirname(tempFile(t));
  const candidate = await generateCandidate({ text, dir, designReview: true, reviewContext: productReviewContext,
    ask(stage, prompt, data) {
      calls.push({ stage, data });
      if (stage === 'productDraft') return draft;
      if (stage === 'productReview') return JSON.stringify({ brief, decisions });
      assert.fail('Unexpected model stage ' + stage);
    },
  });

  const context = productReviewContext(text, { concepts: ['scoped visibility', 'editable controls'] });
  assert.equal(traceEntry(context, 'scoped-visibility').purpose, 'check');
  assert.equal(traceEntry(context, 'form-errors').status, 'excluded');
  assert.deepEqual(calls, [
    { stage: 'productDraft', data: { text } },
    { stage: 'productReview', data: { text, draft, practices: context.practices, checks: context.checks } },
  ]);
  assert.deepEqual(candidate.knowledge, context.trace);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'intake.json'), 'utf8')).knowledge, context.trace);
});

test('a concept cannot supply another domain’s standard or override an explicit variant', () => {
  for (const text of ['羽毛球记分板，每边都能加分。', '乒乓球记分牌，先得七分直接赢。']) {
    const context = productReviewContext(text, { concepts: ['table tennis scoreboard'] });
    assert.equal(practice(context, 'game-scoring-rules'), undefined);
    assert.equal(traceEntry(context, 'game-scoring-rules').status, 'excluded');
    assert.equal(traceEntry(context, 'game-scoring-rules').purpose, 'check');
    assert.doesNotMatch(JSON.stringify([context.practices, context.checks]), /ITTF|先到.{0,4}11|first to 11/i);
  }
});

test('only the original scoped practice can back the actual first option', async () => {
  const text = '两人可能同时编辑同一份维修记录。';
  const id = 'concurrent-edits';
  const contextual = productReviewContext(text, { concepts: ['concurrent edits'] });
  assert.equal(practice(contextual, id)?.decisionBasis, 'keep-draft');
  assert.equal(traceEntry(contextual, id).status, 'provided');
  assert.equal(traceEntry(contextual, id).purpose, 'recommend');
  assert.deepEqual(diagnostics(text, ['concurrent edits']).practices.find(p => p.id === id).matchedBy, ['text', 'concepts']);

  const supported = '保留我的草稿，显示最新版本';
  const other = '以后提交的内容为准';
  const card = (id, first, second) => ({ id, text:'编辑冲突时怎么办？', options: [{ id: 'o1', text: first }, { id: 'o2', text: second }],
    recommendation: { kind: 'ai', optionId: 'o1', reason: '冲突后可继续处理。' } });
  const questions = [card('supported', supported, other), card('second-only', other, supported)];
  const noCall = () => assert.fail('the reviewed first option is checked locally');
  const brief = '两人同时编辑时保留草稿并显示最新版本。';
  const result = await adviseQuestions(questions, [], text, noCall, brief);
  assert.equal(result[0].recommendation.practice.id, 'knowledge.practice.concurrent-edits');
  assert.deepEqual(result[0].options, questions[0].options);
  assert.equal(result[0].answer, undefined);
  assert.deepEqual(result[1], questions[1]);

  const unrelated = '让每人独立添加一条记录。';
  const rejected = productReviewContext(unrelated, { concepts: ['concurrent edits'] });
  assert.equal(practice(rejected, id), undefined);
  assert.equal(traceEntry(rejected, 'resource-conflict')?.status === 'provided', false);
  assert.deepEqual(await adviseQuestions(questions, [], unrelated, noCall, brief), questions);
});

test('negative history concepts cannot add change-history to a correction without rule change', () => {
  for (const text of ['撤销末次增量，扣回数量并清零。', '只记录分钟和自己打勾，不做历史。']) {
    const context = productReviewContext(text, { concepts: ['无历史'] });
    assert.equal(practice(context, 'change-history'), undefined, text);
    assert.equal(traceEntry(context, 'change-history'), undefined, text);
  }
});

test('a positive and negative permission pair still supplies the privacy review', () => {
  const text = '作者可以查看自己作品的评价，但不能查看其他作者的评价。';
  const context = productReviewContext(text, { concepts: ['anonymous feedback'] });
  assert.ok(practice(context, 'scoped-visibility'));
  assert.equal(traceEntry(context, 'scoped-visibility').status, 'provided');
  assert.equal(traceEntry(context, 'visibility').status, 'provided');
});

test('independent drafts with an explicit no-edit boundary do not add concurrent edits', () => {
  const text = 'Two people in the same project write different drafts. Nobody edits another person\'s work.';
  const context = productReviewContext(text, { concepts: ['并发编辑', '草稿冲突'] });
  assert.equal(practice(context, 'concurrent-edits'), undefined);
  assert.equal(traceEntry(context, 'concurrent-edits')?.status, 'excluded');
  assert.notEqual(traceEntry(context, 'resource-conflict')?.status, 'provided');
});

test('cumulative order actuals keep the quantity check without an allocation practice', () => {
  const text = '服装订单按款色码累计每次实绩。';
  const context = productReviewContext(text, { concepts: ['份额分摊', '累计'] });
  assert.equal(practice(context, 'allocation-total'), undefined);
  assert.equal(traceEntry(context, 'allocation-total'), undefined);
  assert.equal(traceEntry(context, 'quantities').status, 'provided');
});

test('cross-language concepts preserve directly applicable retrieval', () => {
  const cases = [
    ['需要安排轮换的人手，日期不能弄错。', ['overlapping shifts'], 'interval-policy'],
    ['请把这一笔退款分给几个人。', ['eligible participants', 'shared bill'], 'allocation-total'],
    ['想按出勤情况核对每个人的资格。', ['roster snapshots'], 'snapshot-membership'],
  ];
  for (const [text, concepts, id] of cases) {
    const context = productReviewContext(text, { concepts });
    assert.ok(practice(context, id), `${id} for ${text}`);
  }
});

test('unrelated concepts cannot supply their own target or checks, even in a long list', () => {
  const concepts = ['时段安排', 'allocate a finite total', 'currency settlement', '同时编辑', '批注',
    'reconcile tables', '预占库存', '事件名单快照', '匿名', '可撤销', '合计进度'];
  for (const text of ['', '帮我处理这批条目。', '记录员只能看到自己的材料。', '每人独立写下今日感想。']) {
    const base = productReviewContext(text);
    const actual = productReviewContext(text, { concepts });
    assert.deepEqual(actual.practices, base.practices, text);
    assert.deepEqual(actual.checks, base.checks, text);
  }
});

test('a role named in a read restriction does not imply an approval step', () => {
  for (const text of ['Contributors can see their results, never the reviewers’ names.',
    'A member may read the notes but another member must not read them.',
    '同组成员可以看到结论，外组成员不得查看。']) {
    const c = productReviewContext(text, { concepts: ['reviewer anonymity', 'author-visible results'] });
    assert.deepEqual(c.practices.map(p => p.id), ['scoped-visibility'], text);
    assert.equal(traceEntry(c, 'visibility')?.status, 'provided');
    assert.notEqual(traceEntry(c, 'completion')?.status, 'provided');
  }
});

test('exclusions and work outside the application cannot re-enter as practices or derived checks', () => {
  for (const [text, concepts] of [
    ['Each order is an estimate. Stock reservations are out of scope.', ['预占库存', '取消释放']],
    ['Keep each ledger and statement separate. Leave reconciliation to a third party.', ['双表对账', '差异导出']],
    ['整段播放录音，不提供时间码或批注。', ['audio annotations', 'source segments']],
    ['Store audio but never attach annotations.', ['录音片段', '分段批注']],
    ['列出参与者，禁止分摊退款。', ['weighted shares', 'refund allocation']],
    ['Save the current roster. Never freeze the roster.', ['名单快照']],
    ['只写计划。', ['无历史', 'no quantity limits', '不要撤销', 'no approval']],
  ]) {
    const c = productReviewContext(text, { concepts });
    assert.deepEqual(c.practices.map(p => p.id), [], text);
    assert.equal(c.checks.length, 2, text);
  }
});

test('numbers justify a boundary check on their own, without lending a business rule', () => {
  for (const text of ['填了多少就累加。', '超过五百才提醒。', 'How many are left?', 'Keep a running total.']) {
    const c = productReviewContext(text);
    assert.equal(traceEntry(c, 'quantities')?.status, 'provided', text);
    assert.deepEqual(c.practices, []);
  }
});

test('only established direct matches keep the five applicable recommendation bases', () => {
  for (const [text, id, basis] of [
    ['乒乓球记分牌。', 'game-scoring-rules', 'game-winning-score'],
    ['审批门槛变更，旧单要如何处理？', 'change-history', 'preserve-existing'],
    ['订单先预占库存，取消时只释放余量。', 'reserve-release', 'release-hold'],
    ['多人同时编辑同一份笔记。', 'concurrent-edits', 'keep-draft'],
    ['每次出勤都要冻结名单。', 'snapshot-membership', 'historical-roster'],
  ]) {
    const c = productReviewContext(text, { concepts: ['无历史', 'no revisions', 'no approvals'] });
    assert.equal(practice(c, id)?.decisionBasis, basis, text);
    assert.equal(traceEntry(c, id)?.purpose, 'recommend');
  }
});

test('a draft must not turn a display-only attribute or role into a different operation', () => {
  for (const [text, concepts] of [
    ['只要按日期排序。', ['overlapping shifts']],
    ['Each order just needs a note.', ['物料释放', '领用履约']],
    ['请比较两位参与者写的说明。', ['refund allocation']],
    ['每人写一份，不会共同修改。', ['concurrent edits']],
    ['只读名单，无需变动。', ['roster snapshots']],
    ['每份材料注明编号。', ['record identity']],
  ]) {
    const c = productReviewContext(text, { concepts });
    assert.deepEqual(c.practices, [], text);
    assert.equal(c.checks.length, 2, text);
  }
});

test('different actors retain a read boundary alongside a removable filter', () => {
  for (const text of [
    '默认筛选自己上传的资料，允许清除筛选。组长可以查看明细，访客无权查看。',
    'Start with a removable filter. Leads may view the details. Guests must not view them.',
    'Owners can read the form, but visitors cannot.',
  ]) {
    const c = productReviewContext(text, { concepts: ['可见范围'] });
    assert.ok(practice(c, 'scoped-visibility')?.reviewOnly, text);
    assert.equal(traceEntry(c, 'visibility')?.status, 'provided', text);
  }
});

test('connected concepts can recover a check-only practice and a repeat adds no evidence', () => {
  const text = '有订单后，取消时手里的资源不能一直占着。';
  const c = productReviewContext(text, { concepts: ['订单占用', '取消后释放'] });
  assert.ok(practice(c, 'reserve-release')?.reviewOnly);
  assert.equal(traceEntry(c, 'reserve-release').purpose, 'check');
  assert.equal(traceEntry(c, 'resource-conflict').status, 'provided');
  assert.deepEqual(productReviewContext(text, { concepts: ['订单占用', '订单占用'] }).practices, []);
});

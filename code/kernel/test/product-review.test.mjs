import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as guidance from '../../agent-v1/server/knowledge/decision-guidance.mjs';
import { currentPractices } from '../../agent-v1/server/knowledge/practices.mjs';
import { draftNotes, productDraftPrompt, productReviewPrompt, traceReview } from '../gen/product-review.mjs';

test('product drafting does not turn silence into a negative business rule', () => {
  assert.match(productDraftPrompt, /原话没定[^。]*保持未定[^。]*包含、排除或不限/u);
  assert.doesNotMatch(productDraftPrompt, /不判胜负|自由累计|无上限/u);
  assert.match(productDraftPrompt, /首版必须决定[^。]*不同合理后果[^。]*才记录/u);
  assert.match(productDraftPrompt, /个人工具[^。]*最短流程/u);
});

test('product drafting asks for Markdown from the original text without review fields', () => {
  assert.match(productDraftPrompt, /\btext\b/u);
  assert.match(productDraftPrompt, /Markdown/u);
  assert.doesNotMatch(productDraftPrompt, /\b(?:JSON|draft|practices|checks|decisions|brief|options|reason)\b/u);
  assert.match(productDraftPrompt, /必要动作和有资格办理的人分别判断/u);
  assert.doesNotMatch(productDraftPrompt, /给两个人试用|试用人/u);
});

test('draft notes carry independent divergences and retrieval concepts while allowing no questions', () => {
  assert.match(productDraftPrompt, /“\? ”[^。]*同一操作[^。]*两种后果[^。]*允许没有分歧/u);
  assert.match(productDraftPrompt, /“@ ”[^。]*业务概念供检索/u);
  const result = draftNotes('提出一个普通操作。\n? 立即记录或在确认后记录。\n? 当事人与同组成员的读取范围。\n@ 提交 | 确认｜可见范围');
  assert.deepEqual(result, {
    concepts: ['提交', '确认', '可见范围'],
    open: ['立即记录或在确认后记录。', '当事人与同组成员的读取范围。'],
  });
  assert.deepEqual(draftNotes('The person saves an entry.\n@ Personal use | Entry'), {
    concepts: ['Personal use', 'Entry'], open: [],
  });
});

test('references can surface a choice without forcing it into the question card', () => {
  assert.match(productReviewPrompt, /practices、checks 和 decisionGuidance[^。]*适用性、例外和遗漏/u);
  assert.match(productReviewPrompt, /各来源共用一个提问门槛/u);
  assert.match(productReviewPrompt, /原话和充分推导均未解决[^。]*合理答案[^。]*实质改变[^。]*才问/u);
  assert.doesNotMatch(productReviewPrompt, /practice[^。]*必须提问|可见性、标记等次要问题/u);
});

test('review considers references and identifies open decisions before writing the brief', () => {
  for (const field of ['text', 'draft', 'practices', 'checks', 'JSON', 'brief', 'decisions',
    'options', 'reason', 'removed']) {
    assert.match(productReviewPrompt, new RegExp(`\\b${field}\\b`, 'u'));
  }
  assert.ok(productReviewPrompt.indexOf('decisions') < productReviewPrompt.indexOf('brief'));
  assert.match(productReviewPrompt, /同一参与者、同一对象、同一笔[^。]*操作[^。]*每个选项[^。]*后果/u);
  assert.match(productReviewPrompt, /只有措辞或入口不同就合并/u);
  assert.match(productReviewPrompt, /\[\]/u);
  assert.doesNotMatch(productReviewPrompt, /\bid@version\b/u);
});

test('review uses real participants for attribution and preserves business identity requirements', () => {
  assert.match(productReviewPrompt, /区分具体经手人、同类成员和整个团队/u);
  assert.match(productReviewPrompt, /谁可办理、谁可确认[^。]*每个阶段[^。]*谁能读到同一条记录/u);
  assert.match(productReviewPrompt, /自动记录当前身份不授予办理或读取权限/u);
  assert.match(productReviewPrompt, /身份与内容对谁可见[^。]*后台保留哪些信息/u);
  assert.doesNotMatch(productReviewPrompt, /给两个人试用|试用人/u);
});

test('review traces initial objects, values and rosters to their source before judging the first action', () => {
  assert.match(productReviewPrompt, /从空白[^。]*首次任务。追到必要的初始对象、数值和名录从何而来，由谁建立/u);
});

test('review keeps hard constraints across roles and independent answer combinations', () => {
  assert.match(productReviewPrompt, /每题聚焦一个决定[^。]*互相依赖[^。]*同一题/u);
  assert.match(productReviewPrompt, /所有选项及跨题搭配[^。]*遵守原话[^。]*兼任另一角色[^。]*放宽绝对限制/u);
  assert.match(productReviewPrompt, /不要为凑数加入外围功能/u);
});

test('review asks only result-changing unresolved choices and keeps confirmed scope out of questions', () => {
  assert.match(productReviewPrompt, /按影响取零到四题/u);
  assert.match(productReviewPrompt, /个人工具、可撤销的显示或筛选、已明确的规则无需额外确认/u);
  assert.match(productReviewPrompt, /保留原话已明确的约定和例外/u);
  assert.match(productReviewPrompt, /共同成立[^。]*流程[^。]*明确条件[^。]*例外/u);
  assert.match(productReviewPrompt, /不把草案假设写成已定规则/u);
  assert.match(productReviewPrompt, /无需追问时用 \[\]/u);
});

test('review tests real operations before asking about roles, quantities, or item identity', () => {
  assert.match(productReviewPrompt, /从空白用普通有效的输入走完首次任务/u);
  assert.match(productReviewPrompt, /同屏出现多方也不必各开账户/u);
  assert.match(productReviewPrompt, /操作是否生效、何时生效[^。]*可用量或可读范围怎样变化/u);
  assert.match(productReviewPrompt, /分批累计[^。]*恰好达标、跨过目标或耗尽余量[^。]*输入如何记入[^。]*后续冲减/u);
  assert.match(productReviewPrompt, /只给出目标[^。]*保留是否限制操作的决定/u);
  assert.match(productReviewPrompt, /同名对象[^。]*同一件[^。]*另一件/u);
  assert.match(productReviewPrompt, /用原话的业务术语/u);
  assert.ok(productReviewPrompt.length < 2300);
  assert.doesNotMatch(productReviewPrompt, /旧书|库存|相框|记分|订单/u);
});

const traceText = '用户原话';
const traceEvidence = (text, fragments) => fragments.filter(fragment => typeof fragment === 'string' && text.includes(fragment));
const traceThrows = callback => {
  let error;
  try { callback(); } catch (caught) { error = caught; }
  assert.ok(error);
  return error;
};

test('traceReview binds open topics by unique n and normalizes an exact question text to its decision number', () => {
  const result = traceReview({
    text: traceText,
    notes: { concepts: [], open: ['第一道分歧', '第二道分歧'] },
    value: { choices: [
      { n: 2, question: '  第二道题  ' },
      { n: 1, question: '第一道题' },
    ] },
    decisions: [{ text: '第一道题' }, { text: '第二道题' }],
    evidence: traceEvidence,
  });
  assert.deepEqual(result.choices, [
    { text: '第一道分歧', disposition: 'asked', question: 1 },
    { text: '第二道分歧', disposition: 'asked', question: 2 },
  ]);
});

test('traceReview keeps integer questions compatible and never uses n to guess a missing question', () => {
  const result = traceReview({
    text: traceText,
    notes: { concepts: [], open: ['第一道分歧'] },
    value: { choices: [{ n: 1, question: 1 }] },
    decisions: [{ text: '第一道题' }],
    evidence: traceEvidence,
  });
  assert.equal(result.choices[0].question, 1);

  const error = traceThrows(() => traceReview({
    text: traceText,
    notes: { concepts: [], open: ['第一道分歧'] },
    value: { choices: [{ n: 2, question: '第一道题' }] },
    decisions: [{ text: '第一道题' }],
    evidence: traceEvidence,
  }));
  assert.equal(error.diagnostic.path, 'choices');
});

test('traceReview accepts only one exact trimmed decision text and rejects fuzzy, numeric-string, or ambiguous references', () => {
  const base = { text: traceText, notes: { concepts: [], open: ['第一道分歧'] }, evidence: traceEvidence };
  for (const question of ['第一道题？', '1', '第一道']) {
    const error = traceThrows(() => traceReview({ ...base, value: { choices: [{ n: 1, question }] },
      decisions: [{ text: '第一道题' }] }));
    assert.equal(error.diagnostic.path, 'choices');
  }
  const error = traceThrows(() => traceReview({ ...base, value: { choices: [{ n: 1, question: '同名题' }] },
    decisions: [{ text: '同名题' }, { text: ' 同名题 ' }] }));
  assert.equal(error.diagnostic.path, 'choices');
});

test('traceReview rejects duplicate, missing, invalid, and combined n routes without changing disposition semantics', () => {
  const common = { text: traceText, notes: { concepts: [], open: ['第一道分歧', '第二道分歧'] },
    decisions: [{ text: '第一道题' }, { text: '第二道题' }], evidence: traceEvidence };
  for (const choices of [
    [{ n: 1, question: 1 }, { n: 1, question: 2 }],
    [{ n: 1, question: 1 }],
    [{ n: 0, question: 1 }, { n: 2, question: 2 }],
    [{ n: '1', question: 1 }, { n: 2, question: 2 }],
  ]) {
    const error = traceThrows(() => traceReview({ ...common, value: { choices } }));
    assert.match(error.message, /UNRESOLVED_TOPIC/u);
    assert.equal(error.diagnostic.path, 'choices');
  }
  const combined = traceThrows(() => traceReview({
    text: traceText,
    notes: { concepts: [], open: ['第一道分歧'] },
    value: { choices: [{ n: 1, question: '第一道题和第二道题' }] },
    decisions: [{ text: '第一道题' }, { text: '第二道题' }],
    evidence: traceEvidence,
  }));
  assert.match(combined.message, /UNRESOLVED_TOPIC/u);
  assert.equal(combined.diagnostic.path, 'choices');
});

test('review requires a general formula and units in the brief for core calculations', () => {
  assert.match(productReviewPrompt, /计算结果[^。]*核心[^。]*\bbrief\b[^。]*输入[^。]*通用公式[^。]*单位/u);
  assert.match(productReviewPrompt, /不把草案假设写成已定规则/u);
});

test('review explicitly keeps every user-facing string in the request language', () => {
  const languageRule = 'Use the language of the original text for every user-facing string, including the questions, choices, reasons and brief. Do not follow the language of the reference material.';
  assert.ok(productReviewPrompt.endsWith(languageRule));
});

test('review makes the first option a display-only recommendation across neutral scenarios', () => {
  assert.match(productReviewPrompt, /首项用普通用户看得懂[^。]*业内最佳实践或合理建议/u);
  assert.match(productReviewPrompt, /有直接适用实践时[^。]*标为“推荐”[^。]*其余标为 AI 建议/u);
  assert.match(productReviewPrompt, /所有选项均待用户选择/u);
  for (const text of [
    '记录一项内容，并在保留或替换之间选择。',
    '安排一项事项，并在保留或改期之间选择。',
  ]) {
    assert.doesNotMatch(`${productReviewPrompt}\n${text}`, /库存|订单|记分|相框|留言|实验室/u);
  }
});

const openScoringRequest = '一个人用的羽毛球记分牌，左右能加一分，可以清零。';

test('product review carries the existing open scoring check when there is no applicable practice', () => {
  for (const text of [
    openScoringRequest,
    'A badminton scoreboard for one person with a point button for either side and a reset button.',
  ]) {
    const review = guidance.reviewReady(text)?.review;
    const { practices, checks } = guidance.productReviewContext(text);
    assert.ok(review, text);
    assert.deepEqual(practices, [], text);
    assert.ok(checks.includes(review), text);
  }
});

test('product review respects the existing exceptions to the open scoring check', () => {
  const review = guidance.reviewReady(openScoringRequest)?.review;
  assert.ok(review);
  for (const text of [
    '一个人用的羽毛球记分牌，抢7分，不加赛。',
    '一个人用的羽毛球记分牌，只录入历史比分。',
    '用记分牌累计次数，不判胜负。',
    'A personal lap counter',
    'Build a table tennis scoreboard. Add points to either side and reset for a new game.',
  ]) {
    const { checks } = guidance.productReviewContext(text);
    assert.ok(!checks.includes(review), text);
  }
});

test('only a supported reviewed choice gets the maintained recommendation source', async () => {
  const text = 'Build a table tennis scoreboard. Add points to either side and reset for a new game.';
  const { practices } = guidance.productReviewContext(text);
  const reference = practices.find(({ id }) => id === 'game-scoring-rules');
  const edition = currentPractices.find(({ id }) => id === 'game-scoring-rules');
  assert.deepEqual(reference, {
    id: edition.id,
    version: edition.version,
    hash: edition.hash,
    scope: edition.scope,
    guidance: edition.guidance,
    exceptions: edition.exceptions,
    sourceNote: edition.basis,
    decisionBasis: 'game-winning-score',
  });
  const verdict = { kind: 'ai', optionId: 'o0', reason: 'Players can see immediately who won.' };
  const recordOnly = { id: 'o1', text: 'Record the scores only.' };
  const questions = [
    {
      id: 'supported',
      text: 'How should a game end?',
      options: [
        { id: 'o0', text: 'First to 11 wins. At 10-all, win by two and lock scoring after the win.' },
        recordOnly,
      ],
      recommendation: verdict,
    },
    {
      id: 'incomplete',
      text: 'How should a game end?',
      options: [{ id: 'o0', text: 'The first side to 11 points always wins.' }, recordOnly],
      recommendation: verdict,
    },
  ];
  const [supported, incomplete] = await guidance.adviseQuestions(
    questions, [], text, () => assert.fail('reviewed suggestions use local provenance'), 'Show both scores.',
  );
  const { version, hash } = edition;
  assert.deepEqual(supported.recommendation, {
    ...verdict,
    kind: 'practice',
    basis: 'game-winning-score',
    practice: { id: 'knowledge.practice.game-scoring-rules', version, hash },
  });
  assert.deepEqual(supported.options, questions[0].options);
  assert.deepEqual(incomplete.recommendation, verdict);
});

test('an explicit variant, a historical record and an excluded feature do not select the standard rule', () => {
  for (const text of [
    '乒乓球记分工具，先拿到七分就赢，不考虑净胜。',
    '乒乓球只做历史比分登记，不在线记分。',
    '做个球拍清单，不做乒乓球记分。',
  ]) {
    const { practices } = guidance.productReviewContext(text);
    assert.ok(!practices.some(({ id }) => id === 'game-scoring-rules'), text);
  }
});

test('review checks remain available without a match and ignore claims made in a draft', () => {
  const text = '做一个简单的长度换算工具。';
  const context = guidance.productReviewContext(text, {
    draft: '乒乓球记分工具，采用 game-scoring-rules。',
    practices: [{ id: 'game-scoring-rules' }],
  });
  assert.deepEqual(context.practices, []);
  assert.ok(context.checks.length);
  assert.deepEqual(context, guidance.productReviewContext(text));
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {checkedDesignCard, decisionQuestions} from '../server/core/question-group.mjs';
import {adviseQuestions} from '../server/knowledge/decision-guidance.mjs';
import {decisionPractices} from '../server/knowledge/practices.mjs';

const scoreboard = 'Build a table tennis scoreboard. Add points to either side and reset for a new game.';
const ending = 'How should a game end?';
const standard = 'First to 11 wins. At 10-all, win by two and lock scoring after the win.';
const equivalent = 'Award the game at 11 points. At 10-all keep playing until one side is two points ahead, then freeze the score until reset.';
const r3Question = '比赛接近 11 分时，记分器应怎样处理一局的胜负和后续得分？';
const r3Standard = '按标准乒乓球规则：先到 11 分且领先 2 分者获胜（10 平后需净胜 2 分），一局结束后锁定比分，点“重新开一局”才归零。';
const r4Question = '一局打到什么程度算结束，出现胜者后还能不能继续加分？';
const r4Standard = '采用标准单局规则：先到 11 分获胜，10:10 后需领先 2 分才获胜；出现胜者后锁定比分，再点加分不再变化，直到重新开局。';
const r5Question = '比分达到什么条件时结束本局，以及结束后是否还能继续加分？';
const r5Standard = '按标准单局规则：先到11分的一方获胜；10:10后需领先2分才获胜；比赛结束后锁定比分，重新开局后才能继续记分。';
const r5Equivalent = '先到11分的一方赢，10分平后继续打到净胜两分；胜负确定后冻结比分，重新开始才允许继续记分。';
const orders = 'Reserve stock on an order. Orders can be partially fulfilled. Cancellation must deal with the remaining stock hold.';
const cancellation = 'What should happen to the remaining hold when an order is cancelled?';
const release = 'Release only the unfulfilled reserved stock.';
const wrongRelease = 'Release the remaining reservation after full shipment. If cancellation is final, keep the remaining reservation active permanently.';
const concurrent = '两人同时编辑同一份记录，可能发生版本冲突。';
const editing = '编辑冲突时怎么办？';
const retainDraft = '保留我的草稿，显示最新版本。';
const history = '审批门槛变更，旧单要如何处理？';
const terms = '旧单在规则变更后怎么办？';
const keepTerms = '旧单沿用原标准，新单按新标准。';
const roster = 'Track attendance with roster revisions and different members for each event.';
const members = 'When the roster changes, which roster counts for earlier events?';
const keepRoster = 'Use the roster in effect at the time of the event.';
const noAsk = () => assert.fail('local attribution used a model');

function card(text, first, second = '由用户明确填写做法') {
  return {id:'q0', text, required:true, options:[first, second].map((text, i) => ({id:`o${i}`, label:text, text})),
    recommendation:{kind:'ai', optionId:'o0', reason:'使办理结果明确。'}};
}

async function credit(request, question) {
  const original = structuredClone(question);
  const [result] = await adviseQuestions([question], [], request, noAsk, 'Completed review');
  assert.deepEqual(question, original);
  assert.deepEqual(result, {...original, recommendation:result.recommendation});
  assert.equal(result.recommendation.optionId, 'o0');
  assert.equal(result.recommendation.reason, question.recommendation.reason);
  return result.recommendation;
}

test('complete commitments in English and Chinese can use the published practice', async () => {
  for (const [request, question, first, practice] of [
    [scoreboard, ending, standard, 'game-scoring-rules'],
    [scoreboard, ending, equivalent, 'game-scoring-rules'],
    [scoreboard, ending, 'First to 11 points, win by two after 10–10', 'game-scoring-rules'],
    [scoreboard, ending, 'First to 11 wins unless tied at 10, then a two-point lead is required.', 'game-scoring-rules'],
    [scoreboard, r3Question, r3Standard, 'game-scoring-rules'],
    [scoreboard, r4Question, r4Standard, 'game-scoring-rules'],
    [scoreboard, ending, r5Standard, 'game-scoring-rules'],
    [scoreboard, ending, r5Equivalent, 'game-scoring-rules'],
    ['我想做个乒乓球比赛记分器，左右两边各点一下加1分，能重新开一局。', r3Question, r3Standard, 'game-scoring-rules'],
    ['我想做个乒乓球比赛记分器，左右两边点一下各加一分，支持重新开局。', r4Question, r4Standard, 'game-scoring-rules'],
    ['我想做个乒乓球比赛记分器，左右各点一下加一分，支持重新开局。', r5Question, r5Standard, 'game-scoring-rules'],
    ['乒乓球记分牌，可以清零。', '本局怎么结束？', '先到11分就赢，10平后须领先两分才能赢。', 'game-scoring-rules'],
    ['乒乓球记分牌，可以清零。', '本局怎么结束？', '先到11分，10平后须领先两分。', 'game-scoring-rules'],
    ['乒乓球记分牌，可以清零。', '本局怎么结束？', '按乒乓球常规，先到11分获胜，10比10后须领先2分', 'game-scoring-rules'],
    [orders, cancellation, release, 'reserve-release'],
    [orders, 'How should we handle the remaining reservation when we cancel an order?', release, 'reserve-release'],
    [orders, 'Which part of the order hold should be released?', 'Release only the unfulfilled reserved stock on order cancellation. Keep fulfilled quantities unchanged.', 'reserve-release'],
    ['订单接单时预占库存，允许分次履约。取消订单后处理剩余占用，不能修改已发数量。', '如何处理预占？', '只释放尚未履约的剩余预占，已履约数量保持原样。', 'reserve-release'],
    [concurrent, editing, retainDraft, 'concurrent-edits'],
    ['Two people may make concurrent edits to the same record.', 'What happens when edits conflict?', 'Keep the unsaved draft and show the latest saved version.', 'concurrent-edits'],
    [history, terms, keepTerms, 'change-history'],
    ['What happens to existing bookings after a price change?', 'What happens to existing bookings after a price change?', 'Keep the agreed price.', 'change-history'],
    [roster, members, keepRoster, 'snapshot-membership'],
  ]) {
    const recommendation = await credit(request, card(question, first));
    const pin = decisionPractices().find(entry => entry.id === `knowledge.practice.${practice}`);
    assert.equal(recommendation.kind, 'practice', first);
    assert.deepEqual(recommendation.practice, {id:pin.id, version:pin.version, hash:pin.hash});
  }
});

test('wrong triggers, subjects, incomplete effects and added exceptions remain AI advice', async () => {
  for (const [request, question, first, second] of [
    [orders, cancellation, wrongRelease, release],
    [orders, cancellation, 'Release the remaining reservation after full shipment.'],
    [orders, 'After full shipment, what happens to the remaining hold?', release],
    [orders, cancellation, 'Release the remaining reservation for other orders.'],
    [orders, cancellation, 'Release the remaining hold and restore fulfilled quantities.'],
    [orders, cancellation, 'Release the whole reservation. Keep fulfilled quantities unchanged.'],
    [orders, cancellation, 'Release only the remaining reservation, except for preferred customers.'],
    [orders, cancellation, 'Release the remaining hold. An administrator can retain it.'],
    [orders, cancellation, 'Do not release the remaining hold.'],
    [orders, cancellation, 'Release the remaining hold?'],
    [orders + ' Do not automatically release the reservation on cancellation.', cancellation, release],
    [orders + " On cancellation, don't release the remaining stock hold.", cancellation, release],
    [orders + ' When an order is canceled, keep the reserved stock committed.', cancellation, release],
    ['订单预占库存，订单取消后余量必须继续保留。', '取消订单时怎么办？', '只释放剩余预占。'],
    ['登记订单，只报价，不锁库存也不预占。', '取消订单时怎么办？', '只释放剩余预占。'],
    ['需要会议室预约，预占房间时段，取消后要核对。', '取消订单时怎么办？', '只释放剩余预占。'],
    ['订单预占库存。会议取消后提醒参会人。', '如何处理预占？', '只释放剩余预占。'],
    [scoreboard, ending, 'First to 11 always wins; at 10-all note a two-point lead.'],
    [scoreboard, ending, 'First to 11 wins. At 10-all, win by two. Stop at 15.'],
    [scoreboard, ending, 'First to 11 wins. At 10-all, win by two. The host can still change the final score.'],
    [scoreboard, ending, 'First to 11 wins. At 10-all, win by two. Lock the score after the win, but users can continue scoring.'],
    [scoreboard, ending, 'First to 11 wins.', standard],
    ['Build a badminton scoreboard.', ending, standard],
    ['Build a table tennis scoreboard for our house rules: first to 7 wins without a two-point lead.', ending, standard],
    ['Build a table tennis scoreboard. Finish at nine points, even if it is close.', ending, standard],
    [concurrent, '提交成功后怎么办？', retainDraft],
    [concurrent, editing, '保留我的草稿，显示最新版本，再自动覆盖对方的修改。'],
    [concurrent, editing, '保留我的草稿。'],
    [concurrent + '冲突时以上次提交的版本为准，不保留草稿。', editing, retainDraft],
    ['两人可以同时编辑，各写各的独立草稿。', editing, retainDraft],
    ['Two people may make concurrent edits to the same record. Automatically merge edits on a conflict.', 'What happens when edits conflict?', 'Keep the unsaved draft and show the latest saved version.'],
    ['设置新审批门槛，只录入新单。', terms, keepTerms],
    [history, '已有订单在调价后怎么办？', '已有订单按原价结算。'],
    [history, terms, '已有订单按原价结算。'],
    [history, terms, '旧单先显示原标准，结算时统一应用新标准。'],
    [history, terms, '旧单沿用原标准，但管理员可追溯改价。'],
    ['What happens to existing bookings after a price change? Apply the new price to all existing bookings.', 'What happens to existing bookings after a price change?', 'Keep the agreed price.'],
    [roster, members, 'Use the original roster, except for absent members.'],
    [roster, 'Who can edit the live directory?', keepRoster],
    [roster + ' Use the current roster for all earlier events.', members, keepRoster],
  ]) {
    const questionCard = card(question, first, second);
    assert.deepEqual(await credit(request, questionCard), questionCard.recommendation, first);
  }
});

test('a scoring reference needs to cover the whole first option', async t => {
  for (const [name, option] of [
    ['never locks', 'First to 11 wins. At 10-all, win by two. Never lock the score.'],
    ['never locks even with a reset', '先到11分获胜，10平后须领先2分才获胜，终局后永不锁定比分，直到重新开局。'],
    ['adds separate business', 'First to 11 wins. At 10-all, win by two. Send the result to payroll.'],
    ['adds a referee override', `${r5Standard} 裁判有权手工改分。`],
    ['accepts a nonstandard final score', 'First to 11 wins. At 10-all, win by two. A 16–15 final score is also valid.'],
    ['negates the threshold', 'Do not award the game at 11 points. At 10-all, win by two.'],
    ['negates the lead in English', 'First to 11 wins. At 10-all, do not win by two.'],
    ['negates the lead in Chinese', '先到11分获胜，10平后没有必要净胜两分才算赢。'],
    ['quotes the rule without choosing it', 'Show the example "First to 11 wins. At 10-all, win by two" in the help text.'],
    ['uses a different unit', 'First to 11 wins. At 10-all, win by two sets.'],
    ['mentions a lead in a separate action', '先到11分获胜，10平后继续计时，直到有一方领先两分才结束计时。'],
    ['imposes an unqualified lead at eleven', '先到11分且领先2分获胜，10平后须领先2分。'],
  ]) {
    await t.test(name, async () => {
      const question = card(ending, option, standard);
      assert.deepEqual(await credit(scoreboard, question), question.recommendation, option);
    });
  }
});

test('designed cards use the same proof and verify pins before crediting the first option', () => {
  const entry = decisionPractices().find(entry => entry.id.endsWith('.reserve-release'));
  const row = {text:cancellation, options:[release, 'Keep it active until an operator intervenes.'],
    reason:'Return unused capacity to availability.', practice:'reserve-release', basis:'release-hold'};
  const [supported] = decisionQuestions([row], [entry], orders);
  assert.equal(supported.recommendation.kind, 'practice');
  assert.equal(supported.recommendation.optionId, supported.options[0].id);
  assert.deepEqual(checkedDesignCard([supported]), [supported]);
  for (const [input, entries, original] of [
    [row, [entry]],
    [row, [entry], 'Create a reminder list for deliveries.'],
    [row, [{...entry, hash:'0'.repeat(64)}], orders],
    [{...row, practice:'made-up-source'}, [entry], orders],
    [{...row, options:row.options.toReversed()}, [entry], orders],
    [{...row, options:['Release the remaining hold after full shipment.', release]}, [entry], orders],
  ]) {
    const [question] = decisionQuestions([input], entries, original);
    assert.equal(question.recommendation.kind, 'ai');
    assert.deepEqual(question.options.map(o => o.text), input.options);
  }
  for (const tamper of [
    q => { q.recommendation.practice.hash = '0'.repeat(64); },
    q => { q.recommendation.optionId = q.options[1].id; },
  ]) {
    const copy = structuredClone(supported);
    tamper(copy);
    assert.equal(checkedDesignCard([copy]), null);
  }
});

test('the legacy advice review cannot promote a second choice', async () => {
  const first = card(cancellation, 'Keep the reservation.', release);
  const calls = [];
  const [result] = await adviseQuestions([first], [{tradeoff:'Availability after cancellation'}], orders,
    (stage, _prompt, data) => {
      calls.push(stage);
      assert.deepEqual(data.questions[0].options, first.options.map(o => o.text));
      return JSON.stringify({recommendations:[{question:first.id, option:release, practice:'reserve-release', reason:'Unused stock becomes available.'}]});
    });
  assert.deepEqual(calls, ['advice']);
  assert.deepEqual(result, first);
});

test('rejecting an ambiguous legacy score does not open a new advice request', async () => {
  const first = card(ending, '先到11分且领先2分获胜，10平后须领先2分。');
  const [result] = await adviseQuestions([first], [{tradeoff:'结束条件'}], scoreboard, noAsk);
  assert.deepEqual(result, first);
});

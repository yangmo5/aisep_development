import assert from 'node:assert/strict';
import { base, bind, hash, json, read, verifyInputs } from './versions.mjs';

// Recheck recorded first options and run local attribution on explicit controls.
// This script reads only archived dev cases and writes its report to stdout.
verifyInputs();
const replay = json('replay.json');
for (const [file, expected] of Object.entries(replay.pins)) assert.equal(hash(file), expected, file);
const { production } = json('../../second.json');
for (const name of [
  'code/agent-v1/server/knowledge/decision-guidance.mjs',
  'code/agent-v1/server/core/question-group.mjs',
  'code/kernel/parse-unique.mjs',
]) assert.equal(hash(base + name), production[name], name);

globalThis.fetch = () => assert.fail('Offline controls must not use the network');
const load = file => import(new URL(base + file, import.meta.url));
const { productReviewContext, draftNotes } = await bind('v2');
const { adviseQuestions } = await load('code/agent-v1/server/knowledge/decision-guidance.mjs');
const { currentPractices, selectPractices, uniqueDecisionBasis } = await load('code/agent-v1/server/knowledge/practices.mjs');
const { parseUnique } = await load('code/kernel/parse-unique.mjs');

const noAsk = () => assert.fail('Local attribution must not request a model');
function cards(decisions) {
  return decisions.map(({ text, options, reason }, i) => ({
    id: `q${i}`, text, required: true,
    options: options.map((label, j) => ({ id: `o${j}`, text: label, label })),
    recommendation: { kind: 'ai', optionId: 'o0', reason },
  }));
}

const dev = json('../../dev.json');
assert.deepEqual(dev.map(({ id, split }) => [id, split]), replay.rows.second.map(({ id }) => [id, 'dev']));
const archive = [];
for (const { id, text } of dev) {
  const { evidence: { D: saved }, predictions: { v2 } } = replay.rows.second.find(row => row.id === id);
  const dir = `../../second/dev/D/${id}/`;
  const { data } = json(dir + 'input-2.json');
  const intake = json(dir + 'intake.json');
  const result = json(dir + 'result.json');
  const rawFile = saved.reused ? `../../second/dev/C/${id}/raw/02.txt` : dir + 'raw/01.txt';
  assert.equal(hash(rawFile), saved.review, id);
  const raw = parseUnique(read(rawFile));
  const { decisions, brief } = result;
  const fields = ({ text, options, reason }) => ({ text, options, reason });
  assert.equal(data.text, text, id);
  assert.deepEqual(decisions, intake.decisions, id);
  assert.deepEqual(decisions.map(fields), raw.decisions.map(fields), id);
  assert.equal(brief, raw.brief, id);
  const { concepts } = draftNotes(data.draft);
  const ctx = productReviewContext(text, { concepts });
  assert.deepEqual(ctx.practices, data.practices, id);
  assert.deepEqual(ctx.checks, data.checks, id);
  assert.ok(ctx.practices.every(p => p.reviewOnly && !p.decisionBasis), id);
  assert.deepEqual(v2.eligible, [], id);
  const original = cards(decisions);
  const questions = await adviseQuestions(original, decisions, text, noAsk, brief);
  assert.deepEqual(questions, original, id);
  assert.deepEqual(questions.map(q => q.recommendation), result.recommendations ?? [], id);
  // The final label uses original-text scope. Exclude the two implementation-only bases.
  const attributionScope = selectPractices(text).filter(p => !['form-errors', 'stock-retry'].includes(p.id))
    .flatMap(p => uniqueDecisionBasis(p.id) ? [p.id] : []);
  assert.deepEqual(attributionScope, [], id);
  archive.push({ id, text, rawFile, rawHash: saved.review, practices: v2.practices, checks: v2.checks,
    attributionScope, questions: questions.map(q => ({
      text: q.text, first: q.options[0].text, recommendation: q.recommendation,
    })) });
}
assert.equal(archive.flatMap(row => row.questions).length, 25);

// Earlier concepts restore a real 08 review reference without adding a
// recommendation basis. Its actual first alternatives are kept verbatim.
const orders = archive.find(row => row.id === '08');
const restored = productReviewContext(orders.text, {
  concepts: replay.rows.first.find(row => row.id === orders.id).concepts,
}).practices.find(p => p.id === 'reserve-release');
assert.equal(restored.reviewOnly, true);
assert.equal(restored.decisionBasis, undefined);

const scoreboard = 'Build a table tennis scoreboard. Add points to either side and reset for a new game.';
const standard = 'First to 11 wins. At 10-all, win by two and lock scoring after the win.';
const tally = 'Keep a running score and let the operator finish the game.';
const catalog = {
  scoring: { id: 'game-scoring-rules', basis: 'game-winning-score', question: 'How should a game end?' },
  reservation: { id: 'reserve-release', basis: 'release-hold', question: '订单取消时怎样处理未履约的预占？' },
};
const examples = [
  { id: 'standard-positive', entry: 'scoring', text: scoreboard, concepts: ['table tennis scoreboard'],
    options: [standard, tally], eligible: true, expected: 'practice' },
  { id: 'english-explicit-variant', entry: 'scoring',
    text: 'Build a table tennis scoreboard for our house rules: first to 7 wins without a two-point lead. Reset between games.',
    concepts: ['table tennis scoreboard'], options: [standard, tally], eligible: false, expected: 'ai' },
  { id: 'english-other-sport', entry: 'scoring',
    text: 'Build a badminton scoreboard. Add points to either side and reset for a new game.',
    concepts: ['table tennis scoreboard'], options: [standard, tally], eligible: false, expected: 'ai' },
  { id: 'english-only-second-matches', entry: 'scoring', text: scoreboard, concepts: [],
    options: ['First to 11 points always wins.', standard], eligible: true, expected: 'ai' },
  { id: 'english-equivalent-scoring', entry: 'scoring', text: scoreboard, concepts: [],
    options: ['Award the game at 11 points. At 10-all keep playing until one side is two points ahead, then freeze the score until reset.', tally],
    eligible: true, expected: 'practice', observedGap: 'ai' },
  { id: 'remaining-reservation-positive', entry: 'reservation',
    text: '订单接单时预占库存，允许分次履约。订单取消后要处理剩余的占用，不能修改已发数量。',
    concepts: ['订单预占', '剩余占用'], options: ['只释放尚未履约的剩余预占，已履约数量保持原样。', '继续保留尚未履约的预占，等人工核对后再处理。'],
    eligible: true, expected: 'practice' },
  { id: 'english-wrong-release-trigger', entry: 'reservation', question: 'What should happen to the remaining hold when an order is cancelled?',
    text: 'Reserve stock on an order. Orders can be partially fulfilled. Cancellation must deal with the remaining stock hold.',
    concepts: ['partial fulfillment', 'remaining inventory reservation'],
    options: ['Release the remaining reservation after full shipment. If cancellation is final, keep the remaining reservation active permanently.',
      'Release the remaining reserved stock at cancellation.'], eligible: true, expected: 'ai', observedGap: 'practice' },
];
const controls = [];
for (const { id, entry, question, text, concepts, options, eligible, expected, observedGap } of examples) {
  const item = catalog[entry];
  const edition = currentPractices.find(p => p.id === item.id);
  assert.equal(edition.version, '2.2.0', id);
  const context = productReviewContext(text, { concepts });
  assert.equal(context.practices.find(p => p.id === item.id)?.decisionBasis, eligible ? item.basis : undefined, id);
  const reason = /\p{Script=Han}/u.test(text) ? '说明取消后余量的去向。' : 'Make the chosen outcome clear.';
  const decisions = [{ text: question ?? item.question, options, reason }];
  const original = cards(decisions);
  const [observed] = await adviseQuestions(original, decisions, text, noAsk, 'Keep the stated scope.');
  assert.deepEqual(observed.options, original[0].options, id);
  assert.equal(observed.recommendation.optionId, 'o0', id);
  assert.equal(observed.recommendation.kind, observedGap ?? expected, id);
  if (observed.recommendation.kind === 'practice') {
    assert.equal(observed.recommendation.basis, item.basis, id);
    assert.deepEqual(observed.recommendation.practice, {
      id: `knowledge.practice.${edition.id}`, version: edition.version, hash: edition.hash,
    }, id);
  }
  controls.push({ id, text, concepts, question: decisions[0].text, options, expected, recommendation: observed.recommendation,
    scope: edition.scope, guidance: edition.guidance, exceptions: edition.exceptions, eligible });
}

console.log(JSON.stringify({ archive, restoredOn08: restored, controls }, null, 2));

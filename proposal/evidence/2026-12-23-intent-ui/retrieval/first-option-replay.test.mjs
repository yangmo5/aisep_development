import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {createKernelTrial} from '../../../../code/agent-v1/server/core/kernel-trial.mjs';
import {validRecommendation} from '../../../../code/agent-v1/server/core/question-group.mjs';
import {adviseQuestions} from '../../../../code/agent-v1/server/knowledge/decision-guidance.mjs';
import {choicePolicy} from '../../../../code/agent-v1/ui/space/clarification-card.js';
import {parseUnique} from '../../../../code/kernel/parse-unique.mjs';
import {tempFile} from '../../../../code/kernel/test/database.mjs';

globalThis.fetch = () => assert.fail('archive replay must remain offline');
const read = file => readFileSync(new URL(file, import.meta.url));
const json = file => JSON.parse(read(file));
const hash = file => createHash('sha256').update(read(file)).digest('hex');
const noAsk = () => assert.fail('replaying a completed review must not request a model');

function card(decision, i) {
  return {id:`q${i}`, text:decision.text, required:true,
    options:decision.options.map((text,j)=>({id:`o${j}`,text,label:text})),
    recommendation:{kind:'ai',optionId:'o0',reason:decision.reason}};
}

test('the 25 real second-round dev choices keep their actual first option and label', async () => {
  const dev = json('../dev.json');
  assert.equal(dev.length, 16);
  const {rows} = json('./second/replay.json');
  let reviewed = 0;
  for (const {id,text,split} of dev) {
    assert.equal(split, 'dev');
    assert.match(id, /^\d{2}$/u);
    const {evidence:{D:saved}} = rows.second.find(row=>row.id===id);
    const dir = `../second/dev/D/${id}/`;
    for (const name of ['input-2.json','intake.json','result.json']) assert.equal(hash(dir + name), saved.hashes[name], id);
    const raw = saved.reused ? `../second/dev/C/${id}/raw/02.txt` : dir + 'raw/01.txt';
    assert.equal(hash(raw), saved.review, id);
    const actual = parseUnique(read(raw).toString('utf8'));
    const {data} = json(dir + 'input-2.json');
    const {brief,decisions,recommendations} = json(dir + 'result.json');
    const displayFields = ({text,options,reason})=>({text,options,reason});
    assert.equal(data.text, text, id);
    assert.equal(brief, actual.brief, id);
    assert.deepEqual(decisions, json(dir + 'intake.json').decisions, id);
    assert.deepEqual(decisions.map(displayFields), actual.decisions.map(displayFields), id);
    const original = decisions.map(card);
    const questions = await adviseQuestions(original, decisions, text, noAsk, brief);
    assert.deepEqual(questions, original, id);
    assert.deepEqual(questions.map(q=>q.recommendation), recommendations ?? [], id);
    reviewed += questions.length;
  }
  assert.equal(reviewed, 25);
});

const points = '../studio/points/requests/';
const cardDir = points + '4840560e-664c-45f5-8361-d77f28e324fd/';
const replyDir = points + 'a2837cba-dce4-4fd7-9da6-8f0bc3f56492/';

test('the archived Studio card still accepts its actual reply and custom text after restart', async t => {
  assert.equal(hash(cardDir + 'turn.json'), '7dca540ad3bf56ea267677b80601420e0207ac5c530af8ece4ad67c08f011fa3');
  assert.equal(hash(replyDir + 'intent.json'), '05c8060b7d0af701952b352e40b476add720e49d39de73e11a4e85edbea47af1');
  const turn = json(cardDir + 'turn.json');
  const {body} = json(replyDir + 'intent.json');
  assert.equal(json(replyDir + 'result.json').failure.code, 'UI_INVALID');
  const {intake,brief} = turn.result;
  const [saved] = intake.questions;
  assert.ok(validRecommendation(saved.recommendation, saved.options));
  assert.equal(choicePolicy(saved).source, 'game-scoring-rules@2.2.0');
  assert.equal(body.answers[0].text, saved.options[0].text);
  const raw = read(cardDir + 'model/b0e1e1b8-c460-4510-88b7-bddc04e3b503/raw/02.txt').toString('utf8');
  const {decisions} = parseUnique(raw);
  assert.deepEqual(decisions[0].options, saved.options.map(option=>option.text));
  const [republished] = await adviseQuestions(decisions.map(card), decisions, turn.text, noAsk, brief);
  assert.equal(republished.recommendation.kind, 'ai');

  const free = {...body, answers:[{questionId:saved.id, text:'先到九分结束。\n平分不加赛，清零重开。'}]};
  for (const reply of [body,free]) {
    const project = dirname(tempFile(t)), kernel = join(project,'kernel');
    mkdirSync(kernel);
    const journal = join(kernel,'conversation.json');
    writeFileSync(journal, JSON.stringify({authoring:'rdl', turns:[turn], decisions}));
    const calls = [];
    const options = {designReview:true, modelClient:{async chat(messages) {
      calls.push(JSON.parse(messages.at(-1).content));
      throw new Error('Stop the offline replay at the first authoring request.');
    }}};
    createKernelTrial(project,options).close();
    const reopened = createKernelTrial(project,options);
    try {
      assert.deepEqual(reopened.turns(), [turn]);
      await assert.rejects(reopened.submit({...reply,intakeHash:'wrong'}), {code:'STALE_CARD'});
      assert.equal(calls.length, 0);
      await assert.rejects(reopened.submit(reply), {code:'MODEL_ERROR'});
      assert.equal(calls.length, 1);
      assert.equal(calls[0].text, turn.text);
      assert.equal(calls[0].brief, brief);
      assert.equal(calls[0].answer, reply.answers[0].text);
      assert.equal(calls[0].decisions[0].text, saved.text);
      assert.equal(calls[0].decisions[0].answer, reply.answers[0].text);
      assert.doesNotMatch(JSON.stringify(calls), /game-scoring-rules|game-winning-score/u);
      assert.deepEqual(reopened.turns(), [turn]);
      assert.equal(reopened.view().kernel.current, undefined);
    } finally { reopened.close(); }
  }
});

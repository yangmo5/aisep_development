import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createKernelTrial } from '../../agent-v1/server/core/kernel-trial.mjs';
import { actionAvailabilityGuidance } from '../gen/action-availability.mjs';
import { version } from '../gen/change.mjs';
import { pollFixture, readFixture, warehouseFixture } from './action-availability-fixtures.mjs';

const openingArchive = '../../../proposal/evidence/2026-12-23-intent-ui/studio/poll-slots/receipt.json';
export const sha = value => createHash('sha256').update(value).digest('hex');
export const loadJson = path => JSON.parse(readFileSync(path, 'utf8'));

export function replayInput(name, { lookup = true } = {}) {
  const ballot = name === 'poll';
  const fixture = ballot ? pollFixture({ lookup }) : warehouseFixture();
  const [original, ...answers] = fixture.contract.sources.map(source => source.text);
  const decisions = ballot ? JSON.parse(readFixture(openingArchive)).card.questions.map(question => ({
    text: question.text, options: question.options, reason: question.recommendation.reason,
  })) : [];
  return { fixture, original, answers, decisions,
    html: readFixture(`fixtures/action-availability-${ballot ? 'poll' : 'stock'}.html`) };
}

// Fixed and separately authored inputs enter the same work-version installer
// and expectation/UI validators as Studio. Only the responder is substituted.
export async function replayTrial(projectDir, name, { repairMissingLookup = false } = {}) {
  const { fixture, original, answers, decisions, html } = replayInput(name);
  const { expectation, ...authored } = fixture;
  const firstContract = repairMissingLookup ? pollFixture({ lookup: false }).contract : authored.contract;
  const calls = [];
  const modelClient = { async chat(turns) {
    const data = JSON.parse(turns.at(-1).content);
    const prompt = turns[0].content;
    let stage, reply;
    if (data.contract) {
      stage = 'ui';
      reply = html;
    } else if (Array.isArray(data.queries) && Array.isArray(data.sources)) {
      stage = 'expectation';
      reply = expectation;
      assert.deepEqual(data.sources.map(s => s.text), [original, ...decisions.flatMap((q, i) => [q.text, answers[i]])]);
    } else if (data.draft) {
      stage = 'productReview';
      reply = { brief: original, decisions, evidence: [original] };
    } else if (Object.keys(data).length === 1 && data.text === original) {
      stage = 'productDraft';
      reply = `## 业务理解\n\n${original}\n`;
    } else {
      stage = 'contract';
      assert.equal(data.text, original);
      if (answers.length) assert.deepEqual(data.decisions.map(item => item.answer), answers);
      reply = data.failure ? authored : { ...authored, contract: firstContract };
    }
    const content = typeof reply === 'string' ? reply : JSON.stringify(reply);
    calls.push({ stage, guidance: prompt.includes(actionAvailabilityGuidance()), responseSha256: sha(content),
      ...(data.failure && { correction: data.failure }) });
    return { content, finishReason: 'stop', usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
  } };
  const trial = createKernelTrial(projectDir, { modelClient, designReview: true });
  try {
    let turn = await trial.submit({ requestId: `${name}-opening`, text: original });
    if (answers.length) {
      assert.equal(turn.status, 'clarification');
      const card = turn.result.intake;
      assert.deepEqual(card.questions.map(q => q.text), decisions.map(q => q.text));
      turn = await trial.submit({ requestId: `${name}-answers`, intakeRequestId: card.requestId, intakeHash: card.hash,
        answers: card.questions.map(({ id }, i) => ({ questionId: id, text: answers[i] })) });
    }
    assert.equal(turn.status, 'prototype');
    const filename = join(projectDir, 'kernel', 'working.sqlite');
    const working = version(filename);
    assert.equal(working.number, 1);
    assert.deepEqual(working.contract, authored.contract);
    assert.equal(working.html, html.trim());
    assert.equal(working.verification.aligned, true);
    return { calls, turn, filename, working };
  } catch (error) {
    error.replayCalls = calls;
    throw error;
  } finally {
    trial.close();
  }
}

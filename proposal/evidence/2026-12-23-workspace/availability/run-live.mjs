import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKernelTrial } from '../../../../code/agent-v1/server/core/kernel-trial.mjs';
import { version } from '../../../../code/kernel/gen/change.mjs';
import { replayInput, sha } from '../../../../code/kernel/test/action-availability-replay.mjs';

const [name, phase, folder, ...answers] = process.argv.slice(2);
if (!['poll', 'stock'].includes(name) || !['open', 'answer'].includes(phase) || !/^[a-z][a-z0-9-]{0,70}$/u.test(folder)) {
  throw new Error('Usage: node run-live.mjs poll|stock open|answer live-folder [synthetic answers]');
}
const dir = fileURLToPath(new URL(`./${folder}/`, import.meta.url));
if (phase === 'open') mkdirSync(dir);
const receiptFile = join(dir, `${phase}.json`);
if (existsSync(receiptFile)) throw new Error('This phase already ran in the isolated project');
const { original } = replayInput(name);
const trial = createKernelTrial(dir);
const started = new Date().toISOString();
let result;
try {
  let input = { requestId: `${name}-live-open`, text: original };
  if (phase === 'answer') {
    const card = trial.turns().find(turn => turn.requestId === input.requestId)?.result?.intake;
    if (!card || answers.length !== card.questions.length) throw new Error('No matching saved card or answer count');
    input = { requestId: `${name}-live-answer`, intakeRequestId: card.requestId, intakeHash: card.hash,
      answers: card.questions.map((q, index) => ({ questionId: q.id, text: answers[index] })) };
  }
  const turn = await trial.submit(input);
  const working = join(dir, 'kernel', 'working.sqlite');
  if (existsSync(working)) {
    const installed = version(working);
    writeFileSync(join(dir, 'work-version.json'), JSON.stringify(installed, null, 2) + '\n', { flag: 'wx' });
  }
  result = { status: turn.status, request: input, verification: turn.result.verification, card: turn.result.intake,
    installed: existsSync(working) };
} catch (error) {
  result = { status: 'failed', code: error.code ?? error.name, failure: error.failure, installed: false };
} finally {
  trial.close();
}
const ledger = readdirSync(join(dir, 'kernel'), { recursive: true, withFileTypes: true })
  .filter(entry => entry.name === 'usage.jsonl')
  .flatMap(entry => {
    const path = join(entry.parentPath, entry.name);
    return readFileSync(path, 'utf8').trim().split('\n').filter(Boolean)
      .map(line => ({ path: relative(dir, path), ...JSON.parse(line) }));
  });
const resultFile = { name, phase, inputSha256: sha(original), started, finished: new Date().toISOString(),
  ...result, ledger, billingAmount: null };
writeFileSync(receiptFile, JSON.stringify(resultFile, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ name, phase, status: result.status, code: result.code, installed: result.installed,
  usage: ledger.map(({ event, stage, retry, ms, tokens, error }) => ({ event, stage, retry, ms, tokens, error })) }));

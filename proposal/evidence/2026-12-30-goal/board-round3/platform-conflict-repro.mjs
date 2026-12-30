// Capture the assembled expectation prompt with a stub; no model call or private data.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyExpectations } from '../../../../code/kernel/gen/expectation.mjs';

const evidence = fileURLToPath(new URL('.', import.meta.url));
const workspace = fileURLToPath(new URL('../../../../', import.meta.url));
const scratch = join(workspace, 'tmp/goal-20261230/board-round3');
const suffix = process.argv[2] ?? 'check';
if (!/^[a-z0-9-]+$/u.test(suffix)) throw new Error('Invalid evidence suffix.');
mkdirSync(scratch, { recursive: true });
const dir = mkdtempSync(join(scratch, 'platform-conflict-'));
const roles = ['writer'];
const candidate = { contract: {
  roles,
  entities: [{ id: 'item', fields: [{ id: 'text', type: 'text', required: true }] }],
  commands: [{ id: 'add', roles, input: [{ id: 'text', type: 'text', required: true }] }],
  queries: [{ id: 'list', roles, entity: 'item', input: [], fields: ['_id', 'text'] }],
} };
const stop = new Error('PROMPT_CAPTURED');
let captured;
try {
  await verifyExpectations({
    dir, candidate, sources: [{ text: 'Keep records with meaningful text.' }],
    ask: async (stage, prompt) => {
      captured = {
        stage,
        sharedSupportsTrim: prompt.includes('rdl-k/1 支持 ["trim"'),
        obsoleteSaysNoTrim: prompt.includes('rdl-k/1 不含 trim 运算'),
        obsoleteForbidsWhitespaceCase: prompt.includes('严禁构造纯空格串'),
      };
      throw stop;
    },
  });
} catch (error) {
  if (error !== stop) throw error;
}
if (!captured) throw new Error('Expectation prompt was not captured.');
const hashes = Object.fromEntries(['code/kernel/gen/expectation.mjs', 'code/kernel/gen/platform-invariants.mjs'].map(path =>
  [path, createHash('sha256').update(readFileSync(join(workspace, path))).digest('hex')]));
const report = { mode: 'synthetic input, stubbed model, no network', hashes, captured };
writeFileSync(join(evidence, `platform-conflict-observed-${suffix}.json`), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(report));
if (!captured.sharedSupportsTrim || captured.obsoleteSaysNoTrim || captured.obsoleteForbidsWhitespaceCase) process.exitCode = 1;

// Zero-model end-to-end probe of the legal V1 host rebuild: deterministic release,
// deterministic scaffold, retained business bytes, attestation, deployment, seeding
// and a confirmed stop receipt. It exists so the Gate 3 prerequisite can be proven
// without any language-model budget.
import path from 'node:path';

import {readSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {loadDotEnv, writeJson} from '../tier0-oneagent-vs-dsh-2026-12-12/lib/util.mjs';
import {buildV1Host} from './lib/v1-host.mjs';

const CODE_ROOT = 'E:/AISEP_New/code';
const WORK_ROOT = path.join(CODE_ROOT, 'data', 'route-b-v1-to-v2-20261213');
const GROUP_A = path.join(WORK_ROOT, 'group-a');
const DATA_ROOT = path.join(WORK_ROOT, 'v1-host');

async function main() {
  process.env.CHROME_PATH ??= 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const env = {...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env};
  const modelClient = {defaultSelection: {}, chat: async () => { throw new Error('no model in the V1 host rebuild'); }};
  const space = readSpaceRecord(GROUP_A)?.space;
  if (!space) throw new Error('The frozen V1 Space is missing.');
  const result = await buildV1Host({dataRoot: DATA_ROOT, v1Space: space, sourceProjectDir: GROUP_A, env, modelClient,
    record: (type, data) => console.log('EVENT', type, JSON.stringify(data ?? {}))});
  writeJson(path.join(DATA_ROOT, 'v1-host-result.json'), result);
  console.log(JSON.stringify({blocker: result.blocker, release: result.release, revision: result.revision,
    scaffold: result.scaffold, checks: result.checks && {ok: result.checks.ok, failures: result.checks.failures,
      delivery: result.checks.delivery}, deployment: result.deployment && {status: result.deployment.status,
      storage: result.deployment.storage?.engine}, seed: result.seed, stop: result.stop,
    provisioning: result.provisioning}, null, 2));
}

main().catch(error => { console.error(error); process.exit(1); });


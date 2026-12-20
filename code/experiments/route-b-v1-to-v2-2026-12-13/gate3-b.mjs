// Group B black-box acceptance harness. It stages a disposable copy of the retained
// Group B application and database, discovers its transport contract, and runs the
// shared V2-00..V2-04 suite. With the default dry mode it proves the suite
// discriminates the V1 application from a V2 evolution without model budget; the
// `V2-B` evolution itself (one DSH run on the app sources) is the only remaining
// model-billed step.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

import {nowIso, sleep, writeJson} from '../tier0-oneagent-vs-dsh-2026-12-12/lib/util.mjs';
import {createGroupBAdapter, runSuite, suiteSummary} from './lib/blackbox.mjs';

const CODE_ROOT = 'E:/AISEP_New/code';
const WORK_ROOT = path.join(CODE_ROOT, 'data', 'route-b-v1-to-v2-20261213');
const GROUP_B = path.join(WORK_ROOT, 'group-b');
const EVIDENCE = path.join(WORK_ROOT, 'gate3');

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const {port} = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** Copy the read-only app and V1 database into disposable storage. */
export function stageGroupB({label = 'group-b-v1'} = {}) {
  const root = path.join(EVIDENCE, label);
  fs.rmSync(root, {recursive: true, force: true});
  fs.mkdirSync(path.join(root, 'app'), {recursive: true});
  fs.mkdirSync(path.join(root, 'data'), {recursive: true});
  fs.cpSync(path.join(GROUP_B, 'app'), path.join(root, 'app'), {recursive: true});
  for (const file of fs.readdirSync(path.join(GROUP_B, 'data'))) {
    fs.copyFileSync(path.join(GROUP_B, 'data', file), path.join(root, 'data', file));
  }
  return {root, app: path.join(root, 'app'), dbPath: path.join(root, 'data', 'forum.sqlite')};
}

async function main() {
  const staged = stageGroupB();
  const port = await freePort();
  const start = () => {
    const child = spawn(process.execPath, [path.join(staged.app, 'server.mjs')], {cwd: staged.app,
      env: {...process.env, PORT: String(port), DB_PATH: staged.dbPath}, stdio: ['ignore', 'pipe', 'pipe']});
    child.stdout.on('data', () => {});
    child.stderr.on('data', () => {});
    return child;
  };
  let child = start();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wait = async () => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      await sleep(250);
      try {
        const response = await fetch(`${baseUrl}/health`, {signal: AbortSignal.timeout(5_000)});
        if (response.status === 200) return true;
      } catch { /* not ready */ }
    }
    return false;
  };
  try {
    if (!await wait()) throw Object.assign(new Error('The Group B application did not become healthy.'),
      {code: 'GATE3_B_HEALTH_FAILED'});
    const adapter = createGroupBAdapter({baseUrl, dbPath: staged.dbPath});
    adapter.restart = async () => {
      child.kill();
      await sleep(700);
      child = start();
      if (!await wait()) throw new Error('The Group B application did not restart.');
    };
    const suite = await runSuite({adapter, expectV2: false});
    const record = {schema: 'route-b-gate3-b/1', mode: 'v1-dry', at: nowIso(), modelCalls: 0,
      staged: {root: staged.root, dbPath: staged.dbPath}, contract: 'role query parameter, no auth table', suite};
    fs.mkdirSync(EVIDENCE, {recursive: true});
    writeJson(path.join(EVIDENCE, 'gate3-b-v1-dry.json'), record);
    console.log(JSON.stringify(suiteSummary(suite), null, 2));
    return record;
  } finally {
    child.kill();
    await sleep(300);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch(error => { console.error(error); process.exit(1); });
}
export {main as gate3B};

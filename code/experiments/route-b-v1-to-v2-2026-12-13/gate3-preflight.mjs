// Zero-model Gate 3 preflight: prove the Group B V1 runtime and its retained data
// can be exercised from an isolated copy, and report the exact status of the
// Group A retained-revision re-attestation that Gate 3 depends on.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

import {readSpaceDevelopmentSource} from '../../agent-v1/server/requirements/space/development-handoff.mjs';
import {nowIso, sleep, writeJson} from '../tier0-oneagent-vs-dsh-2026-12-12/lib/util.mjs';
import {readDevelopmentInput} from './lib/app-client.mjs';

const CODE_ROOT = 'E:/AISEP_New/code';
const WORK_ROOT = path.join(CODE_ROOT, 'data', 'route-b-v1-to-v2-20261213');
const GROUP_B = path.join(WORK_ROOT, 'group-b');
const DATA_ROOT = path.join(WORK_ROOT, 'gate3');
const GROUP_B_RUN = path.join(DATA_ROOT, 'group-b-v1');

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

async function get(baseUrl, pathname) {
  const response = await fetch(baseUrl + pathname, {signal: AbortSignal.timeout(15_000)});
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* html */ }
  return {status: response.status, json, text};
}

async function post(baseUrl, pathname, body) {
  const response = await fetch(baseUrl + pathname, {method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Caller-Role': 'moderator'}, body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000)});
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-json */ }
  return {status: response.status, json, text};
}

/** Copy the read-only Group B app and its V1 database into disposable storage. */
function stageGroupB() {
  fs.rmSync(GROUP_B_RUN, {recursive: true, force: true});
  fs.mkdirSync(path.join(GROUP_B_RUN, 'app'), {recursive: true});
  fs.mkdirSync(path.join(GROUP_B_RUN, 'data'), {recursive: true});
  fs.cpSync(path.join(GROUP_B, 'app'), path.join(GROUP_B_RUN, 'app'), {recursive: true});
  for (const file of fs.readdirSync(path.join(GROUP_B, 'data'))) {
    fs.copyFileSync(path.join(GROUP_B, 'data', file), path.join(GROUP_B_RUN, 'data', file));
  }
  return {app: path.join(GROUP_B_RUN, 'app'), dbPath: path.join(GROUP_B_RUN, 'data', 'forum.sqlite')};
}

async function probeGroupB() {
  const staged = stageGroupB();
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(staged.app, 'server.mjs')], {cwd: staged.app, env: {
    ...process.env, PORT: String(port), DB_PATH: staged.dbPath}, stdio: ['ignore', 'pipe', 'pipe']});
  const log = [];
  child.stdout.on('data', chunk => log.push(String(chunk)));
  child.stderr.on('data', chunk => log.push(String(chunk)));
  const baseUrl = `http://127.0.0.1:${port}`;
  const result = {baseUrl, dbPath: staged.dbPath, checks: [], contract: null};
  try {
    let ready = false;
    for (let attempt = 0; attempt < 40 && !ready; attempt += 1) {
      await sleep(250);
      try { ready = (await get(baseUrl, '/health')).status === 200; } catch { ready = false; }
    }
    result.health = ready;
    const home = await get(baseUrl, '/');
    const topics = await get(baseUrl, '/api/topics?role=member');
    const ids = (topics.json?.topics ?? []).map(topic => topic.topicId);
    const replies = await get(baseUrl, '/api/topics/t-1/replies?role=member');
    const visible = (replies.json?.replies ?? []).map(reply => reply.replyId);
    result.contract = {operations: [
      {id: 'query.topic.list', method: 'GET', path: '/api/topics?role={role}'},
      {id: 'query.reply.visible', method: 'GET', path: '/api/topics/{topicId}/replies?role={role}'},
      {id: 'action.topic.create', method: 'POST', path: '/api/topics'},
      {id: 'action.reply.post', method: 'POST', path: '/api/replies'},
      {id: 'action.reply.hide', method: 'POST', path: '/api/replies/{replyId}/hide'}], auth: 'none'};
    result.checks.push({id: 'home-renders', ok: home.status === 200 && /<html/iu.test(home.text)},
      {id: 'v1-topics-present', ok: ids.includes('t-1') && ids.includes('t-2'), topics: ids},
      {id: 'v1-visible-replies', ok: visible.includes('r-2') && visible.includes('r-3') && !visible.includes('r-1'),
        visible});
    // One disposable write cycle proves the V1 baseline behavior the V2 suite reuses.
    const created = await post(baseUrl, '/api/topics', {topicId: 't-pre', title: 'Preflight topic',
      body: 'Preflight body', authorName: 'Preflight', role: 'member'});
    const reply = await post(baseUrl, '/api/replies', {replyId: 'r-pre', topicId: 't-pre', body: 'Preflight reply',
      authorName: 'Preflight', role: 'member'});
    const memberHide = await post(baseUrl, '/api/replies/r-pre/hide', {role: 'member'});
    const moderatorHide = await post(baseUrl, '/api/replies/r-pre/hide', {role: 'moderator'});
    result.checks.push({id: 'v1-create-topic', ok: [200, 201].includes(created.status)},
      {id: 'v1-post-reply', ok: [200, 201].includes(reply.status)},
      {id: 'v1-member-hide-denied', ok: memberHide.status === 403},
      {id: 'v1-moderator-hide-allowed', ok: moderatorHide.status === 200});
  } catch (error) {
    result.checks.push({id: 'probe', ok: false, message: String(error?.message ?? error).slice(0, 300)});
  } finally {
    child.kill();
    await sleep(400);
    result.log = log.join('').slice(0, 600);
  }
  return result;
}

/** Gate 3 Group A needs a deployable V1 runtime in the same project as the V2 build. */
function probeGroupA() {
  const projects = path.join(WORK_ROOT, 'host-probe', 'projects');
  if (!fs.existsSync(projects)) return {probed: false};
  const dir = path.join(projects, fs.readdirSync(projects).sort().at(-1));
  const identity = readDevelopmentInput(dir)?.stored?.packageIdentity ?? {};
  try {
    readSpaceDevelopmentSource(dir, {baselineId: identity.packageId, releaseHash: identity.releaseHash});
    return {probed: true, ok: true, projectDir: dir};
  } catch (error) {
    return {probed: true, ok: false, projectDir: dir, code: error.code,
      message: String(error.message).slice(0, 300),
      requires: 'A fresh V1 Build under the current implementation manifest; the retained rev_001 bytes are pinned to the previous manifest.'};
  }
}

async function main() {
  fs.mkdirSync(DATA_ROOT, {recursive: true});
  const preflight = {schema: 'route-b-gate3-preflight/1', at: nowIso(), modelCalls: 0, groupA: null, groupB: null};
  preflight.groupA = probeGroupA();
  preflight.groupB = await probeGroupB();
  writeJson(path.join(DATA_ROOT, 'gate3-preflight.json'), preflight);
  console.log(JSON.stringify({groupA: {ok: preflight.groupA.ok, code: preflight.groupA.code ?? null},
    groupB: {health: preflight.groupB.health, checks: preflight.groupB.checks.map(check => [check.id, check.ok])}}, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\//u, ''))) {
  main();
}
export {main as gate3Preflight};



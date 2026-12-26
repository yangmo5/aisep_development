import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { startTrial } from '../../../../code/kernel/gen/change.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';
import { digest } from '../../../../code/kernel/runtime/storage.mjs';
import { api, checkedInstance, command, deepLink, evidence, journal, kernelDir, origin, query,
  read, repo, save, sha, slot, workbench, workingFile } from './fieldwork.mjs';

const studioArchive = join(repo, 'proposal/evidence/2026-12-23-intent-ui/studio');
const visual = join(evidence, '../visual/runs');
const rel = file => relative(repo, file).replaceAll('\\', '/');
const caseInfo = {
  expense:{ folder:'expense', request:'97b82c3a-bf2c-469c-b4ff-b006c5e6f815', oldProject:'p_20261222_760775' },
  points:{ folder:'points-r5-live', request:'28772d21-5002-42e1-93c4-8e5c8b9ab832', oldProject:'p_20261222_163582' },
  booking:{ folder:'lab-r3', request:'df5b9193-23ff-4f9e-8329-267bd29f7f20', oldProject:'p_20261222_d7091f' },
};

function fullVerification(info, contract) {
  const old = join(repo, 'tmp/intent-ui/studio/projects', info.oldProject, 'kernel');
  if (!existsSync(old)) return;
  for (const entry of readdirSync(old, { withFileTypes:true })) {
    if (!entry.isDirectory()) continue;
    const files = ['contract', 'expectations', 'comparison'].map(name => join(old, entry.name, `${name}.json`));
    if (!files.every(existsSync) || digest(read(files[0])) !== digest(contract)) continue;
    const value = { ...read(files[1]), ...read(files[2]) };
    if (Array.isArray(value.scenarios) && Array.isArray(value.passedIds)) return { value, files };
  }
}

function archived(key) {
  const info = caseInfo[key];
  const dir = join(studioArchive, info.folder);
  const entry = join(dir, 'requests', info.request);
  const snapshot = join(entry, 'snapshot');
  const archive = read(join(dir, 'receipt.json'));
  const turns = archive.requests.map(({ requestId }) => join(dir, 'requests', requestId, 'turn.json'));
  return { ...load(info, snapshot, join(entry, 'generation/ui/index.html')), turns, mode:'archived-v1' };
}

function load(info, snapshot, ui) {
  const fields = ['contract','labels','design'].filter(name => existsSync(join(snapshot, `${name}.json`)));
  const files = fields.map(name => join(snapshot, `${name}.json`));
  const candidate = Object.fromEntries(fields.map((name, index) => [name, read(files[index])]));
  const verificationFile = join(snapshot, 'verification.json');
  const existing = existsSync(verificationFile) ? read(verificationFile) : undefined;
  const full = info && (Array.isArray(existing?.scenarios) && Array.isArray(existing?.passedIds)
    ? { value:existing, files:[verificationFile] } : fullVerification(info, candidate.contract));
  if (full) candidate.verification = full.value;
  if (existsSync(verificationFile) && !full) files.push(verificationFile);
  candidate.html = readFileSync(ui, 'utf8');
  return { candidate, ui, sources:[...files, ...(full?.files ?? []), ui] };
}

function visualCandidate(key, run) {
  const folder = join(visual, run);
  const snapshot = join(folder, 'snapshot');
  const ui = join(snapshot, 'ui/index.html');
  if (!existsSync(ui) || read(join(folder, 'result.json')).result !== 'HTML_CHECKED') return;
  // A compatible contract reuses its own archived rule checks. The optional-field
  // visual fixture has a different contract and carries no inherited verification.
  const item = load(key === 'expense' ? undefined : caseInfo[key], snapshot, ui);
  return { ...item, mode:'visual-archived-model-html', sources:[...item.sources, join(folder,'result.json')], turns:[] };
}

const projects = {
  before:{ title:'报销本 · 改前基线', key:'expense' },
  live:{ title:'报销本 · 连续修改实测', key:'expense' },
  fixed:{ title:'报销本 · 500 元固定回放', key:'expense' },
  expense:{ title:'报销本 · 制页候选', key:'expense', run:'revision/expense-field' },
  points:{ title:'乒乓球计分 · 制页候选', key:'points', run:'first/score' },
  booking:{ title:'共享仪器预约 · 制页候选', key:'booking', run:'revision/booking-redraw' },
};

function initialActions(key) {
  if (key === 'expense') return [
    ['colleague-1','submitClaim',{ reason:'基线｜200 元耗材', amount:200 }],
    ['colleague-1','submitClaim',{ reason:'基线｜300 元培训', amount:300 }],
    ['colleague-2','submitClaim',{ reason:'基线｜乙的 422 元采购', amount:422 }],
  ];
  if (key === 'booking') return [
    ['lab_member-1','registerInstrument',{ name:'离心机 A' }],
    ['lab_member-1','registerInstrument',{ name:'显微镜 B' }],
    ['lab_member-1','bookInstrument',{ instrument:1, startTime:'2026-12-24T01:00:00.000Z', endTime:'2026-12-24T02:00:00.000Z' }],
  ];
  return [];
}

async function install(name) {
  const { title, key, run } = projects[name];
  const file = join(slot, `${name}.json`);
  if (existsSync(file)) {
    const existing = read(file);
    await workbench(existing.id);
    return existing;
  }
  const item = run && visualCandidate(key, run) || archived(key);
  const created = await api('/api/projects', { title, titleSource:'user' });
  assert.equal(created.http, 200, created.data.error);
  const { id, trialBackend } = created.data.project;
  assert.equal(trialBackend, 'kernel');
  mkdirSync(kernelDir(id), { recursive:true });
  openKernel(item.candidate.contract, { filename:workingFile(id) }).close();
  startTrial(workingFile(id), item.candidate);
  if (item.turns.length) save(join(kernelDir(id),'conversation.json'), { authoring:'rdl', turns:item.turns.map(read) });
  const manifest = {
    id, title, deepLink:deepLink(id), backend:trialBackend, mode:item.mode,
    userConfirmation:false, currentRunModelCalls:0,
    contractHash:digest(item.candidate.contract), originalPageHash:sha(item.candidate.html),
    sources:Object.fromEntries([...item.sources, ...item.turns].map(path => [rel(path), sha(readFileSync(path))])),
  };
  save(file, manifest);
  save(join(evidence,`install-${name}.json`), manifest);
  const view = await workbench(id);
  assert.equal(view.current.number, 1);
  if (item.turns.length) {
    assert.equal(journal(id).turns.length, item.turns.length);
    assert.equal(view.current.request, item.turns.map(read).find(turn => turn.initial)?.requestId);
  }
  const seeded = [];
  for (const [actor, operation, values] of initialActions(key)) {
    const result = await command(id, actor, operation, values, `seed-${name}-${seeded.length + 1}`);
    seeded.push({ actor, operation, values, result });
    assert.equal(result.status, 'ok', JSON.stringify(result));
  }
  if (['live','before','fixed'].includes(name)) {
    const applicant = await query(id,'colleague-1','myClaims');
    const second = await query(id,'colleague-2','myClaims');
    const manager = await query(id,'manager-1','pendingApprovals');
    assert.deepEqual(applicant.rows.map(row => [row.amount,row.status]), [[200,'approved'],[300,'pending']]);
    assert.deepEqual(second.rows.map(row => row.amount),[422]);
    assert.deepEqual(manager.rows.map(row => row.amount),[300,422]);
    save(join(evidence,`baseline-${name}.json`), { seeded, applicant, second, manager, working:view.working });
  } else save(join(evidence,`seed-${name}.json`), { seeded, working:view.working });
  return manifest;
}

await checkedInstance();
for (const name of process.argv.slice(2)) {
  assert.ok(Object.hasOwn(projects, name), name);
  const { id, mode, deepLink } = await install(name);
  console.log(JSON.stringify({ name, id, mode, deepLink, origin }));
}

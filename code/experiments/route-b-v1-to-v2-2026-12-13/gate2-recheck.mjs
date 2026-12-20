// Zero-model re-evaluation of the recorded Gate 2 run: recompute the DSL gates,
// the in-memory execution probe, the storage contract and the sealed-candidate
// replay evidence from the persisted project, then refresh the recorded result.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {readSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {validateStructuralEvolutionRequest, validateStructuralEvolutionSpace} from
  '../../agent-v1/server/requirements/space/hci/structural-evolution.mjs';
import {readSpaceDevelopmentSource} from '../../agent-v1/server/requirements/space/development-handoff.mjs';
import {nowIso, writeJson} from '../tier0-oneagent-vs-dsh-2026-12-12/lib/util.mjs';
import {readDevelopmentInput} from './lib/app-client.mjs';
import {checkV2Gates as checkDslGates, storageOf, verifyV2InMemory} from './lib/v2-gates.mjs';

const CODE_ROOT = 'E:/AISEP_New/code';
const WORK_ROOT = path.join(CODE_ROOT, 'data', 'route-b-v1-to-v2-20261213');
const DATA_ROOT = path.join(WORK_ROOT, 'host');
const GROUP_A = path.join(WORK_ROOT, 'group-a');

export function latestProject(root = DATA_ROOT) {
  const projects = path.join(root, 'projects');
  if (!fs.existsSync(projects)) return null;
  const ids = fs.readdirSync(projects).sort();
  return ids.length ? path.join(projects, ids.at(-1)) : null;
}

export function sealedCandidate(projectDir) {
  const directory = path.join(projectDir, 'dsl', 'requirement-space', 'evolution-candidates', 'structural');
  if (!fs.existsSync(directory)) return null;
  const files = fs.readdirSync(directory).filter(file => file.endsWith('.json')).sort();
  return files.length ? JSON.parse(fs.readFileSync(path.join(directory, files.at(-1)), 'utf8')) : null;
}

function main() {
  const projectDir = latestProject();
  if (!projectDir) throw new Error('No recorded Gate 2 project exists.');
  const recordFile = path.join(DATA_ROOT, 'gate2-result.json');
  const recorded = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
  const space = readSpaceRecord(projectDir).space;
  const development = readDevelopmentInput(projectDir);
  if (!development) throw new Error('The recorded project has no development input.');
  const memory = verifyV2InMemory(space);
  const gates = {gates: [...checkDslGates(space.base?.model ?? {}, development.profile),
    {id: 'D2-MEMORY', ok: memory.ok === true, checks: memory.checks}], memory};
  const storage = {v1: storageOf(readDevelopmentInput(GROUP_A)?.profile), v2: storageOf(development.profile)};
  storage.equal = JSON.stringify(storage.v1) === JSON.stringify(storage.v2);

  const candidate = sealedCandidate(projectDir);
  const v1 = structuredClone(readSpaceRecord(GROUP_A).space);
  // The isolated host installs the frozen Space as its first revision.
  v1.revision = 1;
  const baseline = validateStructuralEvolutionSpace(v1);
  const replay = candidate ? validateStructuralEvolutionRequest(structuredClone(v1), candidate.request) : null;
  const final = validateStructuralEvolutionSpace(space);
  // The retained V1 host probe records why a historical revision cannot be
  // re-certified under the current implementation manifest.
  const host = (() => {
    const probe = latestProject(path.join(WORK_ROOT, 'host-probe'));
    if (!probe) return {probed: false};
    try {
      const identity = readDevelopmentInput(probe)?.stored?.packageIdentity ?? {};
      readSpaceDevelopmentSource(probe, {baselineId: identity.packageId, releaseHash: identity.releaseHash});
      return {probed: true, ok: true};
    } catch (error) {
      return {probed: true, ok: false, code: error.code, message: String(error.message).slice(0, 300)};
    }
  })();

  const recheck = {schema: 'route-b-gate2-recheck/1', at: nowIso(), projectId: path.basename(projectDir),
    modelCalls: 0, gates: gates.gates, memory: {ok: gates.memory.ok, checks: gates.memory.checks}, storage,
    evidence: {
      baseline: {valid: baseline.valid, failures: baseline.diagnostics.map(item => ({code: item.code,
        trajectoryId: item.trajectoryId ?? null}))},
      replay: replay ? {warnings: replay.warnings, migrations: replay.impact.migrations,
        changedObjects: replay.changes.map(change => `${change.kind}:${change.objectId}`)} : null,
      candidate: candidate ? {candidateId: candidate.request.candidateId, targets: candidate.request.targets.length,
        changes: candidate.request.changes.length,
        recordColumnDefaults: candidate.request.changes.map(change => change.recordColumnDefaults ?? null)
          .filter(Boolean)} : null,
      final: {valid: final.valid, diagnostics: final.diagnostics.map(item => item.code)},
      retainedV1Release: host,
    }};
  const failed = gates.gates.filter(gate => !gate.ok).map(gate => gate.id);
  recorded.gates = gates.gates;
  recorded.memory = recheck.memory;
  recorded.storage = storage;
  recorded.recheck = {at: recheck.at, modelCalls: 0, source: 'gate2-recheck.mjs'};
  recorded.evidence = recheck.evidence;
  if (recorded.conversation?.adopt) recorded.blocker = failed.length ? {code: 'D2_GATE_FAILED', failed} : null;
  writeJson(recordFile, recorded);
  writeJson(path.join(DATA_ROOT, 'gate2-recheck.json'), recheck);
  console.log(JSON.stringify({gates: gates.gates.map(gate => [gate.id, gate.ok]), memory: gates.memory.ok,
    storageEqual: storage.equal, warnings: recheck.evidence.replay?.warnings?.length ?? 0,
    migrations: recheck.evidence.replay?.migrations ?? [], blocker: recorded.blocker}, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main();
}
export {main as recheckGate2};



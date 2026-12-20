// Code baseline checks: prove the experiment never modifies AISEP production code.
import fs from 'node:fs';
import path from 'node:path';
import {CODE_ROOT, sha256, stableJson, subtreeHashes, writeJson, readJson} from './util.mjs';

const AGENT_V1 = path.join(CODE_ROOT, 'agent-v1');
const STUDIO = path.join(CODE_ROOT, 'studio.mjs');

export function computeCodeBaseline() {
  const tree = subtreeHashes(AGENT_V1);
  return {
    schema: 'tier0-code-baseline/1',
    at: new Date().toISOString(),
    agentV1: {root: 'code/agent-v1', fileCount: Object.keys(tree).length, treeHash: sha256(stableJson(tree)), files: tree},
    studioMjs: {file: 'code/studio.mjs', sha256: sha256(fs.readFileSync(STUDIO))},
  };
}

export function verifyCodeBaseline(baseline) {
  if (!baseline?.agentV1?.files || !baseline?.studioMjs?.sha256) return {ok: false, changed: ['baseline-missing']};
  const current = subtreeHashes(AGENT_V1);
  const before = baseline.agentV1.files;
  const changed = [];
  for (const file of Object.keys(current)) {
    if (!(file in before)) changed.push(`added:${file}`);
    else if (before[file] !== current[file]) changed.push(`modified:${file}`);
  }
  for (const file of Object.keys(before)) if (!(file in current)) changed.push(`removed:${file}`);
  const studioHash = sha256(fs.readFileSync(STUDIO));
  if (studioHash !== baseline.studioMjs.sha256) changed.push('modified:code/studio.mjs');
  return {ok: changed.length === 0, changed, checkedAt: new Date().toISOString(),
    currentTreeHash: sha256(stableJson(current))};
}

export function saveBaseline(file) {
  const baseline = computeCodeBaseline();
  writeJson(file, baseline);
  return baseline;
}

export function loadBaseline(file) {
  return readJson(file, null);
}

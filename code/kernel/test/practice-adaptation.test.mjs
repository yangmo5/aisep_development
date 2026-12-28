import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compileDeliveryWorkflowSync } from '../orchestration/index.mjs';
import {
  adaptProjectPractices,
  computePracticeDiff,
  proposeLibraryCandidate,
  readCuratedLibraryState,
  readProjectAdaptations,
  reviewLibraryCandidate,
} from '../../server/knowledge/practice-adaptation.mjs';

const sampleSpec = {
  number: 2,
  contract: {
    version: 'rdl-k/1',
    roles: ['inspector', 'reviewer', 'senior'],
    entities: [
      { id: 'device', fields: [{ id: 'serial', type: 'text', required: true }, { id: 'rev', type: 'integer', required: true }, { id: 'status', type: 'enum', values: ['open', 'approved', 'delivered'], default: 'open' }] },
      { id: 'review', fields: [{ id: 'device_id', type: 'ref(device)', required: true }, { id: 'verdict', type: 'enum', values: ['pass', 'fail'], required: true }] },
    ],
    commands: [
      { id: 'registerDevice', sources: ['s1'], roles: ['inspector'], input: [{ id: 'serial', type: 'text', required: true }], guard: true, effects: [{ op: 'insert', entity: 'device', set: { serial: ['input', 'serial'], rev: 1, status: 'open' } }], modifies: ['device.serial', 'device.rev', 'device.status'], ensures: [] },
      { id: 'approveDevice', sources: ['s1'], roles: ['senior'], target: { entity: 'device', by: 'id' }, input: [{ id: 'id', type: 'integer', required: true }], guard: ['and', ['eq', ['row', 'status'], 'open'], ['exists', 'review', ['eq', ['row', 'device_id'], ['row', '_id', 1]]]], effects: [{ op: 'update', entity: 'device', set: { status: 'approved' } }], modifies: ['device.status'], ensures: [] },
    ],
    queries: [
      { id: 'listDevices', sources: ['s1'], roles: ['inspector', 'reviewer', 'senior'], entity: 'device', where: true, fields: ['_id', 'serial', 'rev', 'status'] },
      { id: 'listReviews', sources: ['s1'], roles: ['reviewer', 'senior'], entity: 'review', where: true, fields: ['_id', 'device_id', 'verdict'] },
    ],
    invariants: [{ id: 'revPositive', sources: ['s1'], check: ['not', ['exists', 'device', ['lte', ['row', 'rev'], 0]]] }],
    qualityContracts: [{ id: 'apiP95', sources: ['s1'], metric: 'http_p95_ms', operator: 'lte', target: 250, unit: 'ms' }],
    scenarios: [{
      id: 'denyNonSenior',
      sources: ['s1'],
      steps: [
        { actor: { id: 'i1', roles: ['inspector'] }, command: 'registerDevice', input: { serial: 'SN-1' }, expect: { status: 'ok', id: 1 } },
        { actor: { id: 'i1', roles: ['inspector'] }, command: 'approveDevice', input: { id: 1 }, expect: { status: 'denied', code: 'ROLE', ruleId: 'approveDevice' } },
      ],
    }],
    gaps: [],
    sources: [{ id: 's1', text: 'Inspect, review, and approve devices.' }],
  },
  presentation: {
    version: 'aisep-p/1',
    subsystems: [{ id: 'intake', title: 'Intake' }, { id: 'review', title: 'Review' }],
    views: [
      { id: 'v1', group: 'intake', title: 'Devices', roles: ['inspector', 'senior'], root: { id: 't1', type: 'table', query: 'listDevices' } },
      { id: 'v2', group: 'review', title: 'Reviews', roles: ['reviewer', 'senior'], root: { id: 't2', type: 'table', query: 'listReviews' } },
    ],
  },
};

test('Paper §3.2 Adapt separates project-local adaptation from explicit curated shared-library promotion', () => {
  const root = mkdtempSync(join(tmpdir(), 'aisep-adapt-'));
  const projDir = join(root, 'projects', 'p_test');
  try {
    const wf = compileDeliveryWorkflowSync(sampleSpec);
    const diff = computePracticeDiff(sampleSpec, wf);
    assert.equal(diff.summary.conflict, 0);
    assert.ok(diff.summary.covered >= 5);

    // Round 1 & Round 2 multi-round adaptation stays project-local
    const r1 = adaptProjectPractices(projDir, { spec: sampleSpec, workflow: wf, feedback: 'Round 1 baseline', projectId: 'p_test' });
    assert.equal(r1.round, 1);
    assert.ok(r1.current.candidateSuggestions.length >= 2);
    const r2 = adaptProjectPractices(projDir, { spec: sampleSpec, workflow: wf, feedback: 'Tighten stale revision check', projectId: 'p_test' });
    assert.equal(r2.round, 2);
    assert.equal(readProjectAdaptations(projDir).revisions.length, 2);

    // Shared library is NOT touched until explicit proposal + human approval
    assert.equal(readCuratedLibraryState(root).libraryEdition, 1);
    assert.equal(readCuratedLibraryState(root).promoted.length, 0);

    const suggestion = r2.current.candidateSuggestions[0];
    const proposed = proposeLibraryCandidate(root, suggestion);
    assert.equal(proposed.candidate.status, 'pending');
    assert.equal(readCuratedLibraryState(root).libraryEdition, 1);
    assert.equal(readCuratedLibraryState(root).promoted.length, 0);

    // Explicit approval promotes into L^(v+1)
    const approved = reviewLibraryCandidate(root, proposed.candidate.id, { decision: 'approved', note: 'Verified across 2 domains' });
    assert.equal(approved.promoted, true);
    assert.equal(approved.state.libraryEdition, 2);
    assert.equal(approved.state.promoted.length, 1);
    assert.equal(approved.state.promoted[0].version, 'curated-v2');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

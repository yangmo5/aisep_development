// Synthetic receipts exercise the orchestration contract only. They do not
// establish that the natural-language product criteria have been met.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function simulatedEvidence(root) {
  const base = request => `handoff/test-only/${request.taskId}`;
  return {
    produce(request) {
      const artifacts = (request.expectedOutputs ?? []).map((id, index) => {
        const path = `${base(request)}/output-${index}.json`;
        const file = join(root, ...path.split('/'));
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify({ simulated: true, taskId: request.taskId, id }));
        return { id, path };
      });
      return artifacts;
    },
    async verify(request, { artifacts }) {
      for (const artifact of artifacts) {
        const body = JSON.parse(readFileSync(join(root, ...artifact.path.split('/')), 'utf8'));
        assert.deepEqual(body, { simulated: true, taskId: request.taskId, id: artifact.id });
      }
      const checks = (request.acceptanceCriteria ?? []).map((criterion, index) => {
        const path = `${base(request)}/check-${index}.json`;
        const file = join(root, ...path.split('/'));
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify({ simulated: true, criterion }));
        return { criterion, passed: true, evidencePath: path };
      });
      return { passed: true, checks };
    },
  };
}

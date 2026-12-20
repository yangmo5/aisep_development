// Existing persisted release authority owns confirmation and development inputs.
import {canonicalHash} from '../../../identity-core.mjs';
import {readSpaceDevelopmentSource} from '../../development-handoff.mjs';

export const WORKFLOW_HANDOFF_SCHEMA = 'aisep-requirements-workflow-handoff/1';

/** Read an existing confirmed release; never manufacture user confirmation. */
export function prepareWorkflowHandoff({projectDir, baselineId, releaseHash} = {}) {
  if (typeof projectDir !== 'string' || !projectDir.trim() || typeof baselineId !== 'string'
    || typeof releaseHash !== 'string' || !/^[a-f0-9]{64}$/.test(releaseHash)) {
    throw Object.assign(new Error('A project directory, existing baseline ID, and exact release hash are required.'),
      {code: 'WORKFLOW_HANDOFF_INPUT_INVALID'});
  }
  const source = readSpaceDevelopmentSource(projectDir, {baselineId, releaseHash});
  const identity = {baselineId: source.bundle.confirmation.id, releaseHash: source.bundle.hash,
    spaceHash: canonicalHash(source.bundle.space), specificationHash: canonicalHash(source.package.specification),
    developmentInputHash: canonicalHash(source.developmentInput)};
  return structuredClone({schema: WORKFLOW_HANDOFF_SCHEMA, ok: true, identity, ...source});
}

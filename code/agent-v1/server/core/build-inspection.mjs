// Fast, read-only inspection of adopted task definitions. This checks persisted
// content identities only; full release replay and every execution gate remain
// owned by project-lifecycle and the existing execution services.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {canonicalHash} from '../requirements/identity.mjs';
import {isRdlProject, readDevelopmentInput, validateDevelopmentInput, hashValue} from '../engine2/requirements-package-adapter.mjs';
import {buildDevelopmentTaskGraph} from '../engine2/development-task-graph.mjs';
import {buildDevelopmentTaskPlan} from '../engine2/development-task-plan.mjs';

export const BUILD_INSPECTION_SCHEMA = 'aisep-build-inspection/1';
const baselinePattern = /^baseline\.requirements\.[a-f0-9]{24}$/u;
const hashText = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const fail = (code, message) => Object.assign(new Error(message), {code, status: 409});
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const same = (left, right) => canonicalHash(left) === canonicalHash(right);

function readJson(file, code) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { throw fail(code, 'The persisted Build inspection source is unavailable or unreadable.'); }
}

/** Content verification grants inspection only, never current approval. */
export function readBuildInspection({projectDir, projectId} = {}) {
  if (typeof projectDir !== 'string' || !projectDir || typeof projectId !== 'string' || !projectId) {
    throw fail('BUILD_INSPECTION_PROJECT_MISMATCH', 'An explicit project directory and project identity are required.');
  }
  const directory = path.resolve(projectDir);
  const project = readJson(path.join(directory, 'project.json'), 'BUILD_INSPECTION_PROJECT_UNAVAILABLE');
  if (project.id !== projectId) throw fail('BUILD_INSPECTION_PROJECT_MISMATCH', 'The persisted project differs from the requested project.');
  if (!isRdlProject(project)) throw fail('BUILD_INSPECTION_INPUT_NOT_ADOPTED', 'Adopt a requirements release before inspecting its task definitions.');
  const marker = project.rdlMode, identity = marker.packageIdentity;
  if (identity?.source !== 'confirmed-space-release' || !baselinePattern.test(identity.baselineId ?? '') ||
      identity.packageId !== identity.baselineId || !hashText(identity.releaseHash)) {
    throw fail('BUILD_INSPECTION_ADOPTION_CHANGED', 'The adopted requirements archive identity is invalid.');
  }

  const inputRecord = readDevelopmentInput(directory), input = inputRecord.input;
  if (!input || inputRecord.sha256 !== marker.developmentInputHash || !validateDevelopmentInput(input).valid) {
    throw fail('BUILD_INSPECTION_INPUT_CHANGED', 'The persisted development input differs from its adopted file or content identity.');
  }
  if (!same(input.packageIdentity, identity) || !hashText(identity.verifiedPins?.implementationHash) ||
      identity.verifiedPinsHash !== hashValue(identity.verifiedPins) ||
      identity.verifiedPins.specHash !== identity.specHash || identity.verifiedPins.releaseHash !== identity.releaseHash ||
      identity.verifiedPins.baselineId !== identity.baselineId) {
    throw fail('BUILD_INSPECTION_ADOPTION_CHANGED', 'The development input differs from the exact adopted package identity.');
  }

  const archiveRelativePath = `dsl/requirement-space/requirements-release/versions/${identity.baselineId}.json`;
  const archivePath = path.join(directory, ...archiveRelativePath.split('/'));
  let archiveBytes, archive;
  try {
    archiveBytes = fs.readFileSync(archivePath);
    archive = JSON.parse(archiveBytes.toString('utf8'));
  } catch { throw fail('BUILD_INSPECTION_ARCHIVE_UNAVAILABLE', 'The adopted requirements archive is unavailable or unreadable.'); }
  const bundle = archive?.bundle;
  if (!bundle || !hashText(bundle.hash)) throw fail('BUILD_INSPECTION_ARCHIVE_CHANGED', 'The adopted requirements archive has no content identity.');
  const {hash: contentHash, ...body} = bundle;
  if (archive.hash !== contentHash || contentHash !== identity.releaseHash || canonicalHash(body) !== contentHash ||
      !archive.confirmation || !bundle.confirmation ||
      !same(archive.confirmation, bundle.confirmation) || bundle.confirmation?.id !== identity.baselineId ||
      bundle.confirmation?.acceptedBy !== 'user' || bundle.confirmation?.workingRevision !== identity.revision ||
      bundle.confirmation?.workingHash !== identity.verifiedPins.workingHash || bundle.schema !== identity.packageSchema ||
      bundle.packageV4?.pins?.specHash !== identity.specHash ||
      bundle.packageV4?.pins?.implementationHash !== identity.verifiedPins.implementationHash ||
      bundle.working?.specification?.specHash !== identity.specHash ||
      bundle.working?.specification?.implementationHash !== identity.verifiedPins.implementationHash ||
      bundle.packageV4?.specification?.model?.id !== input.requirements?.id) {
    throw fail('BUILD_INSPECTION_ARCHIVE_CHANGED', 'The archive content or its pinned requirements identity differs from the adopted input.');
  }

  // Existing builders verify the specification hash and derive actual semantic
  // dependency edges. Empty observations and current:false prevent completed or
  // approved task states from being manufactured by this inspection endpoint.
  const taskGraph = buildDevelopmentTaskGraph({developmentInput: input, current: false, executionEvidence: {}});
  const taskPlan = buildDevelopmentTaskPlan({developmentInput: input, specification: bundle.packageV4.specification,
    current: false, executionEvidence: {}});
  return {schema: BUILD_INSPECTION_SCHEMA, projectId,
    verification: {status: 'pending', fullReplay: false, contentIdentityVerified: true,
      message: 'Task definitions are available for inspection. Full release and execution validation is pending.'},
    development: {mode: 'rdl', adopted: true, current: false, status: 'inspection',
      input: {inputHash: input.inputHash, sha256: inputRecord.sha256, bytes: inputRecord.bytes,
        specHash: identity.specHash, baselineId: identity.baselineId, releaseHash: identity.releaseHash},
      archive: {relativePath: archiveRelativePath, sha256: sha256(archiveBytes), contentHash},
      taskGraph, taskPlan, gaps: [...taskGraph.gaps, ...taskPlan.gaps]},
  };
}

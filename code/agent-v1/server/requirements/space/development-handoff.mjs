// Current, server-persisted Space release authority for development. No body-supplied package is accepted.
import {verifyBusinessSnapshot} from './hci/business-versions.mjs';
import {canonicalHash, computeImplementationManifest} from '../identity.mjs';
import {buildDevelopmentInputFromRelease} from '../../engine2/requirements-package-adapter.mjs';
import {projectPresentationEffects,requireEffectProjection} from '../../engine2/presentation-effects.mjs';
import {readReleasedRequirements, readReleaseReview} from './hci/release-workbench.mjs';

const fail = (code, message, status = 409) => Object.assign(new Error(message), {code, status});

export function readSpaceDevelopmentSource(projectDir, {baselineId, releaseHash} = {}) {
  let bundle;
  try { bundle = readReleasedRequirements(projectDir, baselineId); }
  catch (error) {
    if (Number.isInteger(error.status)) throw error;
    throw fail('REQUIREMENTS_RELEASE_CORRUPT', "The confirmed specification archive cannot be parsed or revalidated.");
  }
  if (!['aisep-space-requirements-release/2', 'aisep-space-requirements-release/3'].includes(bundle.schema)) {
    throw fail('REQUIREMENTS_RELEASE_UPGRADE_REQUIRED', "Review and confirm the historical specification against the current working version before development.");
  }
  if (bundle.hash !== releaseHash) throw fail('REQUIREMENTS_RELEASE_IDENTITY_CHANGED', "The confirmed specification hash differs from its adoption identity.");
  const review = readReleaseReview(projectDir);
  if (bundle.confirmation.acceptedBy !== 'user' || bundle.confirmation.workingRevision !== review.working.revision ||
      bundle.confirmation.workingHash !== review.working.hash || !review.contract ||
      bundle.evidence.hash !== review.contract.evidence?.hash ||
      canonicalHash(bundle.handoff.capabilityIds) !== canonicalHash(review.contract.capabilityIds)) {
    throw fail('REQUIREMENTS_RELEASE_NOT_CURRENT', "The working version, business access authorization or acceptance review has changed. Confirm this iteration specification again.");
  }
  if (bundle.working.specification.implementationHash !== computeImplementationManifest().hash) {
    throw fail('REQUIREMENTS_RELEASE_IMPLEMENTATION_CHANGED', "The specification validator version has changed. Replay and confirm under the current version.");
  }
  let developmentInput;
  try {
    verifyBusinessSnapshot(projectDir,bundle.space);
    developmentInput = buildDevelopmentInputFromRelease({bundle, expectedHash:releaseHash, expectedBaselineId:baselineId});
    requireEffectProjection(developmentInput.presentationEffects,projectPresentationEffects(bundle.packageV4.specification,
      {space:bundle.space,operationIds:new Set(bundle.scope.operationIds)}));
  }
  catch (error) { throw fail(error.code ?? 'REQUIREMENTS_RELEASE_INVALID', error.message); }
  return {bundle, developmentInput, package:bundle.packageV4, source:'confirmed-space-release'};
}

/** Models can reconsume exactly the identity adopted by a human, never select another baseline. */
export function readAdoptedSpaceDevelopmentSource(projectDir, packageIdentity) {
  if (packageIdentity?.source !== 'confirmed-space-release') throw fail('REQUIREMENTS_RELEASE_SOURCE_REQUIRED', "The adopted requirements release identity is missing.");
  const source = readSpaceDevelopmentSource(projectDir, packageIdentity);
  const identity = source.developmentInput.packageIdentity;
  if (identity.specHash !== packageIdentity.specHash || identity.packageId !== packageIdentity.packageId) {
    throw fail('REQUIREMENTS_RELEASE_IDENTITY_CHANGED', "The development input differs from the adopted specification identity.");
  }
  return source;
}

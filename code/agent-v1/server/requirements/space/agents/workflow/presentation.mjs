import {canonicalHash} from '../../../identity-core.mjs';
import {compileRequirementSpecification} from '../../../specification.mjs';
import {buildRequirementDependencyIndex} from '../../../dependency-index.mjs';
import {buildCommandForm, buildQueryList} from '../../../semantic-view.mjs';
import {candidateDefaults} from '../../materialize.mjs';
import {spaceIdentity} from '../../schema.mjs';
import {buildHciDslView} from '../../hci/dsl-view.mjs';
import {projectBusinessUnderstanding} from '../../hci/business-understanding.mjs';
import {validateWorkflowSpecification, workflowProposedCandidate} from './validation.mjs';
import {legacyValidationPolicy, resolveValidationPolicy} from './validation-policy.mjs';

export const WORKFLOW_PRESENTATION_SCHEMA = 'aisep-requirements-workflow-presentation/1';
const clone = value => structuredClone(value);
const fail = (code, message) => { throw Object.assign(new Error(message), {code}); };

function matchingValidationChecks(validation, current, {legacyCompatibility}) {
  if (validation.schema !== current.schema || !Array.isArray(validation.checks)
    || validation.checks.some(check => !check || check.status === 'failed')
    || !legacyCompatibility && validation.checks.length !== current.checks.length) return false;
  try {
    return current.checks.every(check => {
      const receipts = validation.checks.filter(receipt => receipt.name === check.name);
      return receipts.length === 1 && canonicalHash(receipts[0]) === canonicalHash(check);
    });
  } catch { return false; }
}

/** Project a checked candidate without executing it or conferring approval. */
export function createWorkflowPresentation({space, specification = null, validation, review,
  validationPolicy = undefined, projectId = null, candidateId = null} = {}) {
  if (!space || typeof space !== 'object' || Array.isArray(space)) {
    fail('WORKFLOW_PRESENTATION_SPACE_REQUIRED', 'A native Space is required for candidate and default-state projections.');
  }
  if (validation?.ok !== true || review?.ok !== true) {
    fail('WORKFLOW_PRESENTATION_CHECKS_REQUIRED', 'Passing native validation and independent review are required.');
  }
  const legacyCompatibility = validationPolicy === undefined;
  const policy = legacyCompatibility ? legacyValidationPolicy() : resolveValidationPolicy(validationPolicy);
  const current = validateWorkflowSpecification({space, specification, ...policy});
  if (!current.ok) fail('WORKFLOW_PRESENTATION_NATIVE_INVALID', 'The current candidate no longer passes native validation.');
  const identity = current.identity;
  if (validation.identity?.spaceHash !== identity.spaceHash
    || validation.identity?.specificationHash !== identity.specificationHash
    || review.specificationHash !== identity.specificationHash
    || review.spaceHash !== undefined && review.spaceHash !== identity.spaceHash) {
    fail('WORKFLOW_PRESENTATION_IDENTITY_MISMATCH', 'Validation and review must refer to this exact Space and specification.');
  }
  if (!matchingValidationChecks(validation, current, {legacyCompatibility})) {
    fail('WORKFLOW_PRESENTATION_VALIDATION_RECEIPT_MISMATCH',
      'The originating validation receipt must match all native checks under the original server-owned policy.');
  }
  const native = workflowProposedCandidate(space);
  const source = clone(specification ?? native.specification);
  const compiled = compileRequirementSpecification(source);
  const candidate = {...native, model: source.model, queryModule: source.queryModule,
    specification: source, specIdentity: compiled.identity, specHash: compiled.identity.specHash};
  const working = {revision: space.revision, hash: spaceIdentity(space).spaceHash, spaceId: space.id};
  const dslView = buildHciDslView({space, specification: source, working});
  const understanding = {...projectBusinessUnderstanding({projectId, space, candidate, dslView}), identity: clone(identity)};
  const forms = buildCommandForm({actions: source.model.actions, model: source.model, bindings: source.presentationBindings});
  const lists = buildQueryList({queries: source.queryModule?.queries ?? [], model: source.model,
    bindings: source.presentationBindings, specIdentity: compiled.identity});
  const prototype = {schema: 'aisep-requirements-workflow-prototype/1', identity: clone(identity),
    forms: forms.forms, lists: lists.lists, bindings: clone(source.presentationBindings),
    initialWorld: candidateDefaults(space, candidate), executionPerformed: false,
    diagnostics: [...forms.diagnostics, ...lists.diagnostics]};
  const categories = {
    R: clone(source.model.roles), S: clone(source.model.entities), C: clone(source.model.actions),
    Q: clone(source.queryModule?.queries ?? []), I: clone(source.model.constraints),
    K: {requirements: clone(source.model.qualities), measurements: clone(source.qualityMeasurements)},
    A: {criteria: clone(source.model.acceptance), scenarios: clone(source.scenarios),
      modelScenarios: clone(source.model.scenarios), trajectories: clone(space.trajectories)},
    P: clone(source.presentationBindings),
  };
  return {schema: WORKFLOW_PRESENTATION_SCHEMA, identity: clone(identity), projectId,
    candidateId: candidateId ?? native.id, nativeCandidateId: native.id, understanding, prototype,
    dsl: {graph: buildRequirementDependencyIndex(source), source, view: dslView}, categories,
    approvalGranted: false, qualityEvidence: 'pending-implementation',
    presentationHash: canonicalHash({identity, source, categories})};
}

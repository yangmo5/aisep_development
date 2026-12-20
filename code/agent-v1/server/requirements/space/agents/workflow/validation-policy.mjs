const BASE_CHECKS = Object.freeze(['space', 'admission', 'specification']);
const INITIAL_CHECKS = Object.freeze([...BASE_CHECKS, 'trajectory-expectations']);
const CHECK_NAMES = new Set([...INITIAL_CHECKS, 'semantic-plans', 'presentation-bindings',
  'quality-contracts', 'scenarios', 'implementation-quality']);
const fail = (code, message) => { throw Object.assign(new Error(message), {code}); };

/** Trusted route policy for newly generated workflow artifacts. */
export function initialValidationPolicy() {
  return {requiredChecks: [...INITIAL_CHECKS], requireTrajectoryExpectations: true};
}

/** Explicit compatibility policy for governed feedback and legacy review. */
export function legacyValidationPolicy() {
  return {requiredChecks: [...BASE_CHECKS], requireTrajectoryExpectations: false};
}

/** Resolve an application-owned policy; never infer readiness from model content. */
export function resolveValidationPolicy(policy) {
  if (policy === null || policy === undefined) {
    fail('WORKFLOW_VALIDATION_POLICY_REQUIRED', 'The originating server-owned validation policy is required.');
  }
  if (typeof policy !== 'object' || Array.isArray(policy)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(policy))
    || Reflect.ownKeys(policy).length !== 2
    || !Object.hasOwn(policy, 'requiredChecks') || !Object.hasOwn(policy, 'requireTrajectoryExpectations')
    || !Array.isArray(policy.requiredChecks) || policy.requiredChecks.length === 0
    || Array.from(policy.requiredChecks).some(name => !CHECK_NAMES.has(name))
    || new Set(policy.requiredChecks).size !== policy.requiredChecks.length
    || typeof policy.requireTrajectoryExpectations !== 'boolean'
    || policy.requiredChecks.includes('trajectory-expectations') !== policy.requireTrajectoryExpectations) {
    fail('WORKFLOW_VALIDATION_POLICY_INVALID',
      'Validation policy must contain unique native required checks and a matching explicit trajectory-expectations flag.');
  }
  return {requiredChecks: [...policy.requiredChecks], requireTrajectoryExpectations: policy.requireTrajectoryExpectations};
}

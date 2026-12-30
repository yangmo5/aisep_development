// Logical artifact names do not prove filesystem isolation. Only an explicitly
// supplied boundary from a trusted local caller can enable parallel work.
const scope = /^[A-Za-z0-9_][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$/u;

export function normalizeExecutionBoundary(value) {
  if (!value || !['read-only', 'isolated-write'].includes(value.mode) ||
      !Array.isArray(value.reads) || !Array.isArray(value.writes) ||
      typeof value.evidence !== 'string' || !value.evidence.trim() ||
      [...value.reads, ...value.writes].some(path => typeof path !== 'string' || !scope.test(path)) ||
      (value.mode === 'read-only' && value.writes.length) ||
      (value.mode === 'isolated-write' && !value.writes.length)) return null;
  return { mode: value.mode, reads: [...new Set(value.reads)], writes: [...new Set(value.writes)],
    evidence: value.evidence.trim(), assurance: 'injected-declaration', isolationEnforced: false };
}

const covers = (root, path) => {
  const parent = root.toLowerCase(), child = path.toLowerCase();
  return child === parent || child.startsWith(`${parent}/`);
};
const overlaps = (left, right) => left.some(a => right.some(b => covers(a, b) || covers(b, a)));

export function boundaryConflict(left, right) {
  if (!left || !right) return 'TASK_BOUNDARY_UNVERIFIED';
  if (overlaps(left.writes, [...right.reads, ...right.writes]) || overlaps(right.writes, left.reads))
    return 'TASK_SCOPE_CONFLICT';
  return null;
}

export function boundaryAllowsArtifact(boundary, path) {
  return !boundary || [...boundary.reads, ...boundary.writes].some(root => covers(root, path));
}

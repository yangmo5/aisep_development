// A status test compares persisted values, not an expression from a form.
export function validRoleStates(type, values) {
  if (!Array.isArray(values) || !values.length || values.length > 8) return false;
  if (type === 'bool') return values.every(value => typeof value === 'boolean');
  return type === 'text' && values.every(value => typeof value === 'string' && value.trim() && value.length <= 80);
}

// Conditional readers are alternatives to the author, not a public release.
// Emit the same RDL predicate for query rows and selected command targets.
export function roleAudience({actorFields, wholeRoles = [], roleWhen}, as) {
  const column = fieldId => ({get: {record: {var: as}, fieldId}});
  const role = hasRole => ({hasRole});
  const any = items => items.length === 1 ? items[0] : {or: items};
  const equals = (key, value) => ({compare: ['eq', column(key), value]});
  const literal = value => ({literal: {type: typeof value === 'boolean' ? 'bool' : 'text', value}});
  return any([
    ...actorFields.map(key => equals(key, {actorId: true})),
    ...wholeRoles.map(role),
    ...roleWhen.map(({roles, field, values}) => ({and: [
      any(roles.map(role)),
      any(values.map(value => equals(field, literal(value)))),
    ]})),
  ]);
}

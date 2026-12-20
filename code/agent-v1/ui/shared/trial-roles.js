// Null is an actor with no assigned roles. It must survive a pending identity
// switch and must never be treated as the first named role or as a persona.
export const publicTrial = data => [...(data.queries??[]),...(data.commands??[])].some(item=>!item.allowedRoles?.length);
export const guestRole = role => /^(?:访客|游客|guest|visitor)$/iu.test(role.name);
export function effectiveRoles(data) {
  if (data?.mode === 'persona') return Array.isArray(data.persona?.roleIds) ? data.persona.roleIds : [];
  return data?.roleId ? [data.roleId] : [];
}
export function isTrialGuest(data,ids=effectiveRoles(data)) {
  return ids.every(id => data.roles?.some(role => role.id === id && guestRole(role)));
}
export function trialRoleChoices(data, pending) {
  if (data.mode === 'persona') return [];
  const selected = pending?.kind === 'role' ? pending.roleId : data.roleId ?? null;
  const roles = Array.isArray(data.roles) ? data.roles : [];
  const guest=publicTrial(data) && !roles.some(guestRole);
  const choices=guest || selected===null ? [{id:null,guest}, ...roles] : roles;
  return choices.map(role=>({...role,selected:role.id===selected}));
}

export function trialRoleRequest(value) {
  return {kind:'role',roleId:value === '' ? null : value};
}

export function serverSuppliedInput(state,kind) {
  const bound = new Set(kind === 'command' && state.mode === 'persona'
    ? (state.bindings ?? []).flatMap(binding => binding.resolvedInputFields ?? []) : []);
  return field => Boolean(field.binding) || bound.has(field.id);
}

export function trialRoleName(role, t) {
  if (role.id === null && role.guest) return t?.locale === 'zh-CN' ? '游客' : 'Guest';
  if (role.id === null) return t?.locale === 'zh-CN' ? '未分配角色' : 'No assigned role';
  return t?.narrative(role.name) || role.name || role.id;
}

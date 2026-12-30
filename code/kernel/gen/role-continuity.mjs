const record = value => value && typeof value === 'object' && !Array.isArray(value);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;

function invalid(reason, details = {}) {
  throw Object.assign(new Error('ROLE_CONTINUITY_INVALID'), {
    code:'ROLE_CONTINUITY_INVALID', diagnostic:{ code:'ROLE_CONTINUITY_INVALID', reason, ...details },
  });
}

// This is an authoring/checking record, not a role hierarchy in rdl-k/1.
// A literal citation makes an interpretation traceable, not semantically true.
export function readRoleContinuity({ previous, contract, value, currentTexts = [], required = false, requiredRoles, keepRestorations = false }) {
  if (!previous?.contract) return [];
  const prior = previous.verification?.roleContinuity ?? [];
  const rolesAdded = contract.roles.filter(role => !previous.contract.roles.includes(role));
  const authored = value === undefined ? [] : value;
  if (!Array.isArray(authored)) invalid('roleContinuity must be an array.');
  const knownTexts = new Set([...previous.contract.sources.map(source => source.text),
    ...(previous.verification?.sources ?? []).filter(source=>source.kind!=='question').map(source=>source.text),
    ...currentTexts].filter(nonempty));
  const sourceById = new Map(contract.sources.map(source => [source.id, source]));
  const quoted = (ref, currentOnly = false) => {
    const source = sourceById.get(ref?.source);
    return record(ref) && Object.keys(ref).every(key => ['source','quote'].includes(key)) &&
      nonempty(ref.quote) && source && knownTexts.has(source.text) && source.text.includes(ref.quote) &&
      (!currentOnly || currentTexts.includes(source.text));
  };
  const rebase = ref => {
    const oldText = previous.contract.sources.find(source => source.id === ref.source)?.text;
    const source = contract.sources.find(entry => entry.text === oldText && entry.text.includes(ref.quote));
    return source && { source:source.id, quote:ref.quote };
  };
  const priorByRole = new Map();
  for (const item of prior) {
    if (!contract.roles.includes(item.role) || !['subset','independent'].includes(item.relation)) continue;
    const citations = (item.citations ?? []).map(rebase);
    const exceptions = (item.exceptions ?? []).map(exception => {
      const ref = rebase(exception);
      return ref && {rule:exception.rule,kind:exception.kind,...ref};
    });
    if (!citations.length || citations.some(ref => !ref) || exceptions.some(ref => !ref)) {
      invalid('A previously recorded relation or exception lost its source.', { role:item.role });
    }
    priorByRole.set(item.role,{...structuredClone(item),citations,exceptions});
  }
  const byRole = new Map();
  for (const item of authored) {
    if (!record(item) || Object.keys(item).some(key => !['role','relation','parent','citations','exceptions','restorations'].includes(key)) ||
        !contract.roles.includes(item.role) || byRole.has(item.role) ||
        !['subset','independent','unknown'].includes(item.relation) || !Array.isArray(item.citations) ||
        item.citations.some(ref => !quoted(ref)) || !Array.isArray(item.exceptions) ||
        (item.restorations !== undefined && !Array.isArray(item.restorations))) {
      invalid('Each role needs one valid classification with exact user-source citations.', { role:item?.role });
    }
    const inherited = priorByRole.get(item.role);
    if (inherited && (item.relation !== inherited.relation || item.parent !== inherited.parent) &&
        !item.citations.some(ref => quoted(ref,true))) {
      invalid('Changing an established relation requires a current user statement or answer.', {role:item.role});
    }
    if (item.relation === 'subset') {
      const recordedParent = inherited?.relation === 'subset' && inherited.parent === item.parent;
      if ((!previous.contract.roles.includes(item.parent) && !recordedParent) || item.parent === item.role || !item.citations.length) {
        invalid('A subset needs an earlier parent role and a cited source.', { role:item.role });
      }
    } else if (item.parent !== undefined || item.exceptions.length || item.restorations?.length ||
        (item.relation === 'independent' && !item.citations.length)) {
      invalid('An independent or unknown role cannot inherit a parent or exceptions.', { role:item.role });
    }
    const seen = new Set();
    for (const exception of item.exceptions) {
      const existing = inherited?.exceptions.some(entry => entry.rule === exception?.rule &&
        entry.kind === exception?.kind && entry.source === exception?.source && entry.quote === exception?.quote);
      if (!record(exception) || Object.keys(exception).some(key => !['rule','kind','source','quote'].includes(key)) ||
          !['revoke','scope'].includes(exception.kind) ||
          !/^(?:commands|queries)\.[A-Za-z][A-Za-z0-9_]*$/u.test(exception.rule ?? '') ||
          seen.has(exception.rule) || !quoted({source:exception.source,quote:exception.quote}, !existing)) {
        invalid('Each scoped exception needs a distinct operation and an exact current user statement or answer.',
          { role:item.role, rule:exception?.rule });
      }
      const [group, id] = exception.rule.split('.');
      const baseline = previous.contract.roles.includes(item.parent) ? item.parent : item.role;
      if (!existing && !previous.contract[group].some(rule => rule.id === id && rule.roles.includes(baseline))) {
        invalid('An exception must name an earlier operation available to the parent.', { role:item.role, rule:exception.rule });
      }
      seen.add(exception.rule);
    }
    const restorations = item.restorations ?? [];
    for (const restoration of restorations) {
      if (!record(restoration) || Object.keys(restoration).some(key => !['rule','source','quote'].includes(key)) ||
          !inherited?.exceptions.some(entry => entry.rule === restoration.rule) || seen.has(restoration.rule) ||
          !quoted({source:restoration.source,quote:restoration.quote},true)) {
        invalid('Restoring an earlier exception needs the affected operation and a current exact user statement or answer.',
          {role:item.role,rule:restoration?.rule});
      }
      seen.add(restoration.rule);
    }
    const exceptions = [...item.exceptions];
    if (inherited && item.relation === 'subset' && item.parent === inherited.parent) {
      for (const exception of inherited.exceptions) if (!seen.has(exception.rule)) exceptions.push(exception);
    }
    const {restorations:_restorations,...saved} = item;
    byRole.set(item.role, {...structuredClone(saved),exceptions,
      ...(keepRestorations && restorations.length && {restorations:structuredClone(restorations)})});
  }
  if (required || requiredRoles?.length) {
    const missing = (requiredRoles ?? rolesAdded).filter(role => !byRole.has(role));
    if (missing.length) invalid('依据原话与实际回答，为这些新增身份分别提交 roleContinuity；归属不明写 unknown，不要猜测继承或授权。', { roles:missing });
  }
  // An omission cannot erase a prior scoped exception; a later explicit
  // restoration must name that operation and cite the current decision.
  for (const [role,item] of priorByRole) if (!byRole.has(role)) byRole.set(role,item);
  return [...byRole.values()];
}

// Check every formerly available operation, including unchanged rules absent
// from diffRules. This does not grant, edit or infer any permission.
export function roleContinuityGaps(previous, candidate, relations) {
  const gaps = [];
  for (const relation of relations) {
    if (relation.relation !== 'subset') continue;
    const baseline = previous.contract.roles.includes(relation.parent) ? relation.parent : relation.role;
    const exceptions = new Set(relation.exceptions.filter(item=>item.kind === 'revoke').map(item => item.rule));
    for (const group of ['commands','queries']) for (const old of previous.contract[group]) {
      if (!old.roles.includes(baseline)) continue;
      const rule = `${group}.${old.id}`;
      if (exceptions.has(rule)) continue;
      const next = candidate.contract[group].find(item => item.id === old.id);
      if (!next?.roles.includes(relation.role)) {
        gaps.push({rule,role:relation.role,parent:relation.parent,reason:'ROLE_CONTINUITY_MISSING'});
      }
    }
  }
  return gaps;
}

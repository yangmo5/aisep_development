import { isDeepStrictEqual as same } from 'node:util';

// Facts about finished, exact scenarios only. No sample values or participant IDs
// escape this function. Never infer coverage from wording, roles or an empty list.
export function verifiedActions(scenarios,observations) {
  const evidence=new Map();
  for (const [index,scenario] of scenarios.entries()) {
    const report=observations[index];
    if (!report?.passed) continue;
    const reads=[];
    let revision=0;
    for (const [i,step] of scenario.steps.entries()) {
      const {actor,query,command,id:row,input={}}=step;
      const {actual,unchanged}=report.steps[i];
      const success=actual.status==='ok';
      if (command && success) revision++;
      // A call made with combined permissions does not prove either role alone.
      if (actor.roles.length!==1) continue;
      const group=command ? 'commands' : 'queries',id=command ?? query,role=actor.roles[0];
      const key=JSON.stringify([group,id,role]);
      if (!evidence.has(key)) evidence.set(key,{group,id,role,...(command ? {success:0,denied:0,unchanged:0} : {visible:0,empty:0,denied:0})});
      const facts=evidence.get(key);
      if (!success) {
        facts.denied++;
        if (actual.code === 'ROLE') facts.roleDenied = true;
        if (command && unchanged===true) facts.unchanged++;
      } else if (command) facts.success++;
      else {
        if (actual.rows.length) facts.visible++; else facts.empty++;
        if (Number.isSafeInteger(row) && (actual.rows.length===0 || actual.rows.length===1 && actual.rows[0]._id===row)) {
          reads.push({query,input,actor,row,revision,value:actual.rows[0],facts});
        }
      }
    }
    // An intervening successful mutation splits two observations into distinct
    // states. The control is a separate row read by the same person in both states.
    for (const hidden of reads.filter(r=>!r.value)) {
      for (const shown of reads) {
        if (!shown.value || shown.query!==hidden.query || shown.row!==hidden.row || !same(shown.input,hidden.input)) continue;
        if (hidden.revision===shown.revision && hidden.actor.id!==shown.actor.id) {
          hidden.facts.separateReaders=shown.facts.separateReaders=true;
        } else if (hidden.revision!==shown.revision && same(hidden.actor,shown.actor)) {
          hidden.facts.transition=true;
          const controls=reads.filter(r=>r.value && r.row!==hidden.row && r.query===hidden.query &&
            same(r.input,hidden.input) && same(r.actor,hidden.actor));
          if (controls.some(a=>a.revision===hidden.revision && controls.some(b=>b.revision===shown.revision &&
              b.row===a.row && same(a.value,b.value)))) hidden.facts.control=true;
        }
      }
    }
  }
  return [...evidence.values()];
}

const usesActorAttr = expr => Array.isArray(expr) &&
  (expr[0] === 'actor.attr' || expr.slice(1).some(usesActorAttr));

// Summarize whether authenticated non-member / out-of-group denial was actually
// exercised, without inferring membership isolation from display labels alone.
export function membershipCoverage(contract, scenarios, observations) {
  const roles = Array.isArray(contract?.roles) ? contract.roles : [];
  const commands = Array.isArray(contract?.commands) ? contract.commands : [];
  const queries = Array.isArray(contract?.queries) ? contract.queries : [];
  const invariants = Array.isArray(contract?.invariants) ? contract.invariants : [];
  const activeRoles = new Set([...commands, ...queries].flatMap(op => op.roles ?? []));
  const nonMemberRoles = roles.filter(role => !activeRoles.has(role));
  const attrChecked = [...commands.map(c => c.guard), ...queries.map(q => q.where), ...invariants.map(i => i.check)]
    .some(usesActorAttr);

  const nonMemberSet = new Set(nonMemberRoles);
  let list = false, detail = false, write = false;
  for (const [index, scenario] of (scenarios ?? []).entries()) {
    const report = observations?.[index];
    if (!report?.passed) continue;
    const positiveAttrs = [];
    for (const [i, step] of scenario.steps.entries()) {
      const actual = report.steps[i]?.actual;
      if (actual?.status === 'ok' && step.actor?.attrs && Object.keys(step.actor.attrs).length) {
        if (step.command || actual.rows?.length) positiveAttrs.push(step.actor.attrs);
      }
    }
    for (const [i, step] of scenario.steps.entries()) {
      const outcome = report.steps[i];
      if (!outcome?.passed) continue;
      const { actual, unchanged } = outcome;
      const actorRoles = step.actor?.roles ?? [];
      const isNonMemberRole = actorRoles.length > 0 && actorRoles.every(role => nonMemberSet.has(role));
      const isDifferentAttr = attrChecked && positiveAttrs.length > 0 &&
        positiveAttrs.every(attrs => !same(attrs, step.actor?.attrs ?? {}));
      if (!isNonMemberRole && !isDifferentAttr) continue;
      if (step.query && (actual.code === 'ROLE' || (actual.status === 'ok' && actual.rows?.length === 0))) {
        if (Number.isSafeInteger(step.id)) detail = true;
        else list = true;
      } else if (step.command && actual.status !== 'ok' && unchanged === true) {
        write = true;
      }
    }
  }
  const verified = list && detail && write;
  const reason = verified ? undefined
    : !nonMemberRoles.length && !attrChecked ? 'NO_NON_MEMBER_BOUNDARY' : 'INCOMPLETE_NON_MEMBER_PROBES';
  return {
    status: verified ? 'verified' : 'unmeasured',
    ...(reason && { reason }),
    declaredRoles: roles.length,
    nonMemberRoles,
    usesActorAttr: attrChecked,
    checks: { list, detail, write },
  };
}

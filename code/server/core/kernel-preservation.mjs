import { isDeepStrictEqual } from 'node:util';
import { diffRules } from '../../kernel/gen/change.mjs';
import { validValue } from '../../kernel/runtime/contract.mjs';
import { systemFields } from '../../kernel/runtime/expression.mjs';
import { replay, testContract } from '../../kernel/runtime/replay.mjs';
import { digest } from '../../kernel/runtime/storage.mjs';
import { applyOutcomeAnchor } from '../../kernel/gen/expectation-outcome-anchor.mjs';
import { readRoleContinuity, roleContinuityGaps } from '../../kernel/gen/role-continuity.mjs';
import { verifyCommandCheckpointBinding } from '../../kernel/gen/preservation-command-checkpoints.mjs';
import { adaptPreservationInputs } from './kernel-preservation-inputs.mjs';

const operation = step => step.command ?? step.query;
const keyOf = step => `${step.command ? 'commands' : 'queries'}.${operation(step)}`;
const cites = (scenario, sources) => scenario.sources.map(id => sources.find(s => s.id === id)?.text).filter(Boolean);

function observe(spec, scenario, sources, now, externDir, readScopes = new Map()) {
  // An additive schema needs its real default on old fixtures. Keep other
  // recorded values, including the identity, row revision and creation time.
  const initial = scenario.initial && Object.fromEntries(Object.entries(scenario.initial).map(([id, rows]) => {
    const fields = spec.contract.entities.find(e => e.id === id)?.fields ?? [];
    return [id, rows.map(row => ({ ...Object.fromEntries(fields.filter(f => !f.required || Object.hasOwn(f,'default'))
      .map(f => [f.id, f.default ?? null])), ...row }))];
  }));
  const adapted = initial ? { ...scenario, initial } : scenario;
  try {
    const contract = testContract(spec.contract, { scenarios:[adapted], sources });
    const [result] = replay(contract, contract.scenarios, { now, externDir }).scenarios;
    const reads = new Set(adapted.steps.map(step => step.query));
    const queries = contract.queries.map(query => {
      const scope = readScopes.get(query.id);
      if (!scope || !reads.has(query.id) || query.impl) return query;
      const fields = [...new Set([...query.fields, '_id', ...scope.fields.map(field => field.id)])];
      return fields.length === query.fields.length ? query : { ...query, fields };
    });
    // Read extra scope columns only in a detached replay. The real query and
    // its public projection still determine the observed business outcome.
    const scoped = queries.some((query, i) => query !== contract.queries[i])
      ? replay({ ...contract, queries }, contract.scenarios, { now, externDir }).scenarios[0].steps
      : result.steps;
    return { adapted, steps:result.steps, scoped };
  } catch (error) {
    if (error.syscall) throw error;
    return undefined;
  }
}

const systemIds = new Set(systemFields.map(field => field.id));

function projectInitialForPrior(contract, initial) {
  if (!initial) return {};
  const projected = {};
  for (const [id, rows] of Object.entries(initial)) {
    const entity = contract.entities.find(item => item.id === id);
    if (!entity) return null;
    const known = new Map(entity.fields.map(field => [field.id, field]));
    const nextRows = [];
    for (const row of rows) {
      const entry = {};
      for (const [key, value] of Object.entries(row)) {
        if (systemIds.has(key)) entry[key] = value;
        else if (known.has(key)) {
          if (!validValue(known.get(key), value)) return null;
          entry[key] = value;
        }
      }
      for (const field of entity.fields) {
        if (Object.hasOwn(entry, field.id)) continue;
        if (field.required && !Object.hasOwn(field, 'default')) return null;
        entry[field.id] = field.default ?? null;
      }
      nextRows.push(entry);
    }
    projected[id] = nextRows;
  }
  return projected;
}

function compatiblePriorStep(step, contract) {
  const { roles, commands, queries } = contract;
  if (step.actor.roles.some(role => !roles.includes(role))) return false;
  const rule = (step.command ? commands : queries).find(item => item.id === (step.command ?? step.query));
  if (!rule) return false;
  const fields = rule.input ?? [];
  const byId = new Map(fields.map(field => [field.id, field]));
  const raw = step.input ?? {};
  if (Object.keys(raw).some(key => !byId.has(key))) return false;
  if (step.expect?.status === 'ok') {
    for (const field of fields) {
      const value = Object.hasOwn(raw, field.id) ? raw[field.id] : field.default ?? null;
      if (!validValue(field, value)) return false;
    }
  }
  return true;
}

function observePrior(spec, scenario, sources, now, externDir) {
  const projectedInitial = scenario.initial ? projectInitialForPrior(spec.contract, scenario.initial) : undefined;
  if (projectedInitial === null) return;
  const boundary = scenario.steps.findIndex(step => !compatiblePriorStep(step, spec.contract));
  // A newer operation, incompatible input or identity may change the state for the rest of the
  // scenario. Keep the comparable prefix without dropping or mapping steps.
  if (boundary === 0) return;
  const steps = boundary < 0 ? scenario.steps : scenario.steps.slice(0, boundary);
  const comparable = { ...scenario, ...(projectedInitial && { initial: projectedInitial }), steps };
  return observe(spec, comparable, sources, now, externDir);
}

function projectNewFields(result, step, before, after) {
  if (!Array.isArray(result?.rows)) return result;
  const query = after.contract.queries.find(q => q.id === step.query);
  const known = before.contract.entities.find(e => e.id === query?.entity)?.fields ?? [];
  const added = new Set((after.contract.entities.find(e => e.id === query?.entity)?.fields ?? [])
    .filter(f => !known.some(old => old.id === f.id)).map(f => f.id));
  return { ...result, rows:result.rows.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => !added.has(key)))) };
}

function projectHistoricalFields(result, step, before, after, ignoredFields = []) {
  const projected=projectNewFields(result,step,before,after);
  if (!Array.isArray(projected?.rows) || !ignoredFields.length) return projected;
  const ignored=new Set(ignoredFields);
  return {...projected,rows:projected.rows.map(row=>Object.fromEntries(
    Object.entries(row).filter(([key])=>!ignored.has(key))))};
}

// Match independently observed changes to the same operation and role. Keep
// value transitions so a status change cannot authorize the opposite change.
function outcomeDelta(before, after) {
  if (isDeepStrictEqual(before, after)) return;
  if (!before?.rows || !after?.rows) return [before?.status, before?.code, after?.status, after?.code];
  const rows = result => new Map(result.rows.map((row,i) => [row._id ?? i, row]));
  const old = rows(before), next = rows(after), effects = new Set();
  for (const [id, row] of old) {
    if (!next.has(id)) { effects.add('fewer'); continue; }
    const newer = next.get(id);
    for (const col of new Set([...Object.keys(row), ...Object.keys(newer)])) {
      if (!isDeepStrictEqual(row[col], newer[col])) effects.add(JSON.stringify([col,row[col],newer[col]]));
    }
  }
  if ([...next.keys()].some(id => !old.has(id))) effects.add('more');
  if (!effects.size) effects.add('order');
  return [...effects].sort();
}

// A matching numeric transition is not enough: an unrelated input may be the
// condition defining the change. Exclude a rejected call only when replay of
// both versions proves it made no write. Its own old expectation is still
// checked independently when the preserved scenario is traversed.
function outcomeContext(scenario, index, prior, current) {
  const failedWithoutWrite = (result) => ['invalid','denied'].includes(result?.actual?.status) && result.unchanged===true;
  return { initial:scenario.initial ?? {}, writes:scenario.steps.slice(0,index)
    .filter((step,i)=>step.command && !(failedWithoutWrite(prior?.steps[i]) && failedWithoutWrite(current?.steps[i])))
    .map(({command,actor,input})=>({command,actor,input:input ?? {}})),
    read:{input:scenario.steps[index].input ?? {}, id:scenario.steps[index].id} };
}
const identityTrace=(scenario,index)=>scenario.steps.slice(0,index).map(({command,query,actor,input,id})=>
  ({command,query,actor,input:input ?? {},id}));

// Only fixture identities may be renamed, and only when the contracts do not
// make a named identity part of their policy. Opaque implementations cannot
// establish that property, so they retain the exact-identity requirement.
export function identityRenamingSafe(contract) {
  const fields=new Set(['_createdBy',...contract.entities.flatMap(entity=>entity.fields
    .filter(field=>field.type==='actor').map(field=>field.id)),
    ...[...contract.commands,...contract.queries].flatMap(rule=>(rule.input ?? [])
      .filter(field=>field.type==='actor').map(field=>field.id))]);
  if (contract.entities.some(entity=>entity.fields.some(field=>field.type==='actor' && typeof field.default==='string'))) return false;
  const actorRef=expr=>Array.isArray(expr) && (expr[0]==='actor.id' ||
    (['row','input'].includes(expr[0]) && fields.has(expr[1])) || expr.slice(1).some(actorRef));
  const literal=expr=>typeof expr==='string' || (Array.isArray(expr) &&
    !['row','input','actor.id','actor.hasRole','actor.attr'].includes(expr[0]) &&
    expr.slice(['count','exists','sum'].includes(expr[0]) ? 2 : 1).some(literal));
  const unsafe=expr=>Array.isArray(expr) && ((['eq','ne','in','lt','lte','gt','gte'].includes(expr[0]) &&
    expr.slice(1).some(actorRef) && expr.slice(1).some(literal)) || expr.slice(1).some(unsafe));
  for (const rule of [...contract.commands,...contract.queries,...contract.invariants]) {
    if (rule.impl) return false;
    if ([rule.guard,rule.where,rule.check,...(rule.ensures ?? [])].some(unsafe)) return false;
    for (const effect of rule.effects ?? []) {
      if (unsafe(effect.where)) return false;
      for (const [field,value] of Object.entries(effect.set ?? {})) {
        if (unsafe(value) || (fields.has(field) && literal(value))) return false;
      }
    }
  }
  return true;
}

function comparableIdentityContexts(proof, control, before, after) {
  if (isDeepStrictEqual(proof?.actor,control?.actor) && isDeepStrictEqual(proof?.context,control?.context)) return true;
  if (!proof?.context || !control?.context || !identityRenamingSafe(before) || !identityRenamingSafe(after)) return false;
  const left=proof.context, right=control.context;
  if (!isDeepStrictEqual(left.read,right.read) || left.writes.length!==right.writes.length) return false;
  const forward=new Map(), reverse=new Map();
  const pair=(a,b)=>{
    if (a===null || b===null) return a===b;
    if (typeof a!=='string' || typeof b!=='string' ||
        (forward.has(a) && forward.get(a)!==b) || (reverse.has(b) && reverse.get(b)!==a)) return false;
    forward.set(a,b); reverse.set(b,a); return true;
  };
  const compareActor=(a,b)=>{
    if (!a || !b) return false;
    const {id:aid,roles:ar,...attrsA}=a, {id:bid,roles:br,...attrsB}=b;
    return Array.isArray(ar) && Array.isArray(br) && isDeepStrictEqual([...ar].sort(),[...br].sort()) &&
      isDeepStrictEqual(attrsA,attrsB) && pair(aid,bid);
  };
  if (!compareActor(proof.actor,control.actor)) return false;
  for (let i=0;i<left.writes.length;i++) {
    const a=left.writes[i], b=right.writes[i];
    if (a.command!==b.command || !isDeepStrictEqual(a.input,b.input) || !compareActor(a.actor,b.actor)) return false;
  }
  if (!Array.isArray(proof.trace) || !Array.isArray(control.trace) || proof.trace.length!==control.trace.length) return false;
  for (let i=0;i<proof.trace.length;i++) {
    const {actor:a,...callA}=proof.trace[i], {actor:b,...callB}=control.trace[i];
    if (!isDeepStrictEqual(callA,callB) || !compareActor(a,b)) return false;
  }
  const entities=Object.keys(left.initial);
  if (!isDeepStrictEqual(entities.sort(),Object.keys(right.initial).sort())) return false;
  for (const id of entities) {
    const a=left.initial[id], b=right.initial[id];
    const actorFields=new Set(['_createdBy',...(after.entities.find(entity=>entity.id===id)?.fields
      .filter(field=>field.type==='actor').map(field=>field.id) ?? [])]);
    if (!Array.isArray(a) || !Array.isArray(b) || a.length!==b.length) return false;
    for (let i=0;i<a.length;i++) {
      if (!isDeepStrictEqual(Object.keys(a[i]).sort(),Object.keys(b[i]).sort())) return false;
      for (const field of Object.keys(a[i])) {
        if (actorFields.has(field) ? !pair(a[i][field],b[i][field]) : !isDeepStrictEqual(a[i][field],b[i][field])) return false;
      }
    }
  }
  // A lone same-role actor is not evidence of a rename. A two-person setup
  // proves owner/other rather than substituting a person merely by role.
  if (forward.size<2) return false;
  const mentionsMappedId=value=>typeof value==='string' ?
    ((forward.has(value) && forward.get(value)!==value) || (reverse.has(value) && reverse.get(value)!==value)) :
    Array.isArray(value) ? value.some(mentionsMappedId) : value && typeof value==='object' ? Object.values(value).some(mentionsMappedId) : false;
  return !mentionsMappedId([left.read,...proof.trace.map(step=>step.input),proof.actor.attrs,
    ...proof.trace.map(step=>step.actor.attrs)]);
}

const mentionsActor = expr => Array.isArray(expr) &&
  (expr[0].startsWith('actor.') || expr.slice(1).some(mentionsActor));
const mentionedRoles = expr => !Array.isArray(expr) ? [] : expr[0]==='actor.hasRole' ? [expr[1]]
  : expr.slice(1).flatMap(mentionedRoles);
const hasRole = (roles, allowed) => roles.some(role=>allowed.includes(role));

function forRoles(expr, roles) {
  if (!Array.isArray(expr)) return expr;
  const [op,...args]=expr;
  if (op==='actor.hasRole') return roles.has(args[0]);
  const terms=args.map(term=>forRoles(term,roles));
  const [a,b,c]=terms;
  if (op==='not' && typeof a==='boolean') return !a;
  if (op==='if' && typeof a==='boolean') return a ? b : c;
  if ((op==='eq' || op==='ne') && typeof a==='boolean' && typeof b==='boolean') return (a===b)===(op==='eq');
  if (op!=='and' && op!=='or') return [op,...terms];
  const neutral=op==='and';
  const live=[];
  for (const term of terms) {
    if (term===neutral) continue;
    if (term===!neutral && !live.length) return !neutral;
    live.push(term);
    if (term===!neutral) break; // Preserve conditions evaluated before the short circuit.
  }
  return live.length===0 ? neutral : live.length===1 ? live[0] : [op,...live];
}

function normalizeCommutative(expr) {
  if (!Array.isArray(expr)) return expr;
  const [op, ...args] = expr;
  const normalized = args.map(normalizeCommutative);
  if (op === 'and' || op === 'or' || op === 'eq' || op === 'ne') {
    const sorted = [...normalized].sort((a, b) => digest(a).localeCompare(digest(b)));
    return [op, ...sorted];
  }
  return [op, ...normalized];
}

function actorChecks(expr) {
  if (Array.isArray(expr) && expr[0]==='and') return expr.slice(1).flatMap(actorChecks);
  return mentionsActor(expr) ? [digest(normalizeCommutative(expr))] : [];
}

function retainsRestrictions(old, next) {
  if (isDeepStrictEqual(old,next) || old===true || next===false) return true;
  if (Array.isArray(old) && old[0]==='and') return old.slice(1).every(term=>retainsRestrictions(term,next));
  if (Array.isArray(old) && old[0]==='or' && old.slice(1).some(term=>retainsRestrictions(term,next))) return true;
  if (!Array.isArray(next)) return false;
  if (next[0]==='and') return next.slice(1).some(term=>retainsRestrictions(old,term));
  return next[0]==='or' && next.slice(1).every(term=>retainsRestrictions(old,term));
}

// Compare only identities eligible on both sides of the operation. Evidence
// for one affected role profile cannot grant a different profile.
function lacksPredicateEvidence(before, after, key, positive, observedRoles) {
  const old=before[key], next=after[key];
  if (isDeepStrictEqual(old,next) || (!mentionsActor(old) && !mentionsActor(next))) return false;
  const roleTerms=[...mentionedRoles(old),...mentionedRoles(next)];
  const names=[...new Set([...before.roles,...after.roles,...roleTerms])];
  // Studio's built-in choices have one role. Also compare every multi-role
  // identity actually used or carried, and a profile that exposes a
  // combination-only gate even if its author omitted that case.
  const project=roles=>[...new Set(roles.filter(role=>names.includes(role)))].sort();
  const profiles=[...before.roles,...after.roles].map(role=>[role]);
  for (const roles of observedRoles) profiles.push(project(roles));
  const combinations = [...new Set(roleTerms)];
  if (combinations.length>1) for (const role of new Set([...before.roles,...after.roles])) {
    profiles.push(project([role,...combinations]));
  }
  const checked=new Set();
  for (const profile of profiles) {
    const profileKey=JSON.stringify(profile);
    if (checked.has(profileKey)) continue;
    checked.add(profileKey);
    if (!hasRole(profile,before.roles) || !hasRole(profile,after.roles)) continue;
    const roles=new Set(profile);
    const earlier=forRoles(old,roles), later=forRoles(next,roles);
    if (later===false || isDeepStrictEqual(earlier,later)) continue;
    const gates=actorChecks(later);
    const gainedOrUnproven=roleTerms.length ? !retainsRestrictions(earlier,later)
      : actorChecks(earlier).some(gate=>!gates.includes(gate));
    if (gainedOrUnproven && !positive.some(e=>e.change &&
        isDeepStrictEqual(e.roles.filter(role=>names.includes(role)),profile))) return true;
  }
  return false;
}

function rowFields(expr) {
  if (!Array.isArray(expr)) return [];
  return expr[0]==='row' ? [expr[1]] : expr.slice(1).flatMap(rowFields);
}

function hasActorLiteral(expr) {
  if (!Array.isArray(expr)) return false;
  const [op, ...args] = expr;
  if (['eq', 'ne', 'in'].includes(op) && args.some(a => Array.isArray(a) && a[0] === 'actor.id') &&
    args.some(a => typeof a === 'string')) return true;
  return args.some(hasActorLiteral);
}

function scopeFieldsFor(contract, query, predicateFields) {
  return [...contract.entities.find(entity => entity.id === query.entity).fields, { id:'_createdBy', type:'actor' }]
    .filter(field => ['actor','boolean','enum'].includes(field.type) || predicateFields.has(field.id));
}

function readScopeChanges(changes, contract) {
  const scopes = new Map();
  for (const {group, id, before, after} of changes) {
    if (group !== 'queries' || !before || !after || ['entity','where','roles','impl']
      .every(key => isDeepStrictEqual(before[key], after[key]))) continue;
    const predicateFields = new Set([...rowFields(before.where), ...rowFields(after.where)]);
    const fields = scopeFieldsFor(contract, after, predicateFields);
    const actorLiteral = hasActorLiteral(before.where) || hasActorLiteral(after.where);
    scopes.set(id, { fields, priorRoles:before.roles, actorLiteral });
  }
  for (const {group, before, after} of changes) {
    if (group !== 'queries' || !before || after) continue;
    for (const q of contract.queries) {
      if (q.entity !== before.entity || scopes.has(q.id)) continue;
      const predicateFields = new Set([...rowFields(before.where), ...rowFields(q.where)]);
      scopes.set(q.id, { fields: scopeFieldsFor(contract, q, predicateFields),
        priorRoles: before.roles, actorLiteral: hasActorLiteral(before.where) || hasActorLiteral(q.where) });
    }
  }
  return scopes;
}

function rowGrantProfiles(scope, step, rows, trialReaders) {
  if (!scope || !Array.isArray(rows)) return;
  if (rows.some(row => scope.fields.some(field => !Object.hasOwn(row, field.id)))) return;
  const { id, roles, attrs } = step.actor;
  const reader = trialReaders.has(id) && roles.some(role => scope.priorRoles.includes(role)) ? id : undefined;
  return rows.map(row => ({ reader, profile:digest({ attrs, input:step.input ?? {}, detail:step.id !== undefined,
    fields:scope.fields.map(({ id:field, type }) => type === 'actor' && row[field] !== null ? row[field] === id : row[field]),
  }) }));
}

function grantedReadScopes(scope, step, before, after, expanded, trialReaders) {
  if (!scope || !after?.rows?.length) return [];
  if (!before || !expanded?.rows || expanded.rows.length !== after.rows.length) return;
  const identity = row => row._id ?? step.id;
  const previouslyVisible = (before.rows ?? []).map(identity);
  if (previouslyVisible.includes(undefined)) return;
  const old = new Set(previouslyVisible);
  const granted = expanded.rows.filter(row => !old.has(identity(row)));
  if (granted.some(row => identity(row) === undefined || scope.fields.some(field => !Object.hasOwn(row, field.id)))) return;
  const { id, roles, attrs } = step.actor;
  // A named trial identity keeps its own authority. A synthetic person in a
  // fixture can be renamed between authoring and independent verification.
  const reader = trialReaders.has(id) && roles.some(role => scope.priorRoles.includes(role)) ? id : undefined;
  return granted.map(row => ({ reader, profile:digest({ attrs, input:step.input ?? {}, detail:step.id !== undefined,
    fields:scope.fields.map(({ id:field, type }) => type === 'actor' && row[field] !== null ? row[field] === id : row[field]),
  }) }));
}

function hasObservableChange(rule, evidence) {
  const fields = rowFields(rule.check);
  return evidence.some(item => item.change && (item.actual?.ruleId===rule.id ||
    item.change.some(delta=>typeof delta==='string' && fields.some(field=>delta.startsWith(`[${JSON.stringify(field)},`)))));
}

// The independent pass reads the current user sources and public signatures.
// A citation added by the rule author cannot by itself excuse a regression.
export function preserveBusiness(before, after, { originals, beforeExtern, afterExtern, trialReaders = new Set(), authorizedRemovals = new Set(), commandCheckpoints = false, authorizeInputAuthority }) {
  const verification = structuredClone(after.verification);
  const scope = diffRules(before, after);
  const readScopes = readScopeChanges(scope, after.contract);
  const evidence = [];
  const evidenceContexts = new WeakMap();
  // Supplemental scenarios can contain setup and controls for other rules.
  // Those steps execute, but only the scoped role/rule may supply new authority.
  const supplementalScopes = new Map();
  for (const item of verification.preservationSupplements ?? []) for (const id of item.scenarios ?? []) {
    if (!supplementalScopes.has(id)) supplementalScopes.set(id, []);
    supplementalScopes.get(id).push(item);
  }
  for (const scenario of verification.scenarios) {
    const words = cites(scenario, verification.sources).filter(source => originals.includes(source));
    if (!words.length || !verification.passedIds.includes(scenario.id)) continue;
    const current = observe(after, scenario, verification.sources, verification.now, afterExtern, readScopes);
    if (!current || current.steps.some(step => !step.passed || step.unchanged === false)) continue;
    const observed = observePrior(before, scenario, verification.sources, verification.now, beforeExtern);
    const expanded = scenario.steps.some(step => readScopes.has(step.query))
      ? current.scoped : undefined;
    scenario.steps.forEach((step, i) => {
      const supplemental = supplementalScopes.get(scenario.id);
      if (supplemental && !supplemental.some(item => keyOf(step) === item.rule &&
          step.actor.roles.some(role => item.roles.includes(role)))) return;
      const actual = observed?.steps[i]?.actual;
      const expected = projectNewFields(step.expect, step, before, after);
      const change = actual && outcomeDelta(actual, expected);
      const grants = grantedReadScopes(readScopes.get(step.query), step, actual, step.expect, expanded?.[i].actual, trialReaders);
      const readProfiles = step.query && step.expect?.status === 'ok'
        ? rowGrantProfiles(readScopes.get(step.query), step, expanded?.[i]?.actual?.rows, trialReaders) : undefined;
      const item = { key:keyOf(step), roles:[...step.actor.roles].sort(), expected, change, grants, readProfiles, scenario:scenario.id, actual, words,
        demonstrated:actual && !isDeepStrictEqual(actual,step.expect) };
      evidenceContexts.set(item, { actor:step.actor, context:outcomeContext(current.adapted, i, observed, current),
        trace:identityTrace(current.adapted,i), scenario:current.adapted, index:i, step });
      evidence.push(item);
    });
  }

  // A focal source-only answer may patch an old asserted field, never the
  // calls, identity, visible rows or unknown new columns. Re-execute both
  // versions: the complete old prefix must pass and its new-version prefix
  // must have exactly the same projected results, including every refusal.
  for (const anchor of verification.preservationOutcomeAnchors ?? []) {
    const gap={rule:anchor.scenario,step:anchor.step,
      operation:anchor.operation,roles:anchor.roles};
    let proof;
    try { proof=applyOutcomeAnchor(before,gap,anchor,verification.sources); }
    catch { continue; }
    const words=anchor.changes.map(item=>verification.sources.find(source=>source.id===item.source)?.text)
      .filter(text=>originals.includes(text));
    if (words.length !== anchor.changes.length) continue;
    const old=observe(before,proof.scenario,proof.sources,verification.now,beforeExtern);
    const current=observe(after,proof.scenario,proof.sources,verification.now,afterExtern,readScopes);
    const index=anchor.step-1;
    const ignored=proof.ignoredFields ?? {};
    if (!old || !current || old.steps.slice(0,index+1).some((step,i)=>step.unchanged===false ||
          !isDeepStrictEqual(proof.scenario.steps[i].expect,
            projectHistoricalFields(step.actual,proof.scenario.steps[i],before,before,ignored[i] ?? []))) ||
        current.steps.slice(0,index).some((step,i)=>step.unchanged===false ||
          !isDeepStrictEqual(proof.scenario.steps[i].expect,
            projectHistoricalFields(step.actual,proof.scenario.steps[i],before,after,ignored[i] ?? []))) ||
        !isDeepStrictEqual(proof.expected,projectHistoricalFields(current.steps[index]?.actual,proof.step,before,after,ignored[index] ?? []))) continue;
    const actual=projectHistoricalFields(old.steps[index].actual,proof.step,before,before,ignored[index] ?? []);
    const expanded=current.scoped[index];
    const grants=grantedReadScopes(readScopes.get(proof.step.query),proof.step,actual,proof.expected,expanded?.actual,trialReaders);
    const readProfiles=rowGrantProfiles(readScopes.get(proof.step.query),proof.step,expanded?.actual?.rows,trialReaders);
    const item={key:keyOf(proof.step),roles:[...proof.step.actor.roles].sort(),expected:proof.expected,
      change:outcomeDelta(actual,proof.expected),grants,readProfiles,scenario:`anchor_${anchor.scenario}_${anchor.step}`,
      actual,words,anchor:true,demonstrated:!isDeepStrictEqual(actual,proof.expected)};
    evidenceContexts.set(item,{actor:proof.step.actor,context:outcomeContext(current.adapted,index,old,current),
      trace:identityTrace(current.adapted,index)});
    evidence.push(item);
  }

  const blocked = (rule, step, reason, details = {}) => {
    throw Object.assign(new Error('BUSINESS_REGRESSION'), { code:'BUSINESS_REGRESSION', diagnostic:{rule, step, reason, ...details} });
  };
  function scopedRoleOutcome(relation,scenario,index,actual,current) {
    const step=scenario.steps[index];
    const query=step.query && after.contract.queries.find(item=>item.id===step.query);
    const applicable=relation.exceptions.filter(item=>item.kind==='scope' &&
      (item.rule===keyOf(step) || query && scenario.steps.slice(0,index).some(prior=>{
        if (!prior.command || item.rule!==keyOf(prior)) return false;
        const command=after.contract.commands.find(entry=>entry.id===prior.command);
        return command?.target?.entity===query.entity || command?.effects?.some(effect=>effect.entity===query.entity);
      })));
    if (!applicable.length) return false;
    const texts=applicable.map(item=>after.contract.sources.find(source=>source.id===item.source)?.text).filter(Boolean);
    const control={actor:step.actor,context:outcomeContext(scenario,index,undefined,current),trace:identityTrace(scenario,index)};
    const roles=[...step.actor.roles].sort();
    return evidence.some(item=>item.key===keyOf(step) && isDeepStrictEqual(item.roles,roles) &&
      item.words.some(word=>texts.includes(word)) && isDeepStrictEqual(item.expected,actual) &&
      comparableIdentityContexts(evidenceContexts.get(item),control,before.contract,after.contract));
  }
  let roleContinuity;
  try {
    // The candidate checker may accept a partial record for additive legacy
    // roles. Re-validating it here must not turn the other roles into a new
    // mandatory field; their unreviewed status is carried separately.
    roleContinuity = readRoleContinuity({ previous:before, contract:after.contract, value:after.roleContinuity,
      currentTexts:originals });
  } catch (error) {
    if (error.code !== 'ROLE_CONTINUITY_INVALID') throw error;
    blocked('roles', undefined, 'ROLE_CONTINUITY_INVALID', { details:error.diagnostic });
  }
  const unresolvedRole = roleContinuity.find(item => item.relation === 'unknown');
  if (unresolvedRole) blocked('roles', undefined, 'ROLE_CONTINUITY_UNVERIFIED', {
    role:unresolvedRole.role, missing:['subjectRelation'], relation:unresolvedRole,
    hint:'无法确定新身份与旧主体的关系；需回到原话和实答复核或澄清，不得猜测继承，也不得把未知关系当作没有旧能力。',
  });
  for (const relation of roleContinuity.filter(item => item.relation === 'subset')) {
    for (const exception of relation.exceptions.filter(item => item.kind === 'revoke')) {
      const text = after.contract.sources.find(source => source.id === exception.source)?.text;
      const priorRelation = before.verification?.roleContinuity?.find(item => item.role === relation.role && item.parent === relation.parent);
      const carried = priorRelation?.exceptions?.some(item => item.kind === 'revoke' && item.rule === exception.rule &&
        item.quote === exception.quote && before.contract.sources.find(source=>source.id === item.source)?.text === text);
      const rejected = evidence.some(item => item.key === exception.rule && item.roles.length === 1 &&
        item.roles[0] === relation.role && item.expected?.status === 'denied' && item.expected.code === 'ROLE' &&
        item.words.includes(text));
      if (!carried && !rejected) blocked(exception.rule, undefined, 'ROLE_CONTINUITY_REVOKE_UNVERIFIED', {
        role:relation.role,parent:relation.parent,exception,
        hint:'完全撤销须引用本轮原话或实答，并用该单角色的合法输入验证 ROLE 拒绝与拒绝后无写入。局部条件变更不得标为完全撤销。',
      });
    }
  }
  const roleGaps = roleContinuityGaps(before, after, roleContinuity);
  if (roleGaps.length) {
    const first = roleGaps[0];
    blocked(first.rule, undefined, first.reason, { role:first.role, parent:first.parent,
      gaps:roleGaps, relation:roleContinuity.find(item => item.role === first.role),
      hint:'依据原话和实际回答检查主体关系及每项例外；对仍适用的旧能力与所有权补全实现、独立成功和拒绝读回。不可只复制角色或放宽范围。' });
  }
  for (const relation of roleContinuity.filter(item => item.relation === 'subset')) {
    const baseline = before.contract.roles.includes(relation.parent) ? relation.parent : relation.role;
    for (const group of ['commands','queries']) for (const old of before.contract[group]) {
      if (!old.roles.includes(baseline) || relation.exceptions.some(item => item.rule === `${group}.${old.id}` && item.kind === 'revoke')) continue;
      const next = after.contract[group].find(item => item.id === old.id);
      if (!next?.roles.includes(relation.role)) continue; // reported by roleContinuityGaps
      const isNewAssignment = !before.contract.roles.includes(relation.role);
      const isChangedOperation = scope.some(item => item.group === group && item.id === old.id);
      const alone = step => step.actor.roles.length === 1 && step.actor.roles[0] === relation.role;
      if (!isNewAssignment && !isChangedOperation) continue;
      // Use prior independently passed scenarios when available, otherwise the
      // previous contract's passing scenarios. Only compare this role's focal
      // calls; other actors remain unchanged, including peer and outsider.
      const prior = before.verification;
      const history = [...(prior?.scenarios ? [{sources:prior.sources,scenarios:prior.scenarios.filter(s => prior.passedIds?.includes(s.id))}] : []),
        {sources:before.contract.sources,scenarios:before.contract.scenarios}];
      let positive = false, negative = false, readback = group === 'queries';
      // Only actor-dependent restrictions need a peer denial. Public queries
      // and unrestricted creation do not acquire an invented denial rule.
      const needsNegative = mentionsActor(group === 'commands' ? old.guard : old.where);
      for (const {sources,scenarios} of history) for (const scenario of scenarios) {
        if (!scenario.steps.some(step => step.actor.roles.length === 1 && step.actor.roles[0] === baseline && keyOf(step) === `${group}.${old.id}`)) continue;
        const earlier = observe(before,scenario,sources,verification.now,beforeExtern);
        if (!earlier || earlier.steps.some(step => !step.passed || step.unchanged === false)) continue;
        // Replay each relevant actor separately. Mapping only the owner can
        // miss the new role attacking a different owner's record.
        const ids = new Set(scenario.steps.filter(step => step.actor.roles.length === 1 && step.actor.roles[0] === baseline &&
          keyOf(step) === `${group}.${old.id}`).map(step=>step.actor.id));
        for (const id of ids) {
          // Preserve the comparable prefix when an unrelated operation was
          // explicitly revoked for this actor. Later dependent steps cannot be
          // counted as evidence unless another scenario supplies them.
          const boundary = scenario.steps.findIndex(step => step.actor.id === id &&
            step.actor.roles.length === 1 && step.actor.roles[0] === baseline &&
            relation.exceptions.some(item => item.kind === 'revoke' && item.rule === keyOf(step)));
          const steps = boundary < 0 ? scenario.steps : scenario.steps.slice(0,boundary);
          const variant = { ...scenario, steps:steps.map(step => ({...step, actor:{...step.actor,
            roles:step.actor.roles.length === 1 && step.actor.roles[0] === baseline && step.actor.id === id
              ? [relation.role] : step.actor.roles}})) };
          if (!variant.steps.some(step => keyOf(step) === `${group}.${old.id}` && alone(step))) continue;
          const lastFocal = variant.steps.findLastIndex(step => keyOf(step) === `${group}.${old.id}` && alone(step));
          const current = observe(after,variant,sources,verification.now,afterExtern);
          if (!current) blocked(`${group}.${old.id}`, undefined, 'ROLE_CONTINUITY_REPLAY_UNAVAILABLE', {
            role:relation.role,parent:relation.parent,scenario:scenario.id,relation,
          });
          const touched = new Set(group === 'commands' ? [old.target?.entity, ...(old.effects ?? []).map(effect=>effect.entity)].filter(Boolean) : []);
          // Starting with a previously passing success, derive a different
          // same-role person's call against the same state. The earlier kernel
          // supplies the comparison, never an assumed outcome. Re-run denied
          // calls with their actual status so replay checks rejection atomicity.
          if (identityRenamingSafe(before.contract) && identityRenamingSafe(after.contract)) {
            for (const [i, step] of scenario.steps.entries()) {
              if (keyOf(step) !== `${group}.${old.id}` || step.actor.id !== id ||
                  step.actor.roles.length !== 1 || step.actor.roles[0] !== baseline || step.expect?.status !== 'ok' ||
                  (group === 'queries' && !step.expect.rows?.length)) continue;
              const prefix = scenario.steps.slice(0,i+1);
              const used = JSON.stringify({initial:scenario.initial,steps:scenario.steps});
              let peerId = 'role-continuity-peer';
              while (used.includes(JSON.stringify(peerId))) peerId += '-x';
              const probe = {...scenario,steps:prefix.map((entry,j)=>j===i
                ? {...entry,actor:{...entry.actor,id:peerId}} : entry)};
              const oldPeer = observe(before,probe,sources,verification.now,beforeExtern);
              const observed = oldPeer?.steps[i]?.actual;
              const useful = observed?.status === 'denied' || group === 'queries' && observed?.status === 'ok' &&
                Array.isArray(observed.rows) && !isDeepStrictEqual(observed.rows,step.expect.rows);
              if (useful && oldPeer.steps.slice(0,i).every(item=>item.passed && item.unchanged!==false)) {
                probe.steps[i] = {...probe.steps[i],expect:observed};
                const checkedOld = observe(before,probe,sources,verification.now,beforeExtern);
                const candidateProbe = {...probe,steps:probe.steps.map((entry,j)=>j===i
                  ? {...entry,actor:{...entry.actor,roles:[relation.role]}} : entry)};
                const checkedNew = observe(after,candidateProbe,sources,verification.now,afterExtern);
                if (checkedOld?.steps.every(item=>item.passed && item.unchanged!==false)) {
                  const expected=projectHistoricalFields(observed,probe.steps[i],before,before);
                  const actual=projectHistoricalFields(checkedNew?.steps[i]?.actual,probe.steps[i],before,after);
                  const changed=!isDeepStrictEqual(expected,actual);
                  if (!checkedNew || (changed && !scopedRoleOutcome(relation,candidateProbe,i,actual,checkedNew)) ||
                      (checkedNew.steps[i]?.unchanged===false && actual?.status!=='ok')) {
                    blocked(`${group}.${old.id}`,i+1,'ROLE_CONTINUITY_BEHAVIOR', {
                      role:relation.role,parent:relation.parent,scenario:scenario.id,expected,actual,relation,control:'peer',
                    });
                  }
                  negative = true;
                }
              }
              // A duplicate create can expose a per-person uniqueness guard
              // that a fresh peer legitimately passes.
              if (group === 'commands' && !old.target) {
                const repeated={...scenario,steps:[...prefix,structuredClone(step)]};
                const priorRepeat=observe(before,repeated,sources,verification.now,beforeExtern);
                const repeatResult=priorRepeat?.steps.at(-1)?.actual;
                if (repeatResult?.status==='denied' && priorRepeat.steps.slice(0,-1).every(item=>item.passed && item.unchanged!==false)) {
                  repeated.steps[repeated.steps.length-1].expect=repeatResult;
                  const checkedOld=observe(before,repeated,sources,verification.now,beforeExtern);
                  const mapped={...repeated,steps:repeated.steps.map(entry=>({...entry,actor:{...entry.actor,
                    roles:entry.actor.id===id && entry.actor.roles.length===1 && entry.actor.roles[0]===baseline
                      ? [relation.role] : entry.actor.roles}}))};
                  const checkedNew=observe(after,mapped,sources,verification.now,afterExtern);
                  if (checkedOld?.steps.every(item=>item.passed && item.unchanged!==false)) {
                    const actual=checkedNew?.steps.at(-1)?.actual;
                    const changed=!isDeepStrictEqual(repeatResult,actual);
                    if (!checkedNew || (changed && !scopedRoleOutcome(relation,mapped,mapped.steps.length-1,actual,checkedNew)) ||
                        (checkedNew.steps.at(-1)?.unchanged===false && actual?.status!=='ok')) {
                      blocked(`${group}.${old.id}`,i+2,'ROLE_CONTINUITY_BEHAVIOR', {
                        role:relation.role,parent:relation.parent,scenario:scenario.id,expected:repeatResult,actual,relation,control:'repeat',
                      });
                    }
                    negative=true;
                  }
                }
              }
              // Re-use an old query over the affected entity after the focal
              // write. Its expected rows come from a fresh old-version replay.
              if (group === 'commands' && !readback) {
                const queryStep=scenario.steps.find(entry=>entry.query && entry.expect?.status==='ok' &&
                  touched.has(before.contract.queries.find(query=>query.id===entry.query)?.entity));
                if (queryStep) {
                  const probeRead={...scenario,steps:[...prefix,structuredClone(queryStep)]};
                  const oldRead=observe(before,probeRead,sources,verification.now,beforeExtern);
                  const result=oldRead?.steps.at(-1)?.actual;
                  if (result?.status==='ok' && oldRead.steps.slice(0,-1).every(item=>item.passed && item.unchanged!==false)) {
                    probeRead.steps[probeRead.steps.length-1].expect=result;
                    const mapped={...probeRead,steps:probeRead.steps.map(entry=>({...entry,actor:{...entry.actor,
                      roles:entry.actor.id===id && entry.actor.roles.length===1 && entry.actor.roles[0]===baseline
                        ? [relation.role] : entry.actor.roles}}))};
                    const checkedNew=observe(after,mapped,sources,verification.now,afterExtern);
                    const expected=projectHistoricalFields(result,queryStep,before,before);
                    const actual=projectHistoricalFields(checkedNew?.steps.at(-1)?.actual,queryStep,before,after);
                    if (!checkedNew || (!isDeepStrictEqual(expected,actual) &&
                        !scopedRoleOutcome(relation,mapped,mapped.steps.length-1,actual,checkedNew))) {
                      blocked(`${group}.${old.id}`,i+2,'ROLE_CONTINUITY_BEHAVIOR', {
                        role:relation.role,parent:relation.parent,scenario:scenario.id,expected,actual,relation,control:'readback',
                      });
                    }
                    readback=true;
                  }
                }
              }
            }
          }
          let focalWrite = false;
          for (const [i, step] of variant.steps.entries()) {
            const focal = keyOf(step) === `${group}.${old.id}` && alone(step);
            const isReadback = focalWrite && step.query && touched.has(after.contract.queries.find(query=>query.id === step.query)?.entity);
            if (!focal && !isReadback && i > lastFocal) continue;
            const expected = projectHistoricalFields(step.expect,step,before,before);
            const actual = projectHistoricalFields(current.steps[i]?.actual,step,before,after);
            if ((!isDeepStrictEqual(expected,actual) && !scopedRoleOutcome(relation,variant,i,actual,current)) ||
                (current.steps[i]?.unchanged === false && actual?.status!=='ok')) blocked(`${group}.${old.id}`, i+1,
              'ROLE_CONTINUITY_BEHAVIOR', {role:relation.role,parent:relation.parent,scenario:scenario.id,expected,actual,relation});
            if (focal && expected?.status === 'ok' && (group === 'commands' || expected.rows?.length)) positive = true;
            const visiblePeer = group === 'queries' && variant.steps.some((peer, j) => peer.query === step.query &&
              peer.actor.id !== step.actor.id && isDeepStrictEqual(peer.input ?? {},step.input ?? {}) &&
              peer.expect?.status === 'ok' && peer.expect.rows?.length &&
              !variant.steps.slice(Math.min(i,j)+1,Math.max(i,j)).some(item => item.command && item.expect?.status === 'ok'));
            if (focal && (expected?.status === 'denied' ||
                (expected?.status === 'invalid' && group === 'commands' && !old.target && old.guard === true) ||
                (group === 'queries' && expected?.status === 'ok' && Array.isArray(expected.rows) && !expected.rows.length && visiblePeer))) negative = true;
            if (isReadback) readback = true;
            if (focal && step.command) focalWrite = true;
          }
        }
      }
      if (!positive || needsNegative && !negative || !readback) blocked(`${group}.${old.id}`, undefined, 'ROLE_CONTINUITY_UNVERIFIED', {
        role:relation.role, parent:relation.parent, relation,
        missing:[...(!positive ? ['success'] : []), ...(needsNegative && !negative ? ['rejection'] : []), ...(!readback ? ['readback'] : [])],
        hint:'需有可比较的旧版单角色成功、拒绝或不可见结果及写后读回；当前成功、双角色、空列表或接口声明不能替代缺失的历史对照。',
      });
    }
  }
  const prior = before.verification;
  const history = [{ sources:before.contract.sources, scenarios:before.contract.scenarios },
    ...(prior?.scenarios ? [{ sources:prior.sources, scenarios:prior.scenarios.filter(s => prior.passedIds.includes(s.id)) }] : []),
    ...(prior?.preservationHistory ?? []).map(item=>({sources:item.sources,scenarios:[item.scenario],
      ignoredFields:item.ignoredFields ?? {},preservedHistory:true}))];
  const replacedQueries = new Map();
  const verifiedExposedColumns = new Map();
  for (const {group, id, before:old, after:next} of scope) {
    const ruleKey = `${group}.${id}`;
    if (group==='invariants' && old && !next && !authorizedRemovals.has(ruleKey) && !hasObservableChange({...old,id},evidence)) blocked(ruleKey, undefined, 'RULE_REMOVED');
    if (!['queries','commands'].includes(group)) continue;
    const checks = evidence.filter(e => e.key === ruleKey);
    if (!next) {
      if (authorizedRemovals.has(ruleKey)) continue;
      if (group === 'queries' && old) {
        const replacements = after.contract.queries.filter(q => q.entity === old.entity &&
          !before.contract.queries.some(pq => pq.id === q.id) &&
          evidence.some(e => e.key === `queries.${q.id}` && e.expected.status === 'ok' && e.expected.rows?.length));
        if (replacements.length) {
          replacedQueries.set(id, replacements.map(q => q.id));
          continue;
        }
        blocked(ruleKey, undefined, 'QUERY_REMOVED');
      }
      blocked(ruleKey, undefined, 'RULE_REMOVED');
    }
    const oldRoles = old?.roles ?? [];
    const positive=checks.filter(e=>e.expected.status==='ok' && (group==='commands' || e.expected.rows?.length));
    // During a role split (an old role removed from the contract and replaced by
    // new roles grounded in the current turn), an unchanged rule may also be
    // proven by a passed independent scenario citing that rule's historical source.
    const normalizeExpr = expr => {
      if (!Array.isArray(expr) || !expr.length) return expr;
      const [rawOp, ...rawArgs] = expr;
      const op = rawOp === 'neq' ? 'ne' : rawOp;
      const args = rawArgs.map(normalizeExpr);
      if ((op === 'eq' || op === 'ne') && args.length === 2) {
        return JSON.stringify(args[0]) <= JSON.stringify(args[1]) ? [op, args[0], args[1]] : [op, args[1], args[0]];
      }
      if (op === 'and' || op === 'or') {
        const flat = args.flatMap(arg => Array.isArray(arg) && arg[0] === op ? arg.slice(1) : [arg]);
        flat.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
        return [op, ...flat];
      }
      return [op, ...args];
    };
    const unchangedBody = old && (group === 'commands'
      ? isDeepStrictEqual(normalizeExpr(old.guard), normalizeExpr(next.guard)) && isDeepStrictEqual(old.effects, next.effects) &&
        isDeepStrictEqual(old.target, next.target) && isDeepStrictEqual(old.impl, next.impl)
      : old.entity === next.entity && isDeepStrictEqual(normalizeExpr(old.where), normalizeExpr(next.where)) && isDeepStrictEqual(old.impl, next.impl));
    const beforeRule = before.contract[group]?.find(item => item.id === id);
    const oldRuleSources = Array.isArray(beforeRule?.sources) ? new Set(cites(beforeRule, before.contract.sources)) : new Set();
    const splitRoleInherited = role => {
      if (!unchangedBody || !oldRuleSources.size || before.contract.roles.includes(role) ||
          !oldRoles.some(r => !after.contract.roles.includes(r)) ||
          !evidence.some(e => e.roles.includes(role) && e.expected?.status === 'ok')) return false;
      return verification.scenarios.some(scenario => {
        if (!verification.passedIds.includes(scenario.id) ||
            !cites(scenario, verification.sources).some(word => oldRuleSources.has(word))) return false;
        const supplemental = supplementalScopes.get(scenario.id);
        if (supplemental && !supplemental.some(item => item.rule === `${group}.${id}` && item.roles.includes(role))) return false;
        if (!scenario.steps.some(step => keyOf(step) === `${group}.${id}` &&
            step.actor.roles.includes(role) && !hasRole(step.actor.roles, oldRoles) &&
            step.expect?.status === 'ok' && (group === 'commands' || step.expect.rows?.length))) return false;
        const current = observe(after, scenario, verification.sources, verification.now, afterExtern, readScopes);
        return Boolean(current && current.steps.every(step => step.passed && step.unchanged !== false));
      });
    };
    const unverifiedRoles = next.roles.filter(role=>!oldRoles.includes(role) &&
      !positive.some(e=>e.roles.includes(role) && !hasRole(e.roles,oldRoles)) &&
      !splitRoleInherited(role));
    if (unverifiedRoles.length) blocked(`${group}.${id}`, undefined, 'UNVERIFIED_ROLE', {
      role:unverifiedRoles[0], roles:unverifiedRoles,
      sourceIds:verification.sources.filter(source => source.kind !== 'question' && originals.includes(source.text)).map(source => source.id),
      ...(group==='queries' && {entity:next.entity, fields:[...next.fields]}),
    });
    if (!old) continue;
    const splitReplacements = next.roles.filter(role => !before.contract.roles.includes(role));
    for (const role of old.roles.filter(role=>!next.roles.includes(role))) {
      if (after.contract.roles.includes(role)) {
        if (!checks.some(e=>e.roles.includes(role) && e.expected.code==='ROLE' && (e.change || e.actual === undefined))) blocked(`${group}.${id}`, undefined, 'ROLE_REMOVED');
      } else if (!splitReplacements.length) {
        blocked(`${group}.${id}`, undefined, 'ROLE_REMOVED');
      }
    }
    const predicate = group === 'queries' ? 'where' : 'guard';
    const known = before.contract.entities.find(e => e.id === old.entity)?.fields.map(f => f.id) ?? [];
    const newlyExposed = (next.fields ?? []).filter(field => !old.fields.includes(field) && (known.includes(field) || field.startsWith('_')));
    const exposesColumn = newlyExposed.length > 0;
    if (exposesColumn) {
      const proofsByRole = new Map();
      for (const role of next.roles) {
        const covering = positive.find(e => e.roles.includes(role) &&
          (before.contract.roles.includes(role) ? Boolean(e.change) : true) &&
          newlyExposed.every(field => Array.isArray(e.expected?.rows) && e.expected.rows.some(r => Object.hasOwn(r, field))));
        if (!covering) blocked(`${group}.${id}`, undefined, 'UNVERIFIED_PROJECTION');
        proofsByRole.set(role, covering.scenario);
      }
      verifiedExposedColumns.set(id, { fields: new Set(newlyExposed), proofsByRole });
    }
    const observedRoles=[
      ...checks.map(e=>e.roles),
      ...history.flatMap(({scenarios})=>scenarios.flatMap(({steps})=>steps
        .filter(step=>keyOf(step)===`${group}.${id}`).map(step=>step.actor.roles))),
    ];
    if (lacksPredicateEvidence(old,next,predicate,positive,observedRoles)) blocked(`${group}.${id}`, undefined, 'UNVERIFIED_PREDICATE');
    if (group==='commands' && !isDeepStrictEqual(old.guard,next.guard) &&
      old.guard!==true && next.guard===true && !checks.some(e=>e.change && e.expected.status==='ok')) blocked(`${group}.${id}`, undefined, 'UNVERIFIED_PREDICATE');
    if (group==='queries' && !isDeepStrictEqual(old.where,next.where) && next.where===true &&
      !checks.some(e=>e.change && e.expected.rows?.length)) blocked(`${group}.${id}`, undefined, 'UNVERIFIED_PREDICATE');
  }

  const key = ({initial, steps}) => digest({initial, steps});
  const carried = new Set();
  const existing = new Set(verification.scenarios.map(key));
  const ids = new Set(verification.scenarios.map(s => s.id.toLowerCase()));
  const replaced = [];
  const adaptedCalls = [];
  let held = 0;
  const newContractRoles = after.contract.roles.filter(role => !before.contract.roles.includes(role));
  function remapScenarioRoles(scenario, targetRole) {
    return { ...scenario, steps: scenario.steps.map(step => ({ ...step, actor: {
      ...step.actor,
      roles: [...new Set(step.actor.roles.map(r => after.contract.roles.includes(r) ? r : targetRole))],
    } })) };
  }
  function reuseHistoricalRead(scenario, step, index, actual, queryScope, grants, stepRoles, currentObserved) {
    if (!queryScope || !grants?.length || actual?.status !== 'ok' || !Array.isArray(actual.rows)) return;
    const oldRows = step.expect?.status === 'ok' && Array.isArray(step.expect.rows) ? step.expect.rows : [];
    const oldIds = oldRows.map(row => row._id);
    const actualIds = actual.rows.map(row => row._id);
    if (oldIds.some(id => id === undefined) || actualIds.some(id => id === undefined) ||
        new Set(oldIds).size !== oldIds.length || new Set(actualIds).size !== actualIds.length) return;
    const extras = actualIds.filter(id => !oldIds.includes(id));
    if (!extras.length || extras.length !== grants.length || oldIds.some(id => !actualIds.includes(id))) return;
    const current = currentObserved ?? observe(after, scenario, verification.sources, verification.now, afterExtern, readScopes);
    if (!current) return;
    for (let j = index - 1; j >= 0; j--) {
      const prior = scenario.steps[j];
      if (prior.command) break;
      if (prior.query !== step.query || !isDeepStrictEqual(prior.input ?? {}, step.input ?? {}) ||
          !(isDeepStrictEqual(prior.id, step.id) || prior.id === undefined) ||
          !isDeepStrictEqual([...prior.actor.roles].sort(), stepRoles)) continue;
      const priorActual = current.steps[j]?.actual;
      if (!priorActual || !isDeepStrictEqual(priorActual, prior.expect) || !Array.isArray(prior.expect?.rows)) continue;
      const catalog = new Map(prior.expect.rows.map(row => [row._id, row]));
      if (catalog.size !== prior.expect.rows.length || actualIds.some(id => !catalog.has(id))) continue;
      const rows = actualIds.map(id => catalog.get(id));
      if (!isDeepStrictEqual(oldRows.map(row => rows.find(value => value._id === row._id)),
        rows.filter((_, position) => oldIds.includes(actualIds[position])))) continue;
      const proof = evidence.find(item => item.key === keyOf(step) &&
        isDeepStrictEqual(item.roles, stepRoles) &&
        isDeepStrictEqual(evidenceContexts.get(item)?.actor, step.actor) &&
        grants.every(grant => item.grants?.some(proved =>
          grant.profile === proved.profile && (!grant.reader || proved.reader === grant.reader))));
      if (!proof) continue;
      return { expected:{...step.expect, rows}, proof };
    }
  }
  function exprOnlyRolesAndLiterals(expr) {
    if (expr === null || typeof expr === 'string' || typeof expr === 'boolean' || Number.isSafeInteger(expr)) return true;
    if (!Array.isArray(expr) || typeof expr[0] !== 'string') return false;
    const [op, ...args] = expr;
    if (op === 'actor.hasRole') return true;
    if (['input', 'now', 'row', 'actor.id', 'actor.attr', 'count', 'exists', 'sum'].includes(op)) return false;
    return args.every(exprOnlyRolesAndLiterals);
  }
  function isWriterActorExpr(expr) {
    return Array.isArray(expr) && expr.length === 1 && expr[0] === 'actor.id';
  }
  function inputIndependentVisibility(queryDef, writerCmd, contract) {
    if (!queryDef || queryDef.impl || !writerCmd || writerCmd.impl) return false;
    const insertEffect = writerCmd.effects?.length === 1 && writerCmd.effects[0]?.op === 'insert' &&
      writerCmd.effects[0]?.entity === queryDef.entity ? writerCmd.effects[0] : null;
    if (!insertEffect) return false;
    const entity = contract.entities.find(e => e.id === queryDef.entity);
    if (!entity) return false;
    const isWriterField = field => field === '_createdBy' || isWriterActorExpr(insertEffect.set?.[field]);
    const isRowWriterRef = node => Array.isArray(node) && node.length === 2 && node[0] === 'row' && isWriterField(node[1]);
    const isActorIdRef = node => Array.isArray(node) && node.length === 1 && node[0] === 'actor.id';
    function checkWhere(expr) {
      if (expr === null || typeof expr === 'string' || typeof expr === 'boolean' || Number.isSafeInteger(expr)) return true;
      if (!Array.isArray(expr) || typeof expr[0] !== 'string') return false;
      const [op, ...args] = expr;
      if (op === 'actor.hasRole') return true;
      if ((op === 'eq' || op === 'ne') && args.length === 2 &&
          ((isRowWriterRef(args[0]) && isActorIdRef(args[1])) || (isActorIdRef(args[0]) && isRowWriterRef(args[1])))) {
        return true;
      }
      if (op === 'row') {
        if (args.length !== 1) return false;
        const field = args[0];
        if (['_id', '_rev', '_createdAt', '_createdBy'].includes(field)) return false;
        const schema = entity.fields.find(f => f.id === field);
        if (!schema) return false;
        const written = Object.hasOwn(insertEffect.set ?? {}, field) ? insertEffect.set[field] : (schema.default ?? null);
        return exprOnlyRolesAndLiterals(written);
      }
      if (['input', 'now', 'actor.id', 'actor.attr', 'count', 'exists', 'sum'].includes(op)) return false;
      return args.every(checkWhere);
    }
    return checkWhere(queryDef.where ?? true);
  }
  function rowWriteProvenance(scenario, stepIndex, entity, rowId, readerActor, contract) {
    if ((scenario.initial?.[entity] ?? []).some(r => r._id === rowId)) return { kind: 'initial' };
    let origin = null;
    for (let k = 0; k < stepIndex; k++) {
      const s = scenario.steps[k];
      if (!s?.command || s.expect?.status !== 'ok') continue;
      const cmd = contract.commands.find(c => c.id === s.command);
      if (!cmd) continue;
      if (!origin && !cmd.target && !cmd.impl && s.expect.id === rowId &&
          cmd.effects?.length === 1 && cmd.effects[0]?.op === 'insert' && cmd.effects[0]?.entity === entity) {
        origin = {
          kind: 'created',
          command: s.command,
          writerRoles: [...s.actor.roles].sort(),
          sameActor: s.actor.id === readerActor.id,
        };
        continue;
      }
      if (origin && (cmd.impl ||
          (cmd.target?.entity === entity && s.input?.[cmd.target.by] === rowId) ||
          cmd.effects?.some(e => e.entity === entity && e.op !== 'insert'))) {
        return null;
      }
    }
    return origin;
  }
  function findHidingEvidence(entity, prov, stepRoles, queryKey, queryInput) {
    return evidence.find(item => {
      if (item.anchor || !isDeepStrictEqual(item.roles, stepRoles)) return false;
      if (queryKey && item.key !== queryKey) return false;
      if (!item.key.startsWith('queries.')) return false;
      const qDef = after.contract.queries.find(q => `queries.${q.id}` === item.key);
      if (!qDef || qDef.entity !== entity) return false;
      const writerCmd = after.contract.commands.find(c => c.id === prov.command);
      if (!inputIndependentVisibility(qDef, writerCmd, after.contract)) return false;
      if (item.actual?.status !== 'ok' || !Array.isArray(item.actual.rows) ||
          item.expected?.status !== 'ok' || !Array.isArray(item.expected.rows)) return false;
      const ctx = evidenceContexts.get(item);
      if (!ctx?.scenario || !ctx?.step) return false;
      if (queryInput !== undefined && !isDeepStrictEqual(ctx.step.input ?? {}, queryInput)) return false;
      const afterProofIds = new Set(item.expected.rows.map(r => r?._id));
      const proofHiddenIds = item.actual.rows.map(r => r?._id).filter(id => Number.isSafeInteger(id) && id > 0 && !afterProofIds.has(id));
      return proofHiddenIds.some(proofHid =>
        isDeepStrictEqual(rowWriteProvenance(ctx.scenario, ctx.index, entity, proofHid, ctx.actor, after.contract), prov));
    });
  }
  function narrowedHistoricalRead(scenario, step, index, projected, actual, stepRoles) {
    if (!step.query || step.expect?.status !== 'ok' || actual?.status !== 'ok' ||
        !Array.isArray(step.expect.rows) || !Array.isArray(projected?.rows)) return null;
    const queryDef = after.contract.queries.find(q => q.id === step.query);
    if (!queryDef) return null;
    const oldRows = step.expect.rows;
    const newRows = projected.rows;
    if (newRows.length >= oldRows.length) return null;
    const oldIds = oldRows.map(r => r?._id);
    const newIds = newRows.map(r => r?._id);
    if (oldIds.some(id => !Number.isSafeInteger(id) || id < 1) ||
        newIds.some(id => !Number.isSafeInteger(id) || id < 1) ||
        new Set(oldIds).size !== oldIds.length || new Set(newIds).size !== newIds.length) return null;
    const newIdSet = new Set(newIds);
    // Strict value- and order-preserving subset: retained rows must stay identical and no extra rows may appear.
    if (!isDeepStrictEqual(newRows, oldRows.filter(r => newIdSet.has(r._id)))) return null;
    const hiddenIds = oldIds.filter(id => !newIdSet.has(id));
    if (!hiddenIds.length) return null;
    let matchedProof = null;
    for (const hid of hiddenIds) {
      const prov = rowWriteProvenance(scenario, index, queryDef.entity, hid, step.actor, after.contract);
      // Pre-existing (initial) rows and post-creation modified rows fail closed here so legacy records are never silently dropped.
      if (!prov || prov.kind !== 'created') return null;
      const writerCmd = after.contract.commands.find(c => c.id === prov.command);
      if (!inputIndependentVisibility(queryDef, writerCmd, after.contract)) return null;
      const proof = findHidingEvidence(queryDef.entity, prov, stepRoles, keyOf(step), step.input ?? {});
      if (!proof) return null;
      matchedProof ??= proof;
    }
    return matchedProof ? { expected: projected, proof: matchedProof } : null;
  }
  function narrowedTargetDenial(scenario, step, index, actual, stepRoles) {
    if (!step.command || step.expect?.status !== 'denied' || step.expect?.code !== 'GUARD' ||
        actual?.status !== 'denied' || actual?.code !== 'TARGET' || actual?.ruleId !== step.command) return null;
    const cmd = after.contract.commands.find(c => c.id === step.command);
    if (!cmd?.target?.entity || !cmd.target.by) return null;
    const targetId = step.input?.[cmd.target.by];
    if (!Number.isSafeInteger(targetId) || targetId < 1) return null;
    const prov = rowWriteProvenance(scenario, index, cmd.target.entity, targetId, step.actor, after.contract);
    if (!prov || prov.kind !== 'created') return null;
    const writerCmd = after.contract.commands.find(c => c.id === prov.command);
    const readerQueries = after.contract.queries.filter(q => q.entity === cmd.target.entity && hasRole(stepRoles, q.roles));
    if (!readerQueries.length || !readerQueries.every(q => inputIndependentVisibility(q, writerCmd, after.contract))) return null;
    const directProof = evidence.find(item => {
      if (item.anchor || item.key !== keyOf(step) || !isDeepStrictEqual(item.roles, stepRoles)) return false;
      if (item.actual?.status !== 'denied' || item.actual?.code !== 'GUARD' ||
          item.expected?.status !== 'denied' || item.expected?.code !== 'TARGET') return false;
      const ctx = evidenceContexts.get(item);
      const proofTargetId = ctx?.step?.input?.[cmd.target.by];
      if (!ctx?.scenario || !Number.isSafeInteger(proofTargetId)) return false;
      return isDeepStrictEqual(rowWriteProvenance(ctx.scenario, ctx.index, cmd.target.entity, proofTargetId, ctx.actor, after.contract), prov);
    });
    const proof = directProof ?? findHidingEvidence(cmd.target.entity, prov, stepRoles, null, undefined);
    return proof ? { expected: actual, proof } : null;
  }
  function checkObservedStep(scenario, step, i, observedStep, scopedStep, allowSyntheticRole = false, context,
    ignoredFields = [], capture, currentObserved, stepNumber = i + 1) {
    const {actual, unchanged} = observedStep;
    const projected=projectHistoricalFields(actual,step,before,after,ignoredFields);
    const change = outcomeDelta(step.expect, projected);
    let independent=step.expect, usedAnchor;
    if (unchanged === false && actual.status!=='ok') blocked(scenario.id, stepNumber);
    if (change) {
      if (step.query && step.expect?.status === 'ok' && actual?.status === 'ok' && verifiedExposedColumns.has(step.query)) {
        const exposed = verifiedExposedColumns.get(step.query);
        const nextQuery = after.contract.queries.find(q => q.id === step.query);
        const grantedRoles = step.actor.roles.filter(r => nextQuery?.roles?.includes(r));
        const proofScenario = grantedRoles.length && grantedRoles.every(r => exposed.proofsByRole.has(r))
          ? exposed.proofsByRole.get(grantedRoles[0]) : undefined;
        if (proofScenario && Array.isArray(projected?.rows) && Array.isArray(step.expect?.rows)) {
          const stripped = {
            ...projected,
            rows: projected.rows.map(row => Object.fromEntries(
              Object.entries(row).filter(([k]) => !exposed.fields.has(k)),
            )),
          };
          if (!outcomeDelta(step.expect, stripped)) {
            replaced.push({ scenario: scenario.id, step: stepNumber, by: proofScenario });
            if (capture) capture.push({ step: { ...step, expect: step.expect }, anchorSources: undefined });
            return { ...step, expect: actual };
          }
        }
      }
      if (step.command && actual?.code==='GUARD' && step.expect?.status==='ok') {
        const old=before.contract.commands.find(item=>item.id===step.command);
        const next=after.contract.commands.find(item=>item.id===step.command);
        const missingFields=(next?.input ?? []).filter(field=>!field.required &&
          !Object.hasOwn(field,'default') && !Object.hasOwn(step.input ?? {},field.id) &&
          !(old?.input ?? []).some(prior=>prior.id===field.id)).map(field=>field.id);
        if (missingFields.length) blocked(scenario.id,stepNumber,'INTERFACE_INPUT_UNVERIFIED',{
          operation:`commands.${step.command}`,missingFields,expected:step.expect,actual,
        });
      }
      if (actual?.code === 'TYPE' && step.expect?.status === 'ok') {
        const group = step.command ? 'commands' : 'queries';
        const id = operation(step);
        const old = before.contract[group].find(item => item.id === id);
        const next = after.contract[group].find(item => item.id === id);
        const missingFields = (next?.input ?? []).filter(field => field.required &&
          !Object.hasOwn(field, 'default') && !Object.hasOwn(step.input ?? {}, field.id) &&
          !(old?.input ?? []).some(prior => prior.id === field.id && prior.required && !Object.hasOwn(prior, 'default')))
          .map(field => field.id);
        if (missingFields.length) blocked(scenario.id, stepNumber, 'INTERFACE_INPUT_MISSING', {
          operation:`${group}.${id}`, missingFields, expected:step.expect, actual,
        });
      }
      const stepRoles = [...step.actor.roles].sort();
      const group = step.command ? 'commands' : 'queries';
      const oldRule = before.contract[group].find(item => item.id === operation(step));
      const nextRule = after.contract[group].find(item => item.id === operation(step));
      // ROLE denial in rdl-k/1 depends strictly on (rule.roles, actor.roles), never on actor.id, input values, or prior rows.
      const removedRoleDenial = actual?.status === 'denied' && actual?.code === 'ROLE' &&
        Boolean(oldRule && nextRule && hasRole(stepRoles, oldRule.roles) && !hasRole(stepRoles, nextRule.roles));
      const control={actor:step.actor,context:context ?? outcomeContext(scenario,i),trace:identityTrace(scenario,i)};
      const queryScope = readScopes.get(step.query);
      const grants = grantedReadScopes(queryScope, step, step.expect, actual, scopedStep?.actual, trialReaders);
      const coversGrants = item => grants?.every(grant => item.grants?.some(proved =>
        grant.profile === proved.profile && (!grant.reader || (!proved.reader && !queryScope?.actorLiteral) || grant.reader === proved.reader)));
      const matching = evidence.filter(e => e.key === keyOf(step) &&
        isDeepStrictEqual(e.roles, stepRoles) && (
          (removedRoleDenial && e.expected?.status === 'denied' && e.expected?.code === 'ROLE' && (e.change || e.actual === undefined)) ||
          (allowSyntheticRole && isDeepStrictEqual(e.expected, projected)) ||
          (comparableIdentityContexts(evidenceContexts.get(e),control,before.contract,after.contract) &&
            isDeepStrictEqual(e.change, change))
        ));
      let scopedReadProof;
      if (!matching.length) {
        const reused = reuseHistoricalRead(scenario, step, i, actual, queryScope, grants, stepRoles, currentObserved)
          ?? narrowedHistoricalRead(scenario, step, i, projected, actual, stepRoles)
          ?? narrowedTargetDenial(scenario, step, i, actual, stepRoles);
        if (reused) {
          independent = reused.expected;
          scopedReadProof = { ...reused.proof, expected:reused.expected, anchor:false };
        }
      }
      // Decide newly visible rows before building an outcome diagnostic. Those
      // rows may not be authorized for this reader and must not be sent to a
      // scalar-result review as its observed values.
      if (!scopedReadProof && queryScope && (!grants || grants.length) &&
          (!matching.length || !evidence.some(item =>
            item.key === keyOf(step) && isDeepStrictEqual(item.roles, stepRoles) && coversGrants(item)))) {
        blocked(scenario.id, stepNumber, 'UNVERIFIED_READ_SCOPE');
      }
      if (!matching.length && !scopedReadProof) {
        // A passing, source-cited change to the same operation can signal an
        // intended policy change without proving that it covers this old call.
        // Keep other regressions on their existing diagnostic/recovery path.
        if (evidence.some(item => item.key === keyOf(step) && item.change)) {
          blocked(scenario.id, stepNumber, 'OUTCOME_EVIDENCE_MISSING', {
            operation:keyOf(step), roles:stepRoles, expected:step.expect, actual,
          });
        }
        blocked(scenario.id, stepNumber);
      }
      const proof = scopedReadProof ?? matching.find(coversGrants);
      if (!proof) blocked(scenario.id, stepNumber, 'UNVERIFIED_READ_SCOPE');
      replaced.push({scenario:scenario.id, step:stepNumber, by:proof.scenario});
      independent=proof.expected;
      if (proof.anchor) usedAnchor=proof.words;
    } else held++;
    if (capture) capture.push({step:{...step,expect:independent},anchorSources:usedAnchor});
    return { ...step, expect:actual };
  }
  function checkObservedScenario(scenario, sources, observed, allowSyntheticRole = false, ignoredFields = {}, capture) {
    const oldObserved=observePrior(before, observed.adapted, sources, verification.now, beforeExtern);
    return observed.adapted.steps.map((step, i) =>
      checkObservedStep(observed.adapted, step, i, observed.steps[i], observed.scoped[i], allowSyntheticRole,
        outcomeContext(observed.adapted, i, oldObserved, observed),ignoredFields[i] ?? [],capture,observed));
  }
  function checkReplacedQueryScenario(scenario, sources) {
    // Queries are read-only. Expand each replaced query step into its replacement
    // queries while keeping every command, non-replaced query and denial intact.
    const expandedSteps = [];
    const mapping = [];
    for (const [i, step] of scenario.steps.entries()) {
      if (step.query && replacedQueries.has(step.query)) {
        const targets = replacedQueries.get(step.query).filter(qId => {
          const q = after.contract.queries.find(item => item.id === qId);
          if (!q) return false;
          const allowedInputs = new Set((q.input ?? []).map(f => f.id));
          return Object.keys(step.input ?? {}).every(k => allowedInputs.has(k));
        });
        if (!targets.length) blocked(scenario.id, i + 1, 'QUERY_REMOVED');
        const indices = [];
        for (const qId of targets) {
          indices.push(expandedSteps.length);
          expandedSteps.push({ ...step, query: qId });
        }
        mapping.push({ replaced: true, index: i, step, targets, indices });
      } else {
        mapping.push({ replaced: false, index: i, step, observedIndex: expandedSteps.length });
        expandedSteps.push(step);
      }
    }
    const expanded = { ...scenario, steps: expandedSteps };
    const observed = observe(after, expanded, sources, verification.now, afterExtern, readScopes);
    if (!observed) blocked(scenario.id, undefined, 'PRIOR_OBSERVE_FAILED');
    for (const entry of mapping) {
      if (!entry.replaced) {
        checkObservedStep(scenario, entry.step, entry.index, observed.steps[entry.observedIndex], observed.scoped[entry.observedIndex],
          false, undefined, [], undefined, observed);
        continue;
      }
      const { step, index, targets, indices } = entry;
      const stepRoles = [...step.actor.roles].sort();
      const outcomes = indices.map((pos, j) => ({
        qId: targets[j],
        actual: projectNewFields(observed.steps[pos].actual, expandedSteps[pos], before, after),
      }));
      if (step.expect.status !== 'ok') {
        const allStillDenied = outcomes.every(({ actual }) => actual.status === step.expect.status && actual.code === step.expect.code);
        if (allStillDenied) { held++; continue; }
        const allowedTargets = outcomes.filter(({ actual }) => actual.status === 'ok');
        const proved = allowedTargets.length > 0 && allowedTargets.every(({ qId }) =>
          evidence.some(e => e.key === `queries.${qId}` && isDeepStrictEqual(e.roles, stepRoles) && e.expected.status === 'ok'));
        if (!proved) blocked(scenario.id, index + 1, 'UNVERIFIED_READ_SCOPE');
        const proof = evidence.find(e => targets.some(qId => e.key === `queries.${qId}`) && isDeepStrictEqual(e.roles, stepRoles) && e.expected.status === 'ok');
        replaced.push({ scenario: scenario.id, step: index + 1, by: proof.scenario });
        continue;
      }
      const combined = new Map();
      const combinedScoped = [];
      let anyOk = false;
      for (const [j, { qId, actual }] of outcomes.entries()) {
        if (actual.status !== 'ok' || !Array.isArray(actual.rows)) continue;
        anyOk = true;
        const scopedRows = observed.scoped[indices[j]]?.actual?.rows ?? [];
        for (const [rowIdx, row] of actual.rows.entries()) {
          const rowKey = row._id !== undefined ? `id:${row._id}` : `row:${JSON.stringify(row)}:${rowIdx}`;
          if (!combined.has(rowKey)) {
            combined.set(rowKey, row);
            if (scopedRows[rowIdx]) combinedScoped.push({ qId, row: scopedRows[rowIdx] });
          }
        }
      }
      const unionResult = anyOk ? { status: 'ok', rows: [...combined.values()] } : outcomes[0].actual;
      const change = outcomeDelta(step.expect, unionResult);
      if (!change) { held++; continue; }
      const targetEvidence = evidence.filter(e => targets.some(qId => e.key === `queries.${qId}`) && isDeepStrictEqual(e.roles, stepRoles));
      const needsPositive = Array.isArray(change) && change.includes('more');
      let proof;
      if (needsPositive) {
        const prevIds = new Set((step.expect.rows ?? []).map(r => r._id ?? step.id));
        const grantedScoped = combinedScoped.filter(({ row }) => !prevIds.has(row._id ?? step.id));
        const matchedScenarios = new Set();
        const allGrantedProved = grantedScoped.length > 0 && grantedScoped.every(({ qId, row }) => {
          const queryScope = readScopes.get(qId);
          const [grant] = rowGrantProfiles(queryScope, step, [row], trialReaders) ?? [];
          if (!grant) return false;
          const match = targetEvidence.find(e => e.key === `queries.${qId}` && e.expected.status === 'ok' &&
            e.readProfiles?.some(proved => grant.profile === proved.profile &&
              (!grant.reader || (!proved.reader && !queryScope?.actorLiteral) || grant.reader === proved.reader)));
          if (match) matchedScenarios.add(match.scenario);
          return Boolean(match);
        });
        if (allGrantedProved) proof = { scenario: [...matchedScenarios][0] };
      } else {
        proof = targetEvidence.find(e => e.expected.status === 'ok' || e.expected.code === 'ROLE');
      }
      if (!proof) blocked(scenario.id, index + 1, 'UNVERIFIED_READ_SCOPE');
      replaced.push({ scenario: scenario.id, step: index + 1, by: proof.scenario });
    }
  }
  // Reuse an independently authored input only for the exact same synthetic
  // setup and calls, after actually replaying that evidence. Every old result
  // must still hold; this path cannot authorize a changed business outcome.
  function witnessedInputs(scenario, observed, sources) {
    const needed = new Map();
    for (const [index, step] of scenario.steps.entries()) {
      if ((!step.command && !step.query) || step.expect?.code === 'TYPE' || observed.steps[index]?.actual?.code !== 'TYPE') continue;
      const group = step.command ? 'commands' : 'queries';
      const id = operation(step);
      const old = before.contract[group].find(item => item.id === id);
      const next = after.contract[group].find(item => item.id === id);
      if (!old || !next) continue;
      const fields = (next.input ?? []).filter(field => field.required && !Object.hasOwn(field, 'default') &&
        !Object.hasOwn(step.input ?? {}, field.id) &&
        !(old.input ?? []).some(prior => prior.id === field.id && prior.required && !Object.hasOwn(prior, 'default')));
      if (fields.length) needed.set(index, fields);
    }
    if (!needed.size) return;
    for (const witness of verification.scenarios) {
      if (!verification.passedIds.includes(witness.id) || !cites(witness, verification.sources).some(word => originals.includes(word)) ||
          witness.steps.length !== scenario.steps.length ||
          !isDeepStrictEqual(witness.initial ?? {}, observed.adapted.initial ?? {})) continue;
      const steps = [];
      let matches = true;
      for (const [index, prior] of observed.adapted.steps.entries()) {
        const offered = witness.steps[index];
        if (prior.command !== offered.command || prior.query !== offered.query || prior.id !== offered.id ||
            !isDeepStrictEqual(prior.actor, offered.actor)) { matches = false; break; }
        const oldInput = prior.input ?? {}, newInput = offered.input ?? {}, fields = needed.get(index) ?? [];
        if (Object.keys(oldInput).some(key => !isDeepStrictEqual(oldInput[key], newInput[key])) ||
            Object.keys(newInput).some(key => !Object.hasOwn(oldInput, key) && !fields.some(field => field.id === key)) ||
            fields.some(field => !Object.hasOwn(newInput, field.id) || !validValue(field, newInput[field.id])) ||
            (fields.length && (offered.expect?.status !== prior.expect?.status ||
              offered.expect?.code !== prior.expect?.code))) { matches = false; break; }
        steps.push(fields.length ? { ...prior, input:{ ...oldInput, ...Object.fromEntries(fields.map(field => [field.id, newInput[field.id]])) } } : prior);
      }
      if (!matches) continue;
      const proof = observe(after, witness, verification.sources, verification.now, afterExtern);
      if (!proof || !proof.steps.every(step => step.passed)) continue;
      const adapted = observe(after, { ...observed.adapted, steps }, sources, verification.now, afterExtern, readScopes);
      const firstAdded = Math.min(...needed.keys());
      if (!adapted || adapted.steps.some((result, index) => result.unchanged === false ||
          (index >= firstAdded && !isDeepStrictEqual(scenario.steps[index].expect,
            projectNewFields(result.actual, scenario.steps[index], before, after))))) continue;
      return { observed:adapted, calls:[...needed].map(([index, fields]) => ({scenario:scenario.id,
        step:index + 1, by:witness.id, fields:fields.map(field => field.id)})) };
    }
  }
  // A new operation may require an explicit input and legitimately replace a
  // single old call with several calls. Reuse only a passed independent group
  // with the same successful setup, actor, target and old inputs. The source-
  // reviewed no-input refusal, every group assertion, the old remaining steps,
  // and a common old/final query are all executed on one detached replay.
  function witnessedOperationBridge(scenario, observed, sources) {
    for (const review of verification.preservationOperationReviews ?? []) {
      const allowed=['scenario','step','operation','digest','missingFields','status','code','source','quote'];
      if (!review || Object.keys(review).some(key=>!allowed.includes(key)) || review.scenario!==scenario.id ||
          review.digest!==digest(scenario) || !Number.isSafeInteger(review.step) || review.step<1 ||
          review.step>scenario.steps.length || review.status!=='denied' || review.code!=='GUARD' ||
          typeof review.quote!=='string' || !review.quote.trim()) continue;
      const index=review.step-1, focal=scenario.steps[index], actual=observed.steps[index]?.actual;
      const source=verification.sources.find(item=>item.id===review.source && item.kind!=='question');
      if (!focal.command || focal.expect?.status!=='ok' || review.operation!==keyOf(focal) ||
          actual?.status!=='denied' || actual.code!=='GUARD' || !source?.text.includes(review.quote) ||
          !originals.includes(source.text)) continue;
      const oldRule=before.contract.commands.find(rule=>rule.id===focal.command);
      const newRule=after.contract.commands.find(rule=>rule.id===focal.command);
      const missing=(newRule?.input ?? []).filter(field=>!field.required && !Object.hasOwn(field,'default') &&
        !Object.hasOwn(focal.input ?? {},field.id) && !(oldRule?.input ?? []).some(old=>old.id===field.id)).map(field=>field.id).sort();
      if (!missing.length || !Array.isArray(review.missingFields) ||
          !isDeepStrictEqual(missing,[...review.missingFields].sort())) continue;
      const old=observe(before,scenario,sources,verification.now,beforeExtern);
      if (!old || old.steps.slice(0,index+1).some(step=>!step.passed || step.unchanged===false)) continue;
      const signature=step=>({command:step.command,actor:step.actor,input:step.input ?? {},expect:step.expect});
      const oldWrites=scenario.steps.slice(0,index).filter(step=>step.command && step.expect?.status==='ok').map(signature);
      for (const witness of verification.scenarios) {
        const words=cites(witness,verification.sources).filter(word=>originals.includes(word));
        if (!verification.passedIds.includes(witness.id) || !words.length ||
            !isDeepStrictEqual(scenario.initial ?? {},witness.initial ?? {})) continue;
        const sameCall=step=>step.command===focal.command && isDeepStrictEqual(step.actor,focal.actor) &&
          Object.keys(focal.input ?? {}).every(key=>isDeepStrictEqual(step.input?.[key],focal.input[key])) &&
          Object.keys(step.input ?? {}).every(key=>Object.hasOwn(focal.input ?? {},key) || missing.includes(key)) &&
          missing.every(key=>Object.hasOwn(step.input ?? {},key));
        const first=witness.steps.findIndex(sameCall);
        if (first<0 || !isDeepStrictEqual(oldWrites,witness.steps.slice(0,first)
            .filter(step=>step.command && step.expect?.status==='ok').map(signature))) continue;
        const proof=observe(after,witness,verification.sources,verification.now,afterExtern);
        if (!proof || proof.steps.some(step=>!step.passed || step.unchanged===false)) continue;
        const group=witness.steps.slice(first), calls=group.filter(step=>step.command);
        if (!calls.length || calls.some(step=>!sameCall(step)) ||
            !calls.some(step=>step.expect?.status==='ok') || !calls.some(step=>step.expect?.status==='denied')) continue;
        const lastSuccess=group.findLastIndex(step=>step.command && step.expect?.status==='ok');
        const finalReads=group.slice(lastSuccess+1).filter(step=>step.query && step.expect?.status==='ok');
        const common=scenario.steps.find(oldStep=>oldStep.query && oldStep.expect?.status==='ok' && oldStep.expect.rows?.length &&
          finalReads.some(newStep=>newStep.query===oldStep.query && newStep.id===oldStep.id &&
            isDeepStrictEqual(newStep.input ?? {},oldStep.input ?? {}) &&
            isDeepStrictEqual(projectNewFields(newStep.expect,newStep,before,after),oldStep.expect)));
        if (!common) continue;
        const missingCall={...focal,expect:{status:review.status,code:review.code,ruleId:focal.command}};
        const steps=[...scenario.steps.slice(0,index),missingCall,...group,common,...scenario.steps.slice(index+1)];
        const adapted=observe(after,{...scenario,steps},sources,verification.now,afterExtern,readScopes);
        const groupIndices=new Set(group.map((_,i)=>index+1+i));
        if (!adapted || adapted.steps[index]?.unchanged!==true || !adapted.steps[index]?.passed ||
            [...groupIndices].some(i=>!adapted.steps[i]?.passed || adapted.steps[i]?.unchanged===false)) continue;
        return {observed:adapted,groupIndices,words:[source.text,...words],
          call:{scenario:scenario.id,step:index+1,by:witness.id,fields:missing,kind:'operation-group'}};
      }
    }
  }
  function entitiesTouchedByStep(step, contract) {
    const out = new Set();
    if (step.query) {
      const q = contract.queries.find(item => item.id === step.query);
      if (q?.entity) out.add(q.entity);
      if (q?.impl) out.add('*');
    }
    if (step.command) {
      const cmd = contract.commands.find(item => item.id === step.command);
      if (cmd?.target?.entity) out.add(cmd.target.entity);
      for (const eff of cmd?.effects ?? []) if (eff.entity) out.add(eff.entity);
      for (const mod of cmd?.modifies ?? []) out.add(mod.split('.')[0]);
      if (cmd?.impl) out.add('*');
    }
    return out;
  }
  function pushVerifiedScenario(scenario, sources, remapped) {
    if (existing.has(key(remapped))) return;
    existing.add(key(remapped));
    let id = scenario.id;
    while (ids.has(id.toLowerCase())) id = `prior_${id}`;
    ids.add(id.toLowerCase());
    const refs = cites(scenario, sources).flatMap(text => {
      let source = verification.sources.find(s => s.text === text);
      if (source) return [source.id];
      const lines = text.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
      if (lines.length > 1) {
        const parts = lines.map(line => verification.sources.find(s => s.kind !== 'question' && s.text.trim() === line));
        if (parts.every(Boolean)) return parts.map(part => part.id);
      }
      let i = verification.sources.length + 1;
      while (verification.sources.some(s => s.id.toLowerCase() === `s${i}`)) i++;
      source = { id: `s${i}`, text };
      verification.sources.push(source);
      return [source.id];
    });
    verification.scenarios.push({ ...remapped, id, sources: [...new Set(refs)] });
    verification.passedIds.push(id);
  }
  for (const {sources, scenarios, ignoredFields = {}, preservedHistory = false} of history) for (const scenario of scenarios) {
    // Contract fixtures and independently verified fixtures can overlap.
    if (carried.has(key(scenario))) continue;
    carried.add(key(scenario));
    let observed = observe(after, scenario, sources, verification.now, afterExtern, readScopes);
    if (!observed) {
      if (authorizedRemovals.size && scenario.steps.some(step => authorizedRemovals.has(keyOf(step)))) {
        // Only exclude steps whose operation is explicitly in authorizedRemovals.
        // Replay and verify every remaining step with its original 1-based step number,
        // actor, initial rows, denials and unchanged-state checks intact.
        const kept = [];
        const removedOpsSoFar = new Set();
        const touchedEntitiesSoFar = new Set();
        for (const [originalIndex, step] of scenario.steps.entries()) {
          const rk = keyOf(step);
          if (authorizedRemovals.has(rk)) {
            removedOpsSoFar.add(rk);
            if (step.command) {
              for (const ent of entitiesTouchedByStep(step, before.contract)) touchedEntitiesSoFar.add(ent);
            }
            continue;
          }
          kept.push({
            step,
            originalIndex,
            removedOpsBefore: new Set(removedOpsSoFar),
            touchedEntitiesBefore: new Set(touchedEntitiesSoFar),
          });
        }
        if (!kept.length) continue;
        const prunedScenario = { ...scenario, steps: kept.map(item => item.step) };
        const prunedIgnored = Object.fromEntries(kept.map((item, idx) => [idx, ignoredFields[item.originalIndex] ?? []]));
        const prunedObserved = observe(after, prunedScenario, sources, verification.now, afterExtern, readScopes);
        if (!prunedObserved) blocked(scenario.id, undefined, 'PRIOR_OBSERVE_FAILED');
        const oldObserved = observePrior(before, prunedObserved.adapted, sources, verification.now, beforeExtern);
        const capture = [];
        const verifiedSteps = prunedObserved.adapted.steps.map((step, idx) => {
          const entry = kept[idx];
          const origStepNum = entry.originalIndex + 1;
          const observedStep = prunedObserved.steps[idx];
          const scopedStep = prunedObserved.scoped[idx];
          const stepCtx = outcomeContext(prunedObserved.adapted, idx, oldObserved, prunedObserved);
          const projected = projectHistoricalFields(observedStep.actual, step, before, after, prunedIgnored[idx]);
          const delta = outcomeDelta(step.expect, projected);
          const stepEnts = entitiesTouchedByStep(step, after.contract);
          const dependsOnRemoved = entry.removedOpsBefore.size > 0 && (
            entry.touchedEntitiesBefore.has('*') ||
            [...stepEnts].some(ent => ent === '*' || entry.touchedEntitiesBefore.has(ent))
          );
          if (observedStep.unchanged === false && observedStep.actual.status !== 'ok') {
            blocked(scenario.id, origStepNum);
          }
          if (delta && dependsOnRemoved) {
            const stepRoles = [...step.actor.roles].sort();
            const queryScope = readScopes.get(step.query);
            const grants = grantedReadScopes(queryScope, step, step.expect, observedStep.actual, scopedStep?.actual, trialReaders);
            const coversGrants = item => !grants || grants.every(grant => item.grants?.some(proved =>
              grant.profile === proved.profile && (!grant.reader || (!proved.reader && !queryScope?.actorLiteral) || grant.reader === proved.reader)));
            const sameContextProof = evidence.find(e => {
              if (e.key !== keyOf(step) || !isDeepStrictEqual(e.roles, stepRoles)) return false;
              if (!isDeepStrictEqual(e.expected, projected)) return false;
              const ec = evidenceContexts.get(e);
              if (!ec) return false;
              if (!isDeepStrictEqual(ec.actor, step.actor)) return false;
              if (!isDeepStrictEqual(ec.context, stepCtx)) return false;
              return coversGrants(e);
            });
            if (!sameContextProof) {
              blocked(scenario.id, origStepNum, 'REMOVAL_DEPENDENT_EVIDENCE_MISSING', {
                operation: keyOf(step),
                removedOperations: [...entry.removedOpsBefore],
                expected: step.expect,
                actual: observedStep.actual,
              });
            }
            replaced.push({ scenario: scenario.id, step: origStepNum, by: sameContextProof.scenario });
            capture.push({ step: { ...step, expect: sameContextProof.expected } });
            return { ...step, expect: observedStep.actual };
          }
          return checkObservedStep(
            prunedObserved.adapted, step, idx, observedStep, scopedStep, false,
            stepCtx, prunedIgnored[idx], capture, prunedObserved, origStepNum,
          );
        });
        pushVerifiedScenario(scenario, sources, { ...prunedObserved.adapted, steps: verifiedSteps });
        continue;
      }
      const usesRemovedRole = scenario.steps.some(step => step.actor.roles.some(role => !after.contract.roles.includes(role)));
      const usesReplacedQuery = scenario.steps.some(step => step.query && replacedQueries.has(step.query));
      if (usesRemovedRole && newContractRoles.length) {
        const candidates = newContractRoles.filter(role => evidence.some(e => e.roles.includes(role) && e.expected.status === 'ok'));
        if (!candidates.length) blocked(scenario.id, undefined, 'ROLE_REMOVED');
        const ruleForStep = step => {
          if (step.command) return after.contract.commands.find(item => item.id === step.command);
          if (step.query) {
            const direct = after.contract.queries.find(item => item.id === step.query);
            if (direct) return direct;
            const ids = replacedQueries.get(step.query) ?? [];
            const replacements = ids.map(qId => after.contract.queries.find(item => item.id === qId)).filter(Boolean);
            return replacements.length ? { roles: [...new Set(replacements.flatMap(q => q.roles))] } : undefined;
          }
          return undefined;
        };
        const positiveRemovedSteps = scenario.steps.filter(step =>
          step.expect?.status === 'ok' && step.actor.roles.some(role => !after.contract.roles.includes(role)));
        const fullCandidates = candidates.filter(role =>
          positiveRemovedSteps.every(step => ruleForStep(step)?.roles?.includes(role)));
        if (fullCandidates.length) {
          for (const role of fullCandidates) {
            const variant = remapScenarioRoles(scenario, role);
            if (usesReplacedQuery) {
              checkReplacedQueryScenario(variant, sources);
              continue;
            }
            const remappedObserved = observe(after, variant, sources, verification.now, afterExtern, readScopes);
            if (!remappedObserved) blocked(scenario.id, undefined, 'PRIOR_OBSERVE_FAILED');
            checkObservedScenario(variant, sources, remappedObserved, true);
          }
          continue;
        }
        // Non-1:1 duty split: no single new role covers every positive step in the
        // historical scenario. Map each step with a removed role to its authorized
        // verified successor role while keeping all assertions and denials intact.
        const actorPreferred = new Map();
        const remappedSteps = scenario.steps.map(step => {
          if (!step.actor.roles.some(role => !after.contract.roles.includes(role))) return step;
          const rule = ruleForStep(step);
          const eligible = step.expect?.status === 'denied' && step.expect?.code === 'ROLE'
            ? candidates.filter(role => !rule?.roles?.includes(role))
            : candidates.filter(role => rule?.roles?.includes(role));
          if (!eligible.length) blocked(scenario.id, undefined, 'ROLE_REMOVED');
          const preferred = actorPreferred.get(step.actor.id);
          const chosen = preferred && eligible.includes(preferred) ? preferred : eligible[0];
          if (!preferred) actorPreferred.set(step.actor.id, chosen);
          return { ...step, actor: {
            ...step.actor,
            roles: [...new Set(step.actor.roles.map(r => after.contract.roles.includes(r) ? r : chosen))],
          } };
        });
        const variant = { ...scenario, steps: remappedSteps };
        if (usesReplacedQuery) {
          checkReplacedQueryScenario(variant, sources);
          continue;
        }
        const remappedObserved = observe(after, variant, sources, verification.now, afterExtern, readScopes);
        if (!remappedObserved) blocked(scenario.id, undefined, 'PRIOR_OBSERVE_FAILED');
        checkObservedScenario(variant, sources, remappedObserved, true);
        continue;
      }
      if (usesReplacedQuery && !usesRemovedRole) {
        checkReplacedQueryScenario(scenario, sources);
        continue;
      }
      blocked(scenario.id, undefined, usesRemovedRole ? 'ROLE_REMOVED' : usesReplacedQuery ? 'QUERY_REMOVED' : 'PRIOR_OBSERVE_FAILED');
    }
    // The host enables this only after an independent review. Reconstruct the
    // whole historical scene and its states, not merely the failing operation.
    // Roles, queries and projected historical fields stay on the normal path.
    const checkpoint = commandCheckpoints && verification.preservationCommandCheckpoints?.find(item =>
      isDeepStrictEqual(item.receipt?.scenario, scenario) && isDeepStrictEqual(item.sources, sources));
    if (checkpoint) {
      if (!isDeepStrictEqual(before.contract.roles, after.contract.roles) ||
          !isDeepStrictEqual(before.contract.queries, after.contract.queries) ||
          Object.values(ignoredFields).some(fields => fields?.length)) {
        blocked(scenario.id, undefined, 'CHECKPOINT_UNSUPPORTED_SCOPE');
      }
      const proof = verifyCommandCheckpointBinding({ previous:before, candidate:after, scenario, sources, originals,
        beforeExtern, afterExtern });
      if (proof.changed) {
        held += proof.held;
        for (const saved of checkpoint.receipt.checkpoints.filter(item => item.probe)) {
          replaced.push({ scenario:scenario.id, step:saved.step, by:'independent-checkpoint' });
        }
        continue;
      }
    }
    const narrowed = adaptPreservationInputs({ before:before.contract, after:after.contract, scenario, sources,
      verification, originals, beforeExtern, afterExtern, authorizeInputAuthority,
      canRename:(old, next) => identityRenamingSafe(old) && identityRenamingSafe(next) });
    if (narrowed) {
      observed = observe(after,narrowed.scenario,sources,verification.now,afterExtern,readScopes);
      if (!observed) blocked(scenario.id,undefined,'PRIOR_OBSERVE_FAILED');
      adaptedCalls.push(...narrowed.calls);
    }
    const bridged=narrowed ? undefined : witnessedOperationBridge(scenario,observed,sources);
    if (bridged) { observed=bridged.observed; adaptedCalls.push(bridged.call); }
    const witnessed = bridged || narrowed ? undefined : witnessedInputs(scenario, observed, sources);
    if (witnessed) {
      observed = witnessed.observed;
      adaptedCalls.push(...witnessed.calls);
    }
    const capture=[];
    const steps = bridged ? observed.adapted.steps.map((step,i)=>{
      if (bridged.groupIndices.has(i)) {
        if (!observed.steps[i].passed || observed.steps[i].unchanged===false) blocked(scenario.id,i+1);
        held++; capture.push({step}); return step;
      }
      const oldObserved=observePrior(before,observed.adapted,sources,verification.now,beforeExtern);
      return checkObservedStep(observed.adapted,step,i,observed.steps[i],observed.scoped[i],false,
        outcomeContext(observed.adapted,i,oldObserved,observed),ignoredFields[i] ?? [],capture,observed);
    }) : checkObservedScenario(scenario, sources, observed, false, ignoredFields, capture);
    if (bridged) capture.push({step:undefined,anchorSources:bridged.words});
    if (narrowed) capture.push({step:undefined,anchorSources:narrowed.words});
    if (preservedHistory || capture.some(item=>item.anchorSources?.length)) {
      // Keep independent historical assertions and source-derived changes;
      // candidate-only columns are observations, not test expectations.
      const ignored=structuredClone(ignoredFields);
      for (const [index,step] of scenario.steps.entries()) {
        if (!step.query) continue;
        const oldQuery=before.contract.queries.find(item=>item.id===step.query);
        const nextQuery=after.contract.queries.find(item=>item.id===step.query);
        const known=new Set(before.contract.entities.find(item=>item.id===oldQuery?.entity)?.fields.map(field=>field.id) ?? []);
        const added=new Set((after.contract.entities.find(item=>item.id===nextQuery?.entity)?.fields ?? [])
          .filter(field=>!known.has(field.id)).map(field=>field.id));
        const fields = (nextQuery?.fields ?? []).filter(field => added.has(field));
        const exposedFields = verifiedExposedColumns.has(step.query) ? [...verifiedExposedColumns.get(step.query).fields] : [];
        const allIgnored = [...new Set([...fields, ...exposedFields])];
        if (allIgnored.length) ignored[index] = [...new Set([...(ignored[index] ?? []), ...allIgnored])];
      }
      const savedSources=structuredClone(sources), refs=[...scenario.sources];
      for (const text of capture.flatMap(item=>item.anchorSources ?? [])) {
        let source=savedSources.find(item=>item.text===text);
        if (!source) {
          let n=savedSources.length+1;
          while (savedSources.some(item=>item.id.toLowerCase()===`h${n}`)) n++;
          source={id:`h${n}`,text}; savedSources.push(source);
        }
        if (!refs.includes(source.id)) refs.push(source.id);
      }
      const saved={sources:savedSources,scenario:{...scenario,sources:refs,steps:capture.map(item=>item.step).filter(Boolean)},
        ignoredFields:ignored};
      verification.preservationHistory ??= [];
      if (!verification.preservationHistory.some(item=>isDeepStrictEqual(item,saved))) verification.preservationHistory.push(saved);
      continue;
    }
    pushVerifiedScenario(scenario, sources, { ...observed.adapted, steps });
  }
  if (roleContinuity.length) verification.roleContinuity = roleContinuity;
  const unreviewedRoles=[...new Set([...(before.verification?.roleContinuityUnreviewed ?? []),
    ...(after.roleContinuityUnreviewed ?? [])])].filter(role=>after.contract.roles.includes(role) &&
      !roleContinuity.some(item=>item.role===role));
  if (unreviewedRoles.length) verification.roleContinuityUnreviewed=unreviewedRoles;
  else delete verification.roleContinuityUnreviewed;
  return { verification, preservation:{ held, replaced, ...(adaptedCalls.length && { adaptedCalls }) }, demonstrated:evidence.filter(item=>item.demonstrated) };
}

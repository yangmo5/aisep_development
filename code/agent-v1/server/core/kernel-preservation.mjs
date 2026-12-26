import { isDeepStrictEqual } from 'node:util';
import { diffRules } from '../../../kernel/gen/change.mjs';
import { validValue } from '../../../kernel/runtime/contract.mjs';
import { systemFields } from '../../../kernel/runtime/expression.mjs';
import { replay, testContract } from '../../../kernel/runtime/replay.mjs';
import { digest } from '../../../kernel/runtime/storage.mjs';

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
export function preserveBusiness(before, after, { originals, beforeExtern, afterExtern, trialReaders = new Set() }) {
  const verification = structuredClone(after.verification);
  const scope = diffRules(before, after);
  const readScopes = readScopeChanges(scope, after.contract);
  const evidence = [];
  for (const scenario of verification.scenarios) {
    const words = cites(scenario, verification.sources).filter(source => originals.includes(source));
    if (!words.length || !verification.passedIds.includes(scenario.id)) continue;
    const observed = observePrior(before, scenario, verification.sources, verification.now, beforeExtern);
    const expanded = scenario.steps.some(step => readScopes.has(step.query))
      ? observe(after, scenario, verification.sources, verification.now, afterExtern, readScopes)?.scoped : undefined;
    scenario.steps.forEach((step, i) => {
      const actual = observed?.steps[i]?.actual;
      const expected = projectNewFields(step.expect, step, before, after);
      const change = actual && outcomeDelta(actual, expected);
      const grants = grantedReadScopes(readScopes.get(step.query), step, actual, step.expect, expanded?.[i].actual, trialReaders);
      const readProfiles = step.query && step.expect?.status === 'ok'
        ? rowGrantProfiles(readScopes.get(step.query), step, expanded?.[i]?.actual?.rows, trialReaders) : undefined;
      evidence.push({ key:keyOf(step), roles:[...step.actor.roles].sort(), expected, change, grants, readProfiles, scenario:scenario.id, actual, words,
        demonstrated:actual && !isDeepStrictEqual(actual,step.expect) });
    });
  }

  const blocked = (rule, step, reason) => {
    throw Object.assign(new Error('BUSINESS_REGRESSION'), { code:'BUSINESS_REGRESSION', diagnostic:{rule, step, reason} });
  };
  const prior = before.verification;
  const history = [{ sources:before.contract.sources, scenarios:before.contract.scenarios },
    ...(prior?.scenarios ? [{ sources:prior.sources, scenarios:prior.scenarios.filter(s => prior.passedIds.includes(s.id)) }] : [])];
  const replacedQueries = new Map();
  for (const {group, id, before:old, after:next} of scope) {
    if (group==='invariants' && old && !next && !hasObservableChange({...old,id},evidence)) blocked(`${group}.${id}`, undefined, 'RULE_REMOVED');
    if (!['queries','commands'].includes(group)) continue;
    const checks = evidence.filter(e => e.key === `${group}.${id}`);
    if (!next) {
      if (group === 'queries' && old) {
        const replacements = after.contract.queries.filter(q => q.entity === old.entity &&
          !before.contract.queries.some(pq => pq.id === q.id) &&
          evidence.some(e => e.key === `queries.${q.id}` && e.expected.status === 'ok' && e.expected.rows?.length));
        if (replacements.length) {
          replacedQueries.set(id, replacements.map(q => q.id));
          continue;
        }
        blocked(`${group}.${id}`, undefined, 'QUERY_REMOVED');
      }
      blocked(`${group}.${id}`, undefined, 'RULE_REMOVED');
    }
    const oldRoles = old?.roles ?? [];
    const positive=checks.filter(e=>e.expected.status==='ok' && (group==='commands' || e.expected.rows?.length));
    for (const role of next.roles.filter(role=>!oldRoles.includes(role))) {
      if (!positive.some(e=>e.roles.includes(role) && !hasRole(e.roles,oldRoles))) blocked(`${group}.${id}`, undefined, 'UNVERIFIED_ROLE');
    }
    if (!old) continue;
    const splitReplacements = next.roles.filter(role => !before.contract.roles.includes(role));
    for (const role of old.roles.filter(role=>!next.roles.includes(role))) {
      if (after.contract.roles.includes(role)) {
        if (!checks.some(e=>e.roles.includes(role) && e.expected.code==='ROLE' && e.change)) blocked(`${group}.${id}`, undefined, 'ROLE_REMOVED');
      } else if (!splitReplacements.length) {
        blocked(`${group}.${id}`, undefined, 'ROLE_REMOVED');
      }
    }
    const predicate = group === 'queries' ? 'where' : 'guard';
    const known = before.contract.entities.find(e => e.id === old.entity)?.fields.map(f => f.id) ?? [];
    const exposesColumn = next.fields?.some(field => !old.fields.includes(field) && (known.includes(field) || field.startsWith('_')));
    if (exposesColumn && next.roles.some(role=>!positive.some(e=>e.roles.includes(role) && e.change))) blocked(`${group}.${id}`, undefined, 'UNVERIFIED_PROJECTION');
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
  let held = 0;
  const newContractRoles = after.contract.roles.filter(role => !before.contract.roles.includes(role));
  function remapScenarioRoles(scenario, targetRole) {
    return { ...scenario, steps: scenario.steps.map(step => ({ ...step, actor: {
      ...step.actor,
      roles: [...new Set(step.actor.roles.map(r => after.contract.roles.includes(r) ? r : targetRole))],
    } })) };
  }
  function checkObservedStep(scenario, step, i, observedStep, scopedStep, allowSyntheticRole = false) {
    const {actual, unchanged} = observedStep;
    const change = outcomeDelta(step.expect, projectNewFields(actual, step, before, after));
    if (unchanged === false && actual.status!=='ok') blocked(scenario.id, i + 1);
    if (change) {
      const stepRoles = [...step.actor.roles].sort();
      const matching = evidence.filter(e => e.key === keyOf(step) &&
        isDeepStrictEqual(e.roles, stepRoles) &&
        (isDeepStrictEqual(e.change, change) || (allowSyntheticRole && isDeepStrictEqual(e.expected, projectNewFields(actual, step, before, after)))));
      if (!matching.length) blocked(scenario.id, i + 1);
      const queryScope = readScopes.get(step.query);
      const grants = grantedReadScopes(queryScope, step, step.expect, actual, scopedStep.actual, trialReaders);
      const proof = matching.find(item => grants?.every(grant => item.grants?.some(proved =>
        grant.profile === proved.profile && (!grant.reader || (!proved.reader && !queryScope?.actorLiteral) || grant.reader === proved.reader))));
      if (!proof) blocked(scenario.id, i + 1, 'UNVERIFIED_READ_SCOPE');
      replaced.push({scenario:scenario.id, step:i + 1, by:proof.scenario});
    } else held++;
    return { ...step, expect:actual };
  }
  function checkObservedScenario(scenario, sources, observed, allowSyntheticRole = false) {
    return observed.adapted.steps.map((step, i) =>
      checkObservedStep(scenario, step, i, observed.steps[i], observed.scoped[i], allowSyntheticRole));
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
        checkObservedStep(scenario, entry.step, entry.index, observed.steps[entry.observedIndex], observed.scoped[entry.observedIndex]);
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
  for (const {sources, scenarios} of history) for (const scenario of scenarios) {
    // Contract fixtures and independently verified fixtures can overlap.
    if (carried.has(key(scenario))) continue;
    carried.add(key(scenario));
    const observed = observe(after, scenario, sources, verification.now, afterExtern, readScopes);
    if (!observed) {
      const usesRemovedRole = scenario.steps.some(step => step.actor.roles.some(role => !after.contract.roles.includes(role)));
      const usesReplacedQuery = scenario.steps.some(step => step.query && replacedQueries.has(step.query));
      if (usesRemovedRole && newContractRoles.length) {
        const candidates = newContractRoles.filter(role => evidence.some(e => e.roles.includes(role) && e.expected.status === 'ok'));
        if (!candidates.length) blocked(scenario.id, undefined, 'ROLE_REMOVED');
        for (const role of candidates) {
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
      if (usesReplacedQuery && !usesRemovedRole) {
        checkReplacedQueryScenario(scenario, sources);
        continue;
      }
      blocked(scenario.id, undefined, usesRemovedRole ? 'ROLE_REMOVED' : usesReplacedQuery ? 'QUERY_REMOVED' : 'PRIOR_OBSERVE_FAILED');
    }
    const steps = checkObservedScenario(scenario, sources, observed);
    const remapped = { ...observed.adapted, steps };
    if (existing.has(key(remapped))) continue;
    existing.add(key(remapped));
    let id = scenario.id;
    while (ids.has(id.toLowerCase())) id = `prior_${id}`;
    ids.add(id.toLowerCase());
    const refs = cites(scenario,sources).map(text => {
      let source = verification.sources.find(s => s.text === text);
      if (!source) {
        let i = verification.sources.length + 1;
        while (verification.sources.some(s => s.id.toLowerCase() === `s${i}`)) i++;
        source = { id:`s${i}`, text };
        verification.sources.push(source);
      }
      return source.id;
    });
    verification.scenarios.push({ ...remapped, id, sources:[...new Set(refs)] });
    verification.passedIds.push(id);
  }
  return { verification, preservation:{ held, replaced }, demonstrated:evidence.filter(item=>item.demonstrated) };
}

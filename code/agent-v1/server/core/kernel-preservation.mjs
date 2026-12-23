import { isDeepStrictEqual } from 'node:util';
import { diffRules } from '../../../kernel/gen/change.mjs';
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

function actorChecks(expr, role) {
  if (!Array.isArray(expr)) return [];
  const mentions = part => Array.isArray(part) && (String(part[0]).startsWith('actor.') || part.slice(1).some(mentions));
  if (expr[0]==='and') return expr.slice(1).flatMap(part=>actorChecks(part,role));
  // Studio provides two independent people for each role. A newly allowed
  // role still needs its own independent positive check.
  if (expr[0]==='not' && expr[1]?.[0]==='actor.hasRole' && expr[1][1]!==role) return [];
  return mentions(expr) ? [digest(expr)] : [];
}

function rowFields(expr) {
  if (!Array.isArray(expr)) return [];
  return expr[0]==='row' ? [expr[1]] : expr.slice(1).flatMap(rowFields);
}

function readScopeChanges(changes, contract) {
  const scopes = new Map();
  for (const {group, id, before, after} of changes) {
    if (group !== 'queries' || !before || !after || ['entity','where','roles','impl']
      .every(key => isDeepStrictEqual(before[key], after[key]))) continue;
    const predicateFields = new Set([...rowFields(before.where), ...rowFields(after.where)]);
    const fields = [...contract.entities.find(entity => entity.id === after.entity).fields, { id:'_createdBy', type:'actor' }]
      .filter(field => ['actor','boolean','enum'].includes(field.type) || predicateFields.has(field.id));
    scopes.set(id, { fields, priorRoles:before.roles });
  }
  return scopes;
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
    const observed = observe(before, scenario, verification.sources, verification.now, beforeExtern);
    const expanded = scenario.steps.some(step => readScopes.has(step.query))
      ? observe(after, scenario, verification.sources, verification.now, afterExtern, readScopes)?.scoped : undefined;
    scenario.steps.forEach((step, i) => {
      const actual = observed?.steps[i].actual;
      const expected = projectNewFields(step.expect, step, before, after);
      const change = actual && outcomeDelta(actual, expected);
      const grants = grantedReadScopes(readScopes.get(step.query), step, actual, step.expect, expanded?.[i].actual, trialReaders);
      evidence.push({ key:keyOf(step), roles:[...step.actor.roles].sort(), expected, change, grants, scenario:scenario.id, actual, words,
        demonstrated:actual && !isDeepStrictEqual(actual,step.expect) });
    });
  }

  const blocked = (rule, step, reason) => {
    throw Object.assign(new Error('BUSINESS_REGRESSION'), { code:'BUSINESS_REGRESSION', diagnostic:{rule, step, reason} });
  };
  for (const {group, id, before:old, after:next} of scope) {
    if (group==='invariants' && old && !next && !hasObservableChange({...old,id},evidence)) blocked(`${group}.${id}`);
    if (!['queries','commands'].includes(group)) continue;
    const checks = evidence.filter(e => e.key === `${group}.${id}`);
    if (!next) blocked(`${group}.${id}`);
    const oldRoles = new Set(old?.roles);
    for (const role of next.roles.filter(role => !oldRoles.has(role))) {
      if (!checks.some(e => e.roles.includes(role) && e.expected.status === 'ok' &&
        (group === 'commands' || e.expected.rows?.length))) blocked(`${group}.${id}`);
    }
    if (!old) continue;
    for (const role of old.roles.filter(role=>!next.roles.includes(role))) {
      if (!checks.some(e=>e.roles.includes(role) && e.expected.code==='ROLE' && e.change)) blocked(`${group}.${id}`);
    }
    const predicate = group === 'queries' ? 'where' : 'guard';
    const known = before.contract.entities.find(e => e.id === old.entity)?.fields.map(f => f.id) ?? [];
    const exposesColumn = next.fields?.some(field => !old.fields.includes(field) && (known.includes(field) || field.startsWith('_')));
    for (const role of next.roles) {
      const nextGates = actorChecks(next[predicate],role);
      const relaxesGate = actorChecks(old[predicate],role).some(gate => !nextGates.includes(gate));
      if ((exposesColumn || relaxesGate) && !checks.some(e => e.roles.includes(role) && e.change && e.expected.status === 'ok' &&
        (group === 'commands' || e.expected.rows?.length))) blocked(`${group}.${id}`);
    }
    if (group==='commands' && !isDeepStrictEqual(old.guard,next.guard) &&
      old.guard!==true && next.guard===true && !checks.some(e=>e.change && e.expected.status==='ok')) blocked(`${group}.${id}`);
    if (group==='queries' && !isDeepStrictEqual(old.where,next.where) && next.where===true &&
      !checks.some(e=>e.change && e.expected.rows?.length)) blocked(`${group}.${id}`);
  }

  const prior = before.verification;
  const history = [{ sources:before.contract.sources, scenarios:before.contract.scenarios },
    ...(prior?.scenarios ? [{ sources:prior.sources, scenarios:prior.scenarios.filter(s => prior.passedIds.includes(s.id)) }] : [])];
  const key = ({initial, steps}) => digest({initial, steps});
  const carried = new Set();
  const existing = new Set(verification.scenarios.map(key));
  const ids = new Set(verification.scenarios.map(s => s.id.toLowerCase()));
  const replaced = [];
  let held = 0;
  for (const {sources, scenarios} of history) for (const scenario of scenarios) {
    // Contract fixtures and independently verified fixtures can overlap.
    if (carried.has(key(scenario))) continue;
    carried.add(key(scenario));
    const observed = observe(after, scenario, sources, verification.now, afterExtern, readScopes);
    if (!observed) blocked(scenario.id);
    const steps = observed.adapted.steps.map((step,i) => {
      const {actual, unchanged} = observed.steps[i];
      const change = outcomeDelta(step.expect, projectNewFields(actual, step, before, after));
      if (unchanged === false && actual.status!=='ok') blocked(scenario.id, i + 1);
      if (change) {
        const matching = evidence.filter(e => e.key === keyOf(step) &&
          isDeepStrictEqual(e.roles, [...step.actor.roles].sort()) && isDeepStrictEqual(e.change,change));
        if (!matching.length) blocked(scenario.id, i + 1);
        const grants = grantedReadScopes(readScopes.get(step.query), step, step.expect, actual, observed.scoped[i].actual, trialReaders);
        const proof = matching.find(item => grants?.every(grant => item.grants?.some(proved =>
          grant.profile === proved.profile && (!grant.reader || grant.reader === proved.reader))));
        if (!proof) blocked(scenario.id, i + 1, 'UNVERIFIED_READ_SCOPE');
        replaced.push({scenario:scenario.id, step:i + 1, by:proof.scenario});
      } else held++;
      return { ...step, expect:actual };
    });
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

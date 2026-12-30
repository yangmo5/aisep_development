import { isDeepStrictEqual as same } from 'node:util';
import { openKernel } from '../../kernel/runtime/runtime.mjs';
import { replay, testContract } from '../../kernel/runtime/replay.mjs';
import { systemFields } from '../../kernel/runtime/expression.mjs';

const equalRoles = (a, b) => same([...a].sort(), [...b].sort());
const has = (object, key) => Object.hasOwn(object ?? {}, key);
const identityExpression = expression => Array.isArray(expression) && (
  (expression[0] === 'actor.id' && expression.length === 1) ||
  (expression[0] === 'actor.attr' && expression.length === 2));
const actorValue = (expression, actor) => expression?.[0] === 'actor.id' && expression.length === 1
  ? actor?.id : expression?.[0] === 'actor.attr' && expression.length === 2 && has(actor?.attrs, expression[1])
    ? actor.attrs[expression[1]] : undefined;
const sourceText = (scenario, sources, originals) => (scenario.sources ?? [])
  .map(id => sources.find(source => source.id === id))
  .filter(source => source && source.kind !== 'question' && originals.includes(source.text))
  .map(source => source.text);

// A temporary inspection query reads the whole state, including rows hidden by
// the public queries. It is never persisted or returned as business evidence.
function auditContract(contract, scenario, sources) {
  const overlaid = testContract(contract, { scenarios: [scenario], sources });
  const taken = new Set(overlaid.queries.map(query => query.id.toLowerCase()));
  const audits = overlaid.entities.map((entity, index) => {
    let id = `preservationAudit${index}`;
    while (taken.has(id.toLowerCase())) id += 'x';
    taken.add(id.toLowerCase());
    return { id, roles: [...overlaid.roles], sources: [overlaid.sources[0].id], entity: entity.id,
      input: [], where: true, fields: [...systemFields.map(field => field.id), ...entity.fields.map(field => field.id)],
      order: [{ field: '_id', direction: 'asc' }] };
  });
  return { contract: { ...overlaid, queries: [...overlaid.queries, ...audits] }, audits };
}

function snapshot(kernel, audits, role) {
  const actor = { id: 'preservation-auditor', roles: [role] };
  return Object.fromEntries(audits.map(query => {
    const result = kernel.query(query.id, actor, {});
    if (result.status !== 'ok') throw new Error('Cannot inspect preservation replay');
    return [query.entity, result.rows];
  }));
}

function renamedRow(row, entity, mapping, overrides = new Map()) {
  const fields = new Set(['_createdBy', ...entity.fields.filter(field => field.type === 'actor').map(field => field.id)]);
  return Object.fromEntries(Object.entries(row).map(([key, value]) => {
    const replacement = overrides.get(JSON.stringify([entity.id, row._id, key]));
    if (replacement && !same(value, replacement.before)) throw new Error('Historical field changed unexpectedly');
    return [key, replacement ? replacement.after : fields.has(key) && mapping.has(value) ? mapping.get(value) : value];
  }));
}

function renamedResult(result, step, contract, mapping, overrides) {
  if (!step.query || !Array.isArray(result?.rows)) return result;
  const query = contract.queries.find(item => item.id === step.query);
  const entity = contract.entities.find(item => item.id === query?.entity);
  return entity ? { ...result, rows: result.rows.map(row => renamedRow(row, entity, mapping, overrides)) } : result;
}

function mappingFor(oldRule, newRule, removed) {
  const mappings = [];
  for (const field of removed) {
    const candidates = [];
    for (const effect of oldRule.effects ?? []) for (const [column, expr] of Object.entries(effect.set ?? {})) {
      if (!same(expr, ['input', field]) || effect.op !== 'insert') continue;
      const replacement = (newRule.effects ?? []).find(next => next.op === effect.op && next.entity === effect.entity);
      const value = replacement?.set?.[column];
      if (identityExpression(value)) candidates.push({ field, entity: effect.entity, column, value });
    }
    if (candidates.length !== 1) return;
    mappings.push(candidates[0]);
  }
  return mappings;
}

function independentWitness({ verification, originals, after, scenario, step, fields, mappings, now, afterExtern, used }) {
  const matches = [];
  for (const witness of verification.scenarios ?? []) {
    const words = sourceText(witness, verification.sources, originals);
    if (!words.length || !(verification.passedIds ?? []).includes(witness.id)) continue;
    let checked;
    try {
      checked = replay(testContract(after, { scenarios: [witness], sources: verification.sources }), undefined,
        { now, externDir: afterExtern }).scenarios[0];
    } catch (error) { if (error.syscall) throw error; continue; }
    if (!checked?.passed || checked.steps.some(result => result.unchanged === false)) continue;
    for (const [index, call] of witness.steps.entries()) {
      if (call.command !== step.command || call.expect?.status !== 'ok' || !equalRoles(call.actor.roles, step.actor.roles) ||
          used.has(call.actor.id) ||
          fields.some(field => has(call.input, field)) ||
          mappings.some(item => actorValue(item.value, call.actor) === undefined)) continue;
      const priorAttrs = step.actor.attrs ?? {}, witnessAttrs = call.actor.attrs ?? {};
      if (Object.entries(priorAttrs).some(([key, value]) => !same(value, witnessAttrs[key]))) continue;
      const id = checked.steps[index].actual.id;
      const read = witness.steps.slice(index + 1).some((entry, offset) => {
        if (!entry.query || entry.expect?.status !== 'ok') return false;
        const query = after.queries.find(item => item.id === entry.query);
        const historicalRead = scenario.steps.some((old, oldIndex) => oldIndex > scenario.steps.indexOf(step) && old.query === entry.query);
        const actual = checked.steps[index + 1 + offset].actual;
        return historicalRead && mappings.every(item => query?.entity === item.entity && query.fields.includes(item.column) &&
          actual.rows?.some(row => row._id === id && same(row[item.column], actorValue(item.value, call.actor))));
      });
      if (read) matches.push({ witness: witness.id, actor: structuredClone(call.actor), words,
        sameValues: mappings.every(item => same(actorValue(item.value, call.actor), step.input[item.field])) });
    }
  }
  return matches.find(item => item.sameValues) ?? matches[0];
}

// Narrow only old command calls with independent, current proof. The removed
// value comes from the witnessed identity, never from the historical input.
// Only the specifically superseded fields of newly inserted rows can differ.
// Every historical step and all rows are replayed.
export function adaptPreservationInputs({ before, after, scenario, sources, verification, originals,
  now = verification?.now, beforeExtern, afterExtern, canRename = () => false, authorizeInputAuthority }) {
  try {
    if (!before || !after || !scenario?.steps?.length || !Array.isArray(originals) || !verification?.sources ||
        !same(before.entities, after.entities) || !before.roles.length || !after.roles.length ||
        [...before.commands, ...before.queries, ...after.commands, ...after.queries].some(rule => rule.impl)) return;
    const changes = new Map();
    for (const step of scenario.steps) {
      if (!step.command) continue;
      const oldRule = before.commands.find(rule => rule.id === step.command);
      const newRule = after.commands.find(rule => rule.id === step.command);
      if (!oldRule || !newRule) return;
      const removed = (oldRule.input ?? []).filter(field => !(newRule.input ?? []).some(next => next.id === field.id)).map(field => field.id);
      const unknown = Object.keys(step.input ?? {}).filter(key => !(newRule.input ?? []).some(field => field.id === key));
      if (!unknown.length) continue;
      if (!removed.length || removed.length > 2 || removed.length >= oldRule.input.length ||
          unknown.some(key => !removed.includes(key)) || removed.some(key => !has(step.input, key)) ||
          (newRule.input ?? []).some(field => {
            const old = oldRule.input.find(prior => prior.id === field.id);
            return !old || !same(old, field);
          })) return;
      const mappings = mappingFor(oldRule, newRule, removed);
      if (!mappings) return;
      // Another public command that accepts input for the same field could
      // silently retain the very authority being removed.
      if (mappings.some(item => [...before.commands, ...after.commands].some(command => command.id !== step.command &&
          (command.effects ?? []).some(effect => effect.entity === item.entity && has(effect.set, item.column) &&
            !same(effect.set[item.column], item.value))))) return;
      changes.set(step.command, { removed, mappings });
    }
    if (!changes.size) return;
    const renames = new Map(), proofByActor = new Map(), proofRecordByActor = new Map(), proofs = new Map(), overrides = new Map();
    for (const step of scenario.steps) {
      const change = changes.get(step.command);
      if (!change || step.expect?.status !== 'ok' || !change.removed.some(field => has(step.input, field))) continue;
      const existing = proofByActor.get(step.actor.id);
      const proof = independentWitness({ verification, originals, after, scenario, step, fields: change.removed,
        mappings: change.mappings, now, afterExtern, used:new Set([...renames.entries()]
          .filter(([id]) => id !== step.actor.id).map(([, id]) => id)) });
      if (!proof || (existing && !same(existing, proof.actor))) return;
      // Only a separately trusted, source-only reviewer may attest the actual
      // change of authority. A passing scenario citing an original statement
      // does not establish that the statement concerns these fields. Without
      // a source-bound independent review the default is to reject.
      const request = { operation:step.command, roles:[...step.actor.roles].sort(),
        mappings:structuredClone(change.mappings), sources:verification.sources.filter(source =>
          source.kind !== 'question' && originals.includes(source.text) && proof.words.includes(source.text)) };
      const review = typeof authorizeInputAuthority === 'function'
        ? authorizeInputAuthority(structuredClone(request)) : undefined;
      const citations = review?.citations ?? request.mappings.map(() => ({source:review?.source, quote:review?.quote}));
      if (!review || review.decision !== 'identity' || review.operation !== request.operation ||
          !same(review.roles, request.roles) || !same(review.mappings, request.mappings) ||
          !Array.isArray(citations) || citations.length !== request.mappings.length || citations.some(citation =>
            typeof citation?.quote !== 'string' || !citation.quote.trim() ||
            !request.sources.find(source => source.id === citation.source)?.text.includes(citation.quote))) return;
      const oldId = step.actor.id, newId = proof.actor.id;
      if (scenario.steps.some(other => other.actor.id === oldId && !same(other.actor, step.actor))) return;
      if (oldId !== newId && (!canRename(before, after) || scenario.steps.some(other => other.actor.id === newId) ||
          JSON.stringify(scenario.initial ?? {}).includes(JSON.stringify(oldId)) ||
          JSON.stringify(scenario.initial ?? {}).includes(JSON.stringify(newId)) ||
          scenario.steps.some(other => Object.values(other.input ?? {}).some(value => value === oldId || value === newId)))) return;
      if ([...renames.values()].includes(newId) && renames.get(oldId) !== newId) return;
      if (!Number.isSafeInteger(step.expect.id) || step.expect.id < 1) return;
      for (const item of change.mappings) {
        if ((scenario.initial?.[item.entity] ?? []).some(row => row._id === step.expect.id)) return;
        const key = JSON.stringify([item.entity, step.expect.id, item.column]);
        if (overrides.has(key)) return;
        overrides.set(key, { before:step.input[item.field], after:actorValue(item.value, proof.actor) });
      }
      renames.set(oldId, newId); proofByActor.set(oldId, proof.actor); proofRecordByActor.set(oldId, proof);
      proofs.set(step.command, proof);
    }
    if ([...changes.keys()].some(id => !proofs.has(id))) return;
    const adapted = { ...scenario, steps: scenario.steps.map(step => {
      const actor = proofByActor.get(step.actor.id) ?? step.actor;
      const change = changes.get(step.command);
      const input = change ? Object.fromEntries(Object.entries(step.input ?? {}).filter(([key]) => !change.removed.includes(key))) : step.input;
      return { ...step, actor: structuredClone(actor), ...(input !== undefined && { input }),
        expect: renamedResult(step.expect, step, before, renames, overrides) };
    }) };
    const oldAudit = auditContract(before, scenario, sources), newAudit = auditContract(after, adapted, sources);
    const oldKernel = openKernel(oldAudit.contract, { scenarioId: scenario.id, now, externDir: beforeExtern });
    try {
      const newKernel = openKernel(newAudit.contract, { scenarioId: adapted.id, now, externDir: afterExtern });
      try {
        const compareState = () => {
          const prior = snapshot(oldKernel, oldAudit.audits, before.roles[0]);
          const current = snapshot(newKernel, newAudit.audits, after.roles[0]);
          for (const entity of before.entities) prior[entity.id] = prior[entity.id].map(row => renamedRow(row, entity, renames, overrides));
          return same(prior, current);
        };
        if (!compareState()) return;
        for (const [index, oldStep] of scenario.steps.entries()) {
          const nextStep = adapted.steps[index], change = changes.get(oldStep.command);
          if (change && change.removed.some(field => has(oldStep.input, field))) {
            const digest = newKernel.stateDigest();
            const extra = { ...nextStep.input, ...Object.fromEntries(change.removed.map(field => [field, oldStep.input[field]])) };
            const rejected = newKernel.command(nextStep.command, nextStep.actor, extra);
            if (rejected.status !== 'invalid' || rejected.code !== 'TYPE' || newKernel.stateDigest() !== digest) return;
          }
          const oldDigest = oldStep.command && oldStep.expect.status !== 'ok' ? oldKernel.stateDigest() : undefined;
          const newDigest = nextStep.command && nextStep.expect.status !== 'ok' ? newKernel.stateDigest() : undefined;
          const previous = oldStep.command ? oldKernel.command(oldStep.command, oldStep.actor, oldStep.input)
            : oldKernel.query(oldStep.query, oldStep.actor, oldStep.input, { id: oldStep.id });
          const current = nextStep.command ? newKernel.command(nextStep.command, nextStep.actor, nextStep.input)
            : newKernel.query(nextStep.query, nextStep.actor, nextStep.input, { id: nextStep.id });
          if (!same(previous, oldStep.expect) || !same(current, nextStep.expect) ||
              !same(renamedResult(previous, oldStep, before, renames, overrides), current) ||
              (oldDigest !== undefined && oldDigest !== oldKernel.stateDigest()) ||
              (newDigest !== undefined && newDigest !== newKernel.stateDigest()) || !compareState()) return;
        }
      } finally { newKernel.close(); }
    } finally { oldKernel.close(); }
    const calls = scenario.steps.flatMap((step, index) => {
      const change = changes.get(step.command);
      return change && change.removed.some(field => has(step.input, field))
        ? [{ scenario: scenario.id, step: index + 1, by: (proofRecordByActor.get(step.actor.id) ?? proofs.get(step.command)).witness,
          fields: change.removed, kind: 'removed-input' }] : [];
    });
    return { scenario: adapted, calls, words: [...new Set([...proofRecordByActor.values()].flatMap(proof => proof.words))] };
  } catch (error) {
    if (error.syscall) throw error;
    return;
  }
}

import { isDeepStrictEqual } from 'node:util';
import { validValue } from '../runtime/contract.mjs';
import { digest } from '../runtime/storage.mjs';

const failure = code => Object.assign(new Error(code), {code});
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Historical controls are selected from the adopted contract or its passed
// independent plan. A duplicate id with different content is ambiguous.
export function findOutcomeAnchor(previous, gap) {
  const historical=[
    ...(previous?.contract?.scenarios ?? []).map(scenario=>({scenario,sources:previous.contract.sources})),
    ...(previous?.verification?.scenarios ?? [])
      .filter(scene=>previous.verification.passedIds?.includes(scene.id))
      .map(scenario=>({scenario,sources:previous.verification.sources})),
    ...(previous?.verification?.preservationHistory ?? [])
      .map(item=>({scenario:item.scenario,sources:item.sources,ignoredFields:item.ignoredFields ?? {}})),
  ];
  const matches=historical.filter(item=>item.scenario.id===gap?.rule);
  if (!matches.length || matches.some(item=>!isDeepStrictEqual(item.scenario,matches[0].scenario))) {
    throw failure('COMPARABLE_CONTROL_UNAVAILABLE');
  }
  const found=matches[0], scene=found.scenario;
  if (!Number.isSafeInteger(gap.step) || gap.step<1 || gap.step>scene.steps.length) {
    throw failure('COMPARABLE_CONTROL_UNAVAILABLE');
  }
  const step=scene.steps[gap.step-1];
  if (!step?.query || gap.operation!==`queries.${step.query}` || step.expect?.status!=='ok' ||
      !Array.isArray(step.expect.rows) || !step.expect.rows.length || !Array.isArray(gap.roles) ||
      !isDeepStrictEqual([...step.actor.roles].sort(),[...gap.roles].sort())) {
    throw failure('COMPARABLE_CONTROL_UNAVAILABLE');
  }
  const ids=step.expect.rows.map(row=>row?._id ?? (step.expect.rows.length===1 ? step.id : undefined));
  if (ids.some(id=>!Number.isSafeInteger(id) || id<1) || new Set(ids).size!==ids.length) {
    throw failure('COMPARABLE_CONTROL_UNAVAILABLE');
  }
  return {...found,step,ids};
}

// The response is a small source-cited patch to old asserted business fields,
// never a full row, identity, changed scope, or an invented new column.
export function applyOutcomeAnchor(previous, gap, anchor, sources) {
  const found=findOutcomeAnchor(previous,gap);
  if (!record(anchor) || anchor.scenario!==gap.rule || anchor.step!==gap.step ||
      anchor.digest!==digest(found.scenario) || !Array.isArray(anchor.changes) || !anchor.changes.length) {
    throw failure('OUTCOME_ANCHOR_INVALID');
  }
  const expected=structuredClone(found.step.expect);
  const query=previous.contract.queries.find(item=>item.id===found.step.query);
  const fields=previous.contract.entities.find(item=>item.id===query?.entity)?.fields ?? [];
  const touched=new Set();
  for (const item of anchor.changes) {
    if (!record(item) || Object.keys(item).some(key=>!['rowId','field','value','source','quote'].includes(key)) ||
        !Object.hasOwn(item,'value') || typeof item.field!=='string' || item.field.startsWith('_') ||
        typeof item.source!=='string' || typeof item.quote!=='string' || !item.quote.trim()) {
      throw failure('OUTCOME_ANCHOR_INVALID');
    }
    const index=found.ids.indexOf(item.rowId), row=expected.rows[index];
    const fieldKey=JSON.stringify([item.rowId,item.field]);
    const column=fields.find(field=>field.id===item.field);
    const source=sources.find(entry=>entry.id===item.source && entry.kind!=='question');
    if (index<0 || !record(row) || !Object.hasOwn(row,item.field) || !column ||
        !validValue(column,item.value) || !source?.text.includes(item.quote) ||
        isDeepStrictEqual(row[item.field],item.value) || touched.has(fieldKey)) {
      throw failure('OUTCOME_ANCHOR_INVALID');
    }
    // An explicitly submitted value is not an incidental calculated result.
    // Preserve it until independent evidence proves the edit itself authorized.
    if ((found.scenario.initial?.[query.entity] ?? []).some(initial=>initial._id===item.rowId &&
          Object.hasOwn(initial,item.field) && isDeepStrictEqual(initial[item.field],row[item.field])) ||
        found.scenario.steps.slice(0,gap.step-1).some(step=>step.command && step.expect?.status==='ok' &&
        Object.hasOwn(step.input ?? {},item.field) && isDeepStrictEqual(step.input[item.field],row[item.field]))) {
      throw failure('OUTCOME_ANCHOR_INPUT_PROTECTED');
    }
    row[item.field]=item.value;
    touched.add(fieldKey);
  }
  return {...found,expected};
}

export function makeOutcomeAnchor(previous, gap, changes, sources) {
  const found=findOutcomeAnchor(previous,gap);
  const anchor={scenario:gap.rule,step:gap.step,operation:gap.operation,roles:[...gap.roles],
    digest:digest(found.scenario),changes:structuredClone(changes)};
  applyOutcomeAnchor(previous,gap,anchor,sources);
  return anchor;
}

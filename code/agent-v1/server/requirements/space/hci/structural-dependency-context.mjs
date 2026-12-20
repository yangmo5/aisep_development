// Read-only model context for staged drafting. The accepted components remain
// intact for candidate validation, persistence, and subsequent scope checks.
import {structuralComponentKey} from './fragment-structural-targets.mjs';

export const structuralSchemaKinds = new Set(['entity', 'field', 'default', 'term',
  'fragment-entity', 'fragment-field', 'fragment-default', 'fragment-term']);
export const structuralComponentReference = ({kind, objectId, parentId}) =>
  ({kind, objectId, ...(parentId === undefined ? {} : {parentId})});

const list = value => Array.isArray(value) ? value : [];
const pick = (value, keys) => Object.fromEntries(keys.filter(key => value?.[key] !== undefined).map(key => [key, value[key]]));
const signatureKeys = ['name', 'label', 'description', 'text', 'sourceRefs', 'entityId', 'allowedRoles', 'inputFields',
  'valueType', 'nullable', 'nonEmpty', 'members', 'resultType', 'rowVariable', 'orderBy', 'window', 'targetId', 'scenarioIds', 'objectRefs'];
const actionKinds = new Set(['action', 'fragment-action']);
const expressionKinds = new Set([...actionKinds, 'query', 'fragment-query', 'model-constraint',
  'fragment-model-constraint', 'space-constraint']);

function conciseLiteral(node) {
  if (node?.op !== 'literal') return undefined;
  const {value, valueType} = node;
  // Business state tokens and scalar boundaries fit here. Raw records, lists
  // and long literal text still belong to the native AST.
  const scalar = value === null || typeof value === 'boolean' || Number.isSafeInteger(value)
    || (typeof value === 'string' && value.length <= 256);
  return scalar ? {value, valueType: pick(valueType, ['kind', 'unit', 'enumId', 'entityId'])} : undefined;
}

function fieldBinding(node) {
  if (node?.op === 'field' && typeof node.id === 'string') return {fieldId: node.id};
  if (node?.op === 'get' && typeof node.fieldId === 'string') return {recordFieldId: node.fieldId,
    ...(node.record?.op === 'variable' ? {variable: node.record.name} : {})};
  return undefined;
}

function expressionReferences(expressions) {
  const readFieldIds = new Set(), readRecordFieldIds = new Set(), testedRoleIds = new Set(), bindings = new Set();
  const checks = new Map();
  let usesActorId = false;
  const pending = [...expressions];
  const addCheck = (field, operator, literal, fieldSide) => {
    const binding = fieldBinding(field), scalar = conciseLiteral(literal);
    if (!binding || !scalar) return;
    const check = {...binding, operator, ...scalar, ...(fieldSide ? {fieldSide} : {})};
    checks.set(JSON.stringify(check), check);
  };
  while (pending.length) {
    const node = pending.pop();
    if (!node || typeof node !== 'object' || node.op === 'literal') continue;
    if (node.op === 'field' && typeof node.id === 'string') readFieldIds.add(node.id);
    if (node.op === 'get' && typeof node.fieldId === 'string') readRecordFieldIds.add(node.fieldId);
    if (node.op === 'hasRole' && typeof node.roleId === 'string') testedRoleIds.add(node.roleId);
    if (node.op === 'actorId') usesActorId = true;
    if (node.op === 'variable' && typeof node.name === 'string') bindings.add(node.name);
    if (typeof node.as === 'string') bindings.add(node.as);
    if (node.op === 'compare') {
      addCheck(node.left, node.operator, node.right);
      addCheck(node.right, node.operator, node.left, 'right');
    }
    if (node.op === 'in') for (const option of list(node.options)) addCheck(node.arg, 'in', option);
    for (const [key, child] of Object.entries(node)) {
      if (key !== 'valueType' && key !== 'elementType' && child && typeof child === 'object') pending.push(child);
    }
  }
  return {
    ...(readFieldIds.size ? {readFieldIds: [...readFieldIds]} : {}),
    ...(readRecordFieldIds.size ? {readRecordFieldIds: [...readRecordFieldIds]} : {}),
    ...(testedRoleIds.size ? {testedRoleIds: [...testedRoleIds]} : {}),
    ...(bindings.size ? {bindings: [...bindings]} : {}),
    ...(usesActorId ? {usesActorId} : {}),
    ...(checks.size ? {literalChecks: [...checks.values()]} : {}),
  };
}

function literalWrites(effects) {
  const writes = new Map();
  for (const effect of effects) {
    if (typeof effect?.fieldId !== 'string') continue;
    const pending = [{node: effect.value, recordPath: []}];
    while (pending.length) {
      const {node, recordPath} = pending.pop();
      if (!node || typeof node !== 'object') continue;
      const literal = conciseLiteral(node);
      if (literal) {
        const write = {fieldId: effect.fieldId, ...(recordPath.length ? {recordPath} : {}), ...literal};
        writes.set(JSON.stringify(write), write);
      }
      // Follow returned values only. A guard expression's literal is evidence
      // of a check and must never look like a field assignment.
      const values = {if: ['then', 'else'], concat: ['left', 'right'], list: ['items'], map: ['value']}[node.op] ?? [];
      for (const key of values) {
        for (const child of Array.isArray(node[key]) ? node[key] : [node[key]]) pending.push({node: child, recordPath});
      }
      if (node.op === 'record') for (const [key, child] of Object.entries(node.fields ?? {})) {
        pending.push({node: child, recordPath: [...recordPath, key]});
      }
    }
  }
  return [...writes.values()];
}

function componentSignature(kind, value) {
  const signature = pick(value, signatureKeys);
  if (Array.isArray(value?.fields)) signature.fields = value.fields.map(field => pick(field, ['id', 'name', 'valueType', 'nullable', 'nonEmpty']));
  if (Array.isArray(value?.steps)) signature.steps = value.steps.map(step => ({
    ...pick(step, ['id', 'label', 'kind', 'actionId', 'queryId', 'actorId', 'actorRoles', 'actorRolesByAction', 'inputFrom']),
    ...(step?.expect?.status ? {expectedStatus: step.expect.status} : {}),
  }));
  if (!expressionKinds.has(kind)) return signature;

  const effects = list(value?.effects), notices = list(value?.notices);
  const roots = [value?.guard, value?.source, value?.visibility, value?.predicate, value?.projection, value?.condition,
    ...effects.map(effect => effect?.value), ...notices.flatMap(notice => [notice?.condition, notice?.message])];
  Object.assign(signature, expressionReferences(roots));
  if (Array.isArray(value?.effects)) {
    signature.writeFieldIds = [...new Set(effects.map(effect => effect?.fieldId).filter(id => typeof id === 'string'))];
    const literals = literalWrites(effects);
    if (literals.length) signature.literalWrites = literals;
  }
  if (notices.length) signature.notices = notices.map(notice => ({...pick(notice, ['status']),
    ...(conciseLiteral(notice?.message) ? {literalMessage: notice.message.value} : {})}));
  return signature;
}

const MAX_BASE_FIELD_CONTEXT_CHARS = 4096;

export function readStructuralBaseFieldTypes(space, workset) {
  const known = new Set(), preferred = new Set();
  for (const {kind, id, ast} of workset.objects) {
    if (kind === 'field' && ast?.valueType) known.add(id);
    if (kind === 'entity') for (const field of list(ast?.fields)) if (field.valueType) known.add(field.id);
    if (!expressionKinds.has(kind)) continue;
    const signature = componentSignature(kind, ast);
    for (const fieldId of [...list(signature.readFieldIds), ...list(signature.writeFieldIds)]) preferred.add(fieldId);
  }
  const fields = [], related = [];
  for (const entity of space.base.model.entities) for (const field of entity.fields) {
    if (known.has(field.id)) continue;
    const entry = {id: field.id, entityId: entity.id, ...pick(field, ['valueType', 'nullable', 'nonEmpty'])};
    (preferred.has(field.id) ? related : fields).push(entry);
  }
  const result = [];
  let chars = 2;
  for (const entry of [...related, ...fields]) {
    const length = JSON.stringify(entry).length + Number(result.length > 0);
    // Never truncate the native type of a record or its members.
    if (chars + length > MAX_BASE_FIELD_CONTEXT_CHARS) continue;
    result.push(entry);
    chars += length;
  }
  return result;
}

function namesComponent(diagnostic, component, index) {
  const pathIndex = typeof diagnostic?.path === 'string' && diagnostic.path.match(/^\/changes\/(\d+)(?:\/|$)/);
  if (pathIndex && Number(pathIndex[1]) === index) return true;
  if (!diagnostic || (diagnostic.parentId && diagnostic.parentId !== component.parentId)) return false;
  const kind = diagnostic.componentKind ?? diagnostic.kind;
  if (kind && kind !== component.kind) return false;
  const ids = [...list(diagnostic.objectIds), diagnostic.objectId, diagnostic.actionId, diagnostic.queryId,
    diagnostic.trajectoryId, diagnostic.componentId].filter(id => typeof id === 'string');
  return ids.includes(component.objectId) || ids.includes(component.id);
}

export function projectStructuralDependencyContext(changes, {stage, components = [], diagnostics = []}) {
  const requested = new Set(components.map(structuralComponentKey));
  return changes.map((change, index) => {
    const reference = structuralComponentReference(change);
    if (requested.has(structuralComponentKey(change)) || diagnostics.some(diagnostic => namesComponent(diagnostic, change, index))
      || (stage === 'components' && structuralSchemaKinds.has(change.kind))) return {...reference, ast: change.value};
    return {...reference, signature: componentSignature(change.kind, change.value)};
  });
}

import {inspectJSON} from '../../../dsl/schema.mjs';
import {canonicalHash, canonicalize} from '../../identity.mjs';
import {validateExpressionV2} from '../../value-language-v2.mjs';

class RetryPayloadError extends Error {
  constructor(status, diagnostics) {
    super(diagnostics[0].message);
    this.status = status;
    this.diagnostics = diagnostics;
  }
}

function stop(status, code, path, message) {
  throw new RetryPayloadError(status, [{code, path, message}]);
}

const invalid = (path, message) => stop('invalid', 'RETRY_PAYLOAD_INVALID', path, message);
const unsupported = (path, message) => stop('unsupported', 'RETRY_PAYLOAD_UNSUPPORTED', path, message);
const field = id => ({op: 'field', id});
const isField = (expression, id) => expression?.op === 'field' && expression.id === id;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const bool = {kind: 'bool'};
const text = {kind: 'text'};
const keyOrder = (left, right) => left.id < right.id ? -1 : Number(left.id > right.id);

function normalizeType(type) {
  if (type.kind === 'list') return {...type, elementType: normalizeType(type.elementType)};
  if (type.kind === 'record') return {...type, fields: [...type.fields].sort(keyOrder)
    .map(entry => ({...entry, valueType: normalizeType(entry.valueType)}))};
  return type;
}

function checkExpression(expression, symbols, path, expected, status = 'invalid') {
  const checked = validateExpressionV2(expression, {symbols});
  if (checked.diagnostics.length) {
    const diagnostics = checked.diagnostics.map(item => ({code: item.code, path: path + item.path, message: item.message}));
    throw new RetryPayloadError(status, diagnostics);
  }
  if (canonicalize(normalizeType(checked.type.baseType)) !== canonicalize(normalizeType(expected.valueType)) ||
      (checked.type.nullable && !expected.nullable)) {
    stop(status, 'TYPE_MISMATCH', path, "Expression type, unit or nullability differs from its declaration.");
  }
}

function readCommand(command, baseInputs, stateSymbols, path) {
  if (!isObject(command)) invalid(path, "A typed command or a fragment of the same command is required.");
  for (const key of ['inputFields', 'effects', 'notices']) {
    if (Object.hasOwn(command, key) && !Array.isArray(command[key])) invalid(`${path}/${key}`, "An array is required.");
  }
  const inputs = new Map(baseInputs);
  const seen = new Set();
  for (const [index, input] of (command.inputFields ?? []).entries()) {
    const inputPath = `${path}/inputFields/${index}`;
    if (!isObject(input) || typeof input.id !== 'string' || !isObject(input.valueType) ||
        typeof input.nullable !== 'boolean' || typeof input.nonEmpty !== 'boolean' || seen.has(input.id) || stateSymbols.has(input.id)) {
      invalid(inputPath, "Command inputs must be distinct, unique typed declarations.");
    }
    seen.add(input.id);
    if (inputs.has(input.id) && canonicalize(inputs.get(input.id)) !== canonicalize(input)) {
      invalid(inputPath, "The fragment redefines a base-command input type.");
    }
    inputs.set(input.id, input);
  }
  const symbols = new Map([...stateSymbols, ...[...inputs].map(([id, input]) => [id, {...input, kind: 'field'}])]);
  const guard = `${path}/guard`;
  if (command.guard != null) checkExpression(command.guard, symbols, guard, {valueType: bool});
  const effects = new Map();
  for (const [index, effect] of (command.effects ?? []).entries()) {
    const effectPath = `${path}/effects/${index}`;
    const target = stateSymbols.get(effect?.fieldId);
    if (!isObject(effect) || target?.kind !== 'field' || effects.has(effect.fieldId)) {
      invalid(effectPath, "Effects must bind to unique existing state fields.");
    }
    checkExpression(field(effect.fieldId), stateSymbols, `${effectPath}/value`, target);
    checkExpression(effect.value, symbols, `${effectPath}/value`, target);
    effects.set(effect.fieldId, {expression: effect.value, path: `${effectPath}/value`});
  }
  for (const [index, notice] of (command.notices ?? []).entries()) {
    const noticePath = `${path}/notices/${index}`;
    if (!isObject(notice) || !['allowed', 'denied'].includes(notice.status)) invalid(noticePath, "Notice status must be allowed or denied.");
    if (notice.condition != null) checkExpression(notice.condition, symbols, `${noticePath}/condition`, {valueType: bool});
    checkExpression(notice.message, symbols, `${noticePath}/message`, {valueType: text});
  }
  return {command, path, inputs, symbols, effects};
}

function equalities(expression, context, inputs) {
  if (expression?.op !== 'some' || !isField(expression.collection, context.historyFieldId)) return null;
  const pairs = new Map();
  for (const {expression: term} of conjuncts(expression.predicate)) {
    if (term.op !== 'compare' || term.operator !== 'eq') return null;
    const [row, input] = term.right.op === 'get' ? [term.right, term.left] : [term.left, term.right];
    if (row.op !== 'get' || row.record.op !== 'variable' || row.record.name !== expression.as || input.op !== 'field' ||
        !inputs.has(input.id) || pairs.has(row.fieldId)) return null;
    pairs.set(row.fieldId, input.id);
  }
  return pairs;
}

function conjuncts(expression, path = '') {
  return expression?.op === 'all' ? expression.args.flatMap((term, index) => conjuncts(term, `${path}/args/${index}`)) : [{expression, path}];
}

const subset = (left, right) => !!left && !!right && [...left].every(([column, input]) => right.get(column) === input);
const samePairs = (left, right) => left?.size === right?.size && subset(left, right);

function previousPayload(expression, key, context, inputs) {
  const pairs = equalities(expression, context, inputs);
  if (!pairs || (pairs.has(context.columnId) && pairs.get(context.columnId) !== context.inputId)) return null;
  pairs.delete(context.columnId);
  return key.size < pairs.size && subset(key, pairs) && ![...pairs.values()].includes(context.inputId) ? pairs : null;
}

function splitIf(expression) {
  if (expression?.op !== 'if') return null;
  if (expression.condition.op === 'not') {
    return {keyTest: expression.condition.arg, present: expression.else, absent: expression.then, presentKey: 'else'};
  }
  return {keyTest: expression.condition, present: expression.then, absent: expression.else, presentKey: 'then'};
}

function readsHistory(expression, context) {
  if (!isObject(expression) && !Array.isArray(expression)) return false;
  if (isField(expression, context.historyFieldId)) return true;
  if (expression.op === 'literal') return false;
  return Object.values(expression).some(child => readsHistory(child, context));
}

function exactDeniedPayload(condition, key, context, inputs) {
  const direct = previousPayload(condition, key, context, inputs);
  if (direct) return {sample: condition, payload: direct};

  // A matching payload row also witnesses the same key on the same history.
  const terms = conjuncts(condition);
  if (terms.length !== 2) return null;
  const keyIndex = terms.findIndex(({expression}) => samePairs(equalities(expression, context, inputs), key));
  if (keyIndex < 0) return null;
  const sample = terms[1 - keyIndex].expression;
  const payload = previousPayload(sample, key, context, inputs);
  return payload ? {sample, payload} : null;
}

function deniedPayload(key, notices, context, inputs, path) {
  const denied = notices.filter(notice => notice.status === 'denied' && notice.condition);
  const candidates = denied.map(notice => exactDeniedPayload(notice.condition, key, context, inputs))
    .filter(entry => entry && denied.some(other => {
      const terms = conjuncts(other.condition).map(term => term.expression);
      return terms.some(term => samePairs(equalities(term, context, inputs), key)) && terms.some(term =>
        term.op === 'not' && samePairs(previousPayload(term.arg, key, context, inputs), entry.payload));
    }));
  if (!candidates.length || candidates.some(entry => !samePairs(entry.payload, candidates[0].payload))) {
    unsupported(path, "A guard rejecting reused historical keys requires paired, consistent exact-retry and payload-conflict notices.");
  }
  return candidates[0];
}

function detectPolicy(info, context, inherited, notices) {
  const {guard, guardMode} = info.command;
  const path = `${info.path}/guard`;
  const terms = conjuncts(guard, path).filter(term => readsHistory(term.expression, context));
  if (!terms.length) {
    if (inherited && guard != null && guardMode === 'replace') unsupported(path, "The alternative guard replaces the base historical-retry guard.");
    return null;
  }
  if (terms.length !== 1) unsupported(path, "The guard contains historical conditions that cannot be jointly proven.");
  const [term] = terms;
  const branch = splitIf(term.expression);
  const key = equalities(branch?.keyTest ?? (term.expression.op === 'not' ? term.expression.arg : null), context, info.inputs);
  if (!key || key.has(context.columnId) || [...key.values()].includes(context.inputId)) {
    unsupported(term.path, "Cannot identify a request key in the same history collection independently of the added field.");
  }

  let policy;
  if (branch) {
    const payloadPath = `${term.path}/${branch.presentKey}`;
    if (readsHistory(branch.absent, context)) unsupported(term.path, "The first-request branch has an additional unrecognized condition on the target history.");
    if (inherited && branch.present.op === 'literal' && branch.present.value === true) {
      policy = {...inherited, key, admission: 'allow', payloadPath, useSample: true};
    } else {
      const payload = previousPayload(branch.present, key, context, info.inputs);
      if (!payload) unsupported(payloadPath, "When a historical key matches, compare the original payload in the same located history row.");
      policy = {key, admission: 'allow', payload, sample: branch.present, payloadPath};
    }
  } else {
    policy = {key, admission: 'deny', ...deniedPayload(key, notices, context, info.inputs, term.path)};
  }
  if (inherited && (policy.admission !== inherited.admission || !samePairs(policy.key, inherited.key) ||
      !samePairs(policy.payload, inherited.payload))) {
    unsupported(term.path, "The alternative historical request key, original payload or reuse behavior differs from the base policy.");
  }
  return policy;
}

function appendedRecord(expression, historyFieldId) {
  if (expression.op !== 'concat' || !isField(expression.left, historyFieldId) || expression.right.op !== 'list' ||
      expression.right.items.length !== 1 || expression.right.items[0].op !== 'record') return null;
  return expression.right.items[0];
}

function checkEffects(info, context, policy, requireHistoryWrite) {
  const {historyFieldId, columnId, inputId} = context;
  if (requireHistoryWrite && !info.effects.has(historyFieldId)) unsupported(`${info.path}/effects`, "The target command does not write history records.");
  for (const [id, {expression, path}] of info.effects) {
    if (id !== historyFieldId && !policy && !readsHistory(expression, context)) continue;
    const branch = splitIf(expression);
    const keepsStateOnReplay = policy && samePairs(equalities(branch?.keyTest, context, info.inputs), policy.key) && isField(branch.present, id);
    if (policy?.admission === 'allow' && !keepsStateOnReplay && !isField(expression, id)) {
      unsupported(path, "Cannot prove that this effect preserves the original state for the same historical key.");
    }
    const freshEffect = keepsStateOnReplay ? branch.absent : expression;
    if (id !== historyFieldId) {
      if (readsHistory(freshEffect, context)) unsupported(path, "The effect contains another condition on the target history.");
      continue;
    }
    const record = appendedRecord(freshEffect, historyFieldId);
    const pairs = [...(policy?.payload ?? []), [columnId, inputId]];
    if (!record || pairs.some(([column, input]) => !isField(record.fields[column], input)) || readsHistory(record, context)) {
      unsupported(path, "Cannot prove that the new record preserves the original input bindings of the request key and payload in the history collection.");
    }
  }
}

function widen(expression, context) {
  const comparison = {op: 'compare', operator: 'eq',
    left: {op: 'get', record: {op: 'variable', name: expression.as}, fieldId: context.columnId}, right: field(context.inputId)};
  const {predicate} = expression;
  const args = predicate.op === 'all' ? [...predicate.args, comparison] : [predicate, comparison];
  return {...expression, predicate: {op: 'all', args}};
}

function replaceAt(root, path, replacement) {
  const keys = path.slice(1).split('/');
  const property = keys.pop();
  const parent = keys.reduce((node, key) => node[key], root);
  parent[property] = structuredClone(replacement);
}

function planRewrite(info, context, policy, stage) {
  const {command, path, inputs} = info;
  const widenAt = (expression, location, kind, force = false) => {
    const pairs = equalities(expression, context, inputs);
    if (!force && pairs.has(context.columnId)) return;
    stage(info, location, kind, pairs.has(context.columnId) ? expression : widen(expression, context));
  };
  if (policy?.payloadPath) widenAt(policy.sample, policy.payloadPath, 'guard', policy.useSample);
  function noticeCondition(expression, path) {
    if (!readsHistory(expression, context)) return;
    if (!policy) unsupported(path, "The history notice condition lacks a verifiable retry guard.");
    if (samePairs(previousPayload(expression, policy.key, context, inputs), policy.payload)) {
      widenAt(expression, path, 'notice');
    } else if (!samePairs(equalities(expression, context, inputs), policy.key)) {
      if (expression.op === 'not') noticeCondition(expression.arg, `${path}/arg`);
      else if (['all', 'any'].includes(expression.op)) expression.args.forEach((arg, index) => noticeCondition(arg, `${path}/args/${index}`));
      else unsupported(path, "The notice condition contains an unrecognized historical key or an incomplete original-payload check.");
    }
  }
  for (const [index, notice] of (command.notices ?? []).entries()) {
    noticeCondition(notice.condition, `${path}/notices/${index}/condition`);
  }
}

/** Transform v2 command data atomically. The runtime evaluator stays in the requirements engine. */
export function extendRetryPayload(options) {
  const {action, variants = [], symbols, historyFieldId, columnId, inputId} = options ?? {};
  const original = {action, variants};
  let beforeHash = null;
  try {
    if (!isObject(options)) invalid('', "Retry-payload transformation parameters are required.");
    const jsonIssues = inspectJSON(original);
    if (jsonIssues.length) throw new RetryPayloadError('invalid', jsonIssues.map(({code, path, message}) => ({code, path, message})));
    try {
      beforeHash = canonicalHash(original);
    } catch (error) {
      invalid('', error.message);
    }
    if (!isObject(action) || typeof action.id !== 'string') invalid('/action', "The base command and its identifier are required.");
    if (!Array.isArray(variants)) invalid('/variants', "An array of fragments for the same command is required.");
    if (!Array.isArray(symbols) || symbols.some(symbol => !isObject(symbol) || typeof symbol.id !== 'string') ||
        new Set(symbols.map(symbol => symbol.id)).size !== symbols.length) invalid('/symbols', "Unique declared state symbols are required.");
    const stateSymbols = new Map(symbols.map(symbol => [symbol.id, symbol]));
    const history = stateSymbols.get(historyFieldId);
    const row = history?.valueType?.elementType;
    const column = Array.isArray(row?.fields) ? row.fields.find(entry => entry?.id === columnId) : null;
    if (history?.kind !== 'field' || history.nullable || history.valueType?.kind !== 'list' || row?.kind !== 'record' ||
        typeof columnId !== 'string' || column?.valueType?.kind !== 'text') {
      invalid('/historyFieldId', "The actual nonempty history-row collection with its added text column is required.");
    }
    checkExpression(field(historyFieldId), stateSymbols, '/historyFieldId', history);
    const context = {historyFieldId, columnId, inputId};
    const base = readCommand(action, [], stateSymbols, '/action');
    const input = base.inputs.get(inputId);
    if (typeof inputId !== 'string' || input?.valueType.kind !== 'text' || (input.nullable && !column.nullable)) {
      invalid('/inputId', "The new command input must be a text declaration compatible with the history column.");
    }
    const overlays = variants.map((variant, index) => {
      const path = `/variants/${index}`;
      if (variant?.id !== action.id) invalid(`${path}/id`, "Fragments must reference the same command.");
      if (Object.hasOwn(variant, 'guardMode') && variant.guardMode !== 'replace') invalid(`${path}/guardMode`, "Unknown guard merge mode.");
      return readCommand(variant, base.inputs, stateSymbols, path);
    });
    const policy = detectPolicy(base, context, null, action.notices ?? []);
    const revised = structuredClone(original);
    const changes = [];
    const stage = (info, path, kind, expression) => {
      checkExpression(expression, info.symbols, path, {valueType: bool}, 'unsupported');
      replaceAt(revised, path, expression);
      changes.push({path, kind});
    };
    checkEffects(base, context, policy, true);
    planRewrite(base, context, policy, stage);
    for (const overlay of overlays) {
      const effectivePolicy = detectPolicy(overlay, context, policy, [...(action.notices ?? []), ...(overlay.command.notices ?? [])]);
      if (effectivePolicy && !policy) unsupported(overlay.path, "The fragment adds a historical-retry policy that is absent from the base command history path.");
      checkEffects(overlay, context, effectivePolicy ?? policy, false);
      planRewrite(overlay, context, effectivePolicy ?? (policy && {...policy, payloadPath: undefined}), stage);
    }
    const status = changes.length ? 'extended' : policy ? 'unchanged' : 'not_found';
    const diagnostics = status === 'not_found' ? [{code: 'RETRY_POLICY_NOT_FOUND', path: '/action', message: "No request-retry policy was found for the target history collection."}] : [];
    return {status, ...revised, beforeHash, afterHash: canonicalHash(revised), diagnostics, changes};
  } catch (error) {
    if (!(error instanceof RetryPayloadError)) throw error;
    return {status: error.status, ...original, beforeHash, afterHash: beforeHash, diagnostics: error.diagnostics, changes: []};
  }
}

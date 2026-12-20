import {inspectTargetRowSelector, isCanonicalRowAppend} from './target-row-selector.mjs';

// Civil days have no instant or UTC offset. Never let Date.parse guess the
// locale, roll February into March, or shift the day in the host time zone.
function calendarKey(value, symbolic) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  // A text day key can also denote a recurring weekday. Keep that distinct
  // from a dated observation rather than assigning it a week of our choosing.
  if (symbolic && /^(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:周|星期)[一二三四五六日天])$/iu.test(text)) return text;
  const parts = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/u.exec(text)
    ?? /^(\d{4})(年)(\d{1,2})月(\d{1,2})日$/u.exec(text);
  if (!parts) return null;
  const year = Number(parts[1]), month = Number(parts[3]), day = Number(parts[4]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (!year || !month || month > 12 || !day || day > days[month - 1]) return null;
  return `${parts[1]}-${parts[3].padStart(2, '0')}-${parts[4].padStart(2, '0')}`;
}

const terms = expr => expr?.op === 'all' ? expr.args.flatMap(terms) : expr ? [expr] : [];
const columnOf = (expr, name) => expr?.op === 'get' && expr.record.op === 'variable' && expr.record.name === name
  ? expr.fieldId : null;
const reverse = {lt: 'gt', gt: 'lt', lte: 'gte', gte: 'lte', eq: 'eq'};

// Orient comparisons as row.column OP input, independent of operand order.
function comparisons(predicate, variable) {
  return terms(predicate).flatMap(test => {
    if (test.op !== 'compare') return [];
    const flipped = test.left.op === 'field';
    const column = columnOf(flipped ? test.right : test.left, variable);
    const input = flipped ? test.left : test.right;
    return column && input.op === 'field'
      ? [{column, id: input.id, op: flipped ? reverse[test.operator] : test.operator}] : [];
  });
}

function dayBinding({column, id}, field) {
  if (field?.valueType.kind !== 'text') return null;
  // Match a whole declaration token, never a project title, a substring like
  // "update", the contents of an identifier, or an arbitrary date-shaped value.
  const tokens = [column, id.split('.').at(-1), field.name].map(name =>
    String(name).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().trim());
  if (!tokens.some(name => /(?:^|[ ._-])(?:date|day)$|日期$/u.test(name))) return null;
  return {column, id, symbolic: tokens.includes('day')};
}

// The compiled write must bind the same keys as the lookup. In particular,
// two minute measurements alone do not declare an interval or exclusivity.
function* relations(action) {
  const inputs = new Map(action.inputFields.map(field => [field.id, field]));
  const minute = id => {
    const type = inputs.get(id)?.valueType;
    return type?.kind === 'integer' && /^(?:minutes?|min|分钟)$/iu.test(type.unit);
  };
  for (const {fieldId, value} of action.effects) {
    const upsert = value.op === 'if' && value.condition.op === 'some' && value.then.op === 'map';
    const append = upsert ? value.else : value;
    if (!isCanonicalRowAppend({fieldId, value: append})) continue;
    const record = append.right.items[0];
    const stored = column => record.fields[column]?.op === 'field' ? record.fields[column].id : null;
    const lookups = upsert ? [value.condition] : terms(action.guard).filter(n => n.op === 'not').map(n => n.arg);
    for (const lookup of lookups) {
      if (lookup.op !== 'some' || lookup.collection.op !== 'field' || lookup.collection.id !== fieldId) continue;
      const tests = comparisons(lookup.predicate, lookup.as);
      const keys = tests.filter(test => test.op === 'eq' && stored(test.column) === test.id && inputs.has(test.id));
      const days = keys.map(key => dayBinding(key, inputs.get(key.id))).filter(Boolean);
      const completeKey = days.length && keys.length === terms(lookup.predicate).length;
      if (upsert) {
        if (!completeKey) continue;
        const selector = inspectTargetRowSelector({fieldId, value: value.then}, record.valueType);
        if (selector.keys?.size !== keys.length || !keys.every(({column, id}) => {
          const source = selector.keys.get(column);
          return source?.op === 'field' && source.id === id;
        })) continue;
        yield {fieldId, keys, days};
        continue;
      }
      if (completeKey && keys.length > 1) {
        // A uniqueness guard compares the same key, but declares no update.
        yield {fieldId, days, duplicateGuard: action.guard?.arg === lookup};
        continue;
      }
      // row.start < input.end AND row.end > input.start. Leave < vs <=,
      // resource identity, status exceptions and all other clauses to RDL.
      for (const test of tests) {
        if (!['lt', 'lte'].includes(test.op)) continue;
        const start = stored(test.column), end = test.id;
        if (start === end || !minute(start) || !minute(end)) continue;
        if (tests.some(other => ['gt', 'gte'].includes(other.op) && other.id === start && stored(other.column) === end)) {
          yield {fieldId, days, start, end, soleGuard: action.guard?.arg === lookup};
        }
      }
    }
  }
}

function normalizedRow(row, days) {
  let result = row;
  for (const {column, symbolic} of days) {
    const day = calendarKey(row[column], symbolic);
    if (day && day !== row[column]) result = {...result, [column]: day};
  }
  return result;
}

export function prepareTemporalAction(action, state, input) {
  let guardState = state, effectState = state;
  for (const {fieldId, days, keys, start, end} of relations(action)) {
    if (start && (!Number.isSafeInteger(input[start]) || !Number.isSafeInteger(input[end]) ||
        input[start] < 0 || input[start] >= input[end] || input[end] > 1440)) {
      return {denial: 'INVALID_TIME_RANGE'};
    }
    for (const {id, symbolic} of days) {
      const day = calendarKey(input[id], symbolic);
      if (!day) return {denial: 'INVALID_DATE'};
      if (day !== input[id]) input = {...input, [id]: day};
    }
    if (!days.length || !Array.isArray(state[fieldId])) continue;
    let matches = 0;
    const rows = state[fieldId].map(row => {
      const canonical = normalizedRow(row, days);
      if (!keys) return canonical;
      if (!keys.every(({column, id}) => canonical[column] === input[id])) return row;
      matches++;
      return canonical;
    });
    if (matches > 1) return {denial: 'AMBIGUOUS_DATE_KEY'};
    guardState = {...guardState, [fieldId]: rows};
    // Appends compare against canonical days but keep the existing rows
    // byte-for-byte. A keyed correction can change just its one matching row.
    if (keys && matches) effectState = {...effectState, [fieldId]: rows};
  }
  return {input, guardState, effectState};
}

export function prepareTemporalQuery(model, query, state, input) {
  if (query.source.op !== 'field' || !query.inputFields.length) return {state, input};
  const source = query.source.id;
  const filters = comparisons(query.predicate, query.rowVariable).filter(test => test.op === 'eq' &&
    query.inputFields.some(f => f.id === test.id && f.valueType.kind === 'text'));
  if (!filters.length) return {state, input};
  const days = model.actions.flatMap(action => [...relations(action)].filter(r => r.fieldId === source).flatMap(r => r.days));
  const selected = [];
  for (const {column, id} of filters) {
    const binding = days.find(day => day.column === column);
    if (!binding || typeof input?.[id] !== 'string') continue;
    const day = calendarKey(input[id], binding.symbolic);
    if (!day) return {denial: 'INVALID_DATE'};
    input = {...input, [id]: day};
    selected.push(binding);
  }
  if (selected.length && Array.isArray(state[source])) {
    state = {...state, [source]: state[source].map(row => normalizedRow(row, selected))};
  }
  return {state, input};
}

export function temporalNotice(action, reason) {
  if (reason === 'INVALID_DATE') return '请按年、月、日填写有效日期。 / Enter a valid date (YYYY-MM-DD).';
  if (reason === 'INVALID_TIME_RANGE') return '结束时间须晚于开始时间，范围为 00:00–24:00。 / End must be later than start within the day.';
  if (reason === 'AMBIGUOUS_DATE_KEY') return '该对象当天已有多条记录，请先核对。 / Check the existing duplicate entries for this day.';
  if (reason === 'GUARD_DENIED') {
    for (const rule of relations(action)) {
      if (rule.soleGuard) return '该时段与已有记录重叠，请调整时间。 / Choose a time that does not overlap.';
      if (rule.duplicateGuard) return '当天已有记录，请核对对象和日期。 / Check the existing entry for this day.';
    }
  }
  return null;
}

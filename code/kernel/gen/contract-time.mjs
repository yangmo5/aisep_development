import { validValue } from '../runtime/contract.mjs';
import { systemFields } from '../runtime/expression.mjs';

export const utcTimeFormat = 'YYYY-MM-DDThh:mm:ssZ 或 YYYY-MM-DDThh:mm:ss.sssZ';
export const utcTimeArithmeticGuidance = 'rdl-k/1 的时间偏移用 ["time.add", time表达式, 毫秒数值表达式]：正数向后、负数向前，偏移必须是安全整数毫秒（1 分钟为 60000 毫秒），结果是含三位毫秒的 UTC time（如 .000Z），可直接写入 time 字段或与其他 time 比较；已有输入、历史值及其拼写不变。增量修改中，固定时长不能自行删除或替换原有时间输入；除非用户明确要求改变输入方式，保留已有时间输入，用 eq 和 time.add 校验新操作的时长，不改写已有记录。读取计算结果的 expect.rows 要使用结果的实际拼写。不要对 time 用数字 add/sub，不要增加需要用户填写或旧记录补齐的冗余分钟字段。根据原话将时长与间隔换算为毫秒；例如 ["eq",["input","finish"],["time.add",["input","begin"],60000]] 表示精确相差一分钟，["gte",["input","begin"],["time.add",["row","finish"],60000]] 表示不早于另一时间之后一分钟，示例数值须按实际要求替换。可选空时间先短路；非法 UTC 或超出四位年份范围的计算会失败。';
const systemTime = systemFields.filter(field => field.type === 'time').map(field => ({ ...field, required: true }));

// Called after the schema shape has passed. Use the runtime predicate to explain
// a failed declaration or replay without changing any supplied value.
export function authoredTimeDiagnostic({ entities, commands, queries, scenarios }, compilerPath) {
  const issues = [];
  function check(field, record, key, path, runtimePath) {
    if (field.type === 'time' && Object.hasOwn(record, key) && !validValue(field, record[key])) {
      issues.push({ path, value: record[key], runtimePath });
    }
  }
  function columns(name) {
    return [...(entities.find(entity => entity.id === name)?.fields ?? []), ...systemTime];
  }
  for (const [group, declarations, hasInput] of [['entities', entities, false], ['commands', commands, true], ['queries', queries, true]]) {
    const key = hasInput ? 'input' : 'fields';
    for (const [i, op] of declarations.entries()) {
      for (const [j, field] of (op[key] ?? []).entries()) {
        const runtimePath = hasInput ? `${op.id}.input.${field.id}` : `${op.id}.${field.id}`;
        check(field, field, 'default', `${group}[${i}].${key}[${j}].default`, runtimePath);
      }
    }
  }
  for (const [i, scenario] of scenarios.entries()) {
    const path = `scenarios[${i}]`;
    for (const [entity, rows] of Object.entries(scenario.initial ?? {})) {
      const fields = columns(entity);
      for (const [j, row] of rows.entries()) {
        for (const field of fields) {
          check(field, row, field.id, `${path}.initial.${entity}[${j}].${field.id}`, `${scenario.id}.initial.${entity}.${field.id}`);
        }
      }
    }
    for (const [j, step] of scenario.steps.entries()) {
      const pathToStep = `${path}.steps[${j}]`;
      const query = queries.find(q => q.id === step.query);
      const op = query ?? commands.find(c => c.id === step.command);
      if (step.expect.status !== 'invalid' || step.expect.code !== 'TYPE') {
        for (const field of op?.input ?? []) {
          check(field, step.input ?? {}, field.id, `${pathToStep}.input.${field.id}`);
        }
      }
      if (query && step.expect.rows?.length) {
        const fields = columns(query.entity).filter(field => query.fields.includes(field.id));
        for (const [k, row] of step.expect.rows.entries()) {
          for (const field of fields) {
            check(field, row, field.id, `${pathToStep}.expect.rows[${k}].${field.id}`);
          }
        }
      }
    }
  }
  const first = compilerPath ? issues.find(issue => issue.runtimePath === compilerPath) : issues[0];
  if (!first) return;
  const related = issues.filter(issue => issue !== first).map(({ path, value }) => ({ path, value }));
  return {
    code: 'TIME_FORMAT', path: first.path, value: first.value,
    reason: `time 值须使用有效的 UTC ISO 时间 ${utcTimeFormat}。`,
    hint: '合成样本可重新指定明确的 UTC 时刻，同步更新对应初始行、输入和回读断言。真实时间只能按已知时区准确换算。不能补 Z 或猜测时区，也不要修改用户原话或历史值。保留故意触发 invalid/TYPE 的输入。',
    ...(related.length && { related }),
  };
}

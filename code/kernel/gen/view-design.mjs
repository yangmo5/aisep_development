import { designDirection } from './design.mjs';

const completeDesignFields = ['goal', 'tasks', 'flow', 'layout', 'visual'];

export function isCompleteDesign(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    completeDesignFields.every(field => Object.hasOwn(value, field));
}

// Ordered by how much the interaction changes the composition. See
// code/docs/ui/generated-app.md for applicability, rationale and provenance.
const visualPractices = {
  'role-handoff': '办理人只收到回执时，将它留在操作旁，下一笔开始时清除。接收人只看自己获准读取的结果。',
  'context-selection': '同一上级对象只选择一次。先就地读回所属明细，再办理，换对象时更新明细与可执行动作。',
  'first-entry': '首笔结果就地出现。若可连续录入，保持入口位置和键盘焦点，方便继续。',
  'state-feedback': '阶段或结局在原对象上更新一次。结束后突出该状态下可做的下一步，弱化已结束的操作。',
  'record-action': '让操作紧邻辨认对象的字段。需补填时就地展开输入，保留对象上下文。该行退场时把焦点还给相关入口。',
};

function hasSharedContext(queries) {
  return queries.some(query => query.input?.some(field => {
    const parent = /^ref\(([A-Za-z]\w*)\)$/u.exec(field.type)?.[1];
    return parent && parent !== query.entity && queries.some(source => source.entity === parent &&
      source.fields.includes('_id') && source.roles.some(role => query.roles.includes(role)));
  }));
}

function changedEnums(contract, entity, effects) {
  const fields = contract.entities?.find(item => item.id === entity)?.fields ?? [];
  return fields.filter(field => field.type === 'enum' && field.values?.length > 1 &&
    effects.some(effect => effect.op === 'update' && Object.hasOwn(effect.set ?? {}, field.id)));
}

// Display names travel in the separate labels dictionary. The optional
// design direction supplies the business hints for composition.
export function viewDirection({ contract, design } = {}) {
  const business = designDirection(design?.direction);
  const commands = (contract?.commands ?? []).filter(command => command.roles?.length && command.guard !== false);
  const queries = (contract?.queries ?? []).filter(query => query.roles?.length && query.fields?.length && query.where !== false);
  const visibility = {};
  const relevant = new Set();
  if (hasSharedContext(queries)) relevant.add('context-selection');
  let directAction = false;

  for (const command of commands) {
    const effects = command.effects ?? [];
    const entities = new Set(effects.map(effect => effect.entity));
    const target = command.target?.entity;
    if (target) entities.add(target);
    const targetReaders = new Set(queries.filter(query => query.entity === target && query.fields.includes('_id'))
      .flatMap(query => query.roles));

    for (const entity of entities) {
      const readers = queries.filter(query => query.entity === entity && query.fields.includes('_id'));
      if (!readers.length) continue;
      const writes = effects.filter(effect => effect.entity === entity);
      const states = changedEnums(contract, entity, writes);
      for (const role of command.roles) {
        const own = readers.filter(query => query.roles.includes(role));
        const other = readers.some(query => query.roles.some(reader => reader !== role));
        if (own.length) visibility.currentRoleRead = true;
        if (other) visibility.otherRoleRead = true;
        if (!own.length && other && (!target || targetReaders.has(role)) &&
            writes.some(effect => effect.op === 'insert' || effect.op === 'update')) {
          relevant.add('role-handoff');
        }
        const hasBusinessFields = own.some(query => query.fields.some(field => !field.startsWith('_')));
        if (hasBusinessFields && !target && writes.some(effect => effect.op === 'insert')) relevant.add('first-entry');
        if (hasBusinessFields && target === entity) {
          relevant.add('record-action');
          if (command.input?.length === 1 && command.input[0].id === command.target.by) directAction = true;
        }
        if (own.some(query => states.some(field => query.fields.includes(field.id)))) relevant.add('state-feedback');
      }
    }
  }

  return {
    ...(business && { business }),
    ...(Object.keys(visibility).length && { visibility }),
    checks: commands.length || queries.length ? [
      '检查 480、760 像素面板及 1440 像素窗口，各身份能在首屏开始主要任务。列对齐，长值可读，横向滚动限于局部。',
      ...(queries.length ? ['列表标题、统计、空态按查询实际可见范围命名；只有规则保证按当前人限定时才称“我的”，不要从眼前数据推断归属。并列比较的关键数值同时可见。'] : []),
      ...(commands.length ? ['用鼠标和键盘分别完成第一步，按实际读回核对结果、焦点和当前可做的下一步。'] : []),
    ] : [],
    practices: Object.entries(visualPractices)
      .filter(([id]) => relevant.has(id)).slice(0, 3)
      .map(([id, use]) => ({ id, use: id === 'record-action' && directAction
        ? '无需补填的高频动作可在对象上直接操作。更新时保留目标位置，退场时把焦点还给相关入口。' : use })),
  };
}

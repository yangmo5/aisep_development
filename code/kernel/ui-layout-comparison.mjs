import { isDeepStrictEqual } from 'node:util';

export const missingLayout = reason => ({ viewports: [], notes: [`改稿对照未取得可比证据。${reason}`] });

export function comparisonCommands(before, after) {
  const prior = new Map(before.commands.map(op => [op.id, op]));
  return after.commands.flatMap(op => {
    const old = prior.get(op.id);
    if (!old || !isDeepStrictEqual(old.roles, op.roles) || !isDeepStrictEqual(old.target, op.target)) return [];
    return [{ id: op.id, entity: op.target?.entity,
      inputs: op.input.filter(f => f.id !== op.target?.by &&
        old.input.some(field => isDeepStrictEqual(field, f))).map(f => f.id) }];
  });
}

function sameReadContext(before, after, prior, current) {
  if (!isDeepStrictEqual(before.reads, after.reads) || !isDeepStrictEqual(before.records, after.records)) return false;
  const scope = ({ fields, sources, ...query }) => query;
  return after.queries.every(id => {
    const old = prior.contract.queries.find(query => query.id === id);
    const next = current.contract.queries.find(query => query.id === id);
    if (!old || !next || !isDeepStrictEqual(scope(old), scope(next))) return false;
    const row = current.rows[id]?.row;
    // The candidate may add to the projection. All prior projected values
    // must still come from the same synthetic record.
    return row && Object.entries(prior.rows[id].row).every(([field, value]) =>
      Object.hasOwn(row, field) && isDeepStrictEqual(row[field], value));
  });
}

function sameAvailability(id, prior, current) {
  const readiness = ({ availability, ids, needsInputIds }) => ({ availability, ids, needsInputIds });
  const old = prior.caps.commands.find(op => op.id === id);
  const next = current.caps.commands.find(op => op.id === id);
  return old && next && isDeepStrictEqual(readiness(old), readiness(next));
}

function sameRow(button, field) {
  const overlap = Math.min(button.bottom, field.bottom) - Math.max(button.top, field.top);
  return overlap >= Math.min(button.height, field.height) / 2 &&
    (button.right <= field.left + 2 || field.right <= button.left + 2);
}

function separated(button, field) {
  const gap = Math.max(button.top, field.top) - Math.min(button.bottom, field.bottom);
  return gap >= Math.min(button.height, field.height) / 2;
}

function compareViewport(before, after, prior, current) {
  const { mode, width, height } = after;
  const viewport = { mode, width, height };
  if (!before || before.reason || after.reason) return { ...viewport, reason: '缺少稳定的同尺寸快照' };
  if (!sameReadContext(before, after, prior, current)) return { ...viewport, reason: '读取条件或合成记录不一致' };
  const old = new Map(before.actions.map(action => [action.key, action]));
  const notes = { moved: [], separated: [], retained: [] };
  let actionsChecked = 0;
  for (const { key, command, button, fields } of after.actions) {
    const previous = old.get(key);
    if (previous?.button.position !== 'visible' || !sameAvailability(command, prior, current)) continue;
    actionsChecked++;
    if (button.position === 'below') notes.moved.push({ code: 'action-below-fold', command });
    for (const { input, box } of fields) {
      const priorField = previous.fields.find(field => field.input === input)?.box;
      if (priorField?.position !== 'visible' || !sameRow(previous.button, priorField)) continue;
      if (separated(button, box)) notes.separated.push({ code: 'input-action-separated', command, input });
      else if (button.position === 'visible' && box.position === 'visible' && sameRow(button, box)) {
        notes.retained.push({ code: 'input-action-same-row', command, input });
      }
    }
  }
  if (!actionsChecked) return { ...viewport, reason: '缺少可唯一对应的首屏动作绑定' };
  const findings = [...notes.moved, ...notes.separated, ...notes.retained];
  return { ...viewport, actionsChecked, findings: findings.slice(0, 12), ...(findings.length > 12 && { limited: true }) };
}

const descriptions = {
  'action-below-fold': '按钮由首屏内移到首屏下方',
  'input-action-separated': '输入与按钮原先同行，本稿明显分开',
  'input-action-same-row': '输入与按钮两稿均在首屏同行',
};

export function compareLayouts(before, after, prior, current) {
  const matchesSize = (a, b) => a.mode === b.mode && a.width === b.width && a.height === b.height;
  const compared = after.map(sample =>
    compareViewport(before.find(old => matchesSize(old, sample)), sample, prior, current));
  const viewports = compared.filter(viewport => !viewport.reason);
  const notes = [viewports.length
    ? '改稿对照使用上一份成功页面与候选页面，在同一合成身份和可比的读取下观察初始布局。'
    : '改稿对照未取得可比证据。'];
  const lines = new Map();
  const add = (text, size) => {
    if (!lines.has(text)) lines.set(text, new Set());
    lines.get(text).add(size);
  };
  for (const viewport of compared) {
    const size = `${viewport.width}×${viewport.height}`;
    if (viewport.reason) add(`无可比证据，${viewport.reason}`, size);
    else {
      for (const { code, command, input } of viewport.findings) {
        add(`${command}${input ? ` / ${input}` : ''} 的${descriptions[code]}`, size);
      }
      if (!viewport.findings.length) add(`已对照 ${viewport.actionsChecked} 个动作的首屏位置`, size);
      if (viewport.limited) add('达到对照明细上限', size);
    }
  }
  for (const [line, sizes] of lines) notes.push(`改稿对照 · ${[...sizes].join('、')} · ${line}。`);
  if (viewports.some(viewport => viewport.findings.some(f => f.code !== 'input-action-same-row'))) {
    notes.push('若本轮需要保留原操作位置，可按上述尺寸复查录入与提交的衔接。');
  }
  return { viewports, notes };
}

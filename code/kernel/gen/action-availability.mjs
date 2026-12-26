import { isDeepStrictEqual } from 'node:util';
import { openKernel } from '../runtime/runtime.mjs';

export function backendActionGuidance() {
  return [
    'Separate page filters from authorization. A filtered list may need a lookup by target ID using the command target key and the same row and parent access rules; project only needed fields.',
    'Use stable record and authenticated actor IDs for ownership, eligibility, and designated recipients. A display name is a label and a shared role alone does not identify a recipient.',
    'For a targeted action, enforce parent membership and current permissions in the command even when a separate lookup by child key authorizes the child. Treat needs-input as requiring actual input.',
    'Validate and replace saved variable-length sets in one command so any rejected item leaves the previous set intact. Expose private selections and shared aggregates through separate projections.',
  ].join('\n');
}

export function uiActionGuidance() {
  return [
    'DOM dataset、select value 和 hidden input 都是字符串；用 aisep.recordFromDom(rows, token) 还原回已授权查询行，并保留其原始 _id 类型用于选择、比较、查询与提交，禁止用文案、显示名或数组下标充当键。',
    'aisep.actionRows(cmd, rows, {field, id}) 返回 cmd.ids 与当前父项下已授权行的交集（查询本身已按父项过滤时可省去第三参数）；仅作用于当前视图，切勿外推到其他父项。',
    '点击提交时从当前交集重新解析目标行与父项键；对只声明子键的既有命令，先核对父子归属并只发送契约已声明的入参。',
    '写入成功后重新向服务端读取最新能力与结果；切换父项、身份或刷新后只恢复当前上下文获准的已存值；拒绝时保留草稿并核实数据未变。',
    '父项仍获准时保持选中，切换上下文时清空旧明细或草稿绑定，并忽略针对旧父项或旧身份的迟到响应。',
  ].join('\n');
}

export function actionAvailabilityGuidance() {
  return [
    'Separate page filters from authorization. A filtered list may need a lookup by target ID, using the command target key and the same row and parent access rules. Project only the fields each query needs.',
    'Use stable record and authenticated actor IDs for ownership, eligibility, and designated recipients. A name is a label and a shared role alone does not identify a recipient.',
    'For a targeted action, intersect capability IDs with the rows read for the selected parent. Bind each control to that row and its parent by ID. Supply both keys at submission and enforce parent membership and current permissions in the command. Treat needs-input as requiring actual input, including keys supplied by the current context.',
    'DOM dataset, select values and hidden inputs are strings. Resolve a DOM token back to the actual authorized query row with aisep.recordFromDom(rows, token) and use that row’s rdl-k _id type for selection, comparison, queries and commands. Keep text and actor keys exactly as supplied. Labels, display names and array positions are never keys.',
    'aisep.actionRows(cmd, rows, {field, id}) returns the intersection of cmd.ids and authorized query rows whose projected parent reference field equals the selected parent row’s numeric _id. Omit the third argument when rows are already scoped. Apply this to the current view only; the same capability may authorize rows under other parents.',
    'At click time resolve the bound row again from the current intersection. Take the child key from that row and any declared parent key from the current authorized parent row. The contract must check that relationship even when a separate lookup by child key authorizes the child. For an existing command that only declares the child key, check membership before submitting and send only declared inputs.',
    'Restore saved sets by actor and parent. Validate and replace a set in one command so any rejected item leaves the previous set intact. A scalar list encoding and one revision patch can support variable-length sets. Expose private selections and shared aggregates through separate projections.',
    'After a successful write, reread the result from the server. On parent or identity changes and after reload, restore only the authorized saved values for that context. On rejection, preserve the draft and verify that persisted records are unchanged.',
    'Keep parent selection across writes only while it is still authorized. Clear old detail or draft bindings when switching context and ignore late responses for an earlier parent or identity. Verify the same action on two authorized parents, with duplicate labels and the same-role different account as controls.',
  ].join('\n');
}

// In caps, the row key and declared defaults are the only non-null command
// inputs. A required query input with no default cannot be filled by caps.
function missingQueryInputs(query, command) {
  return (query.input ?? []).filter(field => field.required && !Object.hasOwn(field, 'default') &&
    field.id !== command.target.by && !command.input.some(input => input.id === field.id && Object.hasOwn(input, 'default')))
    .map(field => field.id);
}

export function targetAvailabilityDiagnostic(contract, report, requiredScenarios = []) {
  const changed = requiredScenarios.filter(scenario =>
    !isDeepStrictEqual(scenario, contract.scenarios.find(candidate => candidate.id === scenario.id)));
  if (changed.length) return { code: 'TARGET_AVAILABILITY_SCENARIOS_CHANGED', scenarios: changed.map(scenario => scenario.id),
    reason: '修正目标能力时必须保留原场景、初始数据及全部步骤和断言。' };
  if (!report.passed || contract.gaps.length) return;

  const targets = new Map();
  const commands = new Map(contract.commands.filter(op => op.target && !op.impl).map(op => [op.id, op]));
  if (!commands.size) return;
  for (const [scenarioIndex, scenario] of contract.scenarios.entries()) {
    const { steps } = report.scenarios[scenarioIndex];
    let readsFrom = 0;
    for (const [index, step] of scenario.steps.entries()) {
      const { actual } = steps[index];
      if (!step.command || actual.status !== 'ok') continue;
      const firstRead = readsFrom;
      readsFrom = index + 1;
      const op = commands.get(step.command);
      if (firstRead === index || !op || targets.has(op.id) || !Number.isSafeInteger(actual.id)) continue;

      const { entity, by } = op.target;
      const readable = contract.queries.filter(query => query.entity === entity && query.where !== false &&
        query.roles.some(role => step.actor.roles.includes(role)));
      const missing = new Map(readable.map(query => [query.id, missingQueryInputs(query, op)]));
      // Any query the capability projection can call may authorize the row,
      // including a query that does not project its key or uses an extern.
      if (readable.some(query => !missing.get(query.id).length)) continue;

      // Require an actual keyed read with the submitted context, by the same
      // actor with no intervening successful write. A bare successful command
      // can be a background action and provides no such evidence.
      for (let readIndex = index - 1; readIndex >= firstRead; readIndex--) {
        const read = scenario.steps[readIndex];
        const query = readable.find(query => query.id === read.query);
        if (!query || query.impl || !query.fields.includes('_id') || !isDeepStrictEqual(read.actor, step.actor) ||
            !steps[readIndex].actual.rows?.some(row => row._id === actual.id) ||
            !missing.get(query.id).every(id => Object.hasOwn(step.input ?? {}, id) &&
              isDeepStrictEqual(read.input?.[id], step.input[id]))) continue;
        targets.set(op.id, { scenario: scenario.id, step: index + 1, actor: step.actor.id,
          command: op.id, entity, by, id: actual.id, read: { step: readIndex + 1, query: query.id },
          queries: readable.map(query => ({ query: query.id, missing: missing.get(query.id) })) });
        break;
      }
    }
  }
  if (!targets.size) return;
  return { code: 'TARGET_CAPABILITY_MISSING', targets: [...targets.values()],
    hint: '同一身份在该步骤前读到了目标编号，带上下文提交也成功。caps 在选目标时只有目标键及默认值，当前身份可用的同实体查询都还缺必填参数，无法列出编号。可沿用原角色、行与父级授权，补一条按目标键查询、只投影 _id 的读取路径。保留原场景、断言、授权和提交守卫。' };
}

// A successful submission alone does not prove that its target was offered.
// Inspect the capabilities before each successful targeted step, using the
// same actor and isolated state as the scenario. This is an observation of
// exercised targets, with page filtering and clicks checked separately.
export function observeTargetAvailability(contract, { scenarios = contract.scenarios, now = new Date().toISOString(), externDir } = {}) {
  const spec = { ...contract, scenarios };
  const targets = new Map(contract.commands.filter(op => op.target).map(op => [op.id, op.target]));
  const observed = [], unmeasured = [];
  if (!targets.size) return { observed, unmeasured };

  for (const scenario of scenarios) {
    using kernel = openKernel(spec, { scenarioId: scenario.id, now, externDir });
    for (const [index, step] of scenario.steps.entries()) {
      const { actor, command, query, input = {}, id: readId, expect } = step;
      const target = expect.status === 'ok' && targets.get(command);
      const cap = target ? kernel.caps(actor).commands.find(op => op.id === command) : undefined;
      const actual = command ? kernel.command(command, actor, input) : kernel.query(query, actor, input, { id: readId });
      if (!isDeepStrictEqual(actual, expect)) {
        unmeasured.push({ scenario: scenario.id, step: index + 1, expected: expect, actual });
        break;
      }
      if (!target) continue;
      const id = input[target.by];
      const listed = cap?.ids?.includes(id) ?? false;
      const needsInput = cap?.needsInputIds ? cap.needsInputIds.includes(id) : cap?.availability === 'needs-input';
      const availableAs = needsInput ? 'needs-input' : 'select-record';
      observed.push({ scenario: scenario.id, step: index + 1, command, ...target, id, listed,
        availability: listed ? availableAs : 'unavailable' });
    }
  }
  return { observed, unmeasured };
}

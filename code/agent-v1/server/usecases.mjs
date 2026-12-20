// usecases.mjs：功能用例（操作指引 + 验收脚本）的纯函数模型。
// 一份 usecases.json 同时驱动：用户操作指引、验收执行、质量门禁。
// 约束：targetNodeId 必须来自当前编译原型的节点 id 或 custom module 的 data-guide 锚点。

import crypto from 'node:crypto';

export const USECASES_SCHEMA = 'aisep-usecases/1';

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function stringList(value, max = 20, each = 200) {
  return asArray(value).map((item) => String(item || '').trim()).filter(Boolean).slice(0, max).map((item) => item.slice(0, each));
}

/** 从 custom 模块源码中收集 data-guide 锚点：moduleId.anchor */
export function collectModuleAnchors(modules = []) {
  const anchors = [];
  for (const module of modules) {
    const id = String(module.id || '').trim();
    if (!id) continue;
    const source = String(module.source || '');
    const manifest = source.match(/AISEP\s+guide\s+anchors?\s*:\s*([^\n\r]+)/i);
    if (manifest) {
      const manifestText = manifest[1].replace(/\*\/\s*$/, '').trim();
      for (const anchor of manifestText.split(/[,，]/).map((item) => item.trim()).filter(Boolean)) {
        anchors.push({ id: `${id}.${anchor}`, moduleId: id, anchor });
      }
    }
    const regex = /data-guide\s*=\s*["']([^"']+)["']/g;
    let match;
    while ((match = regex.exec(source)) !== null) {
      const anchor = match[1];
      if (!anchors.some((item) => item.id === `${id}.${anchor}`)) anchors.push({ id: `${id}.${anchor}`, moduleId: id, anchor });
    }
  }
  return anchors;
}

export function collectNodeList(nodeIndex) {
  const index = nodeIndex && typeof nodeIndex === 'object' ? nodeIndex : {};
  return Object.values(index)
    .filter((node) => node && node.type !== 'view')
    .map((node) => ({
      id: String(node.id || ''),
      type: String(node.type || ''),
      page: node.page || null,
      label: node.label || null,
    }))
    .filter((node) => node.id);
}

export function parseUseCases(text, requirements = [], nodeIndex = {}, anchors = []) {
  let raw = String(text || '').trim();
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return { ok: false, error: '模型没有返回 JSON 对象' };
  let parsed;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch (err) {
    return { ok: false, error: `JSON 解析失败：${err && err.message ? err.message : err}` };
  }
  const list = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.usecases) ? parsed.usecases : null;
  if (!list) return { ok: false, error: '缺少 usecases 数组' };
  const normalized = normalizeUseCases(list, { requirements, nodeIndex, anchors });
  if (normalized.errors.length) return { ok: false, error: normalized.errors.join('；'), usecases: normalized.usecases };
  return { ok: true, usecases: normalized.usecases };
}

/** 规范化并校验用例；errors 非空时不能保存/发布。 */
function deriveStepValue(action, expected, hint) {
  if (!/填写|输入|设置|选择|改为|展开/.test(action)) return '';
  const source = `${hint || ''} ${expected || ''}`;
  const quoted = source.match(/[「『"`']([^」』"`']{1,80})[」』"`']/);
  if (quoted) return quoted[1].trim();
  const after = source.match(/(?:如|为|填入|输入|填写|设置为|选择)\s*([A-Za-z0-9_\-\u4e00-\u9fa5]{1,60})/u);
  return after ? after[1].trim() : '';
}

export function normalizeUseCases(rawList, { requirements = [], nodeIndex = {}, anchors = [] } = {}) {
  const knownReq = new Set(asArray(requirements).map((item) => String(item.id || '').trim()).filter(Boolean));
  const activeReq = asArray(requirements)
    .filter((item) => String(item.status || 'active') === 'active')
    .map((item) => String(item.id || '').trim())
    .filter(Boolean);
  const nodeIds = new Set(collectNodeList(nodeIndex).map((node) => node.id));
  const anchorIds = new Set(asArray(anchors).map((item) => String(item.id || '')).filter(Boolean));
  const errors = [];
  const usecases = [];
  const seen = new Set();
  for (let index = 0; index < asArray(rawList).length; index += 1) {
    const raw = rawList[index];
    if (!raw || typeof raw !== 'object') continue;
    const id = String(raw.id || `UC-${String(index + 1).padStart(3, '0')}`).trim();
    if (seen.has(id)) errors.push(`用例 id 重复：${id}`);
    seen.add(id);
    const title = String(raw.title || '').trim();
    if (!title) errors.push(`${id} 缺少 title`);
    const actor = String(raw.actor || '').trim();
    if (!actor) errors.push(`${id} 缺少 actor`);
    const reqRefs = stringList(raw.reqRefs, 20, 40);
    if (reqRefs.length === 0) errors.push(`${id} 缺少 reqRefs`);
    for (const reqId of reqRefs) if (!knownReq.has(reqId)) errors.push(`${id} 引用了不存在的需求 ${reqId}`);
    const steps = [];
    for (const rawStep of asArray(raw.steps)) {
      if (!rawStep || typeof rawStep !== 'object') continue;
      const n = steps.length + 1;
      const action = String(rawStep.action || '').trim();
      const targetNodeId = String(rawStep.targetNodeId || '').trim();
      const expected = String(rawStep.expected || '').trim();
      if (!action) errors.push(`${id} 第 ${n} 步缺少 action`);
      if (!targetNodeId) errors.push(`${id} 第 ${n} 步缺少 targetNodeId`);
      else if (!nodeIds.has(targetNodeId) && !anchorIds.has(targetNodeId)) {
        errors.push(`${id} 第 ${n} 步目标不存在：${targetNodeId}`);
      }
      if (!expected) errors.push(`${id} 第 ${n} 步缺少 expected`);
      if (targetNodeId) {
        const lowerTarget = targetNodeId.toLowerCase();
        if (/(驳回|拒绝)/.test(action) && lowerTarget.endsWith('.approve')) {
          errors.push(`${id} 第 ${n} 步动作是驳回，但 targetNodeId 指向批准节点：${targetNodeId}`);
        }
        if (/(批准|通过)/.test(action) && lowerTarget.endsWith('.reject')) {
          errors.push(`${id} 第 ${n} 步动作是批准，但 targetNodeId 指向驳回节点：${targetNodeId}`);
        }
      }
      steps.push({
        n,
        action: action.slice(0, 300),
        targetNodeId,
        expected: expected.slice(0, 300),
        value: String(rawStep.value === undefined || rawStep.value === null || rawStep.value === '' ? deriveStepValue(action, expected, String(rawStep.hint || '')) : rawStep.value).slice(0, 300),
        hint: String(rawStep.hint || '').slice(0, 300),
        optional: Boolean(rawStep.optional),
        assert: rawStep.assert && typeof rawStep.assert === 'object' ? {
          type: String(rawStep.assert.type || 'exists'),
          target: String(rawStep.assert.target || targetNodeId),
          contains: String(rawStep.assert.contains || '').slice(0, 300),
          value: rawStep.assert.value === undefined ? '' : String(rawStep.assert.value).slice(0, 300),
        } : null,
      });
    }
    if (steps.some((step) => step.optional && step.assert)) errors.push(`${id} 存在 optional 且带 assert 的步骤：不允许用 optional 掩盖断言失败`);
    for (let stepIndex = 0; stepIndex < steps.length; stepIndex += 1) {
      const step = steps[stepIndex];
      const emptyAssertion = /暂无|空状态|没有记录|空列表/.test(`${step.expected || ''} ${step.assert && step.assert.contains || ''}`);
      if (emptyAssertion) {
        const hasSetup = steps.slice(0, stepIndex).some((previous) => /清空|重置|删除全部|移除全部|归还.*记录|归还全部|归还所有/.test(previous.action || ''));
        if (!hasSetup) errors.push(`${id} 第 ${step.n} 步断言空状态，但之前没有清空/重置数据的步骤`);
      }
    }
    const needsAdminRole = steps.some((step) => /register|maintenance/.test(step.targetNodeId || ''));
    const hasAdminRole = steps.some((step) => step.targetNodeId === 'lab_app.role-admin' || /管理员|管理员视角/.test(step.action || ''));
    if (needsAdminRole && !hasAdminRole) errors.push(`${id} 含管理员专属目标，但缺少管理员视角前置步骤`);
    if (steps.length === 0) errors.push(`${id} 没有步骤`);
    usecases.push({
      id,
      title,
      actor,
      goal: String(raw.goal || '').slice(0, 500),
      reqRefs,
      preconditions: stringList(raw.preconditions, 10, 300),
      steps,
      postconditions: stringList(raw.postconditions, 10, 300),
      acceptanceRefs: stringList(raw.acceptanceRefs, 20, 40),
      kind: String(raw.kind || 'functional').slice(0, 40),
      planner: raw.planner === true,
      confidence: String(raw.confidence || 'functional').slice(0, 40),
    });
  }
  // 覆盖：active REQ 必须至少出现在一个用例里
  const covered = new Set();
  for (const usecase of usecases) for (const reqId of usecase.reqRefs) covered.add(reqId);
  const missing = activeReq.filter((id) => !covered.has(id));
  if (missing.length) errors.push(`以下 active REQ 未被用例覆盖：${missing.slice(0, 12).join('、')}`);
  return { usecases, errors, missingCoverage: missing };
}

/** 用当前 spec/requirements 校验已保存用例是否 stale/失效。 */
export function validateUseCases(usecases, { requirements = [], nodeIndex = {}, anchors = [] } = {}) {
  const normalized = normalizeUseCases(usecases, { requirements, nodeIndex, anchors });
  return {
    ok: normalized.errors.length === 0,
    errors: normalized.errors,
    missingCoverage: normalized.missingCoverage,
    usecases: normalized.usecases,
  };
}

export function buildUseCasesPrompt({ project = {}, requirements = [], structure = null, markdown = '', nodeIndex = {}, anchors = [], ir = null } = {}) {
  const nodes = collectNodeList(nodeIndex);
  const reqLines = asArray(requirements)
    .map((item) => `${item.id || ''} [${item.status || 'active'}] ${String(item.text || '').replace(/^\s*[-*]\s*/, '').trim()}`)
    .filter(Boolean)
    .join('\n');
  const roles = structure && Array.isArray(structure.roles)
    ? structure.roles.map((role) => `- ${role.name || role.id}：${(role.permissions || []).join('、') || '无权限'}`).join('\n')
    : '（无角色定义）';
  const acceptanceRows = [];
  for (const requirement of asArray(ir && ir.requirements)) {
    if (requirement.status !== 'active') continue;
    for (const item of asArray(requirement.acceptance)) {
      const assertion = item.assertion ? ` assert=${item.assertion.kind || ''}:${item.assertion.target || ''}=${item.assertion.expected || ''}` : '';
      acceptanceRows.push(`- ${requirement.id}/${item.id}：${item.then || item.statement || ''}${assertion}`);
    }
  }
  const acceptance = acceptanceRows.length
    ? acceptanceRows.join('\n')
    : structure && structure.items
      ? Object.entries(structure.items).map(([id, item]) => `- ${id}：${item.criteria || '（无）'}`).join('\n')
      : '（无验收标准）';
  const nodeText = nodes.map((node) => `- ${node.id}（${node.type}${node.page ? ` / ${node.page}` : ''}）`).join('\n');
  const anchorText = asArray(anchors).map((item) => `- ${item.id}（custom ${item.moduleId} 内部锚点）`).join('\n');
  const system = [
    '你是 AISEP 的功能用例生成器。',
    '目标：为用户生成「操作指引」用例，同时可作为「验收脚本」执行。',
    '只输出一个 JSON 对象：{ "usecases": [ ... ] }，不要 Markdown。',
    '每个 usecase 字段：id, title, actor, goal, reqRefs[], preconditions[], steps[], postconditions[], acceptanceRefs[]。',
    '每个 step 字段：action, targetNodeId, expected, hint, optional, value（填写/选择时的输入值）, assert（可选：{type:"exists|text",target,contains}）。',
    'acceptanceRefs 必须引用「验收标准」中的 AC id；每条带 assert 的 acceptance 至少映射到一个 step.assert。',
    '硬约束：',
    '- targetNodeId 必须严格选自下面「可用节点」或「custom 锚点」列表，不能编造 selector/id；',
    '- 填写/选择步骤必须给出 value（如设备编号 OSC-2001），不能用“某个值”代替。',
    '- 每条 active REQ 必须至少出现在一个 usecase.reqRefs 中；',
    '- 每个 acceptance 必须出现在至少一个 usecase.acceptanceRefs 中；没有 assertion 的 acceptance 也要显式列出。',
    '- 每个用例 3–6 步；步骤要能对应原型上的真实节点；',
    '- 每个用例第一步必须切换/声明 actor 视角；后续步骤才使用该角色可见的节点；',
    '- 不要在示例数据非空时断言空状态；若要断言空状态，必须先有清空/重置数据的步骤；',
    '- 填写/选择步骤必须提供 value；assert 步骤不得 optional；optional 只用于无断言的辅助步骤。',
    '- actor 必须与角色定义一致；',
    '- 不确定的操作用 hint 说明，不要编造不存在的按钮。',
    '- targetNodeId 必须能执行 action：驳回不能指向 approve 锚点，批准不能指向 reject 锚点。',
  ].join('\n');
  const user = [
    `项目：${project.title || '未命名项目'}`,
    '',
    '## 需求',
    reqLines || '（无）',
    '',
    '## 角色/权限',
    roles,
    '',
    '## 验收标准',
    acceptance,
    '',
    '## 可用节点（data-node-id）',
    nodeText || '（无）',
    '',
    '## custom 锚点（targetNodeId 可用 moduleId.anchor）',
    anchorText || '（无）',
    '',
    '## requirements.md 摘录',
    String(markdown || '').slice(0, 7000) || '（空）',
    '',
    '请生成 2–5 个覆盖全部 active REQ 的功能用例，输出 JSON。',
  ].join('\n');
  return { system, user, promptHash: sha256(`${system}\n${user}`) };
}

/** 用例来源指纹：需求 + 当前 buildHash；变化后用例 stale。 */
export function useCaseSourceHash({ requirementsText = '', buildHash = '', nodeIndex = {} } = {}) {
  return sha256(`${requirementsText}\n${buildHash}\n${JSON.stringify(collectNodeList(nodeIndex).map((node) => node.id))}`);
}

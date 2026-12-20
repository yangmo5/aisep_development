// server/engine2/steps.mjs：轨迹 step 语义投影（事件 → 阶段化步骤，供 API/UI 使用）。
//
// 输出 schema：aisep-steps/1
// step：{ id, runId, phase, kind, title, tool, status, startedAt, endedAt, durationMs, artifacts[], summary }
// phase：clarify / requirements / modules / scope / implement / checks / acceptance / delivery / run
export const STEPS_SCHEMA = 'aisep-steps/1';

const PHASES = [
  { id: 'clarify', label: "Clarification" },
  { id: 'requirements', label: "Requirement IR" },
  { id: 'modules', label: "Modules" },
  { id: 'scope', label: "Scope contract" },
  { id: 'implement', label: "Implementation" },
  { id: 'checks', label: "Hard checks" },
  { id: 'acceptance', label: "Acceptance" },
  { id: 'delivery', label: "Delivery" },
  { id: 'run', label: "Run" },
];

const TOOL_PHASE = new Map([
  ['ask_user', 'clarify'],
  ['write_requirements_ir', 'requirements'],
  ['write_requirements', 'requirements'],
  ['freeze_requirements_ir', 'requirements'],
  ['read_requirement_interaction', 'requirements'],
  ['patch_requirement_interaction', 'requirements'],
  ['read_requirements_model', 'requirements'],
  ['patch_requirements_model', 'requirements'],
  // T14：已验证开发包的消费/读取属于需求阶段；生成物硬检查属于 checks 阶段。
  ['consume_requirements_package', 'requirements'],
  ['read_rdl_development_input', 'requirements'],
  ['write_plan', 'requirements'],
  ['review_plan', 'requirements'],
  ['declare_modules', 'modules'],
  ['declare_change_scope', 'scope'],
  ['write_file', 'implement'],
  ['edit_file', 'implement'],
  ['delete_file', 'implement'],
  ['publish_preview', 'implement'],
  ['run_hard_checks', 'checks'],
  ['run_rdl_hard_checks', 'checks'],
  ['hard-checks', 'checks'],
  ['record_acceptance', 'acceptance'],
  ['present', 'delivery'],
  ['deliver-confirm', 'delivery'],
]);

function toolPhase(name) {
  const key = String(name || '');
  if (TOOL_PHASE.has(key)) return TOOL_PHASE.get(key);
  if (/^browser_/.test(key)) return 'implement';
  return 'run';
}

function eventPhase(type) {
  if (type === 'question_asked' || type === 'question_answered') return 'clarify';
  // T14：需求模型的读/改写/包消费都归 requirements；生成物检查/查询执行归 checks。
  if (type === 'requirements_model' || type === 'requirements_model_read' || type === 'requirements_package_consumed' || type === 'rdl_development_input_read') return 'requirements';
  if (type === 'hard_checks' || type === 'rdl_checks' || type === 'generated_contract_checks' || type === 'query_executed') return 'checks';
  if (type === 'preview_published') return 'implement';
  if (type === 'delivery_presented' || type === 'delivery_confirmed') return 'delivery';
  if (type === 'run_started' || type === 'run_finished') return 'run';
  return 'run';
}

function ts(value) {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? time : null;
}

function duration(startedAt, endedAt) {
  if (!startedAt || !endedAt) return null;
  const delta = ts(endedAt) - ts(startedAt);
  return Number.isFinite(delta) && delta >= 0 ? delta : null;
}

/** 把事件数组投影为 step 列表 + 阶段汇总。 */
export function projectSteps(events, { limit = 5000 } = {}) {
  const list = Array.isArray(events) ? events.slice(0, limit) : [];
  const steps = [];
  const toolCalls = new Map();
  for (const event of list) {
    if (event && (event.type === 'tool_call' || event.type === 'tool_result')) {
      const payload = event.payload || {};
      const callId = String(payload.callId || payload.call_id || payload.id || '');
      if (!toolCalls.has(callId)) toolCalls.set(callId, { call: null, result: null });
      const slot = toolCalls.get(callId);
      if (event.type === 'tool_call') slot.call = event;
      else slot.result = event;
    }
  }
  for (const event of list) {
    if (!event || typeof event !== 'object') continue;
    const payload = event.payload || {};
    if (event.type === 'tool_call' || event.type === 'tool_result') continue;
    if (event.type === 'model_request' || event.type === 'model_response' || event.type === 'todo_updated' || event.type === 'user_message') continue;
    const phase = eventPhase(event.type);
    const title = event.type === 'hard_checks'
      ? `Hard checks: ${Array.isArray(payload.checks) ? payload.checks.length : ''} checks`.trim()
      : event.type === 'rdl_checks' || event.type === 'generated_contract_checks'
        ? `Generated contract checks: ${Array.isArray(payload.checks) ? payload.checks.length : ''} checks`.trim()
        : event.type === 'requirements_package_consumed'
          ? `Consume verified specification package ${payload.packageId || payload.revision || ''}`.trim()
          : event.type === 'query_executed'
            ? `Execute query ${payload.queryId || ''}`.trim()
            : event.type === 'question_asked'
              ? String(payload.question || "Awaiting an answer").slice(0, 80)
              : event.type === 'delivery_presented' || event.type === 'delivery_confirmed'
                ? `Delivery ${payload.revision || ''}`.trim()
                : event.type === 'preview_published'
                  ? `Publish ${payload.revision || ''}`.trim()
                  : event.type;
    const failed = Array.isArray(payload.checks) && payload.checks.some((item) => item && item.level === 'fail');
    const warned = Array.isArray(payload.checks) && payload.checks.some((item) => item && item.level === 'warn');
    const eventArtifacts = [];
    if (event.type === 'preview_published' && payload.revision) eventArtifacts.push(`revision:${payload.revision}`);
    if (payload.artifactPath) eventArtifacts.push(String(payload.artifactPath));
    if (Array.isArray(payload.artifactPaths)) eventArtifacts.push(...payload.artifactPaths.map(String));
    if (Array.isArray(payload.artifacts)) eventArtifacts.push(...payload.artifacts.map(String));
    steps.push({
      id: `${event.runId || event.run_id || '—'}:${event.seq ?? steps.length}`,
      runId: event.runId || event.run_id || null,
      phase,
      kind: event.type,
      title,
      tool: null,
      status: failed ? 'fail' : warned ? 'warn' : 'ok',
      startedAt: event.time || null,
      endedAt: event.time || null,
      durationMs: 0,
      artifacts: [...new Set(eventArtifacts)],
      summary: '',
    });
  }
  for (const [callId, slot] of toolCalls.entries()) {
    const call = slot.call;
    const result = slot.result;
    const payload = (result && result.payload) || (call && call.payload) || {};
    const name = payload.name || (call && call.payload && call.payload.name) || '';
    const ok = !result || result.payload && result.payload.ok !== false;
    const startedAt = call && call.time ? call.time : result && result.time ? result.time : null;
    const endedAt = result && result.time ? result.time : startedAt;
    // T14：工具结果里的真实生成物/证据路径进入 step.artifacts，便于工作台定位。
    const toolArtifacts = [];
    const resultData = payload.result;
    if (resultData && typeof resultData.path === 'string') toolArtifacts.push(resultData.path);
    if (resultData && typeof resultData.artifactPath === 'string') toolArtifacts.push(resultData.artifactPath);
    if (resultData && Array.isArray(resultData.artifacts)) toolArtifacts.push(...resultData.artifacts.filter((item) => typeof item === 'string'));
    if (Array.isArray(payload.artifacts)) toolArtifacts.push(...payload.artifacts.filter((item) => typeof item === 'string'));
    steps.push({
      id: callId || `tool:${steps.length}`,
      runId: (call && (call.runId || call.run_id)) || (result && (result.runId || result.run_id)) || null,
      phase: toolPhase(name),
      kind: 'tool',
      title: name || "Tool call",
      tool: name,
      status: ok ? 'ok' : 'fail',
      startedAt,
      endedAt,
      durationMs: duration(startedAt, endedAt) || 0,
      artifacts: [...new Set(toolArtifacts)],
      summary: String((result && result.payload && result.payload.summary) || '').slice(0, 200),
    });
  }
  steps.sort((a, b) => (ts(a.startedAt) || 0) - (ts(b.startedAt) || 0) || String(a.id).localeCompare(String(b.id)));
  const phases = PHASES.map((phase) => {
    const items = steps.filter((step) => step.phase === phase.id);
    const fails = items.filter((step) => step.status === 'fail').length;
    const durationMs = items.reduce((sum, step) => sum + (step.durationMs || 0), 0);
    return { id: phase.id, label: phase.label, count: items.length, fail: fails, durationMs };
  }).filter((phase) => phase.count > 0);
  return { schema: STEPS_SCHEMA, steps, phases };
}

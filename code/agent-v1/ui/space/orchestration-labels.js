export const STAGES = {
  intake: ['Initial requirements', '需求梳理'],
  feedback: ['Feedback analysis', '反馈分析'],
  draft: ['Requirements modeling', '需求建模'],
  review: ['Candidate review', '候选审阅'],
};
export const ROLES = {
  'aisep.coordinator': ['AISEP Coordinator', 'AISEP 总协调器'],
  coordinator: ['Coordinator', '协调智能体'],
  'planning.coordinator': ['Planning Coordinator', '规划协调器'],
  'execution.coordinator': ['Execution Coordinator', '执行协调器'],
  extractor: ['Source extraction', '来源提取'],
  knowledge: ['Knowledge retrieval', '知识检索'],
  'domain.schema': ['Data model', '数据模型'],
  'domain.unit': ['Business operations', '业务操作'],
  'property.unit': ['Rules and acceptance', '规则和验收'],
  'semantic.auditor': ['Independent review', '独立审阅'],
};
export const DISPATCH_TIERS = {
  'tier1-minimal': ['Tier 1 · Direct', '第 1 档 · 直接处理'],
  'tier2-parallel-specialists': ['Tier 2 · Parallel', '第 2 档 · 专员并行'],
  'tier3-multi-domain-tree': ['Tier 3 · Multi-Domain', '第 3 档 · 跨域协同'],
};
export const STATUS = {
  assigned: ['Assigned', '已分配'],
  prepared: ['Prepared', '已准备', 'success'],
  verified: ['Verified', '已校验', 'success'],
  completed: ['Completed', '已完成', 'success'],
  ok: ['Succeeded', '成功', 'success'],
  running: ['Running', '运行中', 'accent'],
  clarification: ['Awaiting answers', '待回答', 'warning'],
  blocked: ['Blocked', '受阻', 'warning'],
  failed: ['Failed', '失败', 'danger'],
  timed_out: ['Timed out', '已超时', 'danger'],
  interrupted: ['Interrupted', '已中断', 'warning'],
};
export const EVENTS = {
  'agent.started': ['Agent started', '智能体开始'],
  'agent.delegated': ['Delegated', '已委派'],
  'agent.finished': ['Agent finished', '智能体结束'],
  'orchestration.tier_evaluated': ['Dispatch tier updated', '调度档位已更新'],
  'model.started': ['Model call started', '模型调用开始'],
  'model.finished': ['Model call finished', '模型调用结束'],
  'context.note_added': ['Context note added', '已添加上下文笔记'],
  'context.compacted': ['Context compacted', '已压缩上下文'],
  'context.restored': ['Context restored', '已恢复上下文'],
  'tool.started': ['Tool started', '工具开始'],
  'tool.finished': ['Tool finished', '工具结束'],
  'candidate.validated': ['Candidate validation', '候选校验'],
};

export function cell(dictionary, key, language) {
  return Object.hasOwn(dictionary, key) ? dictionary[key][language] : key;
}

export const compressionSource = (trigger, language) => cell({
  model: ['Model initiated', '模型自主压缩'],
  budget: ['Budget fallback', '预算兜底压缩'],
}, trigger, language);

export const agentStatus = agent => agent.finished?.status ?? (agent.started ? 'running' : 'assigned');

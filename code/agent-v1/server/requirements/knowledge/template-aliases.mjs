// Discovery vocabulary only. It must never be included in a source excerpt or user statement.
const terms = {
  "acquisition_supplier": "供应商 供应商交付 外采 外包 采购验收",
  "agile_scrum": "敏捷开发 敏捷 冲刺 迭代评审",
  "ai_agent_tool": "工具调用 智能体 智能工具 模型工具",
  "api_design": "接口设计 接口契约 接口分页 接口版本",
  "api_service": "接口服务 接口重试 服务接口 接口调用",
  "architecture_design": "架构设计 系统架构 模块边界 数据流",
  "ci_cd": "持续集成 持续交付 构建流水线 自动部署",
  "cli_automation_script": "命令行 批处理 自动化脚本 批量导入",
  "compliance_evidence": "合规证据 证据留存 质检 标准条款 人工复核",
  "compliance_gate": "合规审查 合规门槛 合规门禁 例外审批",
  "contract_review": "合同版本 合同审核 合同审阅 合同签署",
  "crm_workflow": "客户跟进 客户管理 销售阶段 商机 线索",
  "crud_admin_system": "增删改查 后台管理 数据维护 批量编辑 同名记录 同名 重名 清单 收藏夹 录入 登记 并发编辑 同时修改 版本冲突",
  "data_dashboard": "数据看板 可视化 指标看板 统计图表 仪表盘 折线图 柱状图 排名 积分榜 水温 温度 电表读数 按天合计 喝水 饮水 提醒 每日目标",
  "data_model": "数据模型 表结构 数据关系 组合键 唯一标识 名单快照 组员变更 歌单 顺序",
  "data_pipeline": "数据管道 数据清洗 数据导入 批量导入 去重 坏行 对账导入 两表匹配",
  "domain_modeling": "领域建模 业务对象 状态转换 领域模型 业务术语 配料 用量换算 单价 报价",
  "enterprise_workflow_app": "企业流程 业务流程 多人交接 审批流 候补 选座 异常挂起 交接 审核 退回 预约时段 预约冲突 排班 轮值",
  "evaluation_metrics": "评估指标 度量标准 通过率 对照实验 盲测 评测",
  "expense_reimbursement": "报销 报销审批 费用报销 费用审核 差旅费",
  "financial_reporting": "财务报表 记账 收支 对账 财务对账 双表对账 差异导出 财务核算 分摊",
  "hr_onboarding": "员工入职 入职流程 到岗 名单快照 出勤名单",
  "implementation_plan": "实施方案 实施计划 编码计划 开发计划",
  "incident_response": "故障处理 故障恢复 事件响应 事故复盘",
  "incremental_delivery": "增量交付 分批上线 分期实施",
  "infrastructure_devops": "运行环境 基础设施 环境配置 部署环境",
  "integration_project": "系统集成 数据同步 接口对接 上游数据",
  "internal_knowledge_base": "知识库 知识库维护 知识管理 模板库 来源追溯 旧版 发布版本",
  "inventory_management": "库存 库存管理 库存对账与批次追溯 库存对账 批次追溯 分装 预占 物料预占 发货 仓库 借用 借还 借阅 归还 物料 包装 材料不足 收货 盘点 调拨",
  "iterative_development": "迭代开发 反馈迭代 试用反馈",
  "legacy_migration": "旧系统迁移 数据迁移 系统切换 历史数据导入",
  "maintenance_evolution": "维护演进 版本升级 变更影响 回归修复",
  "ml_ai_application": "机器学习 模型应用 模型评估 模型分类",
  "mobile_app": "移动端 手机应用 移动应用 跨端需求",
  "observability": "可观测性 日志指标 监控指标 链路追踪",
  "operation_maintenance": "运维 操作维护 运行维护 备份恢复",
  "performance_test": "性能测试 响应时间 压力测试 并发测试 延迟测试",
  "plugin_extension": "插件开发 扩展接口 插件兼容性",
  "privacy_data_protection": "数据保护 个人信息 隐私 数据保留 数据删除",
  "procurement_approval": "采购 采购审批 预算审批 采购申请",
  "prototype_poc": "原型验证 概念验证 原型试用 业务试用",
  "quality_attribute": "质量属性 非功能需求 可用性 可维护性 性能指标",
  "refactoring": "代码重构 模块拆分 行为保持 重构",
  "release_plan": "发布计划 上线计划 版本发布 回退方案",
  "reliability_sre": "可靠性 容灾 故障恢复时间 可用性目标",
  "requirement_engineering": "需求工程 需求分析 业务需求 需求澄清 验收条件 只言片语",
  "retirement": "系统下线 停用 数据归档 服务退役",
  "runnable_acceptance": "可运行验收 独立验收 重启恢复 验收记录 运行验证",
  "secure_sdlc": "安全开发 安全生命周期 发布责任 软件供应链",
  "security_review": "权限 访问权限 角色权限 授权 安全评审 数据范围 评委 盲审",
  "stakeholder_analysis": "干系人 角色分工 决策权 岗位职责 相关方",
  "task_breakdown": "任务分解 任务依赖 任务拆解 任务图 依赖关系",
  "test_plan": "测试计划 测试用例 回归测试 反例 测试驱动",
  "ticket_service_desk": "工单 服务台 客服派单 服务时限 超时提醒",
  "traceability": "需求追踪 追溯矩阵 来源映射 证据链 需求追溯",
  "ui_ux_flow": "界面交互 用户体验 交互设计 拖动 画布 表单校验 键盘操作 打印 排版 看板 标注 录音 图片标注 端点 比例尺 折线",
  "v_model": "V模型 验证与确认 分层测试",
  "waterfall_sequential": "瀑布模型 顺序开发 阶段交付 需求基线",
  "web_application": "网页应用 论坛 留言板 发帖 浏览器应用 网站 网站开发 离线网页 桌面浏览器"
};
const english = {
  ui_ux_flow: ['user interface flow'], data_dashboard: ['line chart','bar chart'],
  reliability_sre: ['downtime','service health','service availability','uptime','recovery time objective'],
  release_plan: ['rollout','release candidate','rollback plan','staged deployment'],
};
export const topicIds = Object.freeze(Object.keys(terms));
export function templateAliases(id) {
  return Object.hasOwn(terms,id) ? [terms[id], ...(english[id] ?? [])].join(' ') : '';
}

// Match a whole title first. In a longer request prefer a specific phrase over a broad term.
export function templateTopicScore(id,title,text) {
  const query = text.toLowerCase().trim();
  const name = title.toLowerCase().trim();
  const aliases = [...(terms[id] ?? '').toLowerCase().split(' ').filter(Boolean), ...(english[id] ?? [])];
  const topic = name.replace(/ template$/u, '');
  if (query === name || query === topic || aliases.includes(query)) return 90;
  if (topic.length > 3 && query.includes(topic)) return 32;
  let score = 0;
  for (const phrase of aliases) {
    if (phrase === '看板' && !/(?<!数据|指标|统计)看板/u.test(query)) continue;
    if (phrase === '折线' && !/折线(?!图)/u.test(query)) continue;
    if (phrase === '端点' && /(?:api|接口)\s*端点/iu.test(query)) continue;
    if (query.includes(phrase)) score = Math.max(score, Math.min(36, phrase.length * 7));
  }
  return score;
}

// This derived string is for ranking only. Never substitute it for the user's
// words. A noun following a negated modifier still names the desired product.
const featureNames={registration:'注册|registration|sign[ -]?up',login:'登录|login|sign[ -]?in',
  approval:'审核|审批|approval|moderation',replies:'回复|回帖|评论|repl(?:y|ies)|comments?',entry:'登记|录入|data entry'};
const capabilities=Object.values(featureNames).join('|');
// Parse a single negated group before removing its prefix. Consume a connector
// only if another recognized feature follows, not the next positive clause.
const cnItem=`(?:管理员|用户|账号|强制|手动|提供|支持)?(?:${capabilities})(?:功能|机制)?`;
const enItem=`(?:(?:a|user|account|mandatory|manual|admin(?:istrator)?) )?(?:${capabilities})\\b`;
const feature=new RegExp(`(?:不(?:需要|用|做|允许|支持|要求|想要)|无[需须]|不要|禁止|没有|不含|排除)\\s*(${cnItem}(?:\\s*(?:以及|或者|和|或|与|、|及)\\s*${cnItem})*)(?:的)?|`+
  `\\b(?:no[ -]|without\\s+|(?:does|do) not (?:require|support|include) )(${enItem}(?:(?:,\\s*(?:(?:and|or)\\s+)?|\\s+(?:and|or)\\s+)${enItem})*)`,'giu');
const featureTests=Object.entries(featureNames).map(([name,pattern])=>[name,new RegExp(`^(?:${pattern})$`,'iu')]);
export function retrievalIntent(query){
  const original=String(query),excluded=new Set();
  let text=original
    .replace(/(?:禁止|不允许|不能|不要|不支持|不可以)\s*(?=(?:同一人)?重复)/gu,'')
    .replace(/\b(?:do not allow|no)\s+(?=duplicate\b)/giu,'')
    .replace(/(?:不要|不用|不需要)给([^，。；\s]{1,32}?)(?:添加|加|提供|设置)(?=注册|登录|审核|审批|回复|回帖|评论|登记|录入)/gu,'$1 不要')
    .replace(feature,(_,cn,en)=>{
      for(const [word] of (cn??en).matchAll(new RegExp(capabilities,'giu'))){
        const match=featureTests.find(([,re])=>re.test(word));
        if(match)excluded.add(match[0]);
      }
      return ' ';
    });
  text=text.replace(/(?:不(?:需要|要求|做|预占|含|涉及|用|支持|启用|考虑|包括|想要)|无[需须]|不要|排除|没有|禁止|取消(?![^，。]{0,10}(?:后|时|则|释放))|\b(?:without|no(?!\s+overlapping\b)|excluding|do not|does not|not required)\b)[^。.!！?？,，;；\n]*?(?=但|而是|改为|只要|\bbut\b|[，,。.!！?？;；\n]|$)/giu,' ');
  return {original,text,excluded:[...excluded]};
}
export function positiveText(query) {return retrievalIntent(query).text;}

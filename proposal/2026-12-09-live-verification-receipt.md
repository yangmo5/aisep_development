# AISEP_New DeepSeek 端到端验证回执

2026 年 12 月 9 日 · 北京时间（UTC+8） · `workflow-v3`

**业务闭环未通过，真实调用轨迹的浏览器回放与持久性通过。** S1、S2、S3 的默认工作流均在 600 秒截止时间到达时结束，三个项目均未安装工作版本。S2 草稿出现两个原生建模专员并行，未出现模型显式委派。S3 上下文越过硬阈值，未出现自主压缩、兜底压缩或按 ID 恢复。补测实际出现三层修复委派与一次带锚点的自主压缩，仍未进入正式验证。原型试用及反馈采用受工作版阻塞。 [原验证方案](2026-12-09-live-verification-plan.md)

## 环境与计量

- S1、S2 通过 `npm start` 运行在 `127.0.0.1:4319`，数据目录为 `code/data/studio-live-verify`。S3 用临时入口启动同一 Studio 服务，使用 `127.0.0.1:4329` 和 `code/data/studio-live-verify-s3`，便于同时保留标准环境与压测现场。S1、S2 软／硬阈值为 64,000／96,000 字符，S3 为 16,000／24,000 字符。共享工作流截止时间均为 600 秒。
- 使用 DeepSeek 官方 `api.deepseek.com` 的 `deepseek-flash`。项目默认推理档为 `high`，协调者及部分专员实测为 `low`，具体档位随角色和重试变化。凭项目模型调用账本与 provider 响应 ID 核验。密钥从机器上现有 Studio 配置加载到隔离进程。补测的推理档通过独立项目设置生效。 [调用统计与响应凭据](2026-12-09-live-verification-evidence/metrics.json)
- S1、S2、S3 的初始请求在北京时间 12:41:25、12:43:41、12:44:24 提交，部分执行时段重叠。三个客户端等候连接均在五分钟处超时，Studio 继续执行，最终态和时长从已持久化的原请求读取。保留同一请求 ID，测量结论以 Studio 时间为准。 [冻结来源与界面样式校验](2026-12-09-live-verification-evidence/native-source-and-ui-baseline.json)
- 耗时可用于定位本轮瓶颈，样本和重叠运行条件不足以给出稳定性能基线。

## 三个基准场景

| 场景 | Intake 调用数／耗时 | Draft 调用数／耗时 | Review | 端到端与终态 |
| --- | ---: | ---: | --- | --- |
| S1 简单库存校验 | 2／10.167 s（1.7%） | 23／589.824 s（98.3%） | 未到达 | 25 次／600.019 s，`blocked` |
| S2 跨域 ERP | 6／227.168 s（37.9%） | 13／372.819 s（62.1%） | 未到达 | 19 次／600.012 s，`blocked` |
| S3 上下文压测 | 6／149.101 s（24.8%） | 11／450.882 s（75.1%） | 未到达 | 17 次／600.017 s，`blocked` |

调用数按轨迹 `model.started` 计，阶段耗时按根 Agent 起止时刻计，百分比以该回合端到端耗时为分母。基准合计 61 个逻辑调用，55 个有 DeepSeek 响应 ID 可与账本匹配。并行时，模型调用耗时累计值可高于阶段墙钟时间，例如 S2 草稿累计 416.9 秒、实际阶段 372.8 秒。

### S1 简单库存校验

- Intake 峰值 1，协调者和原生提取专员顺序执行。Draft 中有 1 次显式委派，标签为 `transfer-submission-domain-unit`，另有 6 个原生专员节点。Draft 总计 8 个节点、2 层、峰值 1。简单需求只走极简路径的目标未达成。 [S1 轨迹](2026-12-09-live-verification-evidence/s1-initial-orchestration.json)
- 首次业务建模专员调用约 130.6 秒后返回 `WORKFLOW_MODEL_REQUEST_FAILED`，传输账本记为 HTTP 200 的 `bad-response`。随后同一任务三次触发 `WORKFLOW_PREVIOUS_FAILURE`，并出现一次子角色工具越界。规则场景专员一次输出 JSON 无效，后一次修复调用返回成功时余量已不足 1 秒。最终 `WORKFLOW_DEADLINE_EXCEEDED`。原文已冻结。新建工作版和可试用原型未达成。 [S1 终态](2026-12-09-live-verification-evidence/s1-initial-terminal.json)

### S2 跨域 ERP

- Intake 结束于 `prepared`，本次模型直接进入建模，没有生成必答澄清卡。已逐字核对冻结英文原文，答复冻结无实际样本。Draft 实测 2 层、9 个节点、峰值 2。两条 `domain.unit` 调用重叠 44.223 秒。显式 `delegate` 为 0，并行委派率无分母，业务标签化的多领域委派未出现。 [S2 轨迹](2026-12-09-live-verification-evidence/s2-live-s2-initial-orchestration.json)
- 提取首次失败后得到成功结果。Schema 首次约 139.8 秒并用尽 32,000 输出 token，降档重试约 43.3 秒后返回。一个建模单元超过 512 表达式节点上限，局部修复返回成功。规则场景专员在 `synthesize_property_units` 中触发总截止时间。`run_formal_verifier`、`audit_semantic_grounding` 和独立 Review 均未到达。三画布工作版绑定、库存充足提交、超库存拒绝、局部反馈与 `Apply changes` 因无工作版未执行。 [S2 终态与导航证据](2026-12-09-live-verification-evidence/s2-first-state.json)

### S3 上下文压力

- 使用与 S2 完全相同的英文初始需求。7 次根协调者调用中，3 次为 `elevated`，4 次为 `critical`。Intake 水位为 65.6% → 71.7% → 161.2%。Draft 为 125.1% → 193.6% → 248.9% → 322.6%，峰值 51,618 字符，为 24,000 硬阈值的 2.15 倍。浏览器用原始字符数除以软阈值显示水位，轨迹中的整数 `utilizationPct` 封顶 100%。 [S3 轨迹](2026-12-09-live-verification-evidence/s3-initial-orchestration.json) · [水位截图](2026-12-09-live-verification-evidence/s3-browser-live-checked-waterline-draft-attempt-0.png)
- 模型收到了 `compact_at_phase_boundary` 和 `compact_now`。实测 `record_note`、`compact_context`、`context.compacted`、`restore_context` 均为 0。七次调用的活跃笔记和归档笔记数均为 0。当前预算兜底从已有活跃笔记中寻找可节省空间的归档组合，因此本次高压下没有可压缩对象。压缩摘要、`conclusions / retainedIds / openIssues`、恢复后规则一致性及压缩回落曲线均缺少样本。原文仍有冻结凭证，草稿在属性合成阶段到达总截止时间，同一项目的一轮反馈受工作版阻塞。 [S3 上下文账本摘录](2026-12-09-live-verification-evidence/s3-context-prompt-observations.json) · [S3 终态](2026-12-09-live-verification-evidence/s3-initial-terminal.json)

## S2 同模型补测

同一 DeepSeek 模型、同一英文输入，新增一个隔离项目，把项目推理档设为 `off`。模型调用账本中 52 次专员调用使用 `off`，44 次协调者调用仍使用 `low`。Intake 2 次／8.373 秒，Draft 94 次／591.626 秒，端到端 600.028 秒。草稿的 94 次逻辑模型调用中，44 次专员返回 `WORKFLOW_MODELING_FLAT_INVALID`，涉及未引用的表达式节点和调拨动作对同一库存字段重复写入。同一工具内可重试多次，工具结束事件中有 21 次记录这一错误。补测在领域单元建模时触发共享截止时间，形式验证和独立审阅未到达。单次专员调用变短，结构性返工增加，本轮证据不足以支持全局关闭推理。 [模型设置](2026-12-09-live-verification-evidence/s2-off-selection.json) · [补测诊断](2026-12-09-live-verification-evidence/s2-off-diagnostic-summary.json) · [分角色调用账本](2026-12-09-live-verification-evidence/metrics.json)

- **真实三层与交接。** Draft 有 396 条事件、54 个 Agent 节点、3 层，峰值 2。模型在 6 个轮次发出过 `delegate`，其中 1 个轮次在同一批发出 2 次（1／6，16.7%），这 2 次均被参数校验拒绝。实际启动的 2 个委派子 Agent 分属不同轮次，一次带 `note-1` 交接，未重叠。峰值 2 仍来自原生专员。该树由调拨单元的修复委派形成，跨业务域并行委派仍待验证。 [补测完整轨迹](2026-12-09-live-verification-evidence/s2-off-initial-orchestration.json) · [浏览器回执](2026-12-09-live-verification-evidence/s2-off-browser-live-checked-receipt.json)
- **真实自主压缩。** 第 380 条事件的 `trigger` 为 `model`。协调者在 `elevated` 状态下将四条工作笔记归档为 `note-5`，活跃笔记字符从 5,675 降至 2,424，约下降 57%。该事件的总水位从 46,265 降至 43,073 字符，相当于软阈值的 72.3% → 67.3%。下一次协调者调用为 34,426 字符（53.8%），并继续尝试编写调拨单元。三类锚点均填写，共 3 项结论、7 个建模单元 ID、2 个待解决项。7 个 ID 与压缩前的原生建模计划完全匹配，下一次调用仍带同一声明哈希和单元状态。压缩后仍缺成功验证的工作版，未观察到按 ID 恢复或预算兜底。 [锚点前后对照](2026-12-09-live-verification-evidence/s2-off-compaction-anchor-check.json) · [C 标记与 Inspector 截图](2026-12-09-live-verification-evidence/s2-off-browser-live-checked-context-compaction.png)

## 浏览器验收与重启

使用 1440 × 980 的 Chrome 视口打开真实项目的已完成回合。三组基准和 S2 补测均通过有对应事件的回放检查，页面脚本错误为 0。

| 验收项 | 结果与证据 |
| --- | --- |
| 原生项目栏、对话和画布 | 三栏可见，页面无全局横溢。与旧工作区对比，设计 token 和 Studio 主样式文件的 SHA-256 一致。三画布的业务内容、间距和交互等价性待有可用工作版复验。 |
| 轨迹入口与全屏弹窗 | `Agent activity` 按回合懒加载，同 API 的阶段和事件数一致。原生 `dialog` 的字体和颜色与 `--se-*` token 一致，初始焦点落在关闭按钮，`Esc` 和关闭按钮均还原入口焦点。 |
| 拓扑与 Inspector | 节点、边和泳道与实际 Agent 一致。50% 至 150% 缩放及复位、节点和泳道选择联动通过。S1 委派回放实际高亮子节点和连线。补测的 `note-1` 交接边已与事件匹配。 |
| 时间轴与上下文 | 调用跨度、并行峰值、KPI 和水位与真实事件的计算结果一致。未观察到节点重叠或 `NaN`。补测核对了 `C` 标记和锚点，`R` 与 `V` 缺少观察样本。 |
| 汇报回放 | `Reset`、上一条、播放、下一条、拖动进度条、1×／2×／4× 已操作。S1 已检查委派事件高亮。补测第 69 条事件高亮委派节点与连线，第 74 条事件显示协调者 → `repair unit.transfer structure` → `Business operations` 三层调用。 [三级回放截图](2026-12-09-live-verification-evidence/s2-off-browser-live-checked-three-level-50pct-step-74.png) |
| 重启持久性 | 通过。`4319` 用 `npm start` 重启，S1、S2 的轨迹响应 SHA-256、各阶段 `runId` 和事件数均一致。刷新同一浏览器页后重开 S2 草稿，回放可到第 54 条事件。`4329` 压测服务重启也通过，S3 仍可加载两个阶段。 [主 Studio 重启回执](2026-12-09-live-verification-evidence/restart-4319-receipt.json) · [重启后截图](2026-12-09-live-verification-evidence/restart-4319-browser.png) · [S3 重启回执](2026-12-09-live-verification-evidence/restart-4329-receipt.json) |

S2 草稿的图在 100% 缩放时宽 1,728 px，图窗约 902 px，9 个节点中 5 个至少部分超出可见区。50% 可容纳全图，部分文字变小。5 个节点显示相同的 `Business operations` 名称，需要打开 Inspector 才能区分。补测 54 节点的图在 100% 时宽 11,232 px，同一图窗只有 4 个节点完整可见。降到 50% 仍需横向滚动，整张复杂拓扑无法直接投屏展示。 [54 节点最低缩放截图](2026-12-09-live-verification-evidence/s2-off-browser-live-checked-panorama-50pct-draft-attempt-0.png) · [S1 委派回放](2026-12-09-live-verification-evidence/s1-browser-live-checked-replay-delegation.png) · [S2 拓扑回执](2026-12-09-live-verification-evidence/s2-browser-geometry-receipt.json) · [S2 全景截图](2026-12-09-live-verification-evidence/s2-browser-geometry-panorama-50pct-draft-attempt-0.png) · [S3 浏览器回执](2026-12-09-live-verification-evidence/s3-browser-live-checked-receipt.json)

## 下一轮调优判断

1. **先把生成路径带过原生门禁。** 本轮最重的耗时来自抽取、Schema 和建模专员，协调者调用时间占比较低。S2 首次高档 Schema 用尽输出预算，S1 同一失败分派又反复路由。在启动专员前按链路余量分配调用时间，并为抽取、Schema、属性合成和独立审阅保留阶段预算。把原生失败的可修复范围和下一次应调用的工具直接回传给协调者，避免相同分派跨 Agent 重试。
2. **根据可独立执行的业务单元指导委派。** S2 的原生批量工具已形成并行，模型显式委派仍缺复杂场景证据。为 `ORCHESTRATION_GUIDANCE` 增加跨域拆分和同轮批量示例，明确依赖共享声明的工作顺序，避免重复调用同一专员。S1 只有一条规则且只出现一次显式委派，应优先减少故障恢复的额外层级。
3. **让上下文拥有可压缩对象。** 目前只有压力提示时，主要原生状态和工具输出仍会继续推高水位。阶段完成或原生输出达到阈值前，可沉淀带原生 ID 的短工作笔记，并给协调者返回可压缩 ID。再复验 `compact_context` 的三类锚点、critical 兜底、按 ID 恢复和正式门禁结果。S2 默认软阈值下已到 87.8%，现有证据不足以把问题归因于 S3 阈值过低。
4. **先改善投屏读图，再决定离线导出。** 以 54 节点轨迹复验图窗适配、按业务单元聚合重试、折叠子树和关键路径聚焦。节点显示业务单元名，便于区分多次出现的同名专员。压力图增加与软阈值区分的硬阈值参考线。待有完整验证和反馈轨迹后，再判断离线 HTML 的必要性。

## 项目与原始证据

| 场景 | 本地项目 ID | 初始请求 ID | 浏览器或轨迹 |
| --- | --- | --- | --- |
| S1 | `p_20261209_06df97` | `live-s1-initial` | [Studio](http://127.0.0.1:4319/?project=p_20261209_06df97) · [轨迹 JSON](2026-12-09-live-verification-evidence/s1-initial-orchestration.json) |
| S2 | `p_20261209_ad77cc` | `live-s2-initial` | [Studio](http://127.0.0.1:4319/?project=p_20261209_ad77cc) · [轨迹 JSON](2026-12-09-live-verification-evidence/s2-live-s2-initial-orchestration.json) |
| S3 | `p_20261209_323810` | `live-s3-initial` | [Studio](http://127.0.0.1:4329/?project=p_20261209_323810) · [轨迹 JSON](2026-12-09-live-verification-evidence/s3-initial-orchestration.json) |
| S2 补测 | `p_20261209_17eaf2` | `live-s2-off-initial` | [Studio](http://127.0.0.1:4319/?project=p_20261209_17eaf2) · [轨迹 JSON](2026-12-09-live-verification-evidence/s2-off-initial-orchestration.json) |

在线轨迹接口为 `/api/projects/:id/requirement-space/conversation/:requestId/orchestration`。方案目录原有的 `2026-12-09-live-two-phase-erp-acceptance-trace.json` 属于独立 MVP，保留为历史资料。本回执的计数全部来自本轮 Studio 轨迹和调用账本。

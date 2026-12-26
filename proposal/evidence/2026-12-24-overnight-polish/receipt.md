# 夜间工程精修与端到端实测回执

2026 年 12 月 24 日 · 依据[主提案 v08](../../2026-12-23-aisep-proposal-v08.md)与[六幕递进演示脚本](../../plans/2026-12-24-board-showcase-script.md)。本回执严格区分**确定性单测/集成回归**、**六幕演示与独立升级**、**Chrome 视觉走查**和**真实 DeepSeek 实发探测**，缺失数据如实记为未知（`null`）。全部演示账号与数据均在隔离目录内合成，不代表产品用户的正式批准或上线。

---

## 1. 三轮改动摘要

### Batch 1 · 内核、服务端、导出与工作台缺陷清理

- **生成与验证（`code/kernel/gen/`）**：统一 `checkLayers` 与协调模式下的拒绝层分歧处理；强化 `hasStructuralRuleEdits` 与 `applyRuleEdits` 诊断；将 `fixtureEntities` 移出场景体避免污染契约；修正 `peerDisjuncts` 与多查询标签消歧；在提示词与检查中补齐作者待审修订回读及非成员边界说明；保留 `checkCard()` 中的 `optional`/`required` 标记；修正 `coord-plan.mjs` 未结算被取代任务的排水逻辑。
- **规则保持、试用与交付（`code/agent-v1/server/`, `code/kernel/runtime/`, `code/kernel/export/`）**：修复 `retainsRestrictions()` 合取/析取顺序、`observePrior()` 增量字段投影与非法输入截断、`checkReplacedQueryScenario()` 查询拆分后的逐项验证（防止漏检命令回归与同行权限泄露）及角色拆分诊断；支持可选问题跳过、纯问答不销毁 `interruptedView`、`select` 返回 `rev`、409 响应附带安全 `recovery` 元数据；`runtime` 支持 `{ readOnly: true }` 且零外部依赖；`acceptance.mjs` 增加匿名命令 401、多身份观察者拒写不变、无回读写入（`writeWithoutReadback`）与 `outOfGroup` 诚实标注。
- **工作台与构建（`code/studio-prototype/`）**：完善 409 恢复提示与问题卡自由跳转；修复 `expectation` 遮蔽实测结果、跨身份写后 `staleAfterWrite` 与按角色过滤查询路径；将 `?view=...` 推广到全部视图；拆分 Vite `manualChunks` 并更新 `scripts/offline.mjs`，消除入口体积警告并保持自包含 `dist/AISEP.html`；清理遗留 `inspector-offline-*` 目录。

### Batch 2 · 五通道路由、账本泳道、可视化规则与商业视觉体系

- **五通道智能路由与 `coord-ledger`（`code/kernel/gen/coord-ledger.mjs`, `pipeline.mjs`, `expectation.mjs`）**：引入 `lane-0-qa` 至 `lane-4-structural`、`onLedgerEvent` 追加式 `#seq` 事件账本（API 兼容 `blackboard` 别名，无内部思维链）、`lane-3 -> lane-4` 自动升级阀与有界 `peer-fix` 自愈循环（最多 2 轮）。
- **可逆 AI 默认（`product-review.mjs`, `kernel-visual-model.mjs`, `server/index.mjs`）**：首轮支持轻量可逆常识默认 `aiDefaults`（与用户原话、实答来源严格分离），提供 `POST /api/kernel/:projectId/revoke-default` 一键关闭。
- **商业级视觉底座与三套开发者视图**：`visual-foundation.mjs` 提供 `clean-slate` / `warm-editorial` / `compact-workbench` / `crisp-utility` 四套主题令牌；开发者版新增**权限矩阵 + 实体状态机 SVG**（`KernelRuleMatrix` / `KernelStateDiagram`）、**多智能体时间轴泳道与反例流**（`KernelSwimlane`）、**同一记录多身份视角矩阵**（`KernelPerspectiveMatrix` + 只读 `POST /api/kernel/:projectId/perspective`）；用户版隐藏过程噪声，仅保留结果与可关闭的 AI 默认提示。
- **六幕脚本与配置卫生**：新增[六幕递进演示脚本](../../plans/2026-12-24-board-showcase-script.md)与可执行演练脚本 [showcase-6act.mjs](../../../code/kernel/ladder/board/showcase-6act.mjs)；同步修正 `code/README.md`、`code/.env.example` 与 `code/package.json`。

### Wave 3 · 视觉走查精修与真实 DeepSeek 实发探测

- **独立应用与演示数据精修**：升级 `code/kernel/export/login.html`、`pages.mjs` 与 `showcase-6act.mjs` 至 `clean-slate` 商业样式；补齐 `data-aisep-entity`/`data-aisep-id` 属性、移除内联 `style=""`（消除 CSP 警告）、错开三轮演示运行时间并改用自然中文摘要与字段标签；`trial.perspective()` 确保任何已声明的零权限/班外角色均纳入只读探测；在 `standalone-v5` 保留 `#2` 一条待审修订供直接体验。
- **工作台视觉修复（`code/studio-prototype/src/`）**：修复权限矩阵 `.ki-impact-round` 横向溢出（`viewOverflow: 101px -> 0`）、状态机 SVG 边标签重叠、泳道短任务折叠与 `#1/#2` 轻微重叠（增加同轨 `1.0%` 最小间隔与顺序回退比例）。

---

## 2. 确定性测试与构建结果（与实发分离）

| 检查项 | 结果 | 备注 |
| --- | --- | --- |
| `git diff --check -- code/` | PASS（exit 0） | 无空白错误 |
| `cd code; npm run test:kernel`（Batch 2 验收基线） | **1019/1019 PASS** | 42.8s，0 失败，含 `domain-guard` 6/6（未放宽任何正则）、`gen-batch2`、`server-batch2`、六幕演练 |
| Wave 3 定向复验（`gen` 8 文件） | **122/122 PASS** | 含 `OUTPUT_TRUNCATED` 结构化诊断与 `_createdBy` 自相矛盾短路回归 |
| Wave 3 定向复验（`domain-guard` + `server-batch2`） | **11/11 PASS** | 27.3s，含零权限角色视角探测与完整六幕升级 |
| `cd code/studio-prototype; npm run build` | PASS（4.64s） | **0 Vite chunk 警告**，`dist/AISEP.html` 自包含校验通过 |
| `cd code/studio-prototype; npm test` | **163/163 PASS** | 17.9s |
| `code/studio-prototype` Chrome 浏览器测试（串行） | PASS | `batch2-visuals`、`conversation-recovery`、`delivery-record`、`kernel-observations` 7/7；`kernel-resume` 等前次串行 19/19 |

> **说明**：最终 `@verifier` 对冻结代码树的全局重跑结果以本轮主线验收记录为准；上表仅列出已执行并读回的确定性结果。

---

## 3. 六幕演示与独立升级（合成隔离环境）

目录：`E:\AISEP_New\tmp\aisep-showcase-20261224\`（无真实用户数据，未改动本机默认项目库）

- **Studio 项目**：`p_20261223_59c64e`（`班级留言板（六幕演示）`，包含 V1→V5 历史、V4 纯外观修订 `act5-style` 不升版、活跃可逆 AI 默认 `default-content-limit`、待审 `#6` 与 `#4` 待审修订、三轮错开时间的 `ledger` 泳道记录及已注册的 V5 导出包）。
- **V4 → V5 独立升级**：200 条合成记录（180 公开 + 20 待审）、4 个账号、自增高水位 `200`（升级后新写入 `#201`）全部保留；`outsider1` 列表/详情/提交全部返回 `403 ROLE`；`studentA` 刷新后通过 `listPendingEdits` 回读待审新正文（**L5.7 通过**）；`teacher1` 通过后 `studentB` 原编号读到新正文（**L5.8 通过**）；随包验收 `tests/acceptance.mjs` 返回 `passed: true`、`outOfGroup: "verified"`，无 `writeWithoutReadback`。
- **导出摘要**：V4 `3e1e625c7591154de9b5900506e9fd34e31e5660d5bda7adfa04ac85f4b3da70`；V5 `6cae820720aa73615addf9dd0d852ad78214088d3060f69eba4e97327c1ff4f5`。

---

## 4. Chrome 视觉走查（1440×900 与 1280×800）

截图目录：`E:\AISEP_New\tmp\aisep-showcase-20261224\screenshots\`  
布局报告：`E:\AISEP_New\tmp\aisep-showcase-20261224\qa-report.json`

- 11 张截图全部通过：`docOverflow=0`、`bodyOverflow=0`、`viewOverflow=0`、`clippedSvgTexts=[]`、`pageErrors=[]`、**0 条 CSP 警告**（Studio 控制台仅留 1 条非阻塞静态资源 404）。
- 关键视图：`01-user-1440.png` / `01-user-1280.png`（全中文用户版与待审修订对照）、`02-dev-rules-1440.png` / `02b-dev-state-1440.png`（权限矩阵与状态机 SVG）、`03-dev-swimlane-1440.png`（Lane 3→4 升级与 L5.7 反例流）、`04-dev-perspective-1440.png`（点击 `#4 图书馆见` 展开视角矩阵）、`05-dev-delivery-1440.png`（匹配已验证 V5 导出包）、`06-standalone-login-1440.png`、`07-standalone-teacher-1440.png`（含 `#2` 实时待审修订演示）、`08-standalone-studentA-1440.png`、`09-standalone-outsider-1440.png`。

---

## 5. 真实 DeepSeek 实发探测与缺陷修复

目录：`E:\AISEP_New\tmp\overnight-live-20261224\`（摘要：`summary.json`；配置通过标准 `loadEnvFile` 读取，未打印或复制任何密钥）

| 探测案例 | 状态 | 真实调用 / tokens / 墙钟 | 关键观察 |
| --- | --- | --- | --- |
| `l0_board`（首轮开放留言板） | 通过 | 首轮 5 次 / 72,970 tokens（reasoning 42,846）/ 174.9s；低档制页复测 1 次 / 16,169 tokens / 28.5s | 首轮 3 题无臆造班级/老师/驳回；`effort: 'medium'` 下 4/4 次制页触发 `OUTPUT_TRUNCATED`（16384/16384 推理截断，0 HTML 字符）；改 `'low'` 后一次生成 19,731 字符 HTML，保存至 `v1-board.html`，3/3 Chrome 视口零溢出。 |
| `l3_ambiguous_followup`（`「老师以后免审」`） | 未崩溃（规则未对齐） | 7 次 / 119,132 tokens（reasoning 51,733）/ 124.8s | 未再出现 `409 CONTRACT_INVALID`，进入 `lane-4-structural`；`coord-ledger` 清晰捕获校验器幻觉 `_createdBy='stu2'` 导致浪费 2 轮 `peer-fix`（约 50k tokens）。 |
| `l5_structural_escalation`（编辑后审核） | **中途提前退出**（契约已通过回放） | `usage: null`（未记录） | 生成 `message(body, status, pendingBody)`、`editMessage`/`approveEdit` 与 `pendingEdits`（作者与老师可读，`listMessages` 屏蔽 `pendingBody`），L5.7 契约路径成立；脚本在 `expectation` 阶段提前退出，未写出 `result.json`。 |
| `cross_domain_expense`（报销审批） | **中途提前退出**（契约与预期已对齐） | `usage: null`（未记录） | 首轮精准追问 1 题：`「正好 500 元的报销单如何办理？」`；第二轮 `aligned: true`（4/4 场景零分歧）；脚本在写入 `reprobe-summary.json` 前提前退出，未保存 HTML。 |

### 本轮实发捕获并修复的通用根因

1. **`code/kernel/gen/pipeline.mjs`**：`checked()` 改为返回结构化 `{ code: 'OUTPUT_TRUNCATED', reason }`，恢复 `usage.mjs` 对截断制页自动降档至 `'low'` 的保护；`generateCoordinated()` 将新建 `render` 阶段默认推理档位由 `'medium'` 调至 `'low'`。
2. **`code/kernel/gen/expectation.mjs`**：在校验器提示词明确 `_createdBy` 不可变，并新增 `findSelfContradictoryCreatorDisagreements()`，在校验器预期不可能的创建人时直接短路 `peer-fix` 并标注 `EXPECTATION_SELF_CONTRADICTION`，避免误责契约作者与浪费 tokens。

> **限制与未测项**：`l5_structural_escalation` 与 `cross_domain_expense` 因脚本提前退出缺少最终 token/耗时统计（记 `null`，未估算），也未完成端到端真实制页；`l3_ambiguous_followup` 虽未崩溃但尚未按理想方式在 `lane-2-clarify` 主动追问旧待审通知；独立跨领域与直连 Harness 的同条件对照仍待后续安排。

---

## 6. 本机直接启动与体验说明

### 启动隔离 Studio 六幕演示项目（端口 `4318`）

```powershell
.\start-aisep.ps1 -DataDir ..\tmp\aisep-showcase-20261224\studio-data -Port 4318 -NoBrowser
```

浏览器打开 `http://127.0.0.1:4318/?project=p_20261223_59c64e`（如要查看已生成的 V1 独立实发页面，可直接打开 `E:\AISEP_New\tmp\overnight-live-20261224\v1-board.html`）。

### 启动 200 行升级后的独立 V5 留言板应用（端口 `4395`）

```powershell
Set-Location E:\AISEP_New\tmp\aisep-showcase-20261224\standalone-v5
node app/server.mjs --port 4395
```

访问 `http://127.0.0.1:4395/`，使用以下隔离演示账号登录（仅限本机合成演示）：

| 账号 | 角色 | 密码 | 推荐体验 |
| --- | --- | --- | --- |
| `teacher1` | `teacher`（老师） | `demo-teacher-2026` | 查看 201 条记录与 `#2` 待审修订左右对照，实点「通过并替换正文」 |
| `studentA` | `student`（学生甲） | `demo-studentA-2026` | 刷新后在「待审修订」回读自己提交的 `#2` 新正文（L5.7） |
| `studentB` | `student`（学生乙） | `demo-studentB-2026` | 仅看到 `#2` 原公开正文，无法看到待审新正文或删除/审批入口 |
| `outsider1` | `outsider`（班外人员） | `demo-outsider-2026` | 登录后显示「暂无访问权限」，全部接口返回 `403 ROLE` |

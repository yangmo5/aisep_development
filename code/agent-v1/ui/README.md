# AISEP Studio 界面入口

当前产品由 [studio/](studio/) 提供。启动与配置见[项目 README](../../README.md)，桌面交互见[设计约定](../../docs/ui/DESIGN.md)和[任务验收](../../docs/ui/acceptance.md)。

## 当前根路径 `/`

- [studio.js](studio/studio.js) 处理一句话创建、项目切换和视图选择。显示语言取自 [language.js](studio/language.js)，保留用户原话与业务值。首选可操作内容，按需展开详情。
- [collection-prototype.js](studio/collection-prototype.js) 负责单表试用、看板和编辑。「填入示例」按字段类型补齐空项，提交后由试用服务执行内置数据流。[text-rule-review.js](studio/text-rule-review.js) 提供规则变更预览。显式采用前保留当前版本，批次被拒绝时保留输入，核对存储无写入。
- [business-prototype.js](studio/business-prototype.js) 负责完整流程的业务试用。[understanding.js](studio/understanding.js) 和 DSL 对照同一工作版。[lifecycle.js](studio/lifecycle.js) 展示构建、发布和交付状态。原型操作成功、应用实测和用户确认分别记录。
- 「核对业务流程」从原型和对话进入同一个[审阅面板](space/requirements-release.js)。查看当前规则不请求 AI 建议。用户主动起草验收条件、采用局部规则和确认正式生成各自独立。确认当前规格并成功采用后才进入开发。
- 模板和知识入口见[模板维护](studio/template-maintenance.js)、[检索](studio/rag-search.js)和[需求知识接入](../server/requirements/space/knowledge-bridge.mjs)。业务原话和已确认的版本仍是判断依据。

在 `code/` 执行 `node --test agent-v1/tests/studio-language.test.mjs test/studio-config.test.mjs` 可核对语言与启动配置。鼠标、键盘、修改和离线行为按项目 README 的隔离回放验证。

## 历史界面说明

以下保留 P1、早期引擎和经典 HCI 工作台的实现记录。旧界面布局、样例和截图尺寸仅用于理解历史项目。当前 Studio 使用上方入口和电脑端验收约定。

## AISEP Workbench UI（vanilla ESM，无构建）

`agent-v1` 的 P1 工作台前端：三栏布局（项目 / 对话 / 预览与资料），由 `server/index.mjs` 直接托管，
浏览器原生 ESM 加载；无构建步骤、无第三方依赖、无 CDN / 外部字体 / 图标。

## 文件

| 文件 | 作用 |
| --- | --- |
| `index.html` | 单页外壳。引用 `/ui/app.js`、`/ui/styles.css`、`/ui/workbench.css`。 |
| `app.js` | 入口：三栏外壳、项目切换、SSE 连接与补发、发送/停止、快照查看。 |
| `conversation.js` | 中间对话流：用户/助手消息、单题问题卡、按 run 折叠的过程（含 S75 自动复验卡片）。 |
| `panels.js` | 右侧：预览 iframe + 需求 / 覆盖率 / 闭环状态 / 流水线 / 版本 / 轨迹 / 源码。 |
| `dom.js` | 安全 DOM 构建、最小 Markdown 渲染、弹窗、toast。 |
| `api.js` | fetch 封装、`ApiError`、EventStream（SSE）。 |
| `styles.css` | 基础布局与组件样式；仅系统字体。 |
| `workbench.css` | AISEP Workbench 视觉层：浅灰项目轨、白色画布、Inspector、状态色；不引入任何第三方资源。 |

> 文件名使用 `.js` 而不是契约 §5 示例中的 `.mjs`：契约 §3.5 明确 server 只托管
> `.html/.js/.css/.svg`，`server/index.mjs` 的 `MIME_TYPES` 也确实没有 `.mjs`。
> 这些 `.js` 文件全部是 ESM（`agent-v1/package.json` 已声明 `"type": "module"`），以
> `<script type="module">` 加载即可。若后续 server 增加 `.mjs` 的 MIME，可原样改名，代码无需改动。

## 由 server 托管

按 `docs/P1-CONTRACT.md` 与 `server/index.mjs` 的实际路由：

- `GET /` → `ui/index.html`（以根路径返回，所以本页资源用绝对 `/ui/*` 引用）
- `GET /ui/*` → `ui/` 下 `.html/.js/.css/.svg/.json`
- `GET /p/:pid/:rev/index.html` → 不可变预览 HTML
- `/api/*` 与 `/api/projects/:id/events`（SSE）由 server 提供。

`index.html` 另带相对路径兜底（`./app.js`、`./styles.css`），仅在非 `/ui/` 相对挂载时生效；
`file://` 直接打开不支持（API 与 SSE 都需要本地 server）。

## 数据与交互约定

- 事件：`GET /api/projects/:id/events?after=<seq>`（SSE，`id: <seq>` + `data: <event-json>`）。
  刷新/切换项目时先 `GET /api/projects/:id` 与 `GET /api/projects/:id/trajectory` 恢复历史，
  再以 `after=<lastSeq>` 连实时流；断线后自动重连并用 trajectory 补发遗漏事件（按 seq 去重）。
- 每个 run 的过程默认折叠：摘要为「模型调用数 · 工具数 · 编译状态 · 耗时」；展开可见逐次模型调用、
  工具 call/result、编译诊断与覆盖率。模型调用行可打开 `requests/:n` / `responses/:n` 快照（美化/原始两种视图）。
- 问题卡提交：选项 → `{ mode:'option', answerId:<选项文本>, value:<选项文本> }`；
  自由输入 → `{ mode:'text', value }`；`让 AI 决定` → `{ mode:'ai_decide' }`；
  `按当前理解先生成` → `{ mode:'generate_now' }`。提交后立即禁用，重复点击无效；服务端 409 时按失效处理并等待同步。
- 预览 iframe：`sandbox="allow-scripts"`（无 same-origin），默认显示最新 revision；
  版本页可切换到旧版本（工具栏出现「回到最新」）。
- 发送遇到 `409 busy`：提示并保留输入框草稿；运行中/等待回答时仍可点「停止」。
- 需求页 Markdown 自写渲染：标题 / 无序 / 有序 / 段落 / 粗体 / 行内代码 / 代码块 / 引用 / 分隔线；原文全部先当文本处理。

## Workbench 视觉层

`workbench.css` 是 AISEP 自己的设计层，当前提供 **Codex Light / Codex Dark** 两套主题，顶部按钮切换（参考 `MichengAI/dsh-codex-ui` 的配色与层级，Apache-2.0；不引入其 React/DSH 代码）：

- 顶部主题切换按钮（sun/moon）；
- `data-theme="light|dark"`；
- 主题在首屏前应用，避免闪烁；
- 归属与许可证见 `ui/third_party/` 与根目录 `THIRD_PARTY_NOTICES.md`。



`workbench.css` 是 AISEP 自己的设计层：

- 浅灰项目轨 + 白色画布（参考 DSH 实际界面）；
- 近黑文字与黑色主交互；
- 低装饰边框、状态色克制；
- 卡片、状态 chip、pipeline 行、IR 编辑器统一视觉；
- 只覆盖视觉，不改变数据/交互接口；
- 不使用 OpenUI、React、CDN、外部字体或 vendor bundle。

主要 token 在 `workbench.css` 的 `:root`：`--bg`、`--surface`、`--text`、`--muted`、`--accent`、`--ok/warn/danger`、`--radius`、`--shadow`。

## 安全边界

- 所有服务端文本都通过 `textContent` 或文本节点写入；不使用 `innerHTML`、`eval`、`new Function`。
- iframe 固定 `sandbox="allow-scripts"`；不引入任何外部资源。
- 浏览器端只持久化上次选中的项目 id（`localStorage` 键 `aisep.p1.project`），不缓存业务内容。

## 本地检查（无需浏览器）

```bash
cd agent-v1
node --check ui/dom.js
node --check ui/api.js
node --check ui/conversation.js
node --check ui/panels.js
node --check ui/app.js
```

本次交付的验证：5 个模块 `node --check` 全通过；4 个非入口模块可被 Node 直接 import（导入图链接通过）；
Markdown 渲染在最小 DOM shim 下验证 `**bold**`/列表/代码块结构正确且恶意字符串只作为文本、不产生元素。
**未做真实浏览器可视化验证，也未实际启动 server 联调**（server 启动会写入 `agent-v1/data/`，超出本次只写 `ui/` 的范围）。

## 与契约的补充 / 偏差

1. **扩展名**：契约 §5 写 `app.mjs`，但 §3.5 的静态托管白名单与 `server/index.mjs` 的 `MIME_TYPES` 只支持
   `.js`；因此实现为 `.js` + ESM（见上）。建议契约统一为 `.js`，或 server 增加 `.mjs` MIME。
2. **选项答案字段**：契约只定义 `answerId?`，server 的 loop 实际用 `value` 作为答案文本；本 UI 在
   `mode:'option'` 时同时发送 `answerId` 与 `value`（都等于选项文本），两端都可解析。
3. `GET /api/projects/:id` 的 `run` 仅在存在活动 run 时返回；UI 保留事件流里最后一次 run 状态（已完成/失败/停止），
   避免刷新后页头状态消失。
4. `GET /api/projects/:id/source` 的 `data` 可能是字符串或对象，两种都兼容。
5. `GET /api/projects/:id/revisions` 若未带 `url`，UI 按契约路径推导 `/p/:pid/:revision/index.html`。
6. 未实现流式模型输出（契约不要求）；模型文本以 `assistant_message` 完整事件呈现。

## 会话标题

- 新建项目不填名称时，首条用户消息后自动生成 fallback 标题与可选 LLM 标题；
- 用户填写名称或点击「改名」后标题锁定为 user；
- `project_title_updated` 事件会更新侧栏、标题栏；
- 标题服务在 `server/core/project-title-service.mjs`，不占主对话上下文。

## S75 闭环状态（status）

右侧「闭环状态」标签页（`panels.js`，tab id 仍为 `verification`）以 `GET /api/projects/:id/status` 为唯一结论源，结构见 `docs/minimal-agent-v1/S75-CLOSED-LOOP-REFACTOR.md` §2.1。页面内容：

- 结论头：`release.verified` → verified / blocked / draft，显示证据 `revision`、当前预览 `previewRevision`、`qualityMode`；
- 版本一致性横幅：`status.revision ≠ project.previewRevision`、`stages.runtime.stale`、runtime revision 不一致、没有 runtime 报告时给出「证据过期」级提示与「重跑门禁 / 重跑验收」；
- blockers 列表：`scope`、`message`、`evidence`、`fixHint`、`refs`；顶部「让 Agent 修复阻断项」把阻断项整理成结构化 `POST /messages` 消息发给 agent；
- advisories 分组（假设 / 验收深度 / 矩阵 / 未决决策 / 基线 / AI 评审 / 运行警告）：可「接受剩余建议项」→ `POST /release/accept-advisories`；
- pendingAssumptions：可「批量确认假设」→ `POST /requirements/assumptions/batch`（`{ids, decision:'confirmed', confirmedBy:'user'}`）；接口未就绪（404）时自动降级为逐条 `POST /requirements/assumptions`；
- 快捷操作：运行门禁（`POST /requirements/review` + `useAi:false`）/ 运行验收（`POST /verify`）/ 重新编译（发消息让 agent compile + publish）；
- runtime 失败用例展开：UC → 失败步骤；阶段明细（gate/runtime/acceptance/nfr/consistency/baseline/copy）；`nextActions`、发布门原因。

其他面板顶部统一显示 `statusMiniStrip()`（verified/draft/blocked、阻断数、建议数、证据 revision、「证据过期」、跳转按钮），覆盖「覆盖率」「需求质量（含 NFR/证据一致性）」「流水线」三个页面，避免多套结论。

SSE：`auto_verification` / `auto_verification_round` / `auto_repair_exhausted` 在对话流中作为 run 过程卡片展示（阻断数 / 建议数 / 失败用例 / 轮次），不影响普通消息；卡片与状态页按钮都可跳到「闭环状态」。`run_finished.autoRepair.rounds` 会显示在运行状态中。

容错：status 接口 404/超时/异常 **不白屏**。「闭环状态」页会显示降级横幅并回退到旧版流水线视图；tab 徽标隐藏；其他面板顶部条不渲染。任何发布/验收/门禁动作完成后会清空状态缓存并刷新当前面板（`invalidateStatus` / `afterStatusAction`），切换项目与切换标签都会强制重新拉取 status。

依赖的 status 字段（缺省均可降级）：`schema`、`revision`、`buildHash`、`generatedAt`、`qualityMode`、`release.{status,verified,reasons,advisoriesHash,acceptedAdvisoriesHash,advisoriesAccepted}`、`blockers[].{id,scope,message,evidence,fixHint,refs}`、`advisories[].{id,scope,kind,message,evidence,fixHint,refs}`、`stages.gate.{status,stale}`、`stages.runtime.{present,ok,revision,stale,failedCases[]}`、`stages.acceptance.{mapped,total,heuristic,weak,missing}`、`stages.nfr.{targetMet,targetFailed,targetUnknown}`、`stages.consistency.{ok,blockers}`、`stages.baseline.{version,stale,confirmed}`、`stages.copy.warnings`、`pendingAssumptions[].{id,statement,status}`、`nextActions[].{id,label,kind,reason}`。另依赖 `GET /api/projects/:id` 的 `project.previewRevision` 做版本一致性判断。

## AISEP 2.0（v2 引擎）UI

`app.js` 读取 `GET /api/health.engine`：为 `v2` 时设置 `document.body.dataset.engine="v2"`、动态 `import('./engine2.js')` 并 `mountEngine2(...)`，同时隐藏 legacy 右侧 tabs（DOM 保留，不删除）。`engine !== 'v2'` 时行为与 v1 完全一致（engine2 不挂载，v2 卡片不渲染）。

`engine2.js`（新）提供 v2 右侧三标签：

- 预览：`/p/<pid>/live/index.html`（live 工作区）或 `/p/<pid>/<rev>/index.html`（版本快照）；工具栏含版本下拉、刷新、新窗口打开（Tauri `open_external` 或 `<a target=_blank>`）；加载慢/失败有覆盖提示。
- 状态：交付状态（verified / draft / 待确认）、revision、确认人与时间；「重跑检查」`POST /api/projects/:id/hard-checks`、「确认交付」`POST /api/projects/:id/deliver-confirm {confirmedBy:'user'}`；硬检查项（通过/警告/失败 + evidence/fixHint）；需求覆盖（required/tagged/missing/coverageRate）；1440/900/640 截图缩略图（点击放大；路径含多候选 URL 兜底）。
- 版本：revision 列表（buildHash/时间/文件数）+「预览此版本」。

数据源：`GET /api/projects/:id/delivery`（`{delivery:{status,revision,checks,coverage,confirmedAt,confirmedBy},revisions}`）、`GET /api/projects/:id/runtime-verification`（v2 硬检查报告：`checks/screenshots/metrics/coverage`）、`GET /api/projects/:id` 的 revisions 兜底。接口 404/异常不白屏：状态页显示降级横幅 + 重试，版本列表回退项目详情，预览仍可用。

对话流（v2）额外卡片（`conversation.js`，`tool_result`/硬检查事件驱动）：

- `browser_screenshot` → 截图卡（缩略图，点击放大；`result.path/width/height/bytes`）。
- `publish_preview` → 结果卡（revision + buildHash + 硬检查通过/失败项 + 「重跑检查」「确认交付」）。
- 自动硬检查（`hard_checks_result` / `auto_hard_checks` / `auto_checks`，或带 `checks` 的 `auto_verification`）→ 检查结果卡（失败项 + 三张断点截图 + 查看状态）。
- `present` → 交付卡（summary + 交付文件列表 + 确认交付）。

样式全部追加在 `workbench.css` 末尾：布局级规则以 `body[data-engine="v2"]` 作用域；`e2-*` / `v2-card*` 类名仅由 v2 DOM 使用，v1 不渲染。900px / 640px 断点单独适配（截图网格 3→2→1 列、工具栏换行、按钮铺满）。

SSE/字段依赖（缺省均防御）：`preview_published`；`tool_result.payload.{callId,name,ok,summary,result}`，其中 `result` 为 `browser_screenshot={path,width,height,bytes}` / `publish_preview={revision,buildHash,ok,checks,failedChecks}` / `present={summary,files}`；`delivery_confirmed` / `delivery_presented` 触发面板刷新。截图 HTTP 路由为 `/api/projects/:id/checks/<file>`（服务端已实现，`image/png`）；UI 另保留 `/p/:id/checks/<file>` 第二候选与路径占位兜底。硬检查事件服务端类型为 `hard_checks`（payload：`revision/ok/total/failedChecks(ids)/screenshots(paths)`），UI 同时兼容 `hard_checks_result` / `auto_hard_checks` / `auto_checks` / 带 checks 的 `auto_verification`。


## HCI 工作台 DSL 视图（RDL 语义视图）

工作台顶部「DSL」标签（深链 `/ui/space/workbench.html?project=<pid>&view=dsl`）打开 RDL 语义视图。
它读取 `GET /api/projects/:id/requirement-space/dsl`，只读、不调用模型、不改变工作版本。

- `dsl-format.js`：纯函数层——对象展开、关系派生、分层布局、表达式/值类型打印、RDL 源码与编译链；可在 Node 直接测试。
- `dsl-view.js`：图谱 / RDL 源码 / 变更三种模式；搜索、类别筛选、缩放与「适应」；检查器显示表达式树、来源与直接/反向关系，并联动「本次变化」；每 6 秒轮询 `?head=1` 自动刷新。
- `dsl-view.css`：视图样式；`.requirements-layout[data-view="dsl"]` 使用整页宽度并隐藏对话栏；深色与 390px 窄屏适配。
- 变化：`change.units` 按对象列出新增/修改/删除与 JSON 指针；横幅「本次语义变化」、`只看变化`、`变更清单` 与「在图中查看」。当前投影实现见 [DSL 视图](../server/requirements/space/hci/dsl-view.mjs)。

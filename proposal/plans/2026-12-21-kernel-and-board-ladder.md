# AISEP 开发方案 · 一个业务内核，两个出口，用留言板阶梯检验进步

2026-12-21 · 取代 [2026-12-18 开发技术方案](2026-12-18-aisep-v2-development.md) 的开发顺序 · 依据 [完整构想](2026-12-20-aisep-complete-vision.md) 与 [主提案](../2026-12-23-aisep-proposal-v07.md) · 新代码目录 `code/kernel/`，另见 [code/kernel/AGENTS.md](../../code/kernel/AGENTS.md)

## 0. 一句话

把 AISEP-RDL 收窄成一个小而稳、可嵌入的业务内核（角色、状态、命令守卫、可见性、修改范围、不变量、验收）。界面和内核表达不了的业务逻辑由模型自由编写（`extern`），在内核检查下运行。原型和正式应用运行同一个内核、同一套界面、同一组验收。用一条越来越难的留言板阶梯衡量系统的真实进步。

## 1. 为什么换路

四条可核实证据表明，瓶颈不在单个 bug，而在“手写受限小语言承载全部应用”的结构：

1. **受限小语言覆盖面受限于手写分支。** [unified-intake.mjs](../../code/agent-v1/server/core/unified-intake.mjs) 引入了约 40 个领域起草器（pulse、custody、ledger、stock、nesting、worksheet 等），提示词把小语言格式写死，并在第 216 行左右用正则 `/附件|上传|自动备份|多级/` 直接返回 `unsupported`；`code/agent-v1/ui/studio/` 下堆积了约 60 个领域专用视图组件（`*-view.js`）。
2. **`extern` 出口被锁死在原生参考结果上。** [runtime.mjs](../../code/agent-v1/server/core/rdl-v2/runtime.mjs#L39-L41) 要求 `extern` 的输出与原生解释器完全一致（`Native effects are the exact postcondition`），实际上只能重做原生已经会算的逻辑。
3. **原型与正式应用是两套实现，正式生成从未闭环。** [12-17 工程记录](../evidence/2026-12-17-engineering/receipt.md)中，唯一一次真实工程运行消耗 4,566,051 token 后主动停止，未发布。
4. **盲测结果与直写对照印证方向。** [12-19 12 道盲测](../evidence/2026-12-19-heldout/receipt.md)两侧均为 0/12，AISEP 有 7 个首答是 `unsupported`；而 [12-15 直写 HTML 对照](../evidence/2026-12-15-direct-contrast/receipt.md)中，预算充足时同一模型直接写 HTML 完成了全部 4 个样本的最小动作。

**结论**：能力上限等于手写小语言的上限，每来一个新需求就要加分支。旧路径（`legacy`、`rdl-v2`）保留、只修缺陷、不再新增领域起草器和专用视图；新路径在 `code/kernel/` 并行建设，用阶梯数据决定何时切换默认。

## 2. 留言板阶梯

规则：每级只新增一类能力；同一项目从 L0 连续走到当前级；用户话术、问题卡回答意图、验收检查事先冻结在 `code/kernel/ladder/board/`；系统代码不得出现阶梯业务字面量（见 §6）。阶梯成绩 = 连续通过的最高级，同时报告每级检查通过数、模型调用、token、耗时、问题数、人工干预。**当前已验证至 L4。** [K6](../evidence/2026-12-21-K6/receipt.md) 在 Studio 真实生成至 L3。[K7](../evidence/2026-12-21-K7/receipt.md) 在同一项目回放这批回复形成 V4，再经确认导出并关闭 Studio，独立应用通过 L4。L4 无新增生成样本。 [K5 单轮实测](../evidence/2026-12-21-K5/receipt.md)保留改口前后记录、两次预览隔离和界面提示偏差。

| 级 | 用户新说的话（冻结话术示意） | 新能力 | 关键验收（全部要过） |
| --- | --- | --- | --- |
| L0 | 我想做一个轻量的留言板软件。→ 问题卡 → 任何人都能发，所有人立即可见 | 首轮理解、问题卡、单实体增查 | 问题卡 0–4 题且涉及“谁能发/谁能看”；发一条后另一身份可见；空正文被拒且无写入；刷新后仍在 |
| L1 | 我们班用的，只有班里的人能进。作者可以删自己的留言，不能删别人的。 | 身份与归属、行级权限、拒绝无写入 | 学生甲删本人成功；学生乙删甲的被拒且库不变；班外身份列表和按编号读取都读不到 |
| L2 | 学生和老师都可以发，都得老师审过全班才能看到。作者自己能看到待审的。 | 状态决定可见性、审批 | 构想 §2.2 三条留言表（周五班会/图书馆见/操场见）逐格通过；待审正文按编号也读不到；只通过“图书馆见”后“操场见”仍不可见 |
| L3 | 老师以后发的就直接让全班看吧。现在排队的照旧，学生的也照旧。 | 改口、预览/放弃/采用、存量不变、业务版本 | 构想 §2.3 表通过；预览不改试用数据；放弃回到 V1；采用成为 V2；老师原有待审留言仍待审 |
| L4 | （用户点生成应用并批准） | 导出正式应用 | 关闭 Studio，干净目录按 README 启动；空库无试用留言；四个新账号重做 L0–L3 验收；重启数据仍在；未登录不可访问 |
| L5 | 以后允许学生编辑自己的留言。旧内容继续展示，新内容老师通过才替换。 | Day-2 内容版本与数据迁移 | 正式库预置 200 条（180 已公开、20 待审）；副本演练迁移；构想 §9 表四行通过；按原编号逐条比对；迁移失败不切换 |
| L6 | 每人每天最多发 3 条；列表按热度排，置顶永远最前。 | 时间窗口计数、`extern` 算法加性质检查 | 第 4 条被拒无写入、次日可发（时间由测试注入）；热度排序由 `extern` 实现，内核检查结果是可见集合的排列、置顶在前、不泄露待审；故意写坏的 `extern` 被拒并回滚 |
| L7 | 允许发图片附件，单张不超过 2MB。 | 文件存储 | 附件随留言可见性（待审附件他人取不到）；超限被拒；导出应用中附件可备份恢复 |
| L8 | （外部开发者直接改导出代码） | 人工改动回流 | 列表改卡片：验收仍过且改动保留；新增“导出全部”泄露待审正文：验收重放报出具体违例 |
| L9 | 全年级多个班，年级主任可以只读查看所有班。 | 组织隔离、跨组只读、质量契约 | 班级互不可见；主任只读、写入被拒；1 万条下列表 ≤ 1 秒 |

**防过拟合**：K1 起同时维护两个姊妹领域手写契约夹具（报修工单：已结单仅报修人和实际结单人可见；活动报名：名额上限与超额拒绝）。每完成两级，用同结构话术在姊妹领域各跑一次，单列成绩。陌生需求盲测按主提案第 7.3 节另行组织，阶梯题不能当盲测。

## 3. 架构：一个内核，两个出口

```mermaid
flowchart LR
    K["RDL 内核 (K)：角色、状态、守卫、可见性、修改范围、不变量、验收"]
    P["无头能力协议 (P)"]
    UI["模型自由写的 UI"]
    EX["模型写的 extern 函数"]
    PR["原型：本地解释执行"]
    APP["正式应用：同一内核导出加固"]
    A["验收场景 (A)"]
    K --> P
    EX -->|"平台检查守卫、修改范围、不变量"| K
    UI --> P
    P --> PR
    P --> APP
    A -->|"无头回放"| PR
    A -->|"同一套回放"| APP
```

### 3.1 内核 `code/kernel/runtime/`（零依赖，可整体复制进导出应用）

- **契约格式 `rdl-k/1`**：JSON + JSON Schema（`runtime/contract.schema.json`）。顶层 `version, roles, entities, commands, queries, invariants, scenarios, gaps, sources`。命令、查询、不变量、场景都有稳定 `id` 和指向原话的 `sources`。
- **字段类型**：`text, integer, boolean, enum, time, actor, ref(entity)`，可带 `required, maxLength, min, max, default`。系统字段 `_id, _rev, _createdAt, _createdBy`。
- **表达式**：JSON AST，节点有限：字面量、`row.x`、`input.x`、`actor.id`、`actor.hasRole(r)`、`actor.attr(x)`、`now`、比较、`and/or/not`、`add/sub/mul/div/mod/min/max`、`if`、`in`、`count/sum/exists(entity, where)`、`len`。先类型检查再求值，无循环、无 IO。
- **命令**：`roles, input[], target?{entity, by}, guard, effects[]`（`insert|update|delete`，带 `set` 表达式）或 `impl:{extern}`、`modifies[entity.field], ensures[]`。
- **执行顺序（单个 SQLite 事务）**：输入类型 → 角色 → 目标存在且对该身份可见 → `guard` → `effects` 或 `extern` → 实际写入 ⊆ `modifies` → 类型 → `ensures` 与全部 `invariants` → 提交。任一步失败回滚，返回 `{status: denied|invalid|error, code, ruleId}`。拒绝前后业务表逐行哈希相同。支持幂等键。
- **查询**：`entity, roles, where(row, actor, input), fields[], order[], limit` 或 `impl:{extern}`（只读，结果须是基础可见集合的子集或排列，字段不超出 `fields`）。没有裸读：按编号读取就是给某个查询加 `_id` 条件，详情与列表遵守同一可见性。
- **能力投影 `caps(actor)`**：可用命令/查询、输入结构、按记录可作用的 `_id`（参考 `agent-v1` 的 `runtime.mjs` 中 `projectCapabilities` 思路）。
- **存储**：`node:sqlite`（本机 Node v24.15 已内置），每个 `entity` 一张真实表；`_meta` 记录契约哈希与版本；迁移按版本号执行。
- **场景回放 `replay(contract, scenarios, {now})`**：内存库运行，期望与实测分开记录。

### 3.2 `extern`（`code/kernel/runtime/extern.mjs`）

- 模型写的 `extern/<name>.mjs`（`export default function (ctx)`）。
- 在 `worker_threads` 中运行（`resourceLimits`、超时 1 秒、`node:vm` 上下文只暴露 `ctx`，无 `require`/`fs`/`net`）。
- 输入只有本次 `input`、`actor`、相关查询的可见结果、注入的 `now`。命令型输出补丁 `{op, entity, id?, set}`；查询型输出 `_id` 列表或行。
- 内核照常做 §3.1 全部检查，不要求与任何参考实现一致。

### 3.3 能力协议与两个出口

- **统一 API（原型与正式应用相同）**：`GET /api/caps`、`GET /api/q/:id`、`POST /api/cmd/:id`。原型的身份来自 Studio 试用身份，正式应用来自登录会话。界面无法自选身份。
- **`aisep-client.js`**：`aisep.caps() / query(id, params) / command(id, input) / onChange(fn)`；Studio 内走 `postMessage`，正式应用走同源 `fetch`。
- **界面**：模型生成 `ui/index.html`（内联 JS/CSS，原生 JS，不引外部网络资源）。Studio 用 `<iframe sandbox="allow-scripts">` 加严格 CSP 承载（可参考现有 [prototype-view-host.js](../../code/agent-v1/ui/studio/prototype-view-host.js)）。代表业务记录的元素必须带 `data-aisep-entity`、`data-aisep-id`，供“选择元素”使用。静态检查：界面引用的命令/查询 id 都在契约中。
- **正式应用 = 导出**：复制 `runtime`、契约、`ui`、`extern`，加本地账号（`scrypt`、管理员初始化命令）、迁移、`tests/acceptance.mjs`（HTTP 回放全部场景和独立预期）、README（启动、备份即复制 sqlite 文件、恢复）。不复制试用数据。第一阶段导出不需要模型参与。

### 3.4 生成管线 `code/kernel/gen/`（可依赖 `agent-v1` 的模型客户端）

- 复用 [model.mjs](../../code/agent-v1/server/model.mjs) 的 `createModelClient(resolveModelConfig(env))`；每次调用写 `usage.jsonl`（阶段、token、耗时、重试）。
- **首轮**：调用 A 输出问题卡（0–4 题，沿用现有问题卡格式：推荐项、理由、其他选项、自由填写）或契约。契约先过 schema 与类型检查，再在内存库回放自带场景；失败带错误修复一次；仍失败如实报告，不降级为更简单的软件。表达不了的规则写 `extern`；`extern` 也做不到（真实通知送达、外部硬件等）写进 `gaps[]` 并保留原话，绝不静默删除条件。
- **界面**：调用 B 依据契约生成 `ui/index.html`，静态检查失败修复一次。
- **改口**：输入当前契约、原话、选中元素引用，输出完整新契约。系统算规则级差异，在试用库副本上迁移预览，按每个试用身份运行全部查询得出“谁看到的记录变了”。采用才形成新业务版本；放弃丢弃副本。实体结构、命令输入或目标、查询投影或输入变化，命令或查询增删，以及用户明确要求修改界面时，都重新生成界面。固定标签不写死权限或审核说明。
- **独立预期（K9）**：另一次调用只看原话和契约接口（id、标签、输入结构），不看 `guard`/`where`/`effects`，写黑盒场景由内核回放。自带场景通过而独立预期失败，说明两边一起理解错，先修契约。
- **零调用承诺**：普通试用、切身份、看理解、看旧版、打开生成审阅，零模型调用。

### 3.5 Studio 接入

- 新后端开关 `AISEP_STUDIO_TRIAL_BACKEND=kernel`（沿用 [server/index.mjs](../../code/agent-v1/server/index.mjs#L4687) 的 `trialBackend(directory)` 机制），旧后端行为不变。
- 三栏保持：左栏、对话、问题卡复用；项目理解由契约确定性渲染（角色 × 动作 × 条件 × 结果，本轮变化高亮），不另调模型总结；右栏为沙箱界面、试用身份切换、选择元素。

## 4. 阶梯怎么跑

- 在仓库根目录运行 `node code/kernel/ladder/run.mjs --suite board --to L3 --out <dir>`，从空项目按冻结话术逐轮请求模型，问题卡按冻结意图作答。以下模型绑定与逐级冒烟适用于生成阶梯。
- 单独复验导出时运行 `node code/kernel/ladder/run.mjs --suite board --to L4 --out <dir>`，输出目录须为空。[L4 运行器](../../code/kernel/ladder/l4/delivery.mjs)使用 K6 `live-2` 归档和固定的 V4 接口映射，脚本确认后停止本次 Studio 进程。只将导出目录带到仓库外，按随包 README 验证空库、四个新账号、HTTP、桌面 Chrome、重启与备份恢复。审阅、返回和导出均不请求模型。
- 检查用抽象步骤书写（“学生甲发布‘图书馆见’”“学生乙按编号读取它”），不依赖模型起的 id。运行器用一次独立模型调用把抽象步骤绑定到 `caps` 中的具体命令/查询，存 `bindings.json`，计入评测成本（与产品成本分开）。绑定不唯一或找不到，记该检查失败。
- 每级一次浏览器冒烟（Playwright，1440×900）：打开界面、切身份、通过界面完成一个动作、截图。
- 输出 `summary.json`。每张任务卡只写一份简短回执 `proposal/evidence/<日期>-<卡号>/receipt.md`（结果、命令、失败、未完成项）。

## 5. 任务卡（按顺序交给 Codex）

每张卡：分支 `kernel/<卡号>`，先写测试，小步提交，`cd code; npm run test:kernel` 与 `npm test` 都通过后合入 `main` 并推送。

| 卡 | 内容 | 完成标准 |
| --- | --- | --- |
| K0 | 仓库卫生与骨架：`.gitattributes`（文本 LF，`*.ps1` CRLF）；`code/kernel/{runtime,gen,ladder,test}`；`code/package.json` 增加 `test:kernel` 并纳入 `npm test`；字面量守卫测试 | `npm run test:kernel` 可运行；守卫测试能发现故意放入 `runtime` 的“留言”并失败 |
| K1 | 内核：schema、表达式、SQLite 存储、命令执行、查询可见性、`caps`、场景回放。夹具：手写留言板 L0–L3 契约、报修工单、活动报名 | 三领域夹具全部场景通过；构想 §2.2 与 §2.3 两张表编码为场景并通过；七类拒绝（角色、目标不可见、`guard`、`modifies` 越界、不变量、`ensures`、类型）各有测试，拒绝前后逐行哈希相同 |
| K2 | `extern`：worker 沙箱、补丁校验、查询型性质检查 | 热度排序夹具通过；写未声明字段、泄露待审行、超时、抛错、非法结构五个坏例都被拒并回滚 |
| K3 | 能力协议 HTTP 服务、`aisep-client.js`、沙箱宿主页；为 L2 夹具手写最小界面 | Playwright：学生甲发、学生乙看不到、老师通过、学生乙看到；界面伪造身份无效 |
| K4 | 生成管线首轮、界面生成、阶梯运行器与绑定 | L0–L2 从空项目连续通过，3 次中至少 2 次；用量完整 |
| K5 | 改口：契约差异、副本迁移、按身份影响预览、采用/放弃、业务版本 | L3 通过；预览期间试用库不变 |
| K6 | Studio 接入（`kernel` 后端） | 1440×900、1280×800 下鼠标键盘走完 L0–L3；试用操作零模型调用（用量日志断言）；旧后端回归不变 |
| K7 | 导出独立应用 | L4 通过 |
| K8 | Day-2 迁移 | L5 通过 |
| K9 | 独立预期与三方对照 | 故意让契约漏掉“作者能看自己的待审”时独立预期能报出；L0–L5 回归不变 |
| 之后 | L6–L9、姊妹领域、与 B0 同条件对照 | 按主提案第 7.3 节 |

K0–K3 不调用模型；K4 起才有模型成本。

## 6. 约束（同步写入 `code/kernel/AGENTS.md`）

- `runtime` 不 import `code/agent-v1`，不引入 npm 依赖。
- `runtime`、`gen` 不出现阶梯与夹具业务字面量（留言、公告、班级、老师、学生、维修、报名、board、message、teacher、student、repair 等），守卫测试强制。
- 表达不了就写 `extern` 或记入 `gaps`；禁止返回 `unsupported` 后降级，禁止删条件换成功。
- K6 之前不修改 `code/agent-v1`（允许 import 其模型客户端）；不改变 `legacy`、`rdl-v2` 行为。
- 模型调用一律记用量；脚本回放、自动点击不算用户确认。
- 不读取、打印或提交 `.env`。

## 7. 何时停下来重新评估

- **K1 结束**：若三领域夹具中某条核心规则只能靠 `extern` 表达，先评估给表达式加一个同时适用三领域的通用节点，不为单一领域加分支。
- **K4 结束**：L0–L2 首次契约通过率（含一次修复）低于 80%，先改契约格式或提示，不进入 K5。
- **K7 前后**：导出应用需要大量模型修补才能运行，说明“导出加固”假设不成立，回到方案讨论。
- **姊妹领域成绩明显低于留言板**：视为过拟合，暂停加级，先修通用机制。

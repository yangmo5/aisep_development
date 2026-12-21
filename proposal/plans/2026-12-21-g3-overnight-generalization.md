# G3 夜间通用修复与稳定性迭代方案

2026-12-21 · 基于 [G2 开发集真实基线回执](../evidence/2026-12-21-G2/receipt.md)（提交 `54cf60b`）编写 · 适用分支：`kernel/G3`

## 一、G2 基线实测诊断（可核实起点）

在 [开发集 v1](../benchmarks/dev/2026-12-21-dev-v1.json)（12 题 × 3 轮 = 36 轮，`deepseek-flash`，无模拟、无人工干预）上：

- **总体成绩**：通过 **2 / 36（5.56%）**，三次全过 **0 / 12（0%）**（仅 `D03` 第 1 轮、`D09` 第 1 轮通关 L0+L1）。
- **成本与耗时**：总计 151 次真实调用（其中内置修复 38 次），已知 token 1,826,601（另 2 次 HTTP 200 `bad-response` 用量缺失），墙钟 81 分 15 秒。无 `CALL_LIMIT`、`TOKEN_LIMIT` 或 HTTP 429。
- **7 层首败分布（共 34 次）**：

| 层级 | `question` | `contract` | `expectation` | `ui` | `binding` | `check` | `browser` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 首败次数 | 0 | 18 | 10 | 0 | 5 | 1 | 0 |

关键事实：**凡通过契约、独立预期与绑定且未改表结构的关卡，界面校验（15/15）、桌面浏览器冒烟（9/9）和业务检查全部通过。** 瓶颈高度集中在 4 个可跨题复用的通用缺陷（覆盖 32/34 次首败，另 2 次为上游网关 HTTP 200 `bad-response`）。

## 二、优先攻克的四类通用根因

### G3.1 表达式编译路径诊断 + `sum` / 全局不变量 / 整除与改口布局提示

覆盖 G2 中 **18 次 `contract` 首败 + 1 次 `LAYOUT_RESET`**。

1. **精确诊断路径（`code/kernel/runtime/expression.mjs`、`code/kernel/runtime/contract.mjs`）**：
   - 编译失败时保留原有 `code`（`EXPRESSION` / `CONTRACT`）与 `path`（确保兼容 `expectation.test.mjs` 对 `$.scenarios[i].steps[j]` 的路径匹配）。
   - 同步写入结构化 `error.diagnostic = { path, reason }`，指向具体的子表达式路径与可读错误原因，例如：
     - 在无当前行作用域（如顶层 `invariants[].check`）使用 `["row", ...]` 时，提示改用 `exists` / `count` / `sum`；
     - `sum` 参数个数或类型不符时，提示标准形式必须为 `["sum", entityId, whereBooleanExpr, numberValueExpr]`（过滤条件在前、数值表达式在后）；
     - 运算符参数个数或操作数类型不匹配时，指出具体运算符、期望类型与实际类型。
   - 解决 `pipeline.mjs` 内置修复重试仅能看到裸 `"TypeError: Invalid expression"` 导致的盲修问题。**实现后先用 `proposal/evidence/2026-12-21-G2/live/` 下 17 份 `contract-failure-*.json` 做只读离线校验，确认每份都能准确定位根因路径。**
2. **通用契约提示修正（`code/kernel/gen/prompts.mjs`）**：
   - 补齐 `sum` 三参数标准写法（实体 ID、布尔过滤条件、数值表达式 `["row", field]`）；
   - 明确顶层 `invariants[].check` 无当前行作用域，必须使用 `["not", ["exists", entity, ...]]` 或 `count` / `sum`；
   - 给出整数向下取整的标准表达：`["div", ["sub", a, ["mod", a, b]], b]`（避免直接 `div` 产生小数触发 `TYPE`）；
   - 明确本地字符串/日期/区间计算均不应写入 `gaps`；
   - 在 `changePrompt` 中明确：**禁止为区分新旧规则给实体新增版本或标记列（如 `pricingRule`）**；仅对今后新记录生效的计算或计价规则只写入创建命令的 `effects` 与 `ensures`，保持 `entities` 与 `previous.contract.entities` 完全一致。

### G3.2 独立黑盒预期格式与拒绝码死锁消除

覆盖 G2 中 **10 次 `expectation` 首败**（必须保持 `code/kernel/test/expectation.test.mjs` 全部 9 项现有测试 100% 通过：盲语法重试、不泄露候选实现、K9 留言板 L2 漏规则检出）。

1. **消除小数导致的 `EXPECTATION_INVALID`（`D03-r3`、`D12-r3`）**：
   - 在 `code/kernel/gen/expectation.mjs` 的 `instruction` 中明确：场景 JSON 中的数值仅允许安全整数，严禁写 `1.5`、`10.5` 等小数。
   - 在 `parse()` 中检测非整数数值时，返回清晰的公共格式错误提示，指明具体场景与步骤编号包含小数。
2. **消除拒绝码分层差异导致的 `INTERFACE_CHANGED` 死锁（`D04-r3`、`D05-r2`、`D07-r3`、`D09-r3`、`D11-r3`）与示例过度外推（`D10-r1/r3`）**：
   - 在 `instruction` 中阐明：`invalid / TYPE` 仅对应违反 `commands[].input` 已声明的字段类型、`min`、`max`、`maxLength`、`values` 或 `required`（`text` 无 `minLength`，空串走 `GUARD`；未写在 `input` 声明上的数值边界走 `GUARD`；目标行状态变化后不再对当前角色可见时重复操作走 `TARGET`）。原话中「格式如 2027-05-01」等举例不视为额外格式拦截要求。
   - 在 `observe()` 中核查拒绝码对齐规则：当某步 `command` 预期被拒绝（`expected.status !== 'ok'`）且候选也在**同一 `ruleId`** 上以合法拒绝码（`['TYPE','ROLE','TARGET','GUARD','INVARIANT','ENSURES']` 且 `status` 与 `code` 合法配对，绝不含 `EXTERN_THROW` / `EXTERN_TIMEOUT` / `MODIFIES` 等运行错误）干净拒绝并保持后续查询行完全一致时，不应因 `TYPE` / `GUARD` / `TARGET` 实现分层差异逼迫 `revise` 修改 `commands[].input` 触发 `INTERFACE_CHANGED`。
   - **底线**：任何「预期拒绝而实测 `ok`」「预期 `ok` 而实测拒绝」或任何查询返回行不一致，仍必须严格判为 `disagreements`。必须补充单测同时验证「合法拒绝码分层对齐」与「漏拦截（实测 `ok`）必报分歧」。

### G3.3 绑定器按当前关卡精确提取必绑词表

覆盖 G2 中 **4 次 `BINDING_INVALID`**。

- 在 `code/kernel/ladder/bind.mjs` 调用模型前，从当前关卡的 `checks` 与 `browser` 中确定性提取：
  - `requiredEntities`：本关 `list`、`count`、`sum.of` 出现的精确对象名；
  - `requiredActions`：本关 `do` 出现的精确动作名及本关 `input` 实际出现的输入名集合；
  - `requiredFields`：本关 `read.fields`、`sum.field`、`compare` 出现的字段名。
- 将上述清单连同提示词一并传给绑定器：要求 `entities` 的键精确使用 `requiredEntities`（解决 `D02` 将「收纳物品」写成「物品」），且 `actions` 只绑定本关 `requiredActions` 及本关实际传入的输入名；本关未调用的旧动作或未传输入不得放入 `actions` 或 `ambiguous`（解决 `D04-r1-L1` 将本关未用的 `explanation` 判为歧义）。
- 真正无法唯一映射的必绑项仍必须放入 `ambiguous` 并判败。

### G3.4 后续轮次观察点

若阶段 2/3 的真实运行暴露 `extern` 运行时抛错、多实体页面同名输入框/按钮导致 `browser.mjs` 报 `Non-unique control` 等新的跨题通用问题，按同样的通用原则在提示词、`ui-check.mjs` 或运行时诊断中修复，不针对单题打补丁。

## 三、绝对红线（反作弊与边界保护）

1. 在新分支 `kernel/G3` 上工作，每完成一轮有效改进与测试即提交清晰 commit。
2. **严禁修改**：`proposal/benchmarks/dev/2026-12-21-dev-v1.json`、`proposal/evidence/2026-12-21-G2/`、`code/kernel/test/fixtures/`。
3. **严禁硬编码领域词**：扩展 `code/kernel/test/domain-guard.test.mjs`，将开发集 `D01`–`D12` 的场景特征词（`健身|千卡|储物箱|收纳物品|零星采购|调休|羽毛球|耗材|申领单|甜品|泡芙|咖啡|积分|兑换单|卤肉饭|晚餐预订|琴房|展位|恒温箱|机时`）加入针对 `runtime/`、`gen/`、`client/`、`export/` 与 `ladder/*.mjs` 的字面量守卫检查，确保任何代码和提示词都不包含开发集业务词。
4. **严禁触碰仓库外留出集**；严禁放宽 `limits`（20 次调用、400,000 token）或修改 `usage.mjs` 的单次计量契约（`maxRetries: 0`）；严禁跳过 `strict`、`expectation`、`validateUi` 或 `desktop` 浏览器检查；不得打印或提交 `.env` 密钥。

## 四、分阶段自主迭代流程

### 阶段 1：离线反例与单测门禁（0 真实 token）
1. 完成 G3.1–G3.3 代码改动与扩展后的 `domain-guard.test.mjs`。
2. 编写离线单测（包含对 G2 中 `contract-failure-*.json` 失败样本的只读离线诊断验证、拒绝码分层对齐与漏拦截反例、绑定器必绑词表约束）。
3. 在 `code/` 跑通 `npm run test:kernel` 与 `npm run test:browser`（包含 24/24 历史归档与 3 套冻结题库回放）。

### 阶段 2：单轮快速摸底 `--runs 1`（最多 3 轮）
1. 运行：
   ```powershell
   node code/kernel/ladder/bench.mjs --set proposal/benchmarks/dev --runs 1 --out proposal/evidence/2026-12-21-G3/round-1-r1
   ```
2. 复盘失败题的原始产物，按跨题通用根因做下一轮修正（每轮先过 `test:kernel` + `test:browser`）。必要时可在 `tmp/` 建隔离临时题集目录对单道失败题快速复验，再跑完整 12 题 `--runs 1`（`round-2-r1`、`round-3-r1`）。
3. 单轮通过率达到 **≥ 10/12（83.3%，力争 11/12–12/12）** 即进入阶段 3；单轮摸底最多不超过 3 轮。

### 阶段 3：正式 3 轮稳定性验收 `--runs 3`
1. 对全新空目录运行：
   ```powershell
   node code/kernel/ladder/bench.mjs --set proposal/benchmarks/dev --runs 3 --out proposal/evidence/2026-12-21-G3/live
   ```
2. **目标门槛**：`singlePassRate >= 0.85`（≥ 31/36）且 `threeRunPassRate >= 0.75`（≥ 9/12 题三次全过）。
3. 若首轮 `--runs 3` 距门槛仅差 1 类明确的跨题稳定性缺陷且预算可控，允许再做 **最多 1 次** 通用微调并运行 `proposal/evidence/2026-12-21-G3/live-2`（所有批次结果须如实保留和汇报，严禁挑好结果覆盖差结果）。若连续遇到上游网关持续故障或限流，保留现场并立即停止。

### 阶段 4：全量回归、回执与推送
1. 在 `code/` 依次运行 `npm run test:kernel`、`npm run test:browser`、`npm test`，确认全仓库回归通过（注明 Windows 符号链接等既有跳过项）。
2. 编写 `proposal/evidence/2026-12-21-G3/receipt.md`，记录：
   - G2 基线与 G3 各轮完整对比表（`singlePassRate`、`threeRunPassRate`、7 层 `failureCounts`、调用/重试/token/未知用量/耗时账本）；
   - 每项通用改动的证据、改动文件与对应改善效果；
   - 最终 36 轮逐题明细表（`D01`–`D12`）；
   - `summary.json` 的 SHA-256 及仍未解决的真实限制。
3. 将代码、测试与 `proposal/evidence/2026-12-21-G3/receipt.md` 提交到 `kernel/G3` 分支并推送至 `origin/kernel/G3`（`live*` / `round-*` 原始产物按 G2 惯例留在本地磁盘不入库）。**不要自行合并到 `main`**，等待项目负责人审阅后再决定合入与留出集一次性盲测。

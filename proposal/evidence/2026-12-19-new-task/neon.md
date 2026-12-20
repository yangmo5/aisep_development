### 总体结论

核心日期语义（`calendarDay` 严格校验、`today()` 作为隐藏边界参数、示例回放走 `step.today`、下界日期代数推导）本身较干净，但改动片段中存在 **4 个会直接导致已有场景回归、审计伪通过或运行期崩溃/误拒** 的实打实风险，建议按以下优先级修复。

---

### 1. [P0] `coverage-audit.mjs`：已有非日历场景回归误阻断，且日历守卫判定存在伪通过

- **依据**：`server/core/coverage-audit.mjs` 的 `calendarPolicy` 用 3 个独立全文正则 `&&` 触发（不限同句、不限 `space.id`），随后用 `clockInput(action)`（在 `server/requirements/calendar.mjs` 中硬编码仅匹配 `action.id.startsWith('action.rules.')`）检查是否覆盖；`covered` 只判断某条 `compare` 子树里同时出现 `calendarDay(clock)` 与 `calendarDay(get(...))`。
- **具体复现**：
  1. **已有场景回归（误报缺失）**：任意包含日期字段、天数门槛和常规禁令的已有项目，例如：
     - 中文：「请假审批：填写请假日期和请假天数，满 3 天需总监审批，申请人不能审批自己的申请。」（命中 `日期` + `满 3 天` + `不能`）
     - 英文：`Leave request with start date; requests over 3 days need director approval; employees cannot approve their own requests.`（命中 `date` + `3 days` + `cannot`）
     - 以及对比“用户输入目标日与已存日期”（不使用 `today()`）或进入非 `action.rules.*` 线路的场景，都会因 `clockInput(action)` 全为 `null` 被误报 `missing: calendar-gate`。
  2. **伪通过（漏检错规则）**：若模型把守卫写成 `daysBetween(today(), row.startDate) >= 27`（参数写反，历史日期恒负）、`daysBetween(row.startDate, today()) <= 27`（方向写反，变成 28 天内允许/逾期禁止），或只写 `calendarDay(today()) >= calendarDay(row.startDate)`（丢失 N 天门槛），`walkAst` 仍同时命中 `clock` 和 `get`，审计照样判 `covered = true`；多个动作各有日历门槛时 `.some(...)` 也只验一个即通过。
- **精简修法**：
  - 触发端收敛到同一分句/局部窗口匹配（英文收窄裸 `\d+\s*days?` 为带门槛语境如 `(?:after|until|within|at least)\s+\d+\s+days?`），且仅在 `space.id === 'space.llm.rules'` 下启用依赖 `clockInput` 的强检查。
  - 覆盖端复用 `calendar-gates.mjs` 的结构提取逻辑（至少核对 `subtract(calendarDay(clock), calendarDay(get))`、合法比较方向及正整数阈值），杜绝反向/零偏移伪通过。

---

### 2. [P1] `calendar-gates.mjs`：多视图表上可能直接崩溃，或静默丢失最早可执行日与动作入口

- **依据**：`server/requirements/space/hci/calendar-gates.mjs` 只取第一条同源查询 `candidate.queryModule.queries.find(q => q.source?.id === source)`，随后直接调用 `Object.entries(q.projection.fields)`；而 `prototype-trials.mjs` 打开原型时无条件执行 `calendarGates(candidate, queries)`，`ui/studio/linked-records.js` 又严格按 `f.queryId === table.queryId` 匹配 `calendarRules`（同时控制最早可执行日徽标与行内动作曝光）。
- **具体复现**：
  1. **加载原型崩溃**：若该表在 `candidate.queryModule.queries` 中排在第一位的同源查询是非字段投影查询（如聚合/计数查询，`q.projection?.fields` 为 `undefined`），打开原型时 `Object.entries(q.projection.fields)` 直接抛出 `TypeError`。
  2. **多视图静默漏展示**：若同一张表有「待办」与「全部」两个视图（或首个视图未投影起算日期列），`find` 只处理第一条查询：第一条缺列时所有视图都无 `calendarGate`；第一条命中时其余视图因 `queryId` 不匹配，同样缺失“最早可执行日”提示及 `linked-records.js` 的行内动作曝光。
- **精简修法**：
  - 将 `find` 改为遍历所有 `q.source?.id === source` 且存在 `q.projection?.fields` 的查询，为每个投影了该日期列的视图生成带 `q.id` 的 `calendarGate`；在 `ui/studio/trial-guide.js` 按 `(actionId, field, offset)` 去重展示，避免规则说明重复。

---

### 3. [P1] `composable-draft.mjs`：可选/后置填充的日期列被隐藏表不变量误拒

- **依据**：`server/core/composable-draft.mjs` 中，动作输入 `inp.type === 'date'` 且 `inp.required === false` 时守卫允许空串 `""`（`ui/studio/prototype-fields.js` 也据此将 `input.required` 设为 `false`）；但自动生成的表级不变量 `invariant.date.<t>.<f>` 仅在列定义显式写明 `f.default === ''` 时才允许 `""`，否则强制 `isDate(row[f])`，且 `prototype-trials.mjs` 已把 `invariant.date.*` 从 `businessRules` 列表隐藏。
- **具体复现**：
  - 表中定义 `{key: 'doneDate', label: '完成日期', type: 'date'}` 但未设 `default: ''`，而在新建动作中接入 `required: false` 的 `doneDate` 输入、或新建待办时显式写 `doneDate: ""`、或撤回动作清空 `doneDate: ""`。
  - 表单留空提交能通过前端与输入守卫，却在落库校验时被隐藏不变量直接拒绝（`「完成日期」应为有效日期。`）。
- **精简修法**：
  - 统一输入/写路径与表不变量的可空契约：要么在编译期凡存在向 `f.key` 写入 `""` 或 `required: false` 日期输入时自动允许 `""`，要么在 `composable-draft.mjs` 编译校验阶段直接拦截“向未设 `default: ''` 的日期列写入空串/可选日期输入”，避免运行期静默冲突。

---

### 4. [P1] `value-language-v2.mjs` & `application-scaffold-seeder.mjs`：可空日期进入 `daysBetween` 引发运行态异常而非业务拒绝

- **依据**：`server/core/rule-expression.mjs` 将 `daysBetween(start, end)` 直接展开为 `{sub: [{calendarDay: args[1]}, {calendarDay: args[0]}]}`（且允许用于查询/不变量与动作）；当参数为 `""` 或非法日期时，`value-language-v2.mjs` 返回 `error('TYPE_MISMATCH', ...)`（运行态异常 `blocked`，按 `composable-draft.mjs` 注释永远不满足业务拒绝 `expect: 'denied'`），而 `application-scaffold-seeder.mjs` 直接 `throw new EvalError('invalid calendar date')`。
- **具体复现**：
  1. 表含可空日期列（`type: 'date', default: ''`，如未审批前 `approvedDate == ""`），后续动作若把 `daysBetween(row.approvedDate, today()) >= 7` 写在状态守卫之前（或对 `required: false` 日期输入直接参与 `daysBetween` 守卫），对未审批记录触发动作时，Studio 返回运行态 `TYPE_MISMATCH`（导致 `expect: 'denied'` 示例回放失败），生成应用直接抛 `EvalError`。
  2. 列表视图衍生列若直接计算 `daysBetween(row.startDate, row.endDate)`，只要表中存在任意一条 `endDate == ""` 的未完结记录，整张视图查询在 Studio 与生成应用中都会因 `calendarDay("")` 直接报错。
- **精简修法**：
  - 在 `composable-draft.mjs` 编译阶段对进入 `daysBetween` 的表达式增加静态护栏：引用可空日期列（`default === ''`）或可选日期输入（`required: false`）时，要求处于显式非空/`isDate` 条件分支内；对进入 `action.guard` 的含 `daysBetween` 守卫项，编译时自动前置 `isDate(arg)` 短路判断，确保空日期落入明确业务拒绝而非 `TYPE_MISMATCH` / `EvalError`。

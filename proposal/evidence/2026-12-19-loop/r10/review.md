**结论**：本轮收敛与解释仅兜住最窄特例，存在 3 处确定缺陷（业务校验、解释与维护一致性、性能与交互边界）及 2 项推测风险。

### 确定问题（3 个可验证反例）

1. **业务：`<=` 反转断言绕过收敛并锁死输入**（[worksheet-execution.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/worksheet-execution.mjs)、[worksheet-draft.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/worksheet-draft.mjs)）
   - 依据：`duplicatesRejection` 仅删 `<`/`>`；`checkCalculation` 默认 `examples=[]` 未强制至少 1 例，回退 `candidates` 会试 `min??0`；`boundedInputs` 未验 `min<max` 即把 `<=` 写入 `max`。
   - 反例：`price` 设 `min:0`（无 `max`），输出 `max(price,30)`，误写断言 `price<=0`、`examples:[]`。回退取 `0` 通过 `sheetValues` 报 `verified:true`，随后写入 `max:0` 锁死 `0<=price<=0`，输 `8` 被拒。（另 `verifyExample` 不要求覆盖 `primary`，`candidates` 中点 `0.0015` 等会致 `inputUnits` 返回 `null`。）

2. **业务/维护：嵌套限幅与舍入丢提示且两处解析分叉**（[worksheet.mjs](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/worksheet.mjs)、[trial-guide.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/trial-guide.js)）
   - 依据：`worksheet.mjs` 仅给顶层单次 `min`/`max` 挂 `limit`，外层 `round` 不透传、嵌套 `min(max(...))` 覆盖内层；`trial-guide.js` 独立正则 `[^,()]+?` 拒括号且 `round` 只认 `1-6` 位（引擎允许 `0-6`）。
   - 反例：`min(max(price*qty*0.9,30),500)` 或 `round(max(price*qty*0.9,30),2)`，输 `8`、`2`（`14.4` 触及下限 `30`），`limits` 为空无下限提示，公式说明退回原始函数。

3. **性能/交互：滑块拖动触发全量重算风暴且追加边界失配**（[worksheet-view.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/worksheet-view.js)）
   - 依据：非整数滑块固定 `step=0.001`；每次 `oninput` 同步写 `sessionStorage`、重建 DOM 并把全部 `rows` 传给 `worksheet`（`plain` 亦重算历史行）；`sheetValues` 每行每输出重复算 `limit` 且动态正则查后续引用（未在 `compile` 预计算）。另 `increment` 追加态跳过 `min` 却仍按 `min` 建滑块。
   - 反例：`plain` 态 100 历史行、12 输出、滑块 `0–1000` 达百万档，每次拖动重编译并重算 101 行、至多 `101×66` 次正则；追加态 `min=10` 时初值 `0` 被滑块夹成 `10` 且禁选 `0–9`。

### 推测（未展示代码待核实）
- `plain` 态名称标“选填”，但 `edit` 强制 `nonBlank(name)`、`run` 未列其为 `optional`；若未展示的 `save` 未补默认名，空名提交会被拒。
- `sample.day` 硬编码 `20200`（2025-04-22）且示例无 `day`；若 `rateSchedule` 生效日晚于该日且示例按新费率算，推测误拒。

1. **`pendingValues` 漏检 `else` 与单键更新条件（双选 / 回退旧版）**
- 证据：`server/requirements/space/hci/pending-values.mjs` L21–24 仅取首个非子/非关联 `link`，并只检查 `map.op==='map' && map.value?.then?.op==='record'`，未校验动作是否绑定多个 `link`、`map.value.else` 是否保持原记录 `map.as`，以及 `if` 条件是否仅命中当前 `link` 绑定的单条主键。
- 反例：双选换班或「启用新版并回退旧版」在 `then` 推进记录 A，在 `else` 嵌套 `if` 将记录 B 回退至初态（保留已录入的真实 `00:00` / `0`）或跳过写入推进至终态；`pendingValues` 仍判定为单向链，会把 B 的真实 `00:00` 误藏为 `—`，或放行未写 `0` 画成 `00:00`。
- 建议：校验每个写动作仅对应一条非子/非关联 `link`、`map.value.op==='if'`、`else` 为原变量 `map.as` 且分支条件严格按主键等于选中参数，否则返回 `[]`。

2. **关联选择器等视图未消费 `pendingValues`（未写 0 仍画成 `00:00`）**
- 证据：`ui/studio/linked-records.js` L472–477 的 `refOptions` 直接用 `text(c,r[c.id])` 拼前 3 列，未查 `refTable.pendingValues`；L321 `slot` 与 L845 `design.subtitle` 同漏。
- 反例：直接复现冷链 `jobs` 测试表——新建任务 `A`（`arrival=0` 未写），列表已推迟，但打开 `接收` 表单展开 `任务` 下拉框，直接显示 `A · 设温 0 · 实际温度 0 · 到达 00:00`；若配对时段 `start` 为未写 `0` 而 `end>0`，`slot` 也会画出 `00:00–HH:mm`。
- 建议：抽公共 `isPending(table,row,colId)`，`refOptions` 跳过或显示 `—`，`slot` 遇 `used` 中任一列 pending 时返回 `''`，`design.subtitle` 同步按 `pendingCell` 处理。

3. **`recordName` 丢主名且 `#N` 反序；汇总搜索漏 `slot`（同人同日 / 同时段）**
- 证据：`ui/studio/linked-records.js` L77–81 命中 `slot` 即提前返回，跳过主名、业务号与 `extraNumber`，且用未倒序的 `table.rows` 编 `#1/#2`（与 L82 `!table.ordered` 倒序展示相反）；另 L144 列表搜索纳入了 `table.slot`，L802 `drawSummary(visible)` 却漏掉 `slot`。
- 反例：同人同日两班或两会议室同时段，元素引用（L266/L925）丢对象名仅剩 `… · #1/#2`，且序号与列表顺序相反、随授权行集漂移；搜 `14:00` 或 `周日` 时列表命中而汇总计为 0。
- 建议：`recordName` 保留主名/业务号并按 `ordered` 编号；L802 复用 L144 含 `slot` 的匹配逻辑。

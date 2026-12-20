结论：存在3处仍会影响交付的错误；`linked-records.js` 本次增量未见阻断缺陷。

1. **绕过 `sourceParts` 且漏检 `grouped`**（`outcome-claims.mjs`、`source-conditions.mjs`）
- **最小反例**：①「每人累计满5件才能兑换」→ `quantityBoundary` 标为确定单条门槛，`remainingFacts` 未检 `p.grouped` 且 `sameGate` 对「每人累计」返回真并吞掉未测句，单条实现直接假 `passed`；②「建议至少5件才能发货」产出确定 `quantityBoundary`，「要不要满7天才能结算？」空 `policyParts` 仍入 `calendarClaims` 产出 `uncertain` 或覆盖旧规则，违反建议/问句不增义务。
- **根因**：`quantityBoundary`/`timeCharge` 直接匹配原句；`calendarClaims` 未跳过空 `policyParts`；`remainingFacts` 仅保留 `p.unresolved||p.conditional`。
- **改法**：三者仅消费非空 `policyParts`，`quantityBoundary` 须经 `sameGate` 且 `!p.conditional&&!p.grouped` 才置确定；`remainingFacts` 改为 `p.unresolved||p.conditional||p.grouped`。

2. **转折/排除例外被切句全局化并静默丢弃**（`source-conditions.mjs`）
- **最小反例**：「每单最多10件，但大客户可以20件」（或「每单最多10件，除了加急单」「每件10元，但大客户8元」），前半成确定全局规则，后半不命中 `quantitySignal` 与 `signals` 被丢弃，整条假 `passed`。
- **根因**：`separator` 切分并剥离 `但是|但(?!是)`，而 `scoped` 漏掉 `但是|但(?!是)|不过|除了` 且 `当...时` 强求后跟逗号。
- **改法**：从 `separator` 移除 `但是|但(?!是)`，将上述转折/排除词纳入 `scoped` 并去掉 `当...时` 后的逗号强制限制。

3. **多阶段 `checkQuantity` 错绑 `billed` 致合法原型假 `failed`**（`outcome-probes.mjs`）
- **最小反例**：「按待处理→清洗中→已完成的顺序，每件10元，每单至少2件」，原型仅在建单或阶段1录件数、终态只切状态，合法原型被判 `failed` 拖垮整条报告。
- **根因**：有 `c.stages` 时 `billed` 仍从 `[t.create,...t.updates]` 选取，命中 `t.create`/`ready` 后却测 `skip` 拒绝并断言终态等于 `c.stages[2]`。
- **改法**：有 `c.stages` 时仅从 `t.updates` 排除 `ready` 且匹配 `c.stages[2]` 中唯一绑定 `billed`，否则 `stop('binding')` 落为 `unmeasured`。

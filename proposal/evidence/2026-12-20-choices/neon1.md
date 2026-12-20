结论：3处确定缺陷、1处表达式风险，缺4处上下文。

1. **原话绕过/伪造**：`normalize` 用 `hasOwn('source')` 混判新旧卡。触发：统一首轮省 `source` 返 `{"decisions":[{"text":"Q","options":["A","B"]}]}` 直接放行；`{"decisions":[null]}` 在 `({span,...q})` 抛错；`source:"的"` 单字即可过 `sourceSpan`。建议：按旧版/回放标记隔离兼容，实时首轮强制走 `intentResult` 并限制引文最小有效长度。
2. **二跳丢卡/空值穿透与答复后越界**：`{"expand":true}`（或 `ready:true`）进循环后，二跳坏 `source` 使 `normalize` 返 `null`，循环漏判 `if(!decoded)return null` 致空值穿透至 `recordFragments`/`compile`；返合法 `decisions` 因 `selected` 仍为真跳过 `clarify` 丢卡；答复后核销需求再返 `decisions` 亦绕过核销守卫入 `compile` 抛错。建议：循环补判 `!decoded`，`normalize` 按阶段禁二跳及答复后再放行 `decisions`/`expand`。
3. **复用 `draft` 残留状态**：仅 `prepareIntake` 做了清理。触发：A 走完 `prepareIntake`→`draft` 未清 `prepared`，B 答复恢复直调 `draft(B)` 时 `!prepared` 为假跳过 `resume` 并抛 `The original message changed.`。建议：`draft` 消费后清 `prepared`/`shortcut`。
4. **表达式误杀风险**：缺 `FORBIDDEN_IDS` 定义。词法层对全部 `id` 一刀切拦截，若含 `process`/`location`/`window`/`self` 等词会误拒 `location=='A1'` 等正常字段。建议词法层仅拦原型链键，求值层用 `Object.hasOwn` 隔离。

**缺上下文**：`decisionQuestions`（重排/过滤会致 `sources` 按下标错绑或清空）；`prompt` 签名与 `decisionIndex`（二跳 `prompt(text,selected)` 漏传第 3 参 `references` 恐抛错）；`extract` 调 `compile` 段及 `packet.text` 拼接（需核对 `decision`→`expand` 二跳是否已含用户答复）。

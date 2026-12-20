1. **反馈澄清卡改答 409 锁死且自由输入无回退**
- 位置：[conversation.js:1097-1100](file:///E:/AISEP_New/code/agent-v1/ui/space/conversation.js#L1097-L1100)、[collection-visual.js:306-317](file:///E:/AISEP_New/code/agent-v1/ui/studio/collection-visual.js#L306-L317)、[surface-change.mjs:420-425](file:///E:/AISEP_New/code/agent-v1/server/core/surface-change.mjs#L420-L425)、[recurring-clarification.mjs:120-123](file:///E:/AISEP_New/code/agent-v1/server/requirements/space/hci/recurring-clarification.mjs#L120-L123)
- 触发：已有原型模糊反馈弹卡后，填自由输入/选超范围项，或预览点「取消」改选重提。
- 影响：`previewLimit` 第4参 `onUnrepresented` 为 `null`，报错时不出现「继续分析」；且 `preview` 在 `revised()` 前就调 `answerRecurringClarification` 写死 `status:'answered'`，报错修改或取消改答重提必报 409 卡死。
- 修法：补传 `onUnrepresented`（拼回原话与回答走 `continueAnalysis`）；`preview` 只校验不落盘，`adopt` 时再落盘锁定。

2. **`openDecisions=true` 走 `{"expand":true}` 后 `ask` 路由型原型必败**
- 位置：[unified-intake.mjs:251](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L251)、[284-290](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L284-L290)、[345](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L345)、[373-379](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L373-L379)、[404-410](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L404-L410)、[collection-intake.mjs:139-148](file:///E:/AISEP_New/code/agent-v1/server/core/collection-intake.mjs#L139-L148)
- 触发：`open` 入口遇到 `register`/`measuredTools`/`deskGroups`/`custody`/`tuning` 需求，模型按提示返回 `{"expand":true}`。
- 影响：单跳展开到全目录后，模型按 `intent` 返回路由壳 `{tool:{kind,ask:[]}}`，但不再跑 `resolvedRoute` 直接进 `compile`，必缺字段或报 `Unknown interaction`，白耗两次调用后静默降级。
- 修法：`selected.kind==='expanded'` 时允许对二次结果再做一跳 `resolvedRoute` 展开，并保留 `decision` 回答上下文。

3. **首次新增 `release`/`stepMinutes` 等动作或输入后，二次演进必败**
- 位置：[surface-change.mjs:267-268](file:///E:/AISEP_New/code/agent-v1/server/core/surface-change.mjs#L267-L268)、[281](file:///E:/AISEP_New/code/agent-v1/server/core/surface-change.mjs#L281)、[295-298](file:///E:/AISEP_New/code/agent-v1/server/core/surface-change.mjs#L295-L298)、[309](file:///E:/AISEP_New/code/agent-v1/server/core/surface-change.mjs#L309)、[315](file:///E:/AISEP_New/code/agent-v1/server/core/surface-change.mjs#L315)
- 触发：排期/网格原型先加取消释放或首次加 `stepMinutes`（交互原型新增动作同理），采用后再做第二次改动（如改步长、加晚场、对面视角）。
- 影响：首次演进把新增 `inputFields[].sourceRefs` 写成 `[sourceId]`，下次校验仅归一化动作顶层 `sourceRefs`，与重编的 `['source.user.1']` 失配，必抛 `EVOLUTION_REQUEST_INVALID`（单轮测试未覆盖）。
- 修法：行 267 与 297 比对前同步将每项 `inputField.sourceRefs` 归一化为 `expected.inputFields[j]?.sourceRefs`。

4. **`worksheet` 示例核对静默漏拦错公式，且反馈对照误杀合法改口**
- 位置：[worksheet-execution.mjs:103-115](file:///E:/AISEP_New/code/agent-v1/server/core/worksheet-execution.mjs#L103-L115)、[unified-intake.mjs:380-384](file:///E:/AISEP_New/code/agent-v1/server/core/unified-intake.mjs#L380-L384)、[surface-change.mjs:171](file:///E:/AISEP_New/code/agent-v1/server/core/surface-change.mjs#L171)、[239](file:///E:/AISEP_New/code/agent-v1/server/core/surface-change.mjs#L239)、[442](file:///E:/AISEP_New/code/agent-v1/server/core/surface-change.mjs#L442)
- 触发：① 用户/选项给出非货币或跨单位示例（如 `小时→元`、`¥`/`$`）、标签带括号单位或多输入，但公式算错；② 反馈写出旧结果对照（或问答后拼 `text+'\n'+answer`）。
- 影响：① 仅认单输入同币种精确标签，其余返 `[]`/`unmeasured` 而上游只拦 `failed`，错公式静默通过；② 反馈混检旧原话示例必 `failed`，合法改口反被拒。
- 修法：放宽单位/括号/大小写归一，有显式示例却 `unmeasured` 时拒绝或告警；有 `answer` 时仅对 `answer` 跑 `checkStatedAmounts`。

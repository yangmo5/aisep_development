# Studio 清洁检出测试夹具

`expense.mjs` 源自 `2026-12-23-intent-ui/studio/expense` 的合成报销样例。保留原始需求、三项实答和两轮之间的对应关系。轮次编号、时间、部分未选项和设计说明为测试专用。原型与契约读取 [Kernel 共用夹具](../../../../kernel/test/fixtures/preview-replay/expense/)。

独立预期保留原核对的五个场景和 46 步，包含 200 元边界、最小金额与零金额、字段类型、角色拒绝、两位同事的单据隔离，以及两位负责人对同一笔记录审批前后的可见性。每次测试都通过 Kernel 重新执行这些预期。浏览器用例从空试用库开始，后续回复由测试固定提供。

`kernel-inspector.test.mjs` 中的窑炉原话取自 `2026-12-23-intent-ui/outcome-review/live/19` 的合成用例。测试现场构造带逐字引文的推断和已回答的第 2 题，用来核对中英文显示。

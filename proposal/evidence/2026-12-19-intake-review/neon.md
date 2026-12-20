### 根因审查结论

新需求常只做出一半，核心不在单点逻辑写错，而在 **unified 快捷链路把产物锁死在单一封闭模板，且验收对“漏掉一半”打假绿，拦住了兜底回退**。按影响排序：

1. **顶层模板与界面互斥，无法表达“预约+关联结账”等复合需求**
   - **路径**：`server/index.mjs:4685-4689`→`collection-intake.mjs:181`→`unified-intake.mjs:414-466`→`allocation-draft.mjs:33-89`/`worksheet-draft.mjs:8-45`→`surface.mjs:21-43`→`ui/studio/business-prototype.js:530-539`。
   - **最小复现与实际/预期**：`unified-intake.mjs:417,443,447,460,466` 强制 JSON 顶层单键；`allocation.interval` 受 `surface.mjs:25,32-42` 限制只有 `reserve/release`，无离开结账与计费；`worksheet-draft.mjs:29-34` 只有独立试算表 `rows`，无冲突检查与预约关联；界面 `530-539` 按单一 `surface.plan.kind` 独占渲染。模型合回 `{"allocation":{...},"tool":{"kind":"worksheet",...}}` 实际在 `417` 行抛 `Unresolved task`；只回其一实际仅交付半个产品。预期应支持组合，否则明确拒收并回退。

2. **成功信号失真：丢掉一半需求的产物全绿，截断完整分析回退**
   - **路径**：`collection-intake.mjs:181-194,217,223,227-231`→`unified-intake.mjs:267-274,380-381,415-446`；单测 `tests/allocation-trial.test.mjs:12-17`。
   - **最小复现与实际/预期**：对完整琴房需求，模型只回 `{"allocation":{"kind":"interval","title":"琴房","resource":"琴房","release":false,"gapMinutes":5}}`（丢结账）或只回 `{"tool":{"kind":"worksheet",...}}`（丢预约与间隔，`380-381` 行既不检默认 `unified` 也不拦 `tool`）。但 `covered()`（`267-273`）只检 6 类规则且对非 `workspace/collection` 直接 `return true`；`allocation-draft.mjs:91-105` 只测自生 `reserve`；`reviewCandidate()`（`227-231`）设 `semanticAudit:false` 凭哈希判 `ok:true`；单测仅用单边桩和单轮文本验绿。实际全绿交付并阻断 `217/223` 回退；预期漏动作/约束须判败并回退。

3. **二轮澄清对多数护栏不可见，且正则漏匹配口语**
   - **路径**：`collection-intake.mjs:221-225,181-186`→`unified-intake.mjs:367-466`→`allocation-draft.mjs:20-30,62-77`。
   - **最小复现与实际/预期**：`collection-intake.mjs:224` 与 `unified-intake.mjs:422` 证实澄清后传入 `compile`/`validateDraft`/`covered` 的 `text` 仍是首轮原话，仅 `422` 行读 `decision.answer`（二轮限额数在 `452` 行还会误报 `Unstated limit`）。即便并入首轮，“能约时间”“留 5 分钟打扫”“每半小时 20 元”仍同时漏过 `380` 行（仅认 `预约|预订`）、`allocation-draft.mjs:27`（仅认 `留出`）和 `21` 行 `durationStep`。模型漏填 `gapMinutes` 时实际静默生成无间隔原型；预期澄清内容应全量参与提取与拦截。

**被代码反驳的归因**：
- 非间隔边界算错：`allocation-draft.mjs:64-65` 用 `start<end+gapMinutes`（14:31 离场即 871+5=876，14:35 拒、14:36 许），`62-63` 行不覆盖模型已给的 `gapMinutes:5`，`unified-intake.mjs:246` 也禁将间隔计入时长。
- 非向上取整算不出：`unified-intake.mjs:245` 协议支持 `ceil`，单算 30→20/31→40 可表达。
- 非快捷失败即卡死：`collection-intake.mjs:217,223` 失败会回退 `workflow`，`open` 有 `{"expand":true}`（`288-289,141-155`），根因是假绿拦截回退。

**待实测**（未见实现，不推测必败）：
- `server/index.mjs:4685` 的 `requiresActivityAnalysis` 及 `unified-intake.mjs:48,408,419` 的 `unsupported`/`preserveOperations`/`requireBindings` 是否拦下样例；
- 回退后的 `workflow` 及 `open` 经 `expand` 生成 `workspace` 能否跑通样例；
- `collection-intake.mjs:147` 走 `expand` 调 `ask(...,text)` 时是否仍带入二轮澄清；
- `worksheet` 运行时 `ceil` 与 `allocation-draft.mjs:106-118`（省略行）的间隔校验覆盖。

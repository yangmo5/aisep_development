# P7 展示刷新与恢复入口收尾回执

记录时间：2026-12-30 07:54（本机 UTC+08）。本回执覆盖 P7 展示三项和 nonbrowser-regression #12 的定向修复。未调用真实模型、未调用外部 Harness、未读取或输出 `.env`，未修改 4861 展示进程、原始项目、QA 只读档案或 H4 原包。

## 版本和入口

- 4861 展示版保持原进程不变。
- 候选 B 是 07:35:17 冻结快照，仍在 [4865 采购 V1](http://127.0.0.1:4865/?project=p_20261229_77bed7)、[4865 留言板 V2](http://127.0.0.1:4865/?project=p_20261229_758d69)、[4865 预约时分版](http://127.0.0.1:4865/?project=p_20261229_8509e5) 以及 [4866 演练版](http://127.0.0.1:4866/) 提供服务。进程均只监听 `127.0.0.1`。
- 快照清单：[candidate-b/snapshot-manifest.json](candidate-b/snapshot-manifest.json)。快照后当前工作区有代码漂移，见 [candidate-b/source-verification.json](candidate-b/source-verification.json)；因此候选 B 不称为当前工作区最新代码。

## ① 留言板原始 JSON 定位

P5 的 `p6-main-board.png` 中聊天里的 `{status:ok,rows...}` 不是用户原话，也没有证据证明它是另一试用身份的实时查询结果。它来自历史候选变更场景 `nonMemberCannotEnter` 被整段拼入系统 `result.message`。

- 原始位置：[conversation.json:1384](../../../../tmp/goal-20261230/showcase/data/projects/p_20261229_758d69/kernel/conversation.json#L1384)
- `requestId=97ac013f-074c-40ee-a7df-b7f7187d8370`
- 用户原话：`我们班用的，只有班里的人能进。作者可以删自己的留言，不能删别人的。`
- 系统消息长度 6622，哈希 `ae60778b1a5f14a5e00bcb205a865e92f04b35a1331b9f3c9225eeb3463bbb1d`
- 来源分析：[board-origin.json](board-origin.json)

当前用户呈现链是 `KernelConversation.jsx:522` 调用 `kernel-conversation-reply.mjs` 的 `replyForTurn`；历史场景 JSON 仍会透传。候选 B 在 1280 和 1440 均复现：[baseline-board-1280.png](candidate-b/baseline-board-1280.png)、[baseline-board-1440.png](candidate-b/baseline-board-1440.png)。本轮没有修改 U 文件、历史记录或用户原话；该定位应交 U 处理，也不证明其他跨身份泄漏已经排除。

## ② 预约时分版

使用 G7 的真实模型输出归档 [presentation.json](../time-input/live-local-patch/presentation.json)，通过现有 `previewChange` 和脚本模拟采用形成独立候选副本。这个过程是归档重放和模拟采用，不是端到端 AI 对话，也不是真人批准。

- 4861 原 V1 保持数字输入。
- 候选 B 预约版改为两个 `minute-of-day` 输入，契约和业务记录哈希保持一致；差异见 [time-patch-diff.json](candidate-b/time-patch-diff.json) 和 [time-patch-adoption.json](candidate-b/time-patch-adoption.json)。
- 1280 和 1440 均实测：09:00–09:30 成功；09:39 由 `GUARD` 拒绝且无写入、输入保留；改为 09:40 成功；刷新后读回。记录：[time-browser.json](candidate-b/time-browser.json)、[time-rejected-1440.png](candidate-b/time-rejected-1440.png)、[time-recovered-1440.png](candidate-b/time-recovered-1440.png)。
- G7 已知的日期有效性缺口仍保留，未在 P7 伪称已解决。

## ③ 采购包生成和重启读回

从候选 B 的 4866 开发者交付进入生成审阅，选择 `kernel-native`，保留 `runAcceptance:true`，用脚本模拟已有确认动作。HTTP 200，未发模型或外部请求。

- 包：`V1-c941d5e3-c407-4d45-b4b0-3f10a8b6e1b4`
- 契约哈希：`446da094a37124b84e4c5d1db56d2e7c584bfea084c58d686803c0ca70002fe8`
- 页面哈希：`3cbcde35947b271068120f572d22fc14b8a20577e16bd96b40f34e1a92487231`
- 完整性：`verified`；Studio 匹配：`matches:true`
- 自动检查：4 个可追溯预期、39 步；独立性 `unknown`，不能称真人验收。
- 随机隔离账号启动，正式库初始 0 行；写入演练物料，停止并重启后读回；再重启 4866，交付记录仍匹配。凭据未写入回执或截图。
- 记录：[procurement-generate-first.json](candidate-b/procurement-generate-first.json)、[procurement-runtime.json](candidate-b/procurement-runtime.json)、[procurement-app-after-restart.png](candidate-b/procurement-app-after-restart.png)。

保留的失败证据包括首次探针过早读取业务页，以及 P5 守卫只允许导出目录执行原生验收而导致的首次失败。候选 B 独立守卫修复后的反例复验通过：[guard-canary-after.json](candidate-b/guard-canary-after.json)。4861 旧进程仍保留直接 socket 隔离限制，不能把候选 B 的守卫结果回写为 4861 的能力。

## #12 恢复入口修复

改前复现来自 [nonbrowser-regression/fixed-r7-kernel.log](../nonbrowser-regression/fixed-r7-kernel.log) 的 `studio.test.mjs:489`。旧候选同时：

- 删除 `role:guest`
- 删除 `scenario:immediate`
- 改动 `query:feed`，包括测试特意保留但候选丢失的原查询输入
- 造成 `CONTROL_REGRESSION`，即时可见和无写入拒绝路径不能重放

普通未中断预览和恢复预览现在用同一范围检查，都会保留这些反例并返回 `UI_CHANGE_SCOPE / BLOCKED_SCOPE_VIOLATION`，不会用恢复路径放宽授权。新增的正例候选保留旧 `guest` 身份、`post` 权利、`feed` 输入和 `immediate` 场景，只添加有明确回答支持的删除命令及作者所有权场景；独立场景检查保留成功、拒绝、无写入、刷新、放弃和身份断言。恢复只打开未采用预览，业务库字节保持不变。

实际代码差异：

- [stability-guard.mjs](../../../../code/kernel/dsl/stability-guard.mjs)：对范围内查询增加输入逐项比较；原输入被删除或属性改变时记录为未获授权的独立差异，不能被“已授权修改角色”吞掉。
- [studio.test.mjs](../../../../code/kernel/test/studio.test.mjs)：增加普通预览／恢复预览同源反例和保留原行为的恢复正例。
- [p3-free-ui.test.mjs](../../../../code/kernel/test/p3-free-ui.test.mjs)：增加明确角色变化、其他权利保留、查询输入删除／修改的定向回归。

正例的页面结构仍是 `UNKNOWN_SCOPE` 并留在既有审阅路径，原因是 HTML 页面差异未独立核验；没有静默采用或新增审批入口。定向日志：[p7-scope-resume-final.log](p7-scope-resume-final.log)、[p7-scope-targeted.log](p7-scope-targeted.log)。

## 验证

- `studio.test.mjs`：22/22，通过。
- `p3-free-ui.test.mjs + p-change-scope.test.mjs`：73/73，通过。
- `domain-guard.test.mjs + native-presentation-pipeline.test.mjs`：7/7，通过，覆盖 G2 点名的 `contract-helpers.mjs:407` 和 `UI_PATCH_FAILED` 路径；本次无需重复修复。
- 相关文件 `git diff --check`：通过。
- [source-verification.json](candidate-b/source-verification.json)：候选项目、QA 只读项目及 H4 原包均为 0 个源文件变化；候选 B 代码快照与当前工作区有漂移，包含本次 #12 修复及其他并行改动。

## 仍需在最终选定前处理

1. 候选 B 是 07:35:17 冻结版，4865／4866 的真实展示结果对应这个快照；#12 修复在快照后写入当前工作区。最终若要把 #12 带入展示候选，应在你选定构建后重新生成隔离快照并重跑对应浏览器验收，不能把候选 B 直接称为最新。
2. 留言板 JSON 泄漏定位交 U，历史内容未改写。
3. G7 日期有效性缺口仍待单独处理。
4. 所有“自动检查”“脚本模拟采用”和浏览器操作均不算真人批准或独立第三方验收。


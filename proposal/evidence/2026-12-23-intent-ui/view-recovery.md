# 最终页面失败后的续画与目标投影

## 结论

[points 的归档契约](studio/points/requests/a2837cba-dce4-4fd7-9da6-8f0bc3f56492/generation/contract.json)缺少可用于定位目标行的查询投影。相同契约下仅重画页面无法补出 `_id`。该次归档的 `generation/` 只有 `contract.json`、`design.json` 和 `ui-before-alignment/`，缺少 `comparison.json`，无法据此认定独立核验已通过。保留归档原状，不为它补造恢复点。原始页面、两次失败及浏览器对照见[生成界面离线诊断](ui-diagnosis.md)。

另一个独立问题已用模拟回复复现。答卡后自测和独立核验都通过，页面两次无效。原并行管线只在 `MODEL_ERROR` 时把已核验候选交还服务，`UI_INVALID` 直接抛出。服务也只为传输中断保存 `interruptedView`。因此原卡仍在，实答和已核验契约没有可供续画的持久记录。复现测试在修改前读到的 `canResumeView` 为 `undefined`。

## 契约纠正

[候选检查](../../../code/kernel/gen/pipeline.mjs)沿用既有的一次契约纠正机会。在回放前检查有 `target` 的命令，按目标实体和操作角色筛选可能可用的查询，排除恒为 `false` 的读取条件。有一个候选显式投影 `_id` 即不拦截，允许多角色、多查询和外部查询。此检查只能判定结构性缺失，无法证明动态过滤、外部实现或具体记录一定可读。行级授权和命令执行仍由原内核检查。

确实缺失时，`NO_TARGET_PROJECTION` 指明命令、实体、`target.by` 和可核对的查询。[契约提示](../../../code/kernel/gen/prompts.mjs)要求模型核对 `query.fields` 和精确的 `expect.rows`。程序不会自行增加字段。定向纠正仅允许相关查询及断言的 `_id` 差异，其余契约和外部实现须相同。越界修改记 `PROJECTION_SCOPE_CHANGED`。无合法投影或纠正仍失败，保留失败并停止。已有 `gaps` 的候选按缺口处理。

| 离线对照 | 结果 |
| --- | --- |
| 直接回放原始 points 契约 | 5 个场景共 25 步通过。`currentScore.fields` 无 `_id`，`addLeft`、`addRight`、`reset` 都受影响。 |
| 仅在内存副本为 `currentScore` 加 `_id` | 10 个精确查询断言失败。 |
| 用原契约作为 `generateCandidate` 首稿，模拟一次定向纠正 | 依据各场景初始行或首次创建返回的编号同步补 10 条行断言，5 个场景共 25 步通过。调用止于候选自测，未模拟该题的独立核验或页面成功。归档文件逐字节不变。 |
| 单行、业务字段与目标输入同名 | 独立测试的业务值为 4，行编号为 37。目标更新和前后回读均使用 37。即使原断言已经写出 `_id`，也会先指出查询投影缺失，避免误导模型删掉正确断言。 |

## 服务如何续画

[试用服务](../../../code/agent-v1/server/core/kernel-trial.mjs)只保存通过自测、无缺口、独立场景非空且全部核对通过的最终规则。校验中断、分歧、宽松拒绝差异、纠正失败和缺少稳定目标投影都不进入续画。纯外观变更只沿用当前已采用版本的核验记录。未确认的预览和并行预绘页面不能作为恢复源。

- 页面无效保留 `UI_INVALID`、实际尝试次数和原失败归档。`UI_RECORD_QUERY`、`UI_RECORD_BINDING` 属于页面选择或挂载错误。`UI_RECORD_PROJECTION` 一经识别便停止当前页面重绘，不保留续画入口。模型传输错误沿用 `VIEW_INTERRUPTED`。
- `kernel/conversation.json` 中的 `interruptedView` 保存输入、候选、校正记录和失败消耗，不存待发布的 HTML。工作台只对有效候选提供 `kernel.canResumeView`、`kernel.resumeInput` 和 `kernel.viewError`。输入包含原话、意图，答卡时附实答、卡号与对应哈希。有引用时用原身份和原查询范围重新选择，更新会话，查询筛选条件留在服务端。
- 明确续画使用 `resumeInput` 加新的 `requestId` 和 `resumeView: true`。题卡、答案、当前业务版、已采用外观、选中记录或验证依据失效时返回 `STALE_VIEW`，不回退到起草。既有同输入主动重提仍然兼容。刷新、重启和读取工作台不触发模型请求。选中记录在绘制期间发生变化，展示前再核对一次。
- 再次失败不确认原问题，不写入工作版。成功后保留原卡和实际答案，`result.trialWork` 只记当次消耗，`result.viewFailures` 分次保留先前失败的消耗。只记录最终页面的 `visualReview`。已有工作版只打开待采用预览，仍由用户确认采用。

## 验证记录

[管线与答卡回归](../../../code/kernel/test/product-review-pipeline.test.mjs)覆盖并行预绘成功但核验失败、校正后最终页失败、重启、再次失败、随后成功、失效输入以及诊断分流。模拟答卡失败用了 4 次调用、40 token，续画再失败为 2 次、20 token，最后成功只绘制 1 次、10 token。每次回复固定 10 token，仅用于核对记账。原预绘页留在归档，不能出现在最终原型。

[已有工作版回归](../../../code/kernel/test/studio.test.mjs)覆盖带筛选的引用、反馈答卡、旧答案、修改或删除原记录、重置后重用编号、采用旧预览与同业务版外观变化。失败后、续画打开预览后和放弃后，测试库 `working.sqlite` 均与原版逐字节相同。

在项目根目录执行以下离线回归，360 项通过，0 失败。按名称排除 2 项需要启动 HTTP 监听的测试。8 个相关模块和测试文件通过 `node --check`，已跟踪文件通过 `git diff --check`。

```powershell
node --test --test-reporter=spec --test-skip-pattern='HTTP' code/kernel/test/understanding*.test.mjs code/kernel/test/product*.test.mjs code/kernel/test/domain-guard.test.mjs code/kernel/test/generation.test.mjs code/kernel/test/intake.test.mjs code/kernel/test/thin*.test.mjs code/kernel/test/expectation*.test.mjs code/kernel/test/studio*.test.mjs code/kernel/test/usage.test.mjs code/kernel/test/view-design.test.mjs code/kernel/test/ui-guidance.test.mjs code/kernel/test/preview-visibility.test.mjs
```

本轮只用归档契约和隔离目录中的模拟回复，新增真实模型调用为 0。未接触真实项目数据，未运行真实服务、浏览器端到端验收或全量 npm 测试。模拟通过不能推断真实模型一次纠正的成功率。

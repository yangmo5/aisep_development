# 独立验收同稿纠正回执

生产入口 `verifyExpectations` 在回放前独立收集缺失身份和可定位到原稿的公开时间诊断。两类问题并存时，一次接收 `assignments` 和 `times`。程序以未改的原稿为底稿，仅写入两份路径白名单允许的值，要求每个身份路径给出已声明人员编号，每个时间路径给出有效 UTC 时间戳。带明确偏移的时间必须保持同一时刻。身份不足时拒绝纠正。定向反例也确认，作者给出的已声明读者与读回结果冲突时，分歧照实保留。 [生产入口](../../../../code/kernel/gen/expectation.mjs) · [定向测试](../../../../code/kernel/test/expectation-compact.test.mjs)

预约首稿从真实归档按字节读取。唯一纠正回复为**合成增量**。56 处时间值逐项取自历史限定路径的真实纠正回复，其中 30 处入参、26 处读回。缺失读者 `$.scenarios[4].steps[4].actor` 取原 Studio 展开稿已记录的 `a`。两份成功回放的展开稿和逐步观测均与已归档的完整六案逐值相等。历史在线结果保留为 1/6。 [旧六案对照](../regression/receipt.md#原预约六案与负对照) · [真实时间纠正](../../2026-12-23-intent-ui/expectation-input/time-only/receipt.md) · [回复与源码摘要、逐案结果](replay-result.json)

| 定向回放 | 场景 | 步骤 | 核对结果 |
| --- | ---: | ---: | --- |
| 预约对齐前契约 | 6/6 | 36/36 | 两份输入回复，含一次联合纠正 |
| 预约 Studio 快照 | 6/6 | 36/36 | 同一原稿、同一增量 |
| 预约只限制本人冲突 | 5/6 | 35/36 | `cross_person_conflict` 第 3 步预期 `GUARD`，实际 `INVARIANT`。状态未变，随后读回通过 |
| 预约四场景稿、附带删场景的增量、替换显式身份、漏填读者 | — | — | `EXPECTATION_INVALID`，未生成执行观测 |
| 显式按归档声明的旧场景身份协议回放 | 6/6 | 36/36 | 原时间纠正回复原样输入。首轮提示、纠正提示和调用数据逐值相等，五项回执相等。四场景旧回复仍因场景数量被拒 |
| 报销原稿仅缺身份 | 6/6 | 70/70 | 原样重放既有合成 `assignments`，补齐八处。保留零额 `TYPE` 到 `GUARD` 的既有同状态正对照和拒绝后读回。覆盖已明确身份的回复被拒 |
| 报销实发显式身份首稿 | 4/4 | 64/64 | 一份归档回复即完成验收，比较结果与实发归档相等 |

定向测试 **179/179**，零跳过。覆盖现行时间单项、身份单项、拒绝和读回、旧展开协议，以及联合纠正中的漏项、换人、非时间输入和明确偏移反例。首个回归用例在修复前返回 `EXPECTATION_INVALID`，修复后通过。回放只读归档，在临时目录执行，外部模型请求 **0**。 [定向测试日志](targeted-tests.log)

在仓库根目录运行

```powershell
node proposal/evidence/2026-12-23-workspace/combined/replay.mjs
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/expectation-compact.test.mjs code/kernel/test/expectation-protocol.test.mjs code/kernel/test/expectation-samples.test.mjs code/kernel/test/expectation.test.mjs code/kernel/test/expectation-access.test.mjs code/kernel/test/g3-expectation.test.mjs code/kernel/test/preview-read-preservation.test.mjs code/kernel/test/domain-guard.test.mjs
```

# 时间纠正护栏前的只读审阅

2026 年 12 月 23 日 08:17（UTC+8），在同一份护栏前生产工作树重放审阅用例。源码前后 SHA-256 一致，HEAD 为 `babffd9fa4a3a711bffbf841df7a7567a9337a45`。工作树包含当时的未提交改动，以三个文件摘要识别实际执行版本。Node.js v24.15.0。模型请求 0，Studio HTTP 请求 0。 [完整指纹、命令和用量](fingerprints.json)

| 复现时的生产文件 | SHA-256 前缀 |
| --- | --- |
| `code/kernel/gen/pipeline.mjs` | `b76888fb3f31` |
| `code/kernel/gen/expectation.mjs` | `9eee9d77169e` |
| `code/kernel/gen/contract-time.mjs` | `bef764e21251` |

## 影响交付判断的反例

预约 r3 的原 Studio 核验仍为 **1/6**。旧预期把时分文本交给 `time` 字段。07:47 的宽提示纠正是真实归档回复，保留 36 步和主要调用计数，但把六个场景改写成四个，删掉跨人冲突、反向相邻和完全重叠等对照。护栏前的生产纠正已要求只改列出的 56 个时间字段，程序最后仍只检查调用计数没有减少，接受这份四场景回复并标为全部一致。 [旧 Studio 核验](../../studio/lab-r3/requests/df5b9193-23ff-4f9e-8329-267bd29f7f20/snapshot/verification.json) · [真实宽提示回复及覆盖](../live-correction/receipt.md)

合成错误契约只从预约归档的原契约复制，并把冲突检查收窄到同一操作者。它会允许甲预约和乙已经占用的同一台仪器时段。它只在隔离回放的内存里使用，归档项目和正在运行的工作版均未采用这份契约。

| 输入契约 | 四案宽提示归档回复 | 仅修时间、保留原六案的离线对照 |
| --- | --- | --- |
| 预约 r3 修订前的归档契约 | 4/4，`aligned: true` | 6/6，`aligned: true` |
| 合成错误契约 | 4/4，`aligned: true` | 5/6，跨人冲突场景失败 |

四案的通过只证明仍在稿中的行为。它不足以证明原六案覆盖得到保留，也可能让有实际业务错误的候选取得全部一致。本反例说明原版验收门禁的缺口。既有 r3 浏览器实测、08:03 限定路径的真实纠正、后续单点修复分别按各自回执报告。 [无模型原始输出](replay.stdout.json) · [仅修时间的离线对照](../receipt.md) · [限定路径真实纠正](../time-only/receipt.md)

## 同轮审阅的边界

- 契约的必填输入缺失和断言为 `null` 均保留原字段路径，送入已有第二次纠正。社团旧稿继续失败，回放把旧字段定位到 `scenarios[1].initial.TimeSlot[0].start` 并给出 `TIME_FORMAT`，纠正接线以固定合法回复核对。这个回放不改变社团旧答的失败结果。 [社团原失败](../../contract-time/receipt.md) · [回放日志](replay.stdout.json)
- 并行制页中只改自测时复用已检查的页面，独立验收分歧仍保留。可见标签变更走两次绘制。注入两次 `UI_RECORD_BINDING` 时返回 `UI_INVALID`，最终页面文件未产生。这组是合成管线测试，页面检查由固定夹具返回。 [回放日志](replay.stdout.json)
- 社团和预约归档契约的来源逐条对应原话与实答，未命中未选项。预约旧预期及时间纠正请求的公开来源也没有选项内容。独立预期解析只校验来源编号存在。把合成回复一场的来源改成仅含问句，仍然通过，这是来源校验粒度的局限。本轮归档没有引用未选项来授予权限的证据。 [归档来源核对原始输出](source-audit.stdout.jsonl) · [回放日志](replay.stdout.json)

## 原始留档

- [回放脚本原件](replay.mjs)从 `tmp/intent-ui/readonly-delivery-review/` 逐字节归档。[标准输出](replay.stdout.json)和[标准错误](replay.stderr.log)是进程原始字节，退出码为 0，标准错误为空。[指纹](fingerprints.json)记录文件哈希、执行版本及时间。
- 要重放这份旧结果，在与指纹匹配的旧工作树根目录执行 `node tmp/intent-ui/readonly-delivery-review/replay.mjs`。脚本备份可按原路径放回专属 `tmp` 后运行。生成的临时文件只落在该专属目录。生产护栏更新后，以当前实现的独立验收回执为准。

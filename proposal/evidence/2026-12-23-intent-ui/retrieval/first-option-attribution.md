# 首项实践归因修复回执

新题卡只有在用户原话符合已发布实践的适用范围、当前问题与实际首项共同给出触发和对象、首项完整承诺可支持的结果与例外时，才附实践 ID、版号和指纹。首项或原话含无法核实的条件、附加权限或冲突结果时，保留 AI 建议。两种题卡入口共用判定和来源校验，既有检索和问题生成照常运行。归因保留原问题、选项顺序和答复，使用本地判定。

## 现有来源的正反核验

| 离线对照 | 实测归因 |
|---|---|
| 英文标准终局把 10 平后的净胜两分写成 “two points ahead”，中文也有同义正例 | `game-scoring-rules@2.2.0`。首项须给出正常终局和 10 平分支。 |
| 同一个计分首项用于用户自定终局或另一项运动，或另加封顶、改分权限 | AI 建议。 |
| 订单取消，首项只释放剩余预占，并可明确保持已履约数量。中英均有正例 | `reserve-release@2.2.0`。取消由明确问题、原话的订单取消条款或完整首项给出。 |
| 在完全发货后才释放、取消后保留、释放其他订单、恢复已履约数量或添加例外 | AI 建议。会议取消也无法证明订单取消。 |
| 冲突后保留草稿并显示最新版本、调价后保留既有约定、活动按当时名单 | 按各自的现有来源归因。自动覆盖、重算旧单和用现名单改历史的变体保留 AI 建议。 |
| 只有次项满足实践、伪造来源或指纹、题卡入口未传入可信原话 | AI 建议。保留原首项和自由填写。 |

可用范围取自 [2.2.0 实践声明](../../../../code/software_engineering_templates/practices/2.2.0.json)。当前规则核对五个业务依据，旧归因审阅路径也能核对两个已有的实现依据。规则识别中英文的完整承诺及已覆盖的等义写法。无法核实的自由表述继续显示 AI 建议。新版本实践需先核实其声明再启用这些规则。统一理解与改口的既有窄入口目前只给候选目录，生成的新题可用 AI 建议。第三版需求复核和实践检索载荷保持原样。

## 真实开发档案回放

- 二轮 D 的 16 案共 25 个首项。逐份核对原话、复核输入、原始复核输出、解析回执和最终结果的内容及归档指纹。25/25 的问题、次序、选项与 AI 建议标签一致。两条已知英文偏差均由离线对照修复，这批实际首项仍未找到足以背书的来源。[原逐题归因](second/matrix.md) · [回放](first-option-replay.test.mjs)
- points 旧卡本来带 `game-scoring-rules@2.2.0`，保存的首项把领先两分写进了正常 11 分终局。按新归因重放显示 AI 建议，旧卡仍按原指纹、次序与卡号读出。用同一原话和真实 POST 的原答复恢复，再独立验证多行自由填写。旧卡哈希错时在作者阶段前拒绝。有答复时本地替身收到原话、原问和逐字实答，随后在首个契约请求处停止，未安装原型。原现场记录的最终状态为 `UI_INVALID`。[旧卡](../studio/points/requests/4840560e-664c-45f5-8361-d77f28e324fd/turn.json) · [原答复](../studio/points/requests/a2837cba-dce4-4fd7-9da6-8f0bc3f56492/intent.json) · [原现场结果](../studio/points/requests/a2837cba-dce4-4fd7-9da6-8f0bc3f56492/result.json)

## 实测

定向模块 214/214，Studio 本地路径 4/4，归档回放 2/2，无失败或跳过。Studio 覆盖刷新、过期卡、改选次项、原话与自由填写，以及普通试用的读写和恢复零模型调用。新增归因用例先复现误标、漏标、次项升位和缺原话时挂来源，再复测通过。模型接口均为本地替身，真实模型调用数和费用为零。第三版提示 SHA-256 为 `30047ef3f1cab0d49980c49b494d2ccfb35e1218035210eafab98fc3d0b0e860`，复核检索 SHA-256 为 `34a7e4ca9e5dcfba9e0e3683393ee2123117f05cc4d393e7b0a58fea9035b4b1`。

```powershell
node --test --test-reporter=spec code/agent-v1/tests/first-option-attribution.test.mjs code/agent-v1/tests/understanding-guidance.test.mjs code/agent-v1/tests/product-review-retrieval.test.mjs code/agent-v1/tests/open-decisions.test.mjs code/agent-v1/tests/practice-retrieval.test.mjs code/agent-v1/tests/calendar-rules.test.mjs code/test/practice-applicability.test.mjs code/test/clarification-card.test.mjs code/kernel/test/product-review.test.mjs code/kernel/test/product-review-pipeline.test.mjs code/kernel/test/understanding-review.test.mjs code/kernel/test/intake.test.mjs code/kernel/test/practice-advice.test.mjs code/kernel/test/domain-guard.test.mjs
node --test --test-reporter=spec --test-name-pattern 'reviewed choices survive|Studio resumes an exact card|only the answers the person|logs no trial model calls' code/kernel/test/studio.test.mjs
node --test --test-reporter=spec proposal/evidence/2026-12-23-intent-ui/retrieval/first-option-replay.test.mjs
```

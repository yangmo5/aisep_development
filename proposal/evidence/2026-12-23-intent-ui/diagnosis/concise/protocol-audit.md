# Concise choices 协议离线审计

## 结论

02、03、05、10、16 的真实响应均能解析为 JSON，均包含 `decisions`、`choices`、`inferences`、`suggestions` 和 `brief`。五题的失败位置都在 `choices` 追踪，不属于截断。

五题的 `choices` 都使用了如下格式变体。`n` 是整数，但 `question` 填写了实际问题文字。

```json
{"n": 1, "question": "实际要向用户提出的问题"}
```

现行协议和 `traceReview` 要求 `question` 是 `decisions` 中从 1 开始的整数题号。题目文字应放在 `decisions[].text`。解析器在 `question` 不是整数时把该 `n` 标为 `unresolved`，随后以 `UNRESOLVED_TOPIC` 终止复核。

## 逐题证据

| 题 | 首败输出 | 纠正输出 | `choices` 形态 | 解析结论 |
| --- | --- | --- | --- | --- |
| 02 | JSON，`decisions=4` | JSON，`decisions=3` | `n=1,2`，`question` 均为字符串 | 同一格式失败两次 |
| 03 | JSON，`decisions=3` | JSON，`decisions=2` | `n=1,2`，`question` 均为字符串 | 同一格式失败两次 |
| 05 | JSON，`decisions=4` | 未发送 | `n=1,2,3`，`question` 均为字符串 | 首败格式失败 |
| 10 | JSON，`decisions=3` | 未发送 | `n=1,2,3`，`question` 均为字符串 | 首败格式失败 |
| 16 | JSON，`decisions=1` | 未发送 | `n=1`，`question` 为字符串 | 首败格式失败 |

02 和 03 的第二份原始响应仍把 `question` 写成题目文字。五题的模型响应 `finish` 均为 `stop`，输出文件完整。现有失败记录分别保存在各题 `productReview-failure-*.json`，原始响应保存在 `raw/`。

## 最小建议

保持第三版的严格解析和失败留存。不要把字符串题目文字自动映射成题号，也不要在解析器中放宽 `question` 类型。自动映射会掩盖 `choices` 与 `decisions` 的对应错误，导致未解决的初稿疑问被误记为已处理。

可在复核提示的 `choices` 段落补充一条明确协议。`question` 必须是整数题号，例如 `{"n":1,"question":2}`。题目文字写在 `decisions[1].text`，不能写入 `choices[].question`。这属于格式澄清，保留第三版的业务规则、问题数量、失败处理和解析边界。

在真正采用这条提示澄清前，先用离线单元夹具验证两点。整数题号继续通过，字符串题号继续失败并保留首败。现有五道真实响应只证明格式变体是共同失败原因，不能证明五道题的业务覆盖结果。

## 当前冻结决定

本轮不修改生产源文件，不改第三版协议，不重跑模型。最终候选冻结按当前工作区生产源、现有解析器和既定依赖清单进行。上述提示澄清只作为后续最小修复建议，不进入本次冻结副本。

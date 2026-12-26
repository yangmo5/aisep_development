# Concise 协议回放

本回放只加载已归档的开发题响应，使用工作树 `code/kernel/gen/product-review.mjs`，没有发送模型请求，也没有改写原始 `result.json`、`productReview-failure-*.json` 或 `raw` 文件。

## 统计

| 范围 | 原解析器通过 | 当前解析器通过 |
|---|---:|---:|
| 首次响应 | 3/8 | 7/8 |
| 已发纠正响应 | 0/2 | 2/2 |
| 全部已存响应 | 3/10 | 9/10 |

当前唯一仍失败的是 D05 首次响应。它的 `n=1` 文本把两个 decisions 题目合在一起，去首尾空白后没有唯一逐字匹配。该失败被保留。

## 失败归因

- D02、D03、D10、D16 的 `choices.n` 合法且唯一，`question` 是与 `decisions[].text` 去首尾空白后逐字相同的文本。原解析器只接受整数，因此把这些响应判为协议失败。当前解析器将文本归一为对应整数。
- D05 的 `n=2`、`n=3` 文本可以逐字唯一匹配，`n=1` 仍无法匹配。当前解析器继续拒绝整份 choices，不用 `n` 猜题号，也不把合并文本拆成用户回答。
- D07 的空 choices、D08 和 D13 的整数 question 均保持原语义。

协议修复只改变已存模型输出的解析路径。它没有改变 `brief`、`decisions`、选项、推荐来源或用户回答，也没有把题目文本伪造成用户选择。

[机器可读回放](./protocol-replay.json) · [边界测试](../../../../../code/kernel/test/product-review.test.mjs)

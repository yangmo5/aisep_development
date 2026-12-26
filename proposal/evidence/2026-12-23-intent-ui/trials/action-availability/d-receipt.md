# D 组目标操作复验

2026-12-23 08:53（UTC+8）。**D 补齐 B 的 10/10 笔缺项。** 原场景仍是 31/31，12 笔成功目标命令在提交前全部得到对应编号。恢复的 10 笔包括删除 1 笔、勾选 7 笔、取消 2 笔。[逐笔对照](d-result.json)

| 分组 | 原场景断言 | 成功目标命令 | 成功但 `caps` 没有编号 |
| --- | ---: | ---: | ---: |
| B 原回执 | 31/31 | 12 | 10 |
| D 同一检测器 | 31/31 | 12 | 0 |

直接读取 Socrates 发布的 `JSON.stringify(D)` 完整文件。UTF-8 字节数为 `12015`，SHA-256 为 `b09f874ab835e724e10006efbcb79df57f53d5e50d57da19f61c93cac3642cd3`，均与原回执一致。解析再序列化逐字节相等，D 的逐步返回与原回执相同。没有执行 Socrates 的回放源码。[D 契约](../../contract-time/filtered-action/existing-protocol/d-contract.json) · [Socrates 回执数据](../../contract-time/filtered-action/existing-protocol/result.json)

两个版本按原场景、原身份和原时钟回放，逐笔核对提交与结果。临时移除 D 的两条新增查询及三个追加守卫后，完整重现 B 的每一步以及提交前的状态摘要。摘要含契约哈希，所以各自用于核对查询探针前后无写入。[复验脚本](check-d.mjs)

空库场景第 7 步，B 的 `removeSlot.ids` 为空，D 返回 `[1,2]`，包含应删除的 `2`。D 可凭 `slotId` 经 `resolveReadableSlotId` 读取目标，提交命令仍要传匹配的 `pollId`。本轮只核验内核能力，页面交集与可点击性未重测。模型实发为零，原 A/B 回执和 Socrates 文件保留。[原 A/B 回执](result.json)

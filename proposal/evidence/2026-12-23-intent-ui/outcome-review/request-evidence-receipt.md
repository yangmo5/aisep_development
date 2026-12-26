# RequestEvidence 证据语义回执

本轮只调整开发者版 `RequestEvidence.jsx` 的显示用词，用户版、数据归并、题卡索引和定位行为均未改动。

## 核对样例

- 归档引文来自 `outcome-review/live/19/intake.json`，原始需求来自同目录 `input-1.json`。
- 「学员要排队预约烧作品」继续作为逐字引文展示。
- 交替样例同时包含归档中的 `given` 选择和一个真实答复状态为 `answered`、带 Q2 索引的题卡选择。

## 展示语义

- `given` 显示为「AI 据原话推断」和 `AI inference from wording`。它表示模型根据引文形成的解释，不再表示用户提交了答案。
- 引文前显示「可核对原文」和 `Verifiable wording`，原有 `blockquote`、原文和无障碍标签保留。
- 题卡真实提交状态显示为「题卡实答」和 `Submitted card answer`。Q 索引、题卡定位回调和其他未决状态保留。

旧断言中的「用户已给出」和「User provided」已改为新的语义文案。测试仍检查同一条引文、原始需求、Q 索引、双语输出和真实 `answered` 状态，覆盖范围没有减少。

## 本地结果

- `node --test tests/kernel-inspector.test.mjs` 通过 54/54。
- `npm test` 通过 106/106。
- `npm run build` 通过。

构建仍有既有的大 JS bundle 提示。本轮没有增加业务入口、模型调用或用户版展示内容。

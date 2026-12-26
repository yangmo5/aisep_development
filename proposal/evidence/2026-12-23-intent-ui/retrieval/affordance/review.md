# 业务关系检索候选离线短评

## 实验边界

本实验只读取冻结的 `dev.json`、`rubric.json`、三轮 C/D 归档和现有生产 API。运行命令为

```text
node proposal/evidence/2026-12-23-intent-ui/retrieval/affordance/replay.mjs --write
node proposal/evidence/2026-12-23-intent-ui/retrieval/affordance/replay.mjs
```

模型调用数、Chrome 启动数和真实端口请求数均为 0。没有读取 hold 文件，没有修改生产代码，也没有重写已有回执。结果保存在 [result.json](result.json)，可复跑脚本为 [replay.mjs](replay.mjs)，关系候选为 [relations.mjs](relations.mjs)，中性对照为 [controls.json](controls.json)。

## 漏送归因

现有首稿复核请求把完整 `draft` 交给产品复核模型，但检索上下文只传入原话和 `draftNotes` 解析出的概念。生产调用点见 `code/kernel/gen/pipeline.mjs:102`，`productReviewContext` 只接受 `text` 与 `concepts`，见 `code/agent-v1/server/knowledge/decision-guidance.mjs:51`。因此首稿正文已经写出的必要业务关系没有进入检索层。

现有条件检查又由已选专项的 `supporting` 和概念匹配驱动，见 `code/agent-v1/server/knowledge/product-review-retrieval.mjs:203-207`。没有对应专项或稳定概念锚点的关系会在这里结束。归因落在检索输入与关系证据丢失，不能归因为模型首稿没有表达。

## 候选方法

`relations.mjs` 从原话和首稿正文提取局部关系见证。候选只在两侧都出现同一必要关系，并共享业务对象锚点时触发现有检查。它跳过可选段、建议段、`?` 与 `@` 标记、明确排除和只记录的描述。概念标记单独运行只作为负对照。

关系候选只返回已有检查 ID。它不返回专项实践、不改变 `practices`、不改变 `decisionBasis`，因此不取得首项推荐资格。比较了保留生产结果后追加关系检查的 `augment` 与只使用原话检查再追加关系检查的 `guarded`。`augment` 保留了生产已有的概念补充结果，适合作为本轮候选。

## 冻结开发集结果

- 三轮各 16 题，C/D 归档的首稿、概念、检查输入和复核结果逐项对齐。
- 现有生产检查的直接命中为 30/66。`augment` 为 45/66，增加 15 条直接命中，三轮分别增加 2、7、6 条。
- 现有专项实践为 10/27。`augment` 保持 10/27，专项集合和首项推荐资格均未变化。
- `augment` 送入的 45 条检查中，按冻结 rubric 全部属于 direct，adjacent 为 0，unrelated 为 0。已有直接命中没有减少。
- 28 条中性控制全部通过，覆盖多主体交接、读取边界、排队与占位、占用与释放、预约冲突、单件与可替代数量、超额、终局、实现重试、草稿建议、明确排除和跨语言正反对照。
- 跨语言的同一显式编号正例通过，编号错配和没有共同编号的反例均不触发。三轮归档翻译交叉回放没有产生额外关系信号。
- 旧 clean 对照保持 11/14。`c01`、`c11` 和 `c12` 的既有失败没有被本候选改善，也没有被扩大。

## 错配与排除

概念错配和首稿错配的交叉回放分别覆盖三轮的 210/240/240、240/240/240 和 210/240/240 对。候选关系产生的 `proposedWrong` 均为 0。已有生产 API 在这些错配中出现的数量类误送仍保留为现状记录，候选没有把它们归因到业务关系，也没有试图通过新规则覆盖。

## 结论与边界

这组离线证据支持把“原话与首稿共同支持的必要业务关系”作为检查层的候选补充。它找回了多主体读取、预约冲突、确认门禁、终局、占用释放、归还约束和在途两端不可用等漏项，同时保持专项实践与推荐路径不变。

结果仍是开发集离线证据。候选尚未接入生产检索，也没有在 4385 或真实 Studio 运行。下一阶段可把 `augment` 作为定向实测对象，继续观察真实回答中的误送、重复提问和跨身份结果。

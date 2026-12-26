# 生成页面试验过程清单

以现行主提案、连续修改方案和桌面生成约定为准。Chrome 实拍使用独立 SQLite、环回随机端口及临时浏览器会话，时区为 Asia/Shanghai。Studio 实拍用本轮 React 源码构建到系统临时目录。归档对象只读，试填及采用只发生在隔离实例。 [现行主提案](../../../2026-12-23-aisep-proposal-v04.md) · [连续修改方案](../../../plans/2026-12-23-aisep-prototype-change-and-developer-views.md) · [桌面生成约定](../../../../code/docs/ui/generated-app.md)

1. 固定归档契约、设计简报和标签，记录文件指纹。先在旧页面回放首笔、读回、拒绝、刷新与角色差异。模型首稿每个案例一笔，失败归档，取消自动重试。 [归档读入及现行输入](cases.mjs) · [对照证据](browser/baseline/) · [制页脚本](generate.mjs)
2. 归档制页跑计分、报销、预约。迁移跑独立的练琴、分批发货、工具柜。截断按失败计，迁移没有可看图的新页。 [首稿](runs/first/) · [迁移](runs/transfer/) · [缺页记录](browser/transfer/)
3. 对已可用的报销页调整金额与按钮，再用该结果加选填备注。预约用旧成功稿重画。保留每次实际回复、局部替换锚点和被验证的页面。 [报销布局](runs/revision/expense-layout/result.json) · [报销字段](runs/revision/expense-field/result.json) · [预约重画](runs/revision/booking-redraw/result.json)
4. 用 Chrome 对新旧页面做业务交互，再做作者参考。三种窗口为 480×712、760×800 的嵌入页，以及登录后操作的 1440×900 导出独立应用。保存每步截图、按钮位置、数据库状态、相关 HTTP 读写及 CSP 记录。 [浏览器回放](browser.mjs) · [场景](browser-cases.mjs) · [作者参考脚本](reference.mjs)
5. 复制七份可装入新实例的快照，保留 HTML 与契约指纹及当前制页检查。计分用同一归档契约的逐项验收替代摘要。预约保持原归档的未对齐结果。报销归档只有验收摘要，选填字段版亦无新独立验收，因此交付快照缺省该项。 [快照脚本](candidates.mjs) · [候选索引](candidates/index.json)
6. 重新装入真实 React Studio，在 1280×800 与 1440×900 点击模型稿和作者参考，核对当前页的真实写入及回读。用最终交付快照重跑一组独立应用。跑业务保留、边界和定向回归，另行保留整仓波动。 [Studio 回放](studio.mjs) · [候选独立运行](browser/candidate-check/) · [报销保留与未来门槛](continuity-recheck.json)

## 真实制页用量

9 笔均为项目配置的 `deepseek-flash`、`low`、输出上限 32,768 token。每笔一稿，重试 0。总计 254,902 token、模型请求累计耗时 1,058,383 毫秒。响应 token 已含记录到的推理 token。真实产品调用仅发生于制页。业务契约、验收、作者参考与浏览器回放的人工或固定输入另计。

| 阶段和项目 | 结果 | 输入 / 响应 / 其中推理 token | 毫秒 |
| --- | --- | ---: | ---: |
| 计分首稿 | 完整 HTML | 4,778 / 27,239 / 20,219 | 94,752 [计量](runs/first/score/usage.jsonl) |
| 报销首稿 | 截断 | 3,884 / 32,768 / 32,768 | 250,366 [计量](runs/first/expense/usage.jsonl) |
| 预约首稿 | 截断 | 3,966 / 32,768 / 28,731 | 120,940 [计量](runs/first/booking/usage.jsonl) |
| 练琴迁移 | 截断 | 3,166 / 32,768 / 32,768 | 246,822 [计量](runs/transfer/practice/usage.jsonl) |
| 分批发货迁移 | 截断 | 4,087 / 32,768 / 30,792 | 120,552 [计量](runs/transfer/shipment/usage.jsonl) |
| 工具柜迁移 | 截断 | 4,106 / 32,768 / 32,768 | 143,997 [计量](runs/transfer/tools/usage.jsonl) |
| 报销改布局 | 局部替换 | 7,633 / 1,244 / 1,083 | 10,421 [计量](runs/revision/expense-layout/usage.jsonl) |
| 报销加字段 | 局部替换 | 7,894 / 3,923 / 2,747 | 14,379 [计量](runs/revision/expense-field/usage.jsonl) |
| 预约重画 | 局部替换 | 10,364 / 8,778 / 6,527 | 56,154 [计量](runs/revision/booking-redraw/usage.jsonl) |

每份 `plan.json` 记录输入和预算，`prompt.json` 记录提示及载荷摘要，`raw/01.txt` 保存模型可见输出。首稿失败的原件在各案的 `ui-failure-1.json`，结束原因为 `length`。三笔局部替换来自新的已完成编辑请求。视觉评估由作者看图，暂无匿名评审。

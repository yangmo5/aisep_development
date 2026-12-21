# K4 生成与阶梯回执 · 2026-12-21

**未达到[方案第 5 节](../../plans/2026-12-21-kernel-and-board-ladder.md#5-任务卡按顺序交给-codex)标准，停在 `kernel/K4`。** [三轮真实汇总](live/summary.json)显示，连续通过 L0–L2 的轮次为 **0/3**，要求至少 2/3。首次契约通过率（含至多一次修复）为 **`null`**。三轮都在生成首份契约前停止，取得候选 0 份、通过 0 份，无法证明达到 80%。用量完整。未补跑、未合入或推送 `main`，未进入 K5。

## 真实运行

在 `1efd22c` 从仓库根目录运行以下命令，`live/` 起初为空，退出码 1。每轮从空项目开始，产品与评测绑定合计限 20 次调用、400,000 token。

```powershell
node code/kernel/ladder/run.mjs --suite board --to L2 --runs 3 --out proposal/evidence/2026-12-21-K4/live
```

### 失败定位

三轮均在 **L0 第 1 次产品调用返回问题卡后**触发 `QUESTION_INVALID`。[冻结原话](../../../code/kernel/ladder/board/levels.json)是“我想做一个轻量的留言板软件。”[问题卡校验](../../../code/kernel/gen/pipeline.mjs#L11)要求每题的 `source` 是原话中非空的连续片段。下表题号从 1 开始，每轮校验都在第 1 题停止。逐题核对模型原文后，确认其余题也违反同一条件。

| 轮次 | 失败字段与实值 | 失败位置 | 证据 |
| --- | --- | --- | --- |
| 1 | 第 1–3 题 `source` 均为“本轮连续原文” | `decisions[0].source` | [原始输出](live/run-1/raw/01.txt) · [轮次汇总](live/run-1/summary.json) |
| 2 | 第 1–4 题 `source` 均为“本轮连续原文” | `decisions[0].source` | [原始输出](live/run-2/raw/01.txt) · [轮次汇总](live/run-2/summary.json) |
| 3 | 第 1–4 题 `source` 均为 `request` | `decisions[0].source` | [原始输出](live/run-3/raw/01.txt) · [轮次汇总](live/run-3/summary.json) |

三份回复均正常结束且可解析，题数在允许范围内。11 道题的题干、理由、选项数和选项去重均符合结构检查。前两轮 7 题填入了[问题卡示例](../../../code/kernel/gen/prompts.mjs#L5)的占位文字。第三轮 4 题的 `request` 与[借阅契约示例](../../../code/kernel/gen/library.json#L4)中 `sources[0].id` 一致。这提示模型可能混淆了问题卡所需的原文与契约引用的来源编号。后续契约和界面质量尚未实测。

[生成管线](../../../code/kernel/gen/pipeline.mjs#L63)先校验问题卡，通过后才保存、按冻结意图作答并进入契约生成与修复。因此 `summary.json` 中的 `questions` 均为 0，表示没有接收任何题目。`usage.jsonl` 中的 `stage=contract` 在这里仅代表首轮提问。[计分函数](../../../code/kernel/ladder/run.mjs#L77)只统计实际取得的候选。三轮均未执行契约修复、界面生成、评测绑定、独立检查或浏览器操作。

| 每轮冻结检查 | 第 1 轮 | 第 2 轮 | 第 3 轮 |
| --- | --- | --- | --- |
| L0 共 6 条 | 0 通过，未执行 | 0 通过，未执行 | 0 通过，未执行 |
| L1 共 9 条 | 未进入 | 未进入 | 未进入 |
| L2 共 17 条 | 未进入 | 未进入 | 未进入 |

### 真实用量

| 用量明细 | 产品调用 | 输入 token | 输出 token | 合计 token | 产品调用耗时 | 绑定调用 / token |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [第 1 轮](live/run-1/usage.jsonl) | 1 | 3,011 | 797 | 3,808 | 3.428 秒 | 0 / 0 |
| [第 2 轮](live/run-2/usage.jsonl) | 1 | 3,011 | 757 | 3,768 | 6.000 秒 | 0 / 0 |
| [第 3 轮](live/run-3/usage.jsonl) | 1 | 3,011 | 1,430 | 4,441 | 5.602 秒 | 0 / 0 |
| 合计 | 3 | 9,033 | 2,984 | 12,017 | 15.030 秒 | 0 / 0 |

每轮用量均在预算内。传输重试、生成修复、人工干预、归档重放均为 0。模型调用耗时按用量日志累加。未改提示、冻结话术、检查或预算。

## 配置与历史证据

- [配置加载](../../../code/kernel/gen/usage.mjs)与 Studio 使用同一 `loadEnvFile` 和 `resolveModelConfig`，已有进程设置优先。模拟客户端跳过加载。每轮的 `raw/` 只保留回复正文，用量日志按 `output` 指向它。配置、请求头和传输异常正文不写入输出。[合成配置测试](../../../code/kernel/test/model-config.test.mjs)先失败，改后通过，覆盖正常回复、传输异常与密钥回显。逐文件复核 `live/` 下 10 个文件，未检出密钥或配置对象。
- 上一版仅使用进程配置，旧[预检汇总](preflight/summary.json)与[停止记录](preflight/run-1/usage.jsonl)已移到 `preflight/`。当时在 L0 请求前因 `MODEL_NOT_CONFIGURED` 停止，调用和 token 均为 0。该次预检及下列模拟不计入正式三轮。
- `kernel/K4` 基于 `b2d3fe3`。首个提交 `b6c3767` 单独冻结 L0–L2 话术、答题意图与检查，随后先写测试再实现。冻结内容、`rdl-k/1`、`runtime/` 与 `code/agent-v1/` 均未改。

## 既有模拟证据

[模拟客户端](../../../code/kernel/test/ladder-simulation.mjs)把手写契约的操作编号改名，提供预设问题、页面和绑定。实际执行契约校验、自带场景、独立 SQLite 检查、HTTP、1440×900 Chrome 切身份和点击，核对新记录的两个属性及服务端详情。每级的检查数据和浏览器数据单独建库，下一级生成沿用上一级契约。自动回答与点击无真人批准效力。提示中的[借阅示例](../../../code/kernel/gen/library.json)独立通过回放。

[单轮模拟汇总](simulated/summary.json)与[模拟用量](simulated/usage.jsonl)另存。产品 7 次、700 个模拟 token，绑定 3 次、300 个模拟 token，重试和人工干预均为 0。以上为固定测试数据，不计入真实模型成绩或费用。按仓库规则截图在本地 `simulated/L0` 至 `simulated/L2` 下保留。模拟复验可在 `code/` 运行 `node --test --test-concurrency=1 kernel/test/ladder.browser.mjs`。

| 级别 | 问题数 | 独立检查 | 桌面操作 |
| --- | ---: | ---: | --- |
| L0 | 1 | [6/6](simulated/L0/checks.json) | 通过 |
| L1 | 0 | [9/9](simulated/L1/checks.json) | 通过 |
| L2 | 0 | [17/17](simulated/L2/checks.json) | 通过 |

## 回归与失败记录

在 `code/` 运行，Windows、Node v24.15.0、已安装的 Playwright 和 Chrome。全量包含内核，浏览器单独串行执行。配置、记账、阶梯和字面量守卫的定向测试 23/23 通过。

| 命令 | 通过 | 失败 | 跳过 | 秒 |
| --- | ---: | ---: | ---: | ---: |
| `npm run test:kernel` | 114 | 0 | 0 | 3.878 |
| `npm run test:browser` | 4 | 0 | 0 | 39.983 |
| `npm test` | 2,223 | 0 | 1 | 275.394 |

全量共 2,224 项。Windows 拒绝创建合成符号链接，跳过 `rejects symlink artifacts even when their bytes have the expected hash`。未修改系统权限。浏览器回归使用既有用例和模拟生成数据，不计入三轮真实成绩。

此前实现 K4 时，新测试最初因模块尚未实现失败。原静态检查放行缺少选择属性的页面，补测还暴露了动态引用、修正中断漏计失败样本、未知用量显示为零和总表丢失预算停止原因。修复后 45 项定向检查通过。另用[独立反例](../../../code/kernel/test/ladder.test.mjs)删除作者可见例外并缩减自带场景，自带回放仍过，独立检查在 L2 失败，连续成绩停在 L1。绑定缺失、歧义、二次无效输出、用量缺失和超预算均按预期停止。

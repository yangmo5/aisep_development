# U1 原型基础样式回执 · 2026-12-21

## 第二批 `live-2` · 修正后复验

**U1 达标。[三轮真实运行](live-2/summary.json)均连续通过 L0–L2，独立检查 96/96，桌面操作 9/9。** 首次契约含一次修复通过 9/9（100%），其中 5/9 首稿通过。界面两项用量均达标，未增加校验误拒。U1 无未完成验收项。K5 另行验收。

### 验收口径与结果

[U1 方案](../../plans/2026-12-21-ui-refresh.md)给出两项用量口径，任一降幅达到 40% 即满足用量目标。基准是 K4 `live-3`。每条 `event=call` 且 `stage=ui` 的记录算一个样本，包含修复，先逐次扣除思考再取正文中位数。正文是模型输出用量的估算，可能包含围栏等字符。缺失不记零。[逐次对照及阈值](comparison-2.json)保留所有样本。首批在下方按当时口径原样留存，不重算成绩。

| UI token 中位数 | K4 `live-3` | U1 `live-2` | 降幅 | 达标上限 |
| --- | ---: | ---: | ---: | ---: |
| L0–L1 每次完整输出 | 2,482.5（10 次） | 1,144（7 次） | **53.92%** | 1,489.5 |
| 全部层级 HTML 正文估算 | 2,093（10 次） | 868（10 次） | **58.53%** | 1,255.8 |

全层级含思考的输出中位数为 1,392，较基准下降 43.93%。9 份界面中 8 份首稿通过 `validateUi`，1 份修复后通过。用 `bcc3416` 的校验器对[10 次原文逐一回放](validation-replay-2.json)，与当前结果完全一致，新增校验失败 0 次。均为 1440×900 的真实 Chrome 操作截图，左侧为 `live-3` 第 2 轮 L0，右侧为 `live-2` 同轮同级。原图并排后逐像素比对。

![左为 K4 live-3，右为 U1 live-2，均为 L0 切换身份并发布“下午见”后](comparison-2-1440.png)

### 真实模型与桌面操作

在仓库根目录执行一次，运行器创建新目录，退出码 0。每轮从空项目开始，按原冻结意图自动回答，未人工干预。绑定和屏幕操作不代表用户批准。表中界面用量链接指向每轮原始输出。

```powershell
node code/kernel/ladder/run.mjs --suite board --to L2 --runs 3 --out proposal/evidence/2026-12-21-U1/live-2
```

| 轮次与级别 | 问题数 | 契约尝试 | 界面输出 token | 页面 CSS 行 | 初始化校验 | 独立检查 | 桌面操作 | 耗时 |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- | ---: |
| [1 · L0](live-2/run-1/summary.json) | 2 | 1 | [671](live-2/run-1/raw/03.txt) | 0 | [通过](live-2/run-1/L0/ui-check.json) | [6/6](live-2/run-1/L0/checks.json) | 通过 | 51.961 秒 |
| [1 · L1](live-2/run-1/summary.json) | 0 | 2 | [864](live-2/run-1/raw/07.txt) + [1,303](live-2/run-1/raw/08.txt) | 0 | [修复后通过](live-2/run-1/L1/ui-check.json) | [9/9](live-2/run-1/L1/checks.json) | 通过 | 76.556 秒 |
| [1 · L2](live-2/run-1/summary.json) | 0 | 1 | [3,710](live-2/run-1/raw/11.txt) | 0 | [通过](live-2/run-1/L2/ui-check.json) | [17/17](live-2/run-1/L2/checks.json) | 通过 | 73.205 秒 |
| [2 · L0](live-2/run-2/summary.json) | 2 | 2 | [1,144](live-2/run-2/raw/04.txt) | 0 | [通过](live-2/run-2/L0/ui-check.json) | [6/6](live-2/run-2/L0/checks.json) | 通过 | 35.786 秒 |
| [2 · L1](live-2/run-2/summary.json) | 0 | 1 | [2,875](live-2/run-2/raw/07.txt) | 0 | [通过](live-2/run-2/L1/ui-check.json) | [9/9](live-2/run-2/L1/checks.json) | 通过 | 55.225 秒 |
| [2 · L2](live-2/run-2/summary.json) | 0 | 2 | [1,481](live-2/run-2/raw/11.txt) | 0 | [通过](live-2/run-2/L2/ui-check.json) | [17/17](live-2/run-2/L2/checks.json) | 通过 | 64.534 秒 |
| [3 · L0](live-2/run-3/summary.json) | 2 | 2 | [775](live-2/run-3/raw/04.txt) | 3 | [通过](live-2/run-3/L0/ui-check.json) | [6/6](live-2/run-3/L0/checks.json) | 通过 | 28.671 秒 |
| [3 · L1](live-2/run-3/summary.json) | 0 | 1 | [2,138](live-2/run-3/raw/07.txt) | 0 | [通过](live-2/run-3/L1/ui-check.json) | [9/9](live-2/run-3/L1/checks.json) | 通过 | 61.588 秒 |
| [3 · L2](live-2/run-3/summary.json) | 0 | 1 | [2,953](live-2/run-3/raw/10.txt) | 0 | [通过](live-2/run-3/L2/ui-check.json) | [17/17](live-2/run-3/L2/checks.json) | 通过 | 69.548 秒 |

- 第 1 轮 L1 [契约首稿](live-2/run-1/raw/05.txt)只声明 `member`，却在 `postAndVisibility` 第 3 步和 `deleteRoleAndType` 第 2 步使用 `outsider`。[校验](live-2/run-1/L1/contract-failure-1.json)在前者停止，[修复](live-2/run-1/raw/06.txt)声明了访客角色并重做拒绝场景。同级[界面首稿](live-2/run-1/raw/07.txt)把 `caps()` 整个返回对象当成数组，执行 `.some()` 时中断，[初始化未发出查询](live-2/run-1/L1/ui-failure-1.json)。[修复稿](live-2/run-1/raw/08.txt)读取 `caps.commands` 后通过。
- 第 1 轮 L2 [真实绑定](live-2/run-1/raw/12.txt)选中 `messages` 和老师专用的 `pendingMessages`。[第 8 条](live-2/run-1/L2/checks.json)老师实际看到 1、2、3 号，学生乙同时只看到 1 号，未放宽待审详情检查。
- 第 2 轮 L0 [契约首稿](live-2/run-2/raw/02.txt)的 `rejectInvalidInput` 首步漏写 `ruleId`，与[实测拒绝结果](live-2/run-2/L0/contract-failure-1.json)不符。[修复](live-2/run-2/raw/03.txt)后保留原来的三组自测并通过。
- 第 2 轮 L2 [契约首稿](live-2/run-2/raw/09.txt)的 `nonAuthorCannotDelete` 第 2 步让另一用户删除看不见的待审记录，预期 `GUARD`，实测先被 [`TARGET`](live-2/run-2/L2/contract-failure-1.json) 拒绝。[修复](live-2/run-2/raw/10.txt)改由有读取权限的非作者执行，验证 `GUARD` 和拒绝后原记录仍在。
- 第 3 轮 L0 [契约首稿](live-2/run-3/raw/02.txt)在 `rejections` 第 2 步的类型拒绝预期中漏写 `ruleId`。[诊断](live-2/run-3/L0/contract-failure-1.json)后[修复稿](live-2/run-3/raw/03.txt)补入 `post`，复核拒绝后列表为空。

| 用量 | 产品次数 / token | 评测绑定次数 / token | 总次数 / token | 思考 token | 修复次数 | 调用耗时 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [第 1 轮](live-2/run-1/usage.jsonl) | 9 / 55,757 | 3 / 6,707 | 12 / 62,464 | 19,326 | 2 | 188.469 秒 |
| [第 2 轮](live-2/run-2/usage.jsonl) | 9 / 60,466 | 3 / 5,818 | 12 / 66,284 | 17,999 | 2 | 146.868 秒 |
| [第 3 轮](live-2/run-3/usage.jsonl) | 8 / 48,402 | 3 / 6,432 | 11 / 54,834 | 18,372 | 1 | 151.061 秒 |
| 合计 | 26 / 164,625 | 9 / 18,957 | 35 / 183,582 | 55,697 | 5 | 486.398 秒 |

界面阶段输入 21,121、输出 17,914，其中思考 9,045 token。三轮用量完整，每轮均低于 20 次调用与 400,000 token。产品调用包括问题卡与修复。各级耗时包含浏览器，调用计时不含浏览器。运行器原始截图与 SQLite 库保留在本地。

### 实现、回放与回归

先提交[双查询回归](../../../code/kernel/test/ladder-queries.test.mjs)和提示、浏览器测试 `cac81fc`，定向测试首跑 43/48，5 个失败。实现 `8b407c6` 后 48/48。宿主负责认证、会话切换和角色指派，[生成提示](../../../code/kernel/gen/prompts.mjs)只把明确要求且两种实现路径都做不到的承诺列入 `gaps`，真实缺口仍会停止运行。[绑定器](../../../code/kernel/ladder/bind.mjs)支持同实体多查询，旧 `query` 仍可读。[列表和按编号详情](../../../code/kernel/ladder/checks.mjs)与[桌面详情](../../../code/kernel/ladder/browser.mjs)以当前身份实际执行全部查询，按 `_id` 去重。只有 `ROLE` 拒绝可跳过，普通身份至少一条查询可用，外部身份任何一条查到记录都算失败。

- **归档回放，模型调用 0 次。** `node code/kernel/ladder/replay-outputs.mjs --evidence proposal/evidence/2026-12-21-K4 --out tmp/kernel-u1-2/replay.json` 得到 24/24，与[首批报告](replay-live-1-to-3.json)逐字节相同。另在临时库用[首批 7 份绑定原文](binding-replay-2.json)全部复现原成绩，包括第 2 轮 L2 第 8 条失败。
- **模拟对照，模型调用 0 次。** 同一份[第 2 轮 L2 契约](live/run-2/L2/contract.json)仅补绑 `pendingForReview`，老师从只见 1 号变为可见 1、2、3 号，16/17 变为 17/17。交换查询顺序、重复记录、第二条查询才可见的详情和外部身份越权均有测试。删除作者可见例外时自测通过，独立 L2 仍报 `CHECK_FAILED`，最高 L1。

| 在 `code/` 依次执行 | 通过 | 失败 | 跳过 | 秒 |
| --- | ---: | ---: | ---: | ---: |
| `npm run test:kernel` | 135 | 0 | 0 | 4.794 |
| `npm run test:browser` | 12 | 0 | 0 | 73.506 |
| `npm test` | 2,244 | 0 | 1 | 242.996 |

Windows 拒绝创建合成符号链接，相关用例跳过。K4 全部 263 个证据文件和首批 U1 的 117 个文件（含 `live/` 全部 112 个）逐一核对 SHA-256 无变化。与 `19a692c` 比对，`levels.json`、运行器计分、用量预算、内核运行时和 `code/agent-v1/` 保持不变。

---

## 第一批 `live` · 原始结论及证据

**[U1](../../plans/2026-12-21-ui-refresh.md) 未达到输出用量目标。** 真实界面调用的输出中位数从 2,482.5 降到 1,861 token，下降 **25.04%**，目标为至少 40%。7 份界面均首次通过 `validateUi` 和真实桌面操作，新增校验失败 0 次。冻结阶梯 1/3 轮连续通过 L2，[汇总](live/summary.json)为 `accepted: false`。保留 `kernel/U1`，未合入或推送 `main`，未进入 K5。

## 输出用量和界面校验

从 `usage.jsonl` 取 `event=call` 且 `stage=ui` 的每次 `completionTokens`，包含思考 token 和修复调用。偶数样本取中间两项的平均值。修复单独计一次，未到界面的级别不计样本。见 [逐次对比](comparison.json)和 `live-3` 的[第 1 轮](../2026-12-21-K4/live-3/run-1/usage.jsonl)、[第 2 轮](../2026-12-21-K4/live-3/run-2/usage.jsonl)、[第 3 轮](../2026-12-21-K4/live-3/run-3/usage.jsonl)。

| 中位数（token） | `live-3` | U1 | 降幅 |
| --- | ---: | ---: | ---: |
| **全部界面调用，验收口径** | **2,482.5（10 次）** | **1,861（7 次）** | **25.04%** |
| 仅两批都覆盖的 L0、L1 | 2,482.5（10 次） | 1,055（5 次） | 57.50% |
| 仅每页首稿 | 3,682 | 1,861 | 49.46% |
| 每页累计，含修复 | 5,633 | 1,861 | 66.96% |
| 每次正文估算，逐次扣除思考 token | 2,093 | 755 | 63.93% |

达标上限为 1,489.5。`live-3` 没有 L2，U1 多了两份 L2 界面，分别输出 3,472 和 4,733 token，其中思考占 2,413 和 3,394。首稿输入中位数从 926 增至 1,811，提示中包含完整可运行的借阅示例。样本小且层级不同，不能将所有差异归于 CSS。表中其余口径仅供分析。

- [旧批次实际运行](../2026-12-21-K4/receipt.md)中，`live-3` 有 5 次在 HTML 解析时停止，进入旧版 `validateUi` 的 5 次中 4 次通过，1 次方法判空被误拒。U1 的 7 次全部通过，无解析失败和界面修复。每份页面都实际查询并生成带两项选择属性的记录。外部资源检查与原 CSP 哈希机制均保留。
- **归档回放**无模型调用。[前三批的 24 项](replay-live-1-to-3.json)全部符合预期，含 `live-3` 的 10 份界面，报告与 [K4 同组报告](../2026-12-21-K4/replay-live-1-to-3.json)逐字节相同。[`live-4` 的 7 份界面](replay-live-4.json)也全部通过，调用编号、按钮名称与记录数量均与原观测一致。

## 1440×900 桌面截图对比

左为 `live-3`，右为 U1。均取第 2 轮 L0 切换身份、发布“下午见”并核对服务端详情后的原始截图。左右各 1440×900，逐像素核对，未裁剪或缩放。旧页用居中卡片、蓝色按钮和多行输入，新页用左对齐的标题栏、墨色主按钮、单行输入和细线列表。两次生成的布局也有差异。

![左侧为 live-3，右侧为 U1，同一条“下午见”发布成功后的页面](comparison-1440.png)

## 三轮真实运行

[冻结话术、意图与检查](../../../code/kernel/ladder/board/levels.json)、计分、契约生成提示和每轮 20 次调用、400,000 token 上限均未变。在仓库根目录执行以下命令一次，输出目录由运行器新建，退出码 1。表中 token 链接对应每轮原文，CSS 只统计模型自写的样式块，不含宿主注入。各轮按第一个失败级停止。

```powershell
node code/kernel/ladder/run.mjs --suite board --to L2 --runs 3 --out proposal/evidence/2026-12-21-U1/live
```

| 轮次与级别 | 问题数 | 契约尝试 | 界面输出 token | 页面 CSS 行 | 初始化校验 | 独立检查 | 桌面操作 | 耗时 |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- | ---: |
| [1 · L0](live/run-1/summary.json) | 2 | 1 | [469](live/run-1/raw/03.txt) | 0 | [通过](live/run-1/L0/ui-check.json) | [6/6](live/run-1/L0/checks.json) | 通过 | 26.825 秒 |
| [1 · L1](live/run-1/summary.json) | 0 | 1 | 未生成 | — | 未测 | 未测 | 未测 | 17.440 秒 |
| [2 · L0](live/run-2/summary.json) | 2 | 1 | [1,055](live/run-2/raw/03.txt) | 0 | [通过](live/run-2/L0/ui-check.json) | [6/6](live/run-2/L0/checks.json) | 通过 | 26.346 秒 |
| [2 · L1](live/run-2/summary.json) | 0 | 1 | [686](live/run-2/raw/06.txt) | 0 | [通过](live/run-2/L1/ui-check.json) | [9/9](live/run-2/L1/checks.json) | 通过 | 30.731 秒 |
| [2 · L2](live/run-2/summary.json) | 0 | 2 | [3,472](live/run-2/raw/10.txt) | 1 | [通过](live/run-2/L2/ui-check.json) | [16/17](live/run-2/L2/checks.json) | 通过 | 63.255 秒 |
| [3 · L0](live/run-3/summary.json) | 2 | 2 | [1,861](live/run-3/raw/04.txt) | 3 | [通过](live/run-3/L0/ui-check.json) | [6/6](live/run-3/L0/checks.json) | 通过 | 28.078 秒 |
| [3 · L1](live/run-3/summary.json) | 0 | 1 | [2,343](live/run-3/raw/07.txt) | 0 | [通过](live/run-3/L1/ui-check.json) | [9/9](live/run-3/L1/checks.json) | 通过 | 52.507 秒 |
| [3 · L2](live/run-3/summary.json) | 0 | 1 | [4,733](live/run-3/raw/10.txt) | 0 | [通过](live/run-3/L2/ui-check.json) | [17/17](live/run-3/L2/checks.json) | 通过 | 63.334 秒 |

首次契约含一次修复通过 8/8，其中 6 份首稿通过。问题卡共 6 题。实际执行的独立检查通过 69/70。截图和数据库保留在各级本地目录。自动作答与浏览器操作不代表真人批准。

- **第 1 轮 L1 停在 `GAPS`。** [第 5 次原文](live/run-1/raw/05.txt)将成员身份认定和名单维护列为[未决项](live/run-1/L1/contract.json#L468)。虽通过契约自测，仍按原规则停止。界面、绑定、独立检查第 1–9 条及浏览器均未执行，未进入 L2。
- **第 2 轮 L2 第 8 条失败。** [绑定原文](live/run-2/raw/11.txt)指定的共同查询 `messages` 只返回 1 号，老师应同时读到 1、2、3 号，见[正式检查](live/run-2/L2/checks.json#L123)。[契约](live/run-2/L2/contract.json#L209)把待审内容单列为 `pendingForReview`。[页面原文](live/run-2/raw/10.txt)分别读取两条查询。用独立内存库重现第 1、3、4、5 条写入，另以老师身份打开两个 L2 页面。[离线诊断](check-8-diagnostic.json)显示第 2 轮两条查询分别返回 1 号和 2、3 号，第 3 轮一条查询返回全部。两页都显示了三条正确正文。诊断未调用模型，保留原来的单查询计分和失败。
- **两次契约修复。** 第 2 轮 L2 [初稿](live/run-2/raw/08.txt)自测 `rejectDeleteOthers` 第 2 步预期 `GUARD`，实测为 [`TARGET`](live/run-2/L2/contract-failure-1.json)。[修复](live/run-2/raw/09.txt)先审核再测非作者删除。第 3 轮 L0 [初稿](live/run-3/raw/02.txt)在第 4 个场景首步使用空角色数组，[校验拒绝](live/run-3/L0/contract-failure-1.json)。[修复](live/run-3/raw/03.txt)删去该自测场景。该额外角色拒绝场景未获验证，冻结检查均保留。

| 用量 | 产品次数 / token | 评测绑定次数 / token | 总次数 / token | 思考 token | 修复次数 | 调用耗时 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [第 1 轮](live/run-1/usage.jsonl) | 4 / 17,760 | 1 / 1,920 | 5 / 19,680 | 4,773 | 0 | 40.980 秒 |
| [第 2 轮](live/run-2/usage.jsonl) | 8 / 51,944 | 3 / 5,337 | 11 / 57,281 | 16,069 | 1 | 111.612 秒 |
| [第 3 轮](live/run-3/usage.jsonl) | 8 / 52,054 | 3 / 5,533 | 11 / 57,587 | 21,149 | 1 | 135.103 秒 |
| 合计 | 20 / 121,758 | 7 / 12,790 | 27 / 134,548 | 41,991 | 2 | 287.695 秒 |

界面阶段输入 14,250、输出 14,619 token，其中 8,856 为思考 token。三轮用量完整，均在预算内，人工干预 0 次。表中调用耗时不含浏览器。

## 实现与回归

`git pull --ff-only` 同步 `main` 到 `bcc3416` 后创建 `kernel/U1`，先提交测试 `ad858ae`，再提交实现 `40707de`。[基础样式](../../../code/kernel/client/aisep-base.css)与[参考文件](../../../code/docs/ui/reference/aisep-base.css)逐字节相同。[宿主](../../../code/kernel/http.mjs)和[校验页](../../../code/kernel/ui-check.mjs)在模型样式前内联基础样式。初版会让 `hidden` 按钮和容器意外显示，已在注入处另加隐藏规则。每个样式块各自生成 CSP 哈希。[界面提示](../../../code/kernel/gen/prompts.mjs)只以图书借阅为例，要求语义 HTML、基础类、局部样式不超过 40 行，不重写全局重置或颜色体系。用 600–900 token 作为简短页面的提示目标，未改变请求上限。7 份界面自有样式均为 0–3 行。[字面量守卫](../../../code/kernel/test/domain-guard.test.mjs)覆盖 `client/`，仅在原有两份通信脚本中排除标准 `message` 事件和 `postMessage` 调用语法，同一行的业务词仍会失败。

| 在 `code/` 执行 | 通过 | 失败 | 跳过 | 秒 |
| --- | ---: | ---: | ---: | ---: |
| `npm run test:kernel` | 129 | 0 | 0 | 4.283 |
| `npm run test:browser` | 12 | 0 | 0 | 75.880 |
| `npm test` | 2,238 | 0 | 1 | 244.549 |

旧实现定向测试首跑 38/43，新增隐藏容器反例也先复现失败。实现后定向 44/44。全量唯一跳过项为 Windows 拒绝创建合成符号链接。**模拟与本地验证**另用提示中的借阅示例和真实内核，在 1440×900 与 1280×800 完成鼠标借阅、键盘归还及刷新核对，未调用模型。未修改 K4 的 263 个证据文件、`runtime/` 或 `code/agent-v1/`。未调整预算、契约格式、绑定协议或计分规则，未追加真实运行。

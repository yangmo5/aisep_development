# K4 生成与阶梯回执 · 2026-12-21

**K4 第四批达到[方案第 5 节](../../plans/2026-12-21-kernel-and-board-ladder.md#5-任务卡按顺序交给-codex)标准。** [正式汇总](live-4/summary.json)为 `accepted: true`。第 1、2 轮连续通过 L0–L2，第 3 轮在 L0 桌面发布时失败。首次契约通过 7/7（100%），均未用修复机会，三轮用量完整。此前的 24 项归档回放全部符合预期。四批独立计分，未进入 K5。

| 真实批次 | 连续通过 L0–L2 | 首次契约通过率（含一次修复） | 产品次数 / token | 评测绑定次数 / token | 主要停止位置 |
| --- | ---: | ---: | ---: | ---: | --- |
| [第一批 `live`](live/summary.json) | 0/3 | 无样本 | 3 / 12,017 | 0 / 0 | 三轮 L0 问题来源 |
| [第二批 `live-2`](live-2/summary.json) | 0/3 | 5/5（100%） | 15 / 160,217 | 3 / 6,759 | L0 问题覆盖、L1 界面截断及判空 |
| [第三批 `live-3`](live-3/summary.json) | 0/3 | 5/5（100%） | 19 / 109,470 | 4 / 12,329 | L0 按钮绑定、L1 班外人员绑定及方法判空 |
| [第四批 `live-4`](live-4/summary.json) | 2/3 | 7/7（100%） | 17 / 113,878 | 7 / 12,458 | 前两轮通过，第 3 轮 L0 表单提交被沙箱拦截 |

## 第四批前的归档回放

在 `kernel/K4` 先提交测试 `f51112c`，再提交实现 `8e84a90`。按[预先列出的 24 条预期](../../../code/kernel/test/archive.test.mjs)，从前三批每轮 `usage.jsonl` 逐一读取界面和绑定的回复正文与结束原因。[回放器](../../../code/kernel/ladder/replay-outputs.mjs)仅为第二批解码旧 JSON 包装，使用本次的界面校验和绑定流程。原文不补写、不改名、不替换。以下命令在仓库根目录执行，输出为新的[逐项回放报告](replay-live-1-to-3.json)。

```powershell
node code/kernel/ladder/replay-outputs.mjs --evidence proposal/evidence/2026-12-21-K4 --out proposal/evidence/2026-12-21-K4/replay-live-1-to-3.json
```

**24/24 符合预期，模型调用和 token 均为 0。** 19 份有效输出通过，另 5 份无效输出按预期拒绝。回放不计入真实成绩。下表按轮内调用编号定位，所有条目均链接原始回复。

| 批次 · 轮次 | 界面回放 | 绑定回放 |
| --- | --- | --- |
| `live` · 1–3 | 三轮都停在问题卡，未生成界面 | 无 |
| `live-2` · 1 | L0 [03](live-2/run-1/raw/03.txt) 通过 | L0 [04](live-2/run-1/raw/04.txt) 漏问冻结意图第 1 项，拒绝 |
| `live-2` · 2 | L0 [03](live-2/run-2/raw/03.txt) 通过。L1 [06](live-2/run-2/raw/06.txt)、[07](live-2/run-2/raw/07.txt) 截断，拒绝 | L0 [04](live-2/run-2/raw/04.txt) 通过 |
| `live-2` · 3 | L0 [03](live-2/run-3/raw/03.txt) 通过。L1 [06](live-2/run-3/raw/06.txt) 截断，拒绝。[07](live-2/run-3/raw/07.txt) 的 `typeof aisep` 通过 | L0 [04](live-2/run-3/raw/04.txt) 通过 |
| `live-3` · 1 | L0 [03](live-3/run-1/raw/03.txt)、[04](live-3/run-1/raw/04.txt) 都通过，均读到动态按钮“发布留言” | L0 [05](live-3/run-1/raw/05.txt) 的 `button` 仍为 `null`，拒绝 |
| `live-3` · 2 | L0 [03](live-3/run-2/raw/03.txt)、[04](live-3/run-2/raw/04.txt)，L1 [07](live-3/run-2/raw/07.txt)、[08](live-3/run-2/raw/08.txt) 均通过 | L0 [05](live-3/run-2/raw/05.txt)、L1 [09](live-3/run-2/raw/09.txt) 通过，后者是 `outside` 身份的两条无权读取 |
| `live-3` · 3 | L0 [04](live-3/run-3/raw/04.txt)、[05](live-3/run-3/raw/05.txt)，L1 [08](live-3/run-3/raw/08.txt)、[09](live-3/run-3/raw/09.txt) 均通过，含 `!aisep.caps` | L0 [06](live-3/run-3/raw/06.txt) 通过 |

- [无头 Chrome 校验](../../../code/kernel/ui-check.mjs)在新页面注入调用记录替身，按契约所有角色在空内存库取能力，每次查询按投影返回一条合成记录，命令不写库。14 份完整界面均实际查询并渲染出同时具有两个记录属性的元素。初始化期间均未调用命令。第三批 5 份带前后说明的初稿都从唯一 HTML 代码块提取成功，未消耗修复次数。
- [绑定器](../../../code/kernel/ladder/bind.mjs)只收到页面渲染后可见的按钮名称。仅对冻结 `outside`、绑定为 `null` 或无对应查询权限的身份处理已标明的列表和详情读取歧义。缺失的按钮名与问题意图仍拒绝。真实运行仍逐条执行原检查，另起 Chrome 接入真实内核验证用户动作。

## 第四批 `live-4` · 无头 Chrome 校验与实际操作

在 `code/` 完成下方三套回归并通过上面的回放关卡后，在仓库根目录执行以下命令一次。运行器新建 `live-4`，三轮分别从空项目开始，退出码 0。保留[冻结话术和意图](../../../code/kernel/ladder/board/levels.json)、[独立检查](../../../code/kernel/ladder/checks.mjs)、[桌面操作](../../../code/kernel/ladder/browser.mjs)及[原计分规则](../../../code/kernel/ladder/run.mjs#L77)。

```powershell
node code/kernel/ladder/run.mjs --suite board --to L2 --runs 3 --out proposal/evidence/2026-12-21-K4/live-4
```

| 轮次 · 级别 | 问题 | 契约 | 界面 | 绑定原文 | 独立检查 | 桌面操作 | 本级耗时 | 结果 |
| --- | ---: | --- | --- | --- | --- | --- | ---: | --- |
| [1 · L0](live-4/run-1/summary.json) | 2 | [通过（1 次）](live-4/run-1/L0/replay.json) | [通过（1 次）](live-4/run-1/L0/ui-check.json) | [第 4 次](live-4/run-1/raw/04.txt) | [6/6](live-4/run-1/L0/checks.json) | 通过 | 23.993 秒 | 通过 |
| [1 · L1](live-4/run-1/summary.json) | 0 | [通过（1 次）](live-4/run-1/L1/replay.json) | [通过（1 次）](live-4/run-1/L1/ui-check.json) | [第 7 次](live-4/run-1/raw/07.txt) | [9/9](live-4/run-1/L1/checks.json) | 通过 | 42.344 秒 | 通过 |
| [1 · L2](live-4/run-1/summary.json) | 0 | [通过（1 次）](live-4/run-1/L2/replay.json) | [通过（1 次）](live-4/run-1/L2/ui-check.json) | [第 10 次](live-4/run-1/raw/10.txt) | [17/17](live-4/run-1/L2/checks.json) | 通过 | 50.645 秒 | 通过 |
| [2 · L0](live-4/run-2/summary.json) | 2 | [通过（1 次）](live-4/run-2/L0/replay.json) | [通过（1 次）](live-4/run-2/L0/ui-check.json) | [第 4 次](live-4/run-2/raw/04.txt) | [6/6](live-4/run-2/L0/checks.json) | 通过 | 56.440 秒 | 通过 |
| [2 · L1](live-4/run-2/summary.json) | 0 | [通过（1 次）](live-4/run-2/L1/replay.json) | [通过（1 次）](live-4/run-2/L1/ui-check.json) | [第 7 次](live-4/run-2/raw/07.txt) | [9/9](live-4/run-2/L1/checks.json) | 通过 | 54.267 秒 | 通过 |
| [2 · L2](live-4/run-2/summary.json) | 0 | [通过（1 次）](live-4/run-2/L2/replay.json) | [通过（1 次）](live-4/run-2/L2/ui-check.json) | [第 10 次](live-4/run-2/raw/10.txt) | [17/17](live-4/run-2/L2/checks.json) | 通过 | 87.188 秒 | 通过 |
| [3 · L0](live-4/run-3/summary.json) | 2 | [通过（1 次）](live-4/run-3/L0/replay.json) | [通过（1 次）](live-4/run-3/L0/ui-check.json) | [第 4 次](live-4/run-3/raw/04.txt) | [6/6](live-4/run-3/L0/checks.json) | 失败 | 68.020 秒 | `BROWSER_FAILED` |

- 三轮首句各问 2 题，分别确认写入资格和可见条件。原文见[第 1 轮](live-4/run-1/raw/01.txt)、[第 2 轮](live-4/run-2/raw/01.txt)、[第 3 轮](live-4/run-3/raw/01.txt)。7 份契约自带的 41 个场景均通过。7 个页面在替身下各发起 1 次有效查询，未调用命令，各渲染 1 个带双属性的记录元素。除[第 2 轮 L0 纯 HTML](live-4/run-2/raw/03.txt)外，6 份回复带有说明，均一次提取出唯一的 HTML 代码块。
- 实际执行的独立检查共 70/70 通过，L0 为 18/18、L1 为 18/18、L2 为 34/34。两轮 L1 第 3 条均拒绝非作者删除且数据未变。第 5、6 条均将 `x` 绑定为 `visitor`，列表和详情均实测被 `ROLE` 拒绝。两轮 L2 第 6、8、9 条中，作者与老师各看见 3 条，另一位学生只看见已通过的 1 条。第 13–17 条验证审核后新增可见的“图书馆见”，同时仍读不到“操场见”。
- 使用真实内核的 1440×900 Chrome 操作通过 6/7。前两轮每级都切换身份、写入并在页面和服务端详情中核对编号 1 的记录。L0、L1、L2 的截图分别显示“下午见”“今天值日”“课后讨论”。截图和 SQLite 文件按仓库规则留在本地各级目录。自动回答及点击不代表真人确认。

### 第 3 轮 L0 桌面操作失败

[问题卡](live-4/run-3/raw/01.txt)、[契约](live-4/run-3/raw/02.txt)、[界面](live-4/run-3/raw/03.txt)和[绑定](live-4/run-3/raw/04.txt)均首稿通过。[独立检查第 1–6 条](live-4/run-3/L0/checks.json)全部通过。失败发生在另列的 `browser` 发布动作，该动作没有独立检查编号。页面已填入“下午见”，点击“发布留言”后，[桌面脚本](../../../code/kernel/ladder/browser.mjs#L44)等待 `POST /api/cmd/postMessage` 响应超过 10 秒，[正式结果](live-4/run-3/summary.json)为 `BROWSER_FAILED`。本地 `live-4/run-3/L0/desktop-failed.png` 显示输入仍在、列表为空。本轮没有通过 L0，未执行 L1 和 L2。

[界面原文第 43–46 行](live-4/run-3/raw/03.txt#L43)使用提交按钮，只有[第 113–119 行](live-4/run-3/raw/03.txt#L113)的 `submit` 处理器调用命令。[宿主 iframe](../../../code/kernel/client/host.html#L9)和[响应策略](../../../code/kernel/http.mjs#L25)仅允许脚本执行。用原页面和各自独立的内存库做[离线对照](diagnostic-live-4.json)，点击后观察 1.5 秒。第 3 轮记录到 1 次点击、0 次 `submit`、0 次 POST，Chrome 提示沙箱未允许表单提交，库内 0 条。第 1 轮同级页面记录到 1 次 POST，HTTP 200，写入 1 条。初始化校验没有点击按钮，无法覆盖这个失败。未修改沙箱或生成页面，未补跑计分，对照调用模型 0 次。

### 第四批用量和核验

| 用量明细 | 产品次数 / token | 绑定次数 / token | 总次数 / token | 思考 token（产品 / 绑定） | 修复次数 | 调用耗时合计 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [第 1 轮](live-4/run-1/usage.jsonl) | 7 / 43,496 | 3 / 5,303 | 10 / 48,799 | 13,908 / 2,814 | 0 | 108.009 秒 |
| [第 2 轮](live-4/run-2/usage.jsonl) | 7 / 56,193 | 3 / 5,738 | 10 / 61,931 | 24,593 / 3,316 | 0 | 188.589 秒 |
| [第 3 轮](live-4/run-3/usage.jsonl) | 3 / 14,189 | 1 / 1,417 | 4 / 15,606 | 3,772 / 669 | 0 | 54.970 秒 |
| 合计 | 17 / 113,878 | 7 / 12,458 | 24 / 126,336 | 42,273 / 6,799 | 0 | 351.568 秒 |

产品输入 46,123、输出 67,755 token，耗时 297.816 秒。评测绑定输入 5,036、输出 7,422 token，耗时 53.752 秒。思考共 49,072 token，已包含在输出中。24 次调用均为 `finish=stop`，每轮均在 20 次调用和 400,000 token 总预算内，人工干预与传输重试均为 0。含校验和桌面操作，各级耗时合计 382.897 秒。已逐轮核对原文、用量和汇总。前三批 142 个本地文件的 SHA-256 与本次修改前一致，四批纳入版本控制的 213 个文件与磁盘逐字节一致。

## 第三批 `live-3` · 纯 HTML 与澄清顺序

**第三批未达[方案第 5 节](../../plans/2026-12-21-kernel-and-board-ladder.md#5-任务卡按顺序交给-codex)标准。** 三轮中 0 轮连续通过 L0–L2，门槛为 2 轮。首次契约含一次修复通过 5/5（100%），用量完整。第 1、2 轮在评测绑定停止，第 3 轮在界面静态检查停止。保留 `kernel/K4`，未合入或推送 `main`，未进入 K5。

在 `kernel/K4` 先提交回归测试 `7313ce6`，再提交实现 `1115fad` 和补充测试 `e9850a1`。在 `code/` 依次完成下方三套回归后，从仓库根目录运行以下命令。`live-3` 由运行器新建，三轮均从空项目开始，退出码 1。三批独立计分。未改[冻结话术、答题意图与检查](../../../code/kernel/ladder/board/levels.json)、[计分规则](../../../code/kernel/ladder/run.mjs#L77)、评测绑定、浏览器脚本或每轮 20 次调用和 400,000 token 总预算。

```powershell
node code/kernel/ladder/run.mjs --suite board --to L2 --runs 3 --out proposal/evidence/2026-12-21-K4/live-3
```

| 轮次及级别 | 题数 | 契约 | 界面 | 独立检查 | 桌面浏览器 | 结果 |
| --- | ---: | --- | --- | --- | --- | --- |
| [1 · L0](live-3/run-1/summary.json) | 2 | 通过（1 次） | 通过（2 次） | 未执行（共 6 条） | 未执行 | `BINDING_INVALID` |
| [2 · L0](live-3/run-2/summary.json) | 2 | 通过（1 次） | 通过（2 次） | [6/6](live-3/run-2/L0/checks.json) | 通过 | 通过 |
| [2 · L1](live-3/run-2/summary.json) | 0 | 通过（1 次） | 通过（2 次） | 未执行（共 9 条） | 未执行 | `BINDING_INVALID` |
| [3 · L0](live-3/run-3/summary.json) | 2 | 通过（2 次） | 通过（2 次） | [6/6](live-3/run-3/L0/checks.json) | 通过 | 通过 |
| [3 · L1](live-3/run-3/summary.json) | 0 | 通过（1 次） | 失败（2 次） | 未执行（共 9 条） | 未执行 | `UI_INVALID` |

三轮首句都先问写入资格，再问可见对象和条件，见[第 1 轮](live-3/run-1/raw/01.txt)、[第 2 轮](live-3/run-2/raw/01.txt)、[第 3 轮](live-3/run-3/raw/01.txt)。5 份契约中 4 份首稿通过，1 份修复后通过。第 2、3 轮各通过 L0 的 6 条检查及 1440×900 Chrome 操作，截图均可见编号 1 的“下午见”。两轮进入 L1，但都在操作检查前停止。三轮均未进入 L2，17 条检查与浏览器未测。仅凭契约自测无法确认这些行为。

### 第三批失败与证据

以下调用编号按各轮 `usage.jsonl` 从 1 开始。前置校验失败时标明具体字段，未执行的冻结操作没有实测结果。

- **第 1 轮 L0，第 5 次调用，浏览器动作的 `button` 绑定。** [修复后的界面第 78–81 行](live-3/run-1/raw/04.txt#L78)用脚本创建按钮并设置“发布留言”。当时的绑定器（`8e9dd8a` 的 `ladder/bind.mjs` 第 26 行）只提取静态 `<button>` 标签，复核得到空控件列表。[绑定原文](live-3/run-1/raw/05.txt)准确引用了两道题，却返回 `button: null` 并报告歧义，触发 [`BINDING_INVALID`](live-3/run-1/L0/bindings.json)。L0 第 1–6 条与浏览器均未执行，L1 未进入。
- **第 2 轮 L1，第 9 次调用，`x:list` 和 `x:detail` 绑定，涉及冻结第 5、6 条。** [绑定原文](live-3/run-2/raw/09.txt)选了 `x=guest`，又将这两项列入 `ambiguous`，触发 [`BINDING_INVALID`](live-3/run-2/L1/bindings.json)。[第 6 次契约原文](live-3/run-2/raw/06.txt)只给 `member` 查询权限。[自测](live-3/run-2/L1/replay.json)已验证 `guest` 列表查询因 `ROLE` 被拒。[独立检查第 46 行](../../../code/kernel/ladder/checks.mjs#L46)允许班外查询得到 `ROLE` 拒绝，但当时的绑定器（`8e9dd8a` 的 `ladder/bind.mjs` 第 32 行）先拒绝了歧义。第 1–9 条及浏览器均未执行，不能据此断言权限检查通过或失败。
- **第 3 轮 L1，第 9 次调用，第 2 次界面检查。** [修复原文第 187 行](live-3/run-3/raw/09.txt#L187)有 `typeof aisep==='undefined'||!aisep||!aisep.caps`。当时的静态校验（`8e9dd8a` 的 `http.mjs` 第 34 行）仍将只读方法判空 `!aisep.caps` 报为[未知或动态操作](live-3/run-3/L1/ui-failure-2.json)。第 132、147、165 行均为[第 7 次契约](live-3/run-3/raw/07.txt)中的字面编号。离线仅对内存副本移去 `||!aisep.caps` 即通过，单独留下 `!aisep.caps` 可复现失败。已用完界面修复次数，正式结果 `UI_INVALID`。绑定、第 1–9 条和浏览器均未执行。

**界面初稿的 5 次格式失败。** 每份回复都在代码块前后附加了说明，[纯 HTML 解析](../../../code/kernel/gen/pipeline.mjs#L131)按要求拒绝。每次修复都返回了裸 HTML，最后一份随后在方法判空处失败。下表中的原文和诊断均保留，未对正文裁剪后重新计分。

| 轮次及级别 | 首次格式检查与原文 | 一次修复与原文 |
| --- | --- | --- |
| 1 · L0 | [诊断](live-3/run-1/L0/ui-failure-1.json) · [第 3 次](live-3/run-1/raw/03.txt) | [第 4 次](live-3/run-1/raw/04.txt)通过 |
| 2 · L0 | [诊断](live-3/run-2/L0/ui-failure-1.json) · [第 3 次](live-3/run-2/raw/03.txt) | [第 4 次](live-3/run-2/raw/04.txt)通过 |
| 2 · L1 | [诊断](live-3/run-2/L1/ui-failure-1.json) · [第 7 次](live-3/run-2/raw/07.txt) | [第 8 次](live-3/run-2/raw/08.txt)通过 |
| 3 · L0 | [诊断](live-3/run-3/L0/ui-failure-1.json) · [第 4 次](live-3/run-3/raw/04.txt) | [第 5 次](live-3/run-3/raw/05.txt)通过 |
| 3 · L1 | [诊断](live-3/run-3/L1/ui-failure-1.json) · [第 8 次](live-3/run-3/raw/08.txt) | [第 9 次](live-3/run-3/raw/09.txt)静态检查失败 |

**第 3 轮 L0 的契约修复。** [第 2 次调用](live-3/run-3/raw/02.txt)的 `rejectBadPost` 自测第 2 步（[诊断 `step=1`](live-3/run-3/L0/contract-failure-1.json)）预期 `invalid/TYPE`，漏写实测返回的 `ruleId=post`。[第 3 次调用](live-3/run-3/raw/03.txt)补齐后[回放通过](live-3/run-3/L0/replay.json)。该级只计一份契约样本。

### 第三批用量和核验

| 用量明细 | 产品次数 / token | 绑定次数 / token | 总次数 / token | 思考 token（产品 / 绑定） | 修复次数 | 调用耗时合计 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [第 1 轮](live-3/run-1/usage.jsonl) | 4 / 18,978 | 1 / 3,649 | 5 / 22,627 | 3,129 / 2,920 | 1 | 49.143 秒 |
| [第 2 轮](live-3/run-2/usage.jsonl) | 7 / 46,994 | 2 / 7,012 | 9 / 54,006 | 14,648 / 5,676 | 2 | 131.597 秒 |
| [第 3 轮](live-3/run-3/usage.jsonl) | 8 / 43,498 | 1 / 1,668 | 9 / 45,166 | 7,753 / 966 | 3 | 86.827 秒 |
| 合计 | 19 / 109,470 | 4 / 12,329 | 23 / 121,799 | 25,530 / 9,562 | 6 | 267.567 秒 |

产品输入 56,054、输出 53,416 token，耗时 206.075 秒。评测绑定输入 2,353、输出 9,976 token，耗时 61.492 秒。思考共 35,092 token，已包含在输出中。每轮均在预算内，人工干预和传输重试为 0。全部 23 次调用均为 `finish=stop`。用量耗时仅累加模型请求，不含浏览器。前两批没有单独记录思考 token，无法作同口径比较。

- [计量器](../../../code/kernel/gen/usage.mjs)在预留输入后把单次输出限制为剩余额度与 32,768 的较小值。只有界面请求使用 `reasoningEffort=low` 和纯文本。10 次界面调用累计输出 30,299 token，其中思考 8,738，单次输出最高 6,499。没有再出现 `length`，本批不能单独归因于某一项改动。
- **模拟与离线复核**。截断诊断 `OUTPUT_TRUNCATED`、原样保留前缀、提示大幅精简及只用已有修复次数由[生成测试](../../../code/kernel/test/generation.test.mjs)和[计量测试](../../../code/kernel/test/usage.test.mjs)验证。将第二批[第 3 轮第 7 次原文](live-2/run-3/raw/07.txt)中的 HTML 原样解码后，新 `validateUi` 已通过 `typeof aisep`。以上检查没有调用模型、执行归档脚本或改写真实成绩。
- **证据完整性**。三批汇总与各轮调用、计量、候选和已执行检查逐项核对。前两批 71 个文件（含本地截图和数据库）逐个比对 SHA-256 均未改变。第三批 65 份文本证据与暂存内容逐字节一致，另有 2 张截图和 4 份 SQLite 按仓库规则仅保留本地。`git diff --check` 仅提示[第 1 轮第 3 次原文](live-3/run-1/raw/03.txt#L211)第 211、214、217 行有行尾空格，按原样保留。未检出密钥或私有配置字段。未追加运行或放宽校验。

## 第二批 `live-2` · 修复后

**第二批未达[方案第 5 节](../../plans/2026-12-21-kernel-and-board-ladder.md#5-任务卡按顺序交给-codex)标准，停在 `kernel/K4`。** [第二批汇总](live-2/summary.json)显示，连续通过 L0–L2 **0/3**，要求至少 2/3。首次契约通过率（含至多一次修复）为 **5/5（100%）**，要求至少 80%。用量完整。未合入或推送 `main`，未进入 K5。

在 `33207db` 从仓库根目录运行以下命令。输出目录起初为空，退出码 1。两批各自计分，每轮均从空项目开始，产品与绑定共享 20 次调用、400,000 token 的上限。[冻结话术、答题意图与检查](../../../code/kernel/ladder/board/levels.json)、评测绑定、浏览器脚本、用量计量与[计分规则](../../../code/kernel/ladder/run.mjs#L77)均保持不变。

```powershell
node code/kernel/ladder/run.mjs --suite board --to L2 --runs 3 --out proposal/evidence/2026-12-21-K4/live-2
```

| 轮次及级别 | 题数 | 契约 | 界面 | 独立检查 | 桌面浏览器 | 结果 |
| --- | ---: | --- | --- | --- | --- | --- |
| [1 · L0](live-2/run-1/summary.json) | 3 | 通过（1 次） | 通过（1 次） | 未执行（共 6 条） | 未执行 | `BINDING_INVALID` |
| [2 · L0](live-2/run-2/summary.json) | 4 | 通过（1 次） | 通过（1 次） | [6/6](live-2/run-2/L0/checks.json) | 通过 | 通过 |
| [2 · L1](live-2/run-2/summary.json) | 0 | 通过（1 次） | 失败（2 次） | 未执行（共 9 条） | 未执行 | `UI_INVALID` |
| [3 · L0](live-2/run-3/summary.json) | 3 | 通过（1 次） | 通过（1 次） | [6/6](live-2/run-3/L0/checks.json) | 通过 | 通过 |
| [3 · L1](live-2/run-3/summary.json) | 0 | 通过（1 次） | 失败（2 次） | 未执行（共 9 条） | 未执行 | `UI_INVALID` |

三份问题卡原文（[第 1 轮](live-2/run-1/raw/01.txt)、[第 2 轮](live-2/run-2/raw/01.txt)、[第 3 轮](live-2/run-3/raw/01.txt)）都省略了 `source`。系统为全部 10 题补齐本轮原话，见[第 1 轮](live-2/run-1/L0/questions.json)、[第 2 轮](live-2/run-2/L0/questions.json)和[第 3 轮](live-2/run-3/L0/questions.json)的保存结果。两次修复都用于界面生成。第 2、3 轮各通过 L0 的 6 条检查以及 1440×900 Chrome 操作。两轮 L1 均未执行 9 条操作检查。三轮均未进入 L2，17 条检查未测。

[浏览器断言](../../../code/kernel/ladder/browser.mjs)与两份本地 `desktop.sqlite` 均确认编号 1 的“下午见”。第 2 轮的 `L0/desktop.png` 显示发布成功，第 3 轮截图仍显示“正在发布”，无法从该图确认最终列表。两张截图和四份 SQLite 按仓库规则保留在本地，未改动或补拍。

### 第二批失败与证据

题号、冻结意图和操作检查从 1 开始编号。前置校验失败时列出检查项和调用编号，尚未执行的操作不记作失败。

- **第 1 轮 L0，冻结意图第 1 项 `topics[0]`，第 4 次调用。** [首轮问题卡原文](live-2/run-1/raw/01.txt)的 3 题分别问谁能看、谁能删除、是否区分管理员，没有明确问谁能发布。[绑定原文](live-2/run-1/raw/04.txt)只找到读者问题，把“谁能发布”列入 `ambiguous`，触发 [`BINDING_INVALID`](live-2/run-1/L0/bindings.json)。冻结回答不能代替问题覆盖检查。操作检查第 1–6 条及浏览器均未执行。
- **第 2 轮 L1，界面 JSON 解析第 1、2 次，第 6、7 次调用。** [初稿原文](live-2/run-2/raw/06.txt)和[修复原文](live-2/run-2/raw/07.txt)均在 `html` 字符串内部截断。[用量记录](live-2/run-2/usage.jsonl)两次均为 `finish=length`，各用满单次 16,384 输出 token。[记账代码](../../../code/kernel/gen/usage.mjs)保存原文后向管线返回空串，故[首次诊断](live-2/run-2/L1/ui-failure-1.json)和[二次诊断](live-2/run-2/L1/ui-failure-2.json)均为 `Unexpected end of JSON input`，修复输入的 `previousOutput` 也为空。第二次失败后以 `UI_INVALID` 停止，未进入 `validateUi`、绑定、操作检查第 1–9 条或浏览器。该轮未耗尽总预算。
- **第 3 轮 L1，界面 JSON 解析第 1 次，第 6 次调用。** [初稿原文](live-2/run-3/raw/06.txt)为 0 字节。[用量记录](live-2/run-3/usage.jsonl)显示 `finish=length`，提供方报告输出 16,384 token，但模型没有返回可保存的正文。[首次诊断](live-2/run-3/L1/ui-failure-1.json)为 JSON 意外结束。
- **第 3 轮 L1，第 2 次界面校验，第 7 次调用。** [修复原文](live-2/run-3/raw/07.txt)可解析，解码后的 HTML 第 252、275、294 行分别用字面编号调用 `messages`、`postMessage`、`deleteMessage`，均能在[契约](live-2/run-3/L1/contract.json)中找到。当时的静态检查（`33207db` 的 `http.mjs` 第 53 行）在第 310 行遇到第 4 处独立的 `aisep` 引用 `typeof aisep === 'undefined'`，将这条存在性判断报成[未知或动态操作](live-2/run-3/L1/ui-failure-2.json)。离线复核时，原文可复现失败，仅在内存副本中把该判断替为 `false` 即通过同一静态检查。正式结果仍为 `UI_INVALID`，绑定、操作检查第 1–9 条及浏览器均未执行。

已取得的 5 份候选仅覆盖 L0 和 L1。三轮均未再次发生 `QUESTION_INVALID`，但第 1 轮漏问了一项业务选择。现有证据无法判断 L1 的 9 条业务检查能否通过，也不能推断 L2 的审批与可见性表现。第二批运行后未改提示或校验，也未追加模型调用。

### 第二批用量

| 用量明细 | 产品次数 / token | 绑定次数 / token | 总次数 / token | 修复次数 | 调用耗时合计 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [第 1 轮](live-2/run-1/usage.jsonl) | 3 / 25,464 | 1 / 2,122 | 4 / 27,586 | 0 | 88.403 秒 |
| [第 2 轮](live-2/run-2/usage.jsonl) | 6 / 68,341 | 1 / 1,976 | 7 / 70,317 | 1 | 176.183 秒 |
| [第 3 轮](live-2/run-3/usage.jsonl) | 6 / 66,412 | 1 / 2,661 | 7 / 69,073 | 1 | 182.050 秒 |
| 合计 | 15 / 160,217 | 3 / 6,759 | 18 / 166,976 | 2 | 446.636 秒 |

产品输入 35,391、输出 124,826 token，耗时 426.519 秒。评测绑定输入 2,165、输出 4,594 token，耗时 20.117 秒。各轮均在预算内。人工干预和传输重试均为 0。耗时按模型调用累加，未含浏览器操作。

## 第一批 `live` · 修复前

在 `1efd22c` 从仓库根目录对空 `live/` 运行，退出码 1。[真实汇总](live/summary.json)为 0/3 连续通过 L2。没有取得契约候选，首次契约通过率为 `null`。原始输出、用量和汇总保留原样，不计入第二批。

```powershell
node code/kernel/ladder/run.mjs --suite board --to L2 --runs 3 --out proposal/evidence/2026-12-21-K4/live
```

旧版问题卡要求 `source` 非空且是本轮原话的连续片段。三轮在 **L0 第一次调用、问题卡第 1 题 `decisions[0].source`** 处触发 `QUESTION_INVALID`。下表列出逐题复核的全部不匹配项。三轮均未进入冻结操作检查，L0 共 6 条，0 条执行。L1、L2 和浏览器未测。

| 轮次 | 级别及失败题号 | `source` 实值 | 原始回复及汇总 |
| --- | --- | --- | --- |
| 1 | L0 第 1–3 题 | “本轮连续原文” | [原始输出](live/run-1/raw/01.txt) · [汇总](live/run-1/summary.json) |
| 2 | L0 第 1–4 题 | “本轮连续原文” | [原始输出](live/run-2/raw/01.txt) · [汇总](live/run-2/summary.json) |
| 3 | L0 第 1–4 题 | `request` | [原始输出](live/run-3/raw/01.txt) · [汇总](live/run-3/summary.json) |

前两轮 7 题复制了旧提示中的占位文字，第三轮 4 题的 `request` 与[借阅契约示例](../../../code/kernel/gen/library.json#L4)的来源编号相同。其余结构校验均符合要求。生成管线在答题前停止，故 `questions`（已接收的题数）为 0。

### 第一批用量

| 用量明细 | 产品调用 | 输入 token | 输出 token | 合计 token | 产品调用耗时 | 绑定调用 / token |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [第 1 轮](live/run-1/usage.jsonl) | 1 | 3,011 | 797 | 3,808 | 3.428 秒 | 0 / 0 |
| [第 2 轮](live/run-2/usage.jsonl) | 1 | 3,011 | 757 | 3,768 | 6.000 秒 | 0 / 0 |
| [第 3 轮](live/run-3/usage.jsonl) | 1 | 3,011 | 1,430 | 4,441 | 5.602 秒 | 0 / 0 |
| 合计 | 3 | 9,033 | 2,984 | 12,017 | 15.030 秒 | 0 / 0 |

每轮用量均在预算内。传输重试、生成修复、人工干预、归档重放均为 0。模型调用耗时按用量日志累加。

## 第一批与第二批之间的修复和回放

- 在 `kernel/K4` 先提交测试 `88b63d2`，再提交实现 `33207db`。新[问题卡处理](../../../code/kernel/gen/pipeline.mjs)由系统把本轮完整原话写入 `source`，只把有效片段另存为 `quote`。无效引用直接丢弃。结构错误才附上原输出、失败路径和原因修正一次，计入产品预算，不占契约修复次数。第二次仍失败就停止，不能绕过问题卡交契约。
- [提示](../../../code/kernel/gen/prompts.mjs)使用图书借阅的具体问题和契约。[通用守卫](../../../code/kernel/test/generation.test.mjs)从实际提示逐条取出示例，按对应示例原话走完整校验，不得修正后才通过。另有[阶梯用量测试](../../../code/kernel/test/ladder.test.mjs)区分问题卡与契约样本。
- **归档回放**仅用第一批三份 `raw/01.txt` 复核问题卡。修复前 3 份均复现 `QUESTION_INVALID`，修复后 3 份共 11 题均保存完整原话，无修复调用。回放未向模型发出请求，不计入任何一批实测成绩。

## 配置与历史证据

- [配置加载](../../../code/kernel/gen/usage.mjs)与 Studio 使用同一 `loadEnvFile` 和 `resolveModelConfig`，已有进程设置优先。模拟客户端跳过加载。每轮的 `raw/` 只保留回复正文，用量日志按 `output` 指向它。配置、请求头和传输异常正文不写入输出。[合成配置测试](../../../code/kernel/test/model-config.browser.mjs)先失败，改后通过，覆盖正常回复、传输异常与密钥回显。复核四批证据、归档回放、离线对照、回执及本次测试日志，未检出密钥。第一批 10 个文件与 `cc93bba` 逐字节一致。第二批 55 个文本文件保留原样。
- 上一版仅使用进程配置，旧[预检汇总](preflight/summary.json)与[停止记录](preflight/run-1/usage.jsonl)已移到 `preflight/`。当时在 L0 请求前因 `MODEL_NOT_CONFIGURED` 停止，调用和 token 均为 0。该次预检及下列模拟均不计入正式成绩。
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

均从 `code/` 运行，Windows、Node v24.15.0、Playwright 与 Chrome。非浏览器全量包含内核用例。串行浏览器回归使用既有用例与模拟生成数据，不能代替上述真实阶梯。

| 批次 | 命令 | 通过 | 失败 | 跳过 | 秒 |
| --- | --- | ---: | ---: | ---: | ---: |
| 第一批 | `npm run test:kernel` | 114 | 0 | 0 | 3.878 |
| 第一批 | `npm run test:browser` | 4 | 0 | 0 | 39.983 |
| 第一批 | `npm test` | 2,223 | 0 | 1 | 275.394 |
| 第二批 | `npm run test:kernel` | 123 | 0 | 0 | 3.623 |
| 第二批 | `npm run test:browser` | 4 | 0 | 0 | 39.937 |
| 第二批 | `npm test` | 2,232 | 0 | 1 | 263.530 |
| 第三批 | `npm run test:kernel` | 130 | 0 | 0 | 3.681 |
| 第三批 | `npm run test:browser` | 4 | 0 | 0 | 35.712 |
| 第三批 | `npm test` | 2,239 | 0 | 1 | 235.799 |
| 第四批 | `npm run test:kernel` | 126 | 0 | 0 | 4.391 |
| 第四批 | `npm run test:browser` 首次 | 9 | 1 | 0 | 74.763 |
| 第四批 | `npm run test:browser` 复跑 | 10 | 0 | 0 | 68.032 |
| 第四批 | `npm test` | 2,235 | 0 | 1 | 237.950 |

第四批先用旧实现跑定向测试，44 项有 6 项失败，归档用例另因回放模块尚未实现失败。首次实现时，Playwright 在沙箱页读取 `serviceWorker` 触发 `SecurityError`。去掉这项重复的浏览器设置后，保留 CSP 沙箱和网络拦截，两组定向测试分别通过 48/48 和 12/12。合成配置测试涉及 Chrome 初始化，随浏览器组串行执行。

第四批浏览器回归首次运行及随后单跑时，[手写页面用例](../../../code/kernel/test/http.browser.mjs#L35)在首次发布后等“周五班会”可见，均超过 8 秒。隔离诊断中发布与刷新均返回 HTTP 200，页面显示编号 1 的记录。未改代码、断言或超时，原用例随后连续 3 次单跑通过，整组复跑也通过。两次超时的根因尚未确定。

四批全量回归均仅跳过 `rejects symlink artifacts even when their bytes have the expected hash`。Windows 拒绝创建合成符号链接，未改系统权限。

第三批先对旧实现运行 64 项定向测试，46 项通过、18 项失败。改完计量、生成与提示后余 2 项静态校验失败。修正并补测带括号的判空后，64/64 通过。之后才执行上述三套回归与三轮真实阶梯。

第二批先用旧实现重现三次真实失败，新增及更新的测试中 14 项按预期失败。首次实现后，守卫将非 JSON 的补丁字段简写误判为示例，调整识别后，生成、绑定、预算、保密与字面量守卫共 49/49 通过。第一批配置、记账、阶梯和字面量守卫的定向测试 23/23 通过。

此前实现 K4 时，新测试最初因模块尚未实现失败。原静态检查放行缺少选择属性的页面，补测还暴露了动态引用、修正中断漏计失败样本、未知用量显示为零和总表丢失预算停止原因。修复后 45 项定向检查通过。另用[独立反例](../../../code/kernel/test/ladder.test.mjs)删除作者可见例外并缩减自带场景，自带回放仍过，独立检查在 L2 失败，连续成绩停在 L1。绑定缺失、歧义、二次无效输出、用量缺失和超预算均按预期停止。

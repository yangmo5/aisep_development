# Flash high 放宽输出长度后，AISEP 能用上结果吗

2026 年 12 月 15 日，上海时间。19 次新请求均由 DeepSeek 官方接口返回 `deepseek-flash`，实际请求均为 `reasoning_effort=high`。本次只在隔离实验省略参数。Studio 默认值、工作流、用户项目、审批和展示服务保持原样。

**最有用的变化出现在复杂生成。** 论坛全文在原有 32,000 输出额度下没有正文。省略上限的同消息复测写完了结构声明，现有校验通过。双录音时间轴两次以 12,000 截断，省略后都能播放，刻度却画错了。补充数据含义后有一份原始回答通过定位和播放。十次短需求试验均未接近 4,096，原上限与省略组各有 4/5 从第一份回答直接打开原型。

[论坛结构](#forum) · [两张实测画面](comparison.png) · [双录音](#timeline) · [Studio 新项目](#studio) · [限制分布与建议](#decision) · [复核](#verify)

## 计量与实验边界

| 范围 | 新请求 | 输入 | 其中命中缓存 | 输出 | 其中推理 | 输入加输出 | 请求耗时合计 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 论坛单步 | 1 | 30,579 | 30,336 | 41,055 | 30,126 | 71,634 | 137.247 秒 |
| 双录音时间轴 | 8 | 5,718 | 3,328 | 149,367 | 131,217 | 155,085 | 757.998 秒 |
| Studio 短需求 | 10 | 6,612 | 4,608 | 3,444 | 2,733 | 10,056 | 17.636 秒 |
| **合计** | **19** | **42,909** | **38,272** | **193,866** | **164,076** | **236,775** | **912.881 秒** |

用量直接取自每次响应的 `usage`，推理已含在输出内，缓存已含在输入内。实际账单金额未知。两个历史失败单列，不重复累计。并发请求时段有重叠，耗时相加不代表用户实际等待。新请求全部 HTTP 200，无自动重试。重复试验另计。没有保存推理正文或请求头。脱离模型调用的回放、操作、离线诊断均为零模型请求。所有数据均为公开试题、测试工作版或合成样本，无正式构建、真实批准、部署或用户验收。

[DeepSeek Chat Completions 参数说明](https://api-docs.deepseek.com/zh-cn/api/create-chat-completion/)列出 `high` 开启思考，未指定 `max_tokens` 的默认输出额度为 64K，仍受总上下文约束。[思考模式说明](https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/)指出该模式下温度参数不生效。保留相同请求参数有助控制条件，每次输出仍可能不同。实验比较的是实际向服务发送或省略参数，没有尝试跑满服务端极限。所有表中标成“省略”的请求在送出前都检查了最终 JSON。

<a id="forum"></a>

## 论坛全文复测的是哪一步

从[用户原始规格](../2026-12-15-forum-v01/full.md)对应的[旧实验](../2026-12-15-interaction/full-trace.json)取出第 28 次调用。其任务是规划后续业务与验证单元。按[旧用量日志](../2026-12-15-interaction/full-usage.jsonl)核对 `messagesHash`，再核对唯一原始来源与全文逐字相同。保留 133 个片段、107 条提取义务、参考实践、温度请求值 0.1、无工具、JSON 模式和 498,612 毫秒超时。单独使用原有路由请求一次，省略 `max_tokens`。[发起脚本](forum-live.mjs) · [新请求](forum/request.json) · [原样正文](forum/response.txt)

| 条件 | 输入 / 缓存 | 输出 / 其中推理 | 正文字符 | 耗时 | 结果 |
| --- | ---: | ---: | ---: | ---: | --- |
| [旧档 32,000](forum/baseline.json) | 30,579 / 8,320 | 32,000 / 32,000 | 0 | 109.744 秒 | `length`，流程记录 `WORKFLOW_RESPONSE_TRUNCATED` |
| [新请求省略](forum/generation.json) | 30,579 / 30,336 | 41,055 / 30,126 | 43,229 | 137.247 秒 | `stop`，剩余 10,929 个非推理输出 token，严格 JSON 和当前结构校验均通过 |

**完成度**　[离线复核](forum-check.mjs)使用当前 `validateV2SpecialistResult` 重验。正文 43,229 字符，推理计数 118,414 字符，均低于现有各 160,000 字符校验。[抽查结果](forum/review.json)列出 5 个业务单元、3 个验证单元，计划包含 11 个动作、7 个查询、8 条不变量和 5 个场景。声明中的四组实际实现仍为空，符合规划阶段的分工。本轮未再次执行上游分析、后续实现或应用验收。

**抽查发现**　按原文位置核对 12 个片段。每页 20 条、单层回复、仅改删本人内容、软删除和隐藏关联回复都出现在解释中。第 2 节把管理员删除日志标成可选，第 4 节又要求记录。模型看到了冲突，备注中自行选了强制记录，待决项为空。此前[专门核对冲突的结果](../2026-12-15-interaction/paired2-trace.json)已将此事交给用户，尚未回答。不能用本次结果替用户作决定，也不能用规划文字证明行为已经执行。

**比较限制**　前后各一份结果，两次缓存命中量和运行时段不同。耗时相差 27.503 秒，输出相差 9,055 token，不能据此预测稳定增幅。本次复用的是历史分支的单步输入，现有首轮可能先出澄清卡。[旧实验](../2026-12-15-interaction/full.json)上限 430,000 token，前 27 笔用了 362,470。假设仅把第 28 笔换成新结果，将累计 434,104，已超过旧实验上限 4,104。这个数是换算，不能算成实际新消耗或完整成功。阶段预算还需要在发请求前考虑长输出，避免仅按输入估算。

<a id="timeline"></a>

## 时间轴从截断到能否正确试听

> 把两段录音的标记放在同一时间轴，点某个标记从对应片段试听。

复用[此前请求](../2026-12-15-effects/fragments/flash-high/request.json)和[原宿主试验](../../../code/agent-v1/scripts/check-prototype-view-host.mjs)的接口、数据、两段 2 秒合成 WAV。旧实验 [12,000 截断](../2026-12-15-effects/fragments/flash-high/receipt.md)仅作背景。共两轮，每轮并发三次，第二轮倒序发起。额外两次补字段含义的请求在观察到同一错误后单独发起，属于跟进诊断。每次请求超时 270 秒，生成函数超时 300 秒，温度传值 0，JSON 模式，无工具。未改变受限宿主、授权和对实际产物的校验。

| 条件及回执 | 输入 / 命中 | 输出 / 其中推理 | 正文字符 | 秒 | 原宿主的实测结果 |
| --- | ---: | ---: | ---: | ---: | --- |
| [A1 原 12,000](r1/control/generation.json) | 713 / 512 | 12,000 / 12,000 | 0 | 50.335 | [截断，原生表单可用](desktop/r1-control.json) |
| [A2 原 12,000](r2/control/generation.json) | 713 / 512 | 12,000 / 12,000 | 0 | 90.032 | [截断，原生表单可用](desktop/r2-control.json) |
| [B1 只省略上限](r1/default/generation.json) | 713 / 512 | 16,980 / 13,769 | 9,008 | 59.406 | [两段可播，时间轴画长](desktop/r1-default.json) |
| [B2 只省略上限](r2/default/generation.json) | 713 / 512 | 20,333 / 17,411 | 7,737 | 146.018 | [两段可播，时间轴画长](desktop/r2-default.json) |
| [C1 另删提示中的字符额度](r1/relaxed/generation.json) | 696 / 0 | 21,672 / 18,931 | 7,610 | 72.517 | [可播，标记在 15.38% 和 38.46%](desktop/r1-relaxed.json) |
| [C2 另删提示中的字符额度](r2/relaxed/generation.json) | 696 / 512 | 27,169 / 23,603 | 9,973 | 193.346 | [局部变量 top 被校验拒绝](desktop/r2-relaxed.json) |
| [D1 基于 C 补字段含义](semantics/s1/generation.json) | 737 / 384 | 21,539 / 18,340 | 9,211 | 80.745 | [原回答通过位置、试听和移位](desktop/semantics-s1.json) |
| [D2 基于 C 补字段含义](semantics/s2/generation.json) | 737 / 384 | 17,674 / 15,163 | 7,404 | 65.599 | [静态通过，原宿主加载失败](desktop/semantics-s2.json) |

[第一轮和第二轮脚本](timeline-live.mjs) · [补充含义脚本](semantics-live.mjs) · [原请求 A](r1/control/request.json) · [省略 B](r1/default/request.json) · [删字数 C](r1/relaxed/request.json) · [补含义 D](semantics/s1/request.json)

**哪项真的受限**　A 和 B 仅差 `max_tokens`。B 两次平均输出 18,656.5，平均花费 102.712 秒，A 平均 70.184 秒。B 两次单是推理就超过原上限。C 只移除 HTML、CSS、JS 的字符上限提示，仍保留组件授权与输出格式。6 份完整回答中 HTML 最长 961、CSS 最长 3,959、JS 最长 5,475 字符，均远低于实际校验的 12,288、12,288、32,768。此次没有证据支持删掉宿主的大小校验。若沿用生成函数独立默认的 75 秒，6 份完整回答中有 3 份耗时超过它。这个判断按已测时长推算，实验中未触发超时。

**可操作与正确分开判**　[原样浏览器回放](desktop.mjs)通过[原测试材料](fixture.mjs)装配 Chrome 159，分别使用 1440×900 和 1280×800 桌面。每个候选只计一次。6 份完整回答有 5 份通过静态校验，4 份能挂载并从正确音频与时间点起播，1 份还通过位置核对。未通过的保留原生草稿。测试核对了音源字节摘要、时间推进和第二段结束，未作人耳听感评价。用户没有要求固定标记，因此未把 `pin` 当作必要动作。

B 和 C1 用 `at + duration` 计算终点，把 2 秒音轨延长到 3.25 秒，刻度显示 3.3 秒。B 画区间，起点也偏了。D 在提示里多说明 `track` 代表录音，`at` 是相对开头的秒数，`duration` 是整段时长，标记是时间点。没有传入期望的数值或示例答案。D1 的鼠标与键盘分别从 0.50 和 1.25 秒起播，标记中心在两条等长轨道的 25% 和 62.5%。改动测试数据至 0.875 秒后定位为 43.75%，空数据无标记，刷新重载和释放音频均正常。仍有细节问题，300 像素视窗的内容高 316 像素，播放结束后状态仍写着正在试听，附加时间只显示到十分之一秒。

![原样回答在两个不同提示下的实测画面](comparison.png)

**独立诊断**　D2 使用了提示允许的 `backgroundColor`。[原宿主](../../../code/agent-v1/ui/studio/prototype-view-host.js)把同样的写法交给 `CSS.supports`，Chrome 返回 false。[去掉一行的副本](diagnostic/s2.json)可挂载。再保留模型原文，只在[内存里的宿主副本](host-copy.mjs)把校验参数改成 `background-color`，[D1](host-copy/semantics-s1.json)和 [D2](host-copy/semantics-s2.json)均能正确定位、起播和移动标记。D2 [状态栏](host-copy/semantics-s2-1280-play.png)把对象显示为 `[object Object]`，需要按接口读取 `label`。诊断结果不计入原始成功数，产品宿主未修改。

<a id="studio"></a>

## 普通 Studio 输入有没有变好

从电脑浏览器的 Studio 首页提交原话。[第一轮六个空白项目](studio-live.mjs)和[交替顺序复测的四个空白项目](price-live.mjs)分别独立保存。模型、原话、系统提示、知识、返回格式和 75 秒超时在每对内相同。请求由 Studio 实际分流得到，在模型路由前仅对实验组移除 `maxTokens`。每条只允许一次真实提取，后续完整分析被本次实验主动拦下，保留 `blocked`。该限制只用于比较首份回答，不表示正常工作流最终无法恢复。

| 原话或批次 | 4,096 上限的输出 / 推理 | 省略的输出 / 推理 | 4,096 上限的实测 | 省略的实测 |
| --- | ---: | ---: | --- | --- |
| 我想每天记录鱼缸水温，看看最近七天的变化。 | [498 / 404](studio/control-D.json) | [436 / 334](studio/default-D.json) | [今日保留 20 和 22](check-control/check-D.json) | [同样通过](check-default/check-D.json) |
| 做个小班报名管理，满了就排候补，有人退出自动补上。 | [595 / 573](studio/control-M.json) | [428 / 405](studio/default-M.json) | [退出后乙递补，刷新保留](check-control/check-M.json) | [同样通过](check-default/check-M.json) |
| 给陶艺工作室做个价目表，登记作品名和价格，能导出 CSV。 | [184 / 104](studio/control-Q.json) | [253 / 173](studio/default-Q.json) | [下载成功，固定表头断言失败](check-control/check-Q.json) | [多加最低价，转完整分析](q-diagnosis.json) |
| 价目表第二对 | [280 / 206](q2/control-Q.json) | [307 / 233](q2/default-Q.json) | [原验收通过](q2/check-control/check-Q.json) | [原验收通过](q2/check-default/check-Q.json) |
| 价目表第三对 | [272 / 186](q3/control-Q.json) | [191 / 115](q3/default-Q.json) | [多加最低价，转完整分析](q3/q-diagnosis.json) | [原验收通过](q3/check-default/check-Q.json) |

- **首轮可试**　两组各 4/5，均无长度截断。五次合计输入各 3,306，缓存命中各 2,304。上限组输出 1,829，合计 5,135 token，模型请求耗时合计 9.774 秒。省略组输出 1,615，合计 4,921 token，合计 7.862 秒。样本只含三种公开业务，价目表占六次，不能从微小差异推断降本或稳定提速。此前 A–R 中的 14 份新工作版最终成功提取的单次输出为 151–458 token，存在成功样本选择偏差。
- **操作计分**　保留[此前的操作检查](../../../code/agent-v1/scripts/check-prototype-effects.mjs)，严格通过数分别 3/5 和 4/5。第一对的原上限组把“价格”写成“价格（元）”。旧脚本对文件字节作完全相等断言，首次未过。按原需求另外核对[全量](diagnostic/all.csv)、[筛选](diagnostic/filtered.csv)、逗号引号转义、两位小数与刷新，实际下载内容正确。[补测回执](diagnostic/q.json)单列，不改写旧失败。按此功能口径各有 4/5 成功。
- **为什么转完整分析**　两个条件各有一次模型凭空补上 `min:0.01`，分别见[省略上限的回答](studio/default-Q-response.txt)和[保留上限的回答](q3/control-Q-response.txt)。[离线复核](q-diagnosis.mjs)重放原文，均转入完整分析。只在副本删去模型自造的最低额，或只在另一份输入里明确“价格最低 0.01 元”，均可通过单表分流。没有理由把两次分流归因于输出上限。原项目未被修补。

<a id="decision"></a>

## 哪些限制值得调整

| 生效位置 | 观察 | 建议与适用范围 |
| --- | --- | --- |
| [模型适配器](../../../code/agent-v1/server/model.mjs) | 正整数 `maxTokens` 才发送 `max_tokens`。模型没有一个全局 12,000 上限 | 实测最终请求体即可识别调用方是否重新填值。保留 Flash `high` |
| [首轮分流](../../../code/agent-v1/server/index.mjs)与[共用提取](../../../code/agent-v1/server/core/collection-intake.mjs) | 单表、活动和流程提取共用 4,096 和 75 秒。短输入和字段数量也影响适用范围 | 简单提取先维持现状。优先处理没有原话依据的附加限制，不能把明确金额规则省掉 |
| [完整工作流](../../../code/agent-v1/server/requirements/space/agents/workflow/v2/specialists.mjs) | 结构规划及业务单元 32,000，语义审查首次 `high` 25,000，通用上限 65,536。角色分配和传输层可能再次填值，截断还可能触发降档重试 | 优先让已复现截断的结构规划沿用提供方默认。业务单元与审查另取真实样本验证。未实测各角色均受同一问题影响 |
| [工作流默认值](../../../code/agent-v1/server/requirements/space/agents/workflow/workers.mjs)和[协调器](../../../code/agent-v1/server/requirements/space/agents/workflow/v2/coordinator-v2.mjs) | 完整请求 240,000 字符，正文和推理计数各 160,000 字符。v3 默认共享期限 900 秒。结构上下文可选步骤另限 4,096 和 30 秒 | 请求、返回、超时、调用次数、实验总额分别记账。本轮没有碰到这些字符门槛，未取消任何运行时限制 |
| [局部视图函数](../../../code/agent-v1/server/requirements/space/agents/workflow/view-fragment.mjs)与[上次真实试验脚本](../../../code/agent-v1/scripts/generate-prototype-view-once.mjs) | 12,000 来自一次性实验。函数默认等待 75 秒，原试验与本次实际传入 300 秒，HTTP 超时 270 秒 | 后续复杂视图沿用提供方默认，允许取消和较长等待，提供字段含义、单位和返回值示例。继续使用受限宿主，先独立通过再考虑接入 Studio |

**下一步的判断标准**　先修正宿主接口与字段含义，再用相同原话、同一阶段总预算、同一重试机会比较两组。记录能否直接试、第一项操作何时正确、实际总量和新引入的业务假设。超过 4,096 仍需检查任务是否该进入完整分析。避免按字段长度、回答字数或单纯 JSON 成功率优化。涉及业务冲突的答案依然等用户作决定。本轮没有重新跑完整工作流或与直接 Harness 对赛。

<a id="verify"></a>

## 复核

从仓库根目录运行以下命令。第一项校验[文件摘要](artifacts.json)、请求参数、19 个不同请求编号、回答、字节、用量、两种尺寸的浏览器回执及诊断结果。后两项用当前业务代码重验论坛结构和两次价目表分流。三项均不发模型请求，不写项目，不执行模型生成的代码。账目使用原始试验记录，文件摘要只用于发现变动。

```powershell
node proposal/evidence/2026-12-15-model-length/verify.mjs --details
node proposal/evidence/2026-12-15-model-length/forum-check.mjs
node proposal/evidence/2026-12-15-model-length/q-diagnosis.mjs
```

[实测截图对照图程序](compare.py)裁取两份原始截图并排显示。浏览器复测请在配置了 Playwright、Chrome、Node.js 24 的环境中把 `desktop.mjs`、`host-copy.mjs`、[独立诊断脚本](diagnose-browser.mjs)分别指向不同的新输出目录，目录路径作为第一个参数。前两项只使用公开回答与本机合成音频，第三项还需要原价目表试验目录。首批项目副本的浏览器回放在 `code/` 下用 `node agent-v1/scripts/check-prototype-effects.mjs --cases DMQ --batch ../2026-12-15-model-length/studio/control`，第一对价目表会保留上面描述的严格失败。原始模型请求脚本为一次性入口，归档目录已占用，复核时不用再调用模型。

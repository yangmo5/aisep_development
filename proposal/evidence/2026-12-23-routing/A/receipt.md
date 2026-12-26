# A 组第二轮回执

2026 年 12 月 23 日。共享副本可重启复测。产品改动均写入 `tmp/swarm-work/code/` 的 A 组文件。根 `code/`、4388 和短需求归档数据按只读处理。

## 样式首稿

| 输入 | 隔离回放结果 |
| --- | --- |
| 4388 状态标签真实首答 | 加粗和改色直接通过 Chrome。页面补发 0 次。 |
| 用户补充的双声明锚点 | 未带末尾分号的原文锚点直接通过，页面补发 0 次。 |
| 短需求真实首答 `raw/04.txt` | 在 `raw/03.txt` 和已采用页面上分别通过 Chrome。连续声明、边框颜色、悬停与忙碌状态均生效，页面补发 0 次。隔离内核回放时，两位同角色用户各自只读回自己的记录。 |

修改范围由原选择器和连续声明定位。边框缩写只允许替换颜色。比较 HTML 精确字节、契约摘要与实际查询，确认其他 CSS、标记、脚本和业务条件保留。三个变体均无外部调用。 [4388 变体](4388-style-variants.json) · [短需求回放](short-mixed-style-replay.json)

## 首轮协调

4388 的整份重写来自首次 `contract` 请求。传输在 system 消息放入协调、保留与完整起草约定，在 user 消息序列化原话、工作版和样式。真实首答只有 `contract`、`labels`、`design`，所以后续使用内核默认图。该轮 3 次调用共 55,817 token，首调用 22,953 token。 [原计量](../../../../tmp/swarm-work/runs/run-BS81Za/studio/projects/p_20261223_b010f7/kernel/a73cb9cd-fdb2-48ce-9a01-5f26b284c637/usage.jsonl)

新版先给可定位的已采用规则、原话与实答证据、适用历史范围、可用能力和局部 CSS。模型可同一份回复交付答案、局部规则及样式修改，并明确哪些检查可以独立开始。需展开结构、外部函数或测试起始行时才提供完整旧稿和格式。展开后仍可提出影响业务结果的必要澄清。采用的作者调用通过落盘契约节点连接实际核验和制页，发布仍走现有验证及采用门槛。

| 合成拼贴项目的真实首调用 | 输入 token | 输出 token | 总 token | 耗时 |
| --- | ---: | ---: | ---: | ---: |
| 旧提示，完整契约 | 7,703 | 12,967 | 20,670 | 84.434 秒 |
| 新提示，规则补丁与计划 | 1,708 | 6,714 | 8,422 | 50.541 秒 |

同一个明确标注的合成基版、改口、原生客户端和 DeepSeek Flash high 档，各发一次。输入 token 减少 77.8%，总 token 减少 59.3%，首调用耗时减少 40.1%。新版真实回应包含三处规则修改、一处 CSS 修改、关于 7 片会被拒绝的答复和三个任务的计划。用真实回复做隔离回放，配以人工独立期望、真实旧行为回放及 Chrome 检查，确认 6 片通过、7 片拒绝、旧记录仍可更名且其他身份不可读。页面检查并行开始，旧行为核对等待独立验证。页面新增模型调用为零。这一组对照度量首调用，业务真实链路完整耗时由环境组复核。 [旧版计量](synthetic-baseline.json) · [新版计量](synthetic-compact.json) · [计划执行回放](synthetic-route-replay.json)

## 验证与改动

`pipeline.mjs` 的临时变量 `repairPatch` 因 `repair` 命中领域词守卫。此次修正仅将变量声明和三处引用统一改为 `revisePatch`。

冻结前在同一共享副本合跑 132 项，全部通过，退出码为 0。其中 `domain-guard` 5 项，原定向 127 项，覆盖 `route-turn`、`studio-turn-note`、`kernel-orchestration`、`generation`、`understanding-first`、`product-review-pipeline`。定向验证包括局部改口、混合意图、历史依赖、澄清、核验后的重画与中断。C 的共同前置节点和原先的规则指向、安装与预览前序断言同时通过。

- [pipeline.mjs](../../../../tmp/swarm-work/code/kernel/gen/pipeline.mjs)
- [route-turn.mjs](../../../../tmp/swarm-work/code/kernel/gen/route-turn.mjs)
- [route-view.mjs](../../../../tmp/swarm-work/code/kernel/gen/route-view.mjs)
- [route-turn.test.mjs](../../../../tmp/swarm-work/code/kernel/test/route-turn.test.mjs)

## 首笔写入后的页面操作

C 的首版从空库点击 `startLeft` 成功，页面实际调用 `boardView` 读回 `_id=1` 和 `1:0`。`addRight` 的实时能力为 `ids:[1]`、`availability:"select-record"`，没有 `target`。完整首稿 `raw/04.txt` 的 `can()` 用不存在的 `c.target` 分流，导致后续按钮全部禁用。原自动检查记录两个空库入口绑定有歧义。它另查父项切换，本例无该结构。C 后续通过一条明确指出接口差异的人工改口恢复操作。 [真实首败](../chain/scoreboard-first-exercise.json) · [读回与能力](../chain/scoreboard-first-blocker.json) · [人工改口](../chain/repair-result.json)

用冻结代码的制页入口和当前入口经原生计量回放，核对实际组装的 system 和 user 消息。两边传入同一份契约。旧说明列出 `target.by` 却未明确区分契约和实时能力形状。新版明确 `target.by` 只来自契约，已读行须用原类型 `_id` 与 `ids` 匹配，写入后重新获取能力和读回并同步入口。 [制页提示](../../../../tmp/swarm-work/code/kernel/gen/route-view.mjs)

补充检查限定在首装中可由现有场景证明的简单连续操作。沙箱中的隔离内核只接受一次真实点击产生的空入参首笔写入。页面随后用同一身份取得真实查询和能力响应。只有查询返回编号、能力允许该编号，页面也显示该记录，且已绑定后续按钮持续禁用并无其他可见入口时，才向现有 `checked` 纠正提交 `UI_FOLLOW_UP_DISABLED`。其他路径沿用原检查。业务引擎和共同协议保持原样。 [制页入口](../../../../tmp/swarm-work/code/kernel/gen/pipeline.mjs) · [回放检查](../../../../tmp/swarm-work/code/kernel/gen/route-follow-up.mjs)

离线对照将首份完整 HTML 作为候选，旧检查放行，新检查指出 `startLeft` 后的 `addRight`。以 C 的原始改稿作为纠正回复，Chrome 从左或右均可开始、接着给另一侧加分、减分和清零，零分时对应减分禁用。拒绝能力及另有可见入口的对照均未触发诊断。真实服务曾先收到一次长度截断，回放保留现有一次纠正配额，专门核验从完整失败稿进入纠正的路径。本轮外部模型调用 0 次，新提示的实发首稿通过率和耗时待核实。 [离线脚本](replay-ui-follow-up.mjs) · [对照结果](ui-follow-up-replay.json)

同一副本定向复验包含领域词守卫、原定向以及 UI 指导，141 项通过。额外 Chrome 定向 2 项通过，覆盖诊断进入纠正、能力拒绝和另有入口的对照。两组均退出 0。 [Chrome 定向](../../../../tmp/swarm-work/code/kernel/test/route-follow-up.browser.mjs)

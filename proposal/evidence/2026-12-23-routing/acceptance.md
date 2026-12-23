# 智能路由首轮验收表

2026 年 12 月 23 日，在新版联调前确定。每行独立判定，记录真实调用、脚本驱动的浏览器、合成回复、归档回放和未测。出现首败时留存错误及复验，只有运行证据才能把目标记成结果。 [设计](../../plans/2026-12-23-adaptive-routing.md) · [旧版同项目实发](../2026-12-23-workspace/product/actor-repair-01/README.md)

## 模型承担哪些决定

把第一笔自然语言请求当成一次可直接交付的机会。结合原话、可见的当前版本、实答、选择对象、旧承诺与可用能力，决定这次需要满足哪些结果、什么不能变、需要交给谁、哪些工作互相依赖。能当场完成就提交结果。未决定的选择会产生不同业务结果时才请用户裁决。必要时安排独立验证或并行任务。有新证据时修订仍受影响的部分。交给用户的是所见变化、保留项和未解决事项。

执行器负责实际权限、能力和依赖校验，持有写入权与版本，记录启动、失败、产物、失效和交付。独立作者只接触公开接口和需求依据。没有实际响应的节点不计用量，没有调用的程序不计作独立模型。确认与试用、打包与正式发布各自记录。

## 同一项目的可重复比较

从独立归档的合成报销项目 V1 开始。使用相同的新单改口和外观原话，顺序与旧版一致。若测试顺序、历史或版本不同，单列为现场案例。

| 操作 | 从应用外部核对 | 从开发者版核对 |
| --- | --- | --- |
| 现在的金额门槛是什么？ | 读到当前规则，没有多一份预览，不写业务记录 | 只读回答可定位到本次请求，核实实际调用数 |
| 从现在起500元以内提交就过，只改新单 | 旧 300 仍可审批，新 300、500 通过，501 待批。换同事仅见本人，切回、刷新后仍符合同一工作版 | 新旧条件、独立判断、实际前后依赖和耗时。区分同时启动与顺序执行 |
| 让已通过的状态更醒目一点，其他都别动 | 已通过的样式变化，待批、脚本、规则、试填记录无关部分不变 | 对比工作版与页面摘要、实际调用次数及用量，无业务重生成才算走了短路径 |
| 开发者版查看、换轮、回放、切换用户版、刷新 | 同一工作版、试用身份和数据。浏览不发模型请求，旧记录信息不足时如实展示 | 时间轴只显示所选时点已发生的工作，真实运行与归档分开。节点、成员、前后关系与事件能对账 |
| 仅在独立测试项目中按现有确认动作采用与导出 | 生成可运行的独立包，启动后首次没有试用记录。核对新数据写入和重读 | 区分已打包、已验证、已启动和用户授权。脚本确认不计真人操作 |

## 反例和其他领域

- 将外观和读取限制放进同一句请求。只改色就停止属于遗漏，能明确指出权限仍未完成比误称全部通过更有用。
- 输入不含行业、业务表或框架暗示的短需求，至少从一次真实新建走到可操作原型。记录问题卡与实答，截取过程、拒绝或出错的现场。
- 让独立核验否定计算规则，检查旧页面失效、下游受阻及修正后重跑。并行时只阻止真正依赖失败产物的部分。没有触发时用可复现的合成回放补测并分开写。
- 用依赖环、缺产物、两次写入同一目标、过时代码或用户中途改口挑战执行器。旧结果晚到不得覆盖当前稿。保留尚不支持的操作。
- 工程首装、已有数据、归属不清三种情况分别检查选择依据、可用能力和停止位置。不能从空试用库推断正式库为空。

同一版本、同一输入和预算的重复实验才用于下稳定性结论。一次现场的时间只能说明那次在做什么。既有 G3 批次使用旧代码，单独结算。

## D 组 · React Studio 浏览器验收

实测源码来自 [共享隔离副本](../../../tmp/swarm-work/code/studio-prototype/)。Chrome 159.0.8154.113 连接真实 Studio HTTP 路由和 Kernel，使用随机本机端口及临时项目副本。报销与记事项目的实模产物来自归档回放。进行中的请求和导出在隔离项目中执行，模型回复由测试注入，导出确认来自脚本。本次验收新增外部模型调用为零。 [GET 契约](C/interface.md)

| 操作 | 读回与判定 | 证据 |
| --- | --- | --- |
| 开发者打开协作、查看在跑节点、切看板和成员 | 首屏为依赖图。实线取前置，虚线取子调用，实际时间重叠才显示「同时执行」。节点可查执行者、触发、前置、用量和产物。运行中按开始时间显示已用时，预期产物标「生成中」，程序没有 token 一栏。 | [正在执行的图](D/screens/01-live-graph-1440.png) · [单模型任务](D/screens/06-actual-turn-running-1440.png) · [Chrome 复验](D/chrome-collaboration-handoff.log) |
| 复看修订与本轮理由 | 原任务完成时点仍显示完成。时轴越过替代事件后才显示已替代，后到节点此前不可见。模型建议、默认安排和理由跟随相应时点的决定。真实本地导出有独立运行及包校验节点。 | [替代前回放](D/screens/03-replay-before-supersession-1280.png) · [本地导出图](D/screens/07-actual-delivery-graph-1440.png) |
| 复制协作链接并直达报销历史运行 | 首次打开 `?project=…&view=collaboration&run=…` 选中同项目真实运行。无匹配时沿用默认。目标 `094518b8-e6d6-4790-af6d-2889cb9f80f4` 为已完成的实际报销运行，含 8 个任务节点与 4 条记录连线。两次进入各使用一次协作 GET，浏览器写请求和模型调用均为零。1280 × 800 的右栏压到 480 CSS px 后仍可逐个用键盘选节点，最小卡片 184 × 52 CSS px，连线逐条对账且无穿卡。 | [1440 直达首屏](D/screens/12-run-link-first-view-1440.png) · [1280 窄栏](D/screens/08-archived-live-graph-1280.png) · [展开工作区](D/screens/09-archived-live-graph-expanded-1280.png) · [4408 读回](D/run-link-4408.json) |
| 4387 旧项目、常规入口、切项目及语言 | 4387 归档显示原有 6 个历史阶段，明确说明并行和依赖无从判定。旧归档对话文件逐字节一致。七个开发者视图保留同一试用身份、需求定位和草稿，用户观察到原有三栏。 | [4387 历史阶段](D/screens/05-archive-1280.png) · [Chrome 全量](D/chrome-final.log) |
| 记事项目原话、外观预览及普通对话 | 预览轮 `51ddc5b6-bd75-4385-8e6e-eab096ea3bd8` 显示「保存按钮改为绿色；查看范围仍只显示自己写的内容。」。按钮计算颜色为 `rgb(47, 125, 79)`。切到英文保留中文业务句，只替换操作提示，刷新保留该轮。隔离副本里放弃后提示未采用，V1 工作版摘要一致。独立测试同时覆盖旧轮兜底、澄清、采用、失败和草稿恢复。 | [原始 API 回执](first/r-ZDDGTV/1798021246480-observe-native.json) · [修复后截图](D/screens/11-chat-business-reply-1440.png) · [浏览器读回](D/chrome-note.log) · [定向单测](D/reply-run-unit.log) |

**首败与复验。** Chrome 读到真实 `result.message`，旧 React 回复仍只显示「右侧可以试用新界面，业务规则保持不变」。服务将生成的 `note` 写入 `result.message`，React 的状态文案优先返回，覆盖了业务句。修复后显示原句，只有一条基于当前工作版的预览提示。旧深链在指定 `run` 时仍停在「跟随当前」，修复后直接选中指定历史运行。 [聊天首败](D/chrome-note-first-failure.log) · [深链首败](D/chrome-run-link-first-failure.log)

**演示地址。** [4408 报销并行图](http://127.0.0.1:4408/?project=p_20261223_b010f7&view=collaboration&run=094518b8-e6d6-4790-af6d-2889cb9f80f4)。隔离副本已用同一运行编号通过 Chrome。4408 的 GET 返回目标运行，当前前端仍是合入前的构建，部署本次副本后即可按该地址定位。 [4408 静态资源与 GET 读回](D/run-link-4408.json)

**复跑。** 在 `E:/AISEP_New/tmp/swarm-work/code/studio-prototype` 执行。归档变量指向只读来源，测试会复制到临时目录；截图变量可按需设置。

```powershell
$env:AISEP_COLLAB_ARCHIVE = 'E:/AISEP_New/tmp/workspace-final/studio/projects/p_20261223_0dab3f/kernel'
$env:AISEP_COLLAB_LIVE_ARCHIVE = 'E:/AISEP_New/tmp/swarm-work/runs/run-8wtUEP/studio/projects/p_20261223_b010f7/kernel'
$env:AISEP_CONVERSATION_ARCHIVE = 'E:/AISEP_New/tmp/route-first/r-ZDDGTV/l/projects/p_20261223_c3e95a/kernel'
$env:AISEP_COLLAB_SCREENSHOTS = 'E:/AISEP_New/proposal/evidence/2026-12-23-routing/D/screens'
$env:AISEP_NAVIGATION_EVIDENCE = $env:AISEP_COLLAB_SCREENSHOTS
node --test --test-concurrency=1 --test-reporter=spec tests/*.browser.mjs
```

Chrome 30/30，Studio 单测 121/121，Kernel 回复契约 6/6，Sites 4/4。生产构建通过，有 Vite 大包体积提示。 [浏览器全量](D/chrome-final.log) · [Studio 单测](D/studio-unit-handoff.log) · [Kernel 契约](D/kernel-note-contract.log) · [Sites](D/studio-sites-handoff.log) · [生产构建](D/studio-build-handoff.log)

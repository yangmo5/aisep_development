# AISEP 重构与工作区管理方案

2026 年 12 月 30 日 · 五批重构的原始任务与验收依据

> **后续执行入口**　这五批已有[实施回执](../evidence/2026-12-30-refactor/README.md)和[独立审阅](../evidence/2026-12-30-refactor/astra-review.md)。当前开发从 [05 真实项目任务书](05-live-studio-delivery.md) 开始。下方第 0 节为重构前记录，勿重复清理、切回旧基线或照抄旧推送目标。第 6 至 9 节仍作为验收与收尾依据。

**负责人先看这里。** 本轮要交付一段能亲手验证的体验。只说「我想做一个轻量的留言板软件」，AISEP 就能判断要补什么、要问什么。用户能边看理解边试用，拒绝 AI 多做的功能，连续几次改规则，最后拿到一份保持已选设计和业务规则的正式应用。开发过程也应当能随时停下、找到上次提交、从干净工作区继续。

**执行顺序**　先完成下方第 0 节，确认 GitHub 上有可恢复的起点。开发时以第 1 至 4 节为产品和架构约束，第 5 节为分批任务，第 6、7 节为验收标准。每批都执行第 8 节，最终按第 9 节交回评审。第 0 节完成前不启动重构。若负责人仅委托整理仓库，完成第 0 节后就交回结果。

**分工**　项目负责人亲自把方案交给 Antigravity，指定实际执行范围。Antigravity 在该范围内操作仓库、开发和验证，提交可回看的结果。Astra 负责方案、独立复核和后续细节讨论。此处的开发分工不更改 Studio 使用的模型，也不授予替最终用户确认、批准或发布软件的权限。

**技术路线**　沿用 React Studio、Node.js 服务、`rdl-k/1`、Kernel、SQLite 试用库及现有交付编排。围绕同一轮请求、同一条业务决定和同一份工作版连接现有模块。保持电脑浏览器三栏和现有模型配置。避免增加常驻服务、第二套 DSL、通用工作流框架或每轮必跑的模型角色。

**阅读入口**　从 `E:\AISEP_New` 阅读 [AGENTS](../../AGENTS.md)、[内核约定](../../code/kernel/AGENTS.md)、[目前的主提案 v06](../2026-12-30-aisep-proposal-v06.md) 与[论文](../../paper/AISEP.pdf)。[产品](01-product-ux.md)、[架构](02-architecture-and-routing.md)、[验收](03-cases-and-acceptance.md) 分别补充细节。本文记录已确认的产品方向，后续各文件、批次、数据结构和数值目标是工程建议。未通过实测的要求均不得写成已经完成。

**视觉基准**　在负责人电脑上打开[上一轮确认的交互示意](../../tmp/aisep-composer-preview/identity-desk.html)。原始内容也在本机 `C:\Users\MoreYoung\.codex\visualizations\2026\12\13\01a26fbd-05ef-74a1-a456-a2c1f2e40754\aisep-identity-desk.html`。看三栏比例、正文层级、轻边框、中栏最近对话、头像与资料编辑。示意只有样例状态，未连接 Kernel。它目前是本机材料，换机器不会从 GitHub 自动恢复。执行时只将确有复用价值、已核对来源和授权的设计材料归入专题资料，保留署名。不能直接把示意接入 Studio 充当完成，也不要让所有项目套用留言板的绿色主题。

## 0. Antigravity 开发前的第一项工作

### 0.1 先复核现场，已做过的不要重做

以下是 2026 年 12 月 30 日 14:01（本机 UTC+8）写入本方案前的只读核对。后面如有新提交，以执行当时实查为准。**本地已有基线提交，远端尚未核实为该提交。**

| 位置 | 已知状态 |
| --- | --- |
| 仓库、工作树 | `E:\AISEP_New`，当前 `main`。另有独立工作树，保持原状 |
| GitHub | `origin` 指向 `https://github.com/yangmo5/aisep_development.git`。当时远端 `refs/heads/main` 为 `2882f7cc512123fbaabd18636f26fdce13645d0d` |
| 本地基线 | `156f7cc24a8554fce1396698fac24a73d5c1f665`，父提交 `50e1bd26`。此前 Gemini 已把既有 1,778 项变动提交到本地。包含源码、测试、规范、现行主提案和实验记录，以及四份被引用的留言板快照清单 |
| 同步情况 | 当时本地领先 146 个提交，跟踪文件没有待提交改动。此前已尝试推送，复核时 GitHub 仍在旧提交，未取得足以判断原因的报错。基线保存不代表测试通过或可以发布 |
| 未跟踪内容 | 写入本方案前共 1,147 项，均在 `proposal/evidence/2026-12-30-goal/`。本方案另算。未执行删除或应用忽略规则。若实际数目、路径或内容变化，逐项解释差异 |

### 0.2 有推送授权时，先把当前基线安全保存到 GitHub

- [ ] 在项目根执行下方只读核查。记录本地 HEAD、远端分支实际值、未跟踪项和其它工作树。确认工作目录、远端归属和目标分支。不要读出或记录凭据、`.env` 和正式项目数据。

```powershell
Set-Location -LiteralPath 'E:\AISEP_New'
git status --short --branch --untracked-files=normal
git worktree list
git rev-parse HEAD
git show --no-patch --oneline 156f7cc2
git ls-remote --heads origin refs/heads/main
git ls-files --others --exclude-standard | Measure-Object
```

- [ ] 复核待推历史的范围，显式检查不含真实项目库、私密配置、密钥和明显误入的大文件。已有提交无需再次打包提交。禁止直接把未跟踪内容全部加进去。已入库的原始回执保留原样，避免为消除旧日志中的空白告警而改写证据。
- [ ] 若远端已经等于基线，或可证明其后续历史包含基线，跳过重复推送。若本地仍是上表基线、远端未变化且是其祖先，在负责人授权后按下面步骤只推这个提交到 `origin/main`。如本地另有后续工作，先厘清哪些已获授权。远端分叉、保护策略或认证受阻时保留现场，记录具体原因，禁止强推或重写历史。

```powershell
$baseline = '156f7cc24a8554fce1396698fac24a73d5c1f665'
$previous = '2882f7cc512123fbaabd18636f26fdce13645d0d'
if ((git branch --show-current) -ne 'main' -or (git rev-parse HEAD) -ne $baseline) { throw '本地基线已有变化，请先核对' }
$remoteMain = (git ls-remote --heads origin refs/heads/main) -split '\s+' | Select-Object -First 1
if ($remoteMain -eq $previous) {
    git merge-base --is-ancestor $previous $baseline
    if ($LASTEXITCODE -ne 0) { throw '远端无法快进到基线' }
    git push origin "${baseline}:refs/heads/main"
} elseif ($remoteMain -ne $baseline) {
    throw '远端已变化，请先核对是否已包含基线'
}
$verified = (git ls-remote --heads origin refs/heads/main) -split '\s+' | Select-Object -First 1
if ($verified -ne $baseline) { throw '尚未核实远端基线，请保留现场' }
```

- [ ] 推送输出异常也要重新读取 GitHub 的实际分支。只有远端等于或可证明包含该基线时才写「已备份」。以完整提交号作为恢复点。仓库之外的数据、忽略项、历史截图和本机配置没有随之备份。

### 0.3 然后整理工作区，另作一次小提交

以下表格只描述本次现场，不能当成今后全仓库的排除模板。路径相对于 `proposal/evidence/2026-12-30-goal/`。

| 当时数量 | 路径与用途 | 建议处理 |
| ---: | --- | --- |
| 622 | `free-ui-final/` 内的 3 份 Studio 构建和各次 `delivery-copy-*`、`first-click-copy`、`delayed-studio-*` 的隔离项目副本 | 只选已经复核的产物子路径，保留同级回执、验证脚本与失败数据 |
| 491 | `free-ui/` 内的 `synthetic-studio`、`synthetic-releases`、`live-before`、`live-after`、`delayed-command-gap` 生成内容 | 核实是否有唯一原始证据，必要时留最小可重现输入。其余副本保留本机 |
| 31 | `routing-effort/isolated-data/studio/` 下 30 个运行文件和 `routing-effort/studio/first-submitted` 临时标志 | 保留隔离现场，检查回执已包含必要结果 |
| 3 | `browser-integration/snapshot-01-dependencies.json`、`snapshot-02-dependencies.json` 与 `accounting/r8-0759/discovery.json` | 检查引用关系，依赖和临时目录扫描清单留本机。不要排除四份已经入库的留言板清单 |

- [ ] 重新清点，确认没有混入新的源码、业务数据、回执或独有证据。可参考本机 `tmp/handoff-20261230-v05/` 中的 `local-list.txt` 和 `evidence-ignore.txt` 两份**未应用的规划草稿**。这些文件不是自动执行脚本，缺失时直接重新列清单。仅针对已核实的生成副本，在该次实验目录内拟定窄范围 `.gitignore`，验证新规则匹配的集合和排除前人工核实的集合一致，且不影响已跟踪路径。不得忽略整个证据目录、全部日志或所有 JSON。
- [ ] 需要回收磁盘空间时，再区分可重建的临时物与必须保留的本机原始证据。未独立备份的内容禁止以「GitHub 有历史」为由删除。当前任务无须对现有副本做批量删除或移动。
- [ ] 将本方案、经核对的工作区约定和所需入口更新作为单独一笔文档与管理提交。把第 8 节的日常规则精简写入根 `AGENTS.md`。按主提案约定将四项方向更新到一份完整的新主提案，使用执行当日本机日期及可用版号。更新本页、`code/README.md`、`AGENTS.md` 及三份专题规范的当前入口，验证链接和证据，再仅移除被替代的一份主提案。保留历史回执和论文。
- [ ] 确认 `git status --porcelain=v1 --untracked-files=all` 的结果。无额外并发修改时应为空。按授权核实文档提交是否也同步到远端，写明最初基线和文档提交两个不同恢复点。建议在此处分出开发分支，避免把未验证的重构直接堆到 `main`。

## 1. 四项产品决定

| 已确定的取舍 | 必须能观察到的行为 | 什么情况算跑偏 |
| --- | --- | --- |
| 主动构思，复杂度听用户的 | 先理解目的，再主动补齐与第一笔业务紧密相关的体验。用户说极简，界面和范围随之收敛 | 把短需求当作字段清单，或把所有可能功能都做成导航 |
| 基础体验直接保留，新增业务集中确认，重大分歧先问 | 用户可以先试可撤销的建议。生成时一键保留或单项调整，原有生成确认仍有效 | 沉默、点击、试填、样式修改或脚本回放被算成同意 |
| 模型自主设计，知识、模板和组件各司其职 | 可以取用、组合、改造、放弃已有参考，也能自己写交互。业务经 RDL 和 Kernel 执行 | 角色数决定页面，或页面用私有数组模拟真实写入 |
| 首版质量优先，修改速度优先，全程渐进反馈 | 有依据的理解先出现，用户能插话。局部改动保护无关成果。只开放已能实际操作的路径 | 定时播放假进度，或为赶时间拿掉权限、拒绝和旧数据检查 |

首个里程碑是上述体验在**同一个真实项目**上连起来。先做一条纵向流程。接着用结构相似、业务不同的项目推翻不可靠的假设，再扩充资源。禁止为行业名、案例文本、角色名称、验收夹具或目标秒数写分支。

## 2. 先看清楚旧系统丢失了什么

下表是开发前静态审阅的入口。它说明代码路径和风险，能否导致某次失败须由同输入对照确定。

| 环节 | 目前的限制 | 第一个可证伪的实验 |
| --- | --- | --- |
| 理解 | [宿主约束](../../code/kernel/gen/platform-invariants.mjs)把认证交给宿主。[暂定项归一化](../../code/kernel/gen/product-review.mjs)有默认数量和字段约束 | 用相同的多人需求分别指定昵称自管、组织只读、匿名。对照原话、提示、模型输出、解析后和页面，看资料能力在哪里丢失。不要直接删掉认证约束 |
| 推荐与布局 | [模式选择](../../code/server/knowledge/ui-pattern-library.mjs)中没有明确风格会设置 `lockShell`。[指导包](../../code/server/knowledge/guidance-pack.mjs)、[提示](../../code/kernel/gen/guidance-prompt.mjs)、[原生渲染生成](../../code/kernel/gen/presentation-gen.mjs)继续传递或应用它 | 让同样两类人、同样数量的记录分别完成读内容和集中审批。对照候选构想、返回布局与最终页面，定位强制覆盖点 |
| 页面形式 | [页面管线](../../code/kernel/gen/ui-pipeline.mjs)的 `useNativePage` 会沿用既有 presentation 或 HTML | 从普通列表增加一块需要自由交互的区域，核对未涉及的页面、外观和引用是否保留。另测纯外观修改 |
| 项目理解 | [对话](../../code/studio-prototype/src/KernelConversation.jsx)末尾按活动规格补入口，[样式](../../code/studio-prototype/src/project-understanding.css)让 `.ku-layer` 横跨第 2 栏至结尾 | 同一 V2 先提审核、再改成只审学生、再咨询。需能分别回看三轮。展开时量右栏位置，直接在那里发一条留言 |
| 建议与交付 | [项目建议投影](../../code/server/core/kernel-defaults.mjs)已追溯来源，[生成审阅](../../code/shared/studio/kernel-export.js)已有确认，[服务端](../../code/server/core/kernel-trial.mjs)会复核版本 | 先允许改头像和昵称，再只保留改头像。核对生成前清单、实际命令和旧记录署名。只把建议卡隐藏掉也会被此例发现 |
| 复杂改口 | [留言板第三轮](../evidence/2026-12-30-goal/board-round3/receipt.md)教师审核仍失败，[采购记录](../evidence/2026-12-30-goal/qa/receipt.md)提示旧单与新操作须分开 | 分别拿一条旧记录和新操作核对作者、另一成员、老师和无权人读写。先查预期和映射，再决定修哪一层 |

## 3. 从用户角度验收

### 3.1 一轮对话实际长什么样

1. 用户输入「我想做一个轻量的留言板软件」。立即留下原话、真实处理状态和计时。中栏已有有效结论时显示「项目理解 · 讨论中 · 轻量留言板」。先有用处和第一笔动作，未知人员保持未知。标题来自业务概括，用户自己命名后保持原样。
2. 只在对结果有影响的地方提问。例如开放给谁会改变读写权限。推荐项说清适用范围和影响，有依据才标推荐。每轮零至四题，逐题可回改、可自由填、一次提交。插话后复用仍有效的回答。大问题超过四个时先处理当前路径依赖，其他问题保留待定。
3. 用户说「只给班里用，大家只能删自己的」。中栏直接说明班外无法阅读、只能删自己的。右栏保留能用的版本，候选能试后再切。先让用户发布一条内容、切换同学看同一条、试删除。正文围绕发言和阅读，避免技术说明、示例教程、无用数字和重复标题。
4. 用户在已授权范围内能认出作者。昵称和预设头像可按上下文作为建议试用。用户说「头像可以换，昵称学校定，不要点赞」。保留改头像，去掉本人改名能力并记下拒绝。学校怎样维护姓名没有说明，不能自动给老师新增改名权。
5. 用户说「加个老师审核」，接着改口「只审学生，旧留言照旧」。理解先标出讨论和影响。问清仍有分歧的读者、审核人员或历史角色映射。能唯一推知的结果直接落实。用同一条待审留言试审核前后，保留一条一直可见的对照。采用后新规则与旧数据同时成立。
6. 进入现有「生成应用」审阅。展示仍影响正式范围的建议，已明确回答的不重复询问。返回继续试用没有任何构建。确认后才进入计划、任务、产物和验证。正式应用的首屏和操作延续原型，试用记录留在原处。

这里的用户话术用于验收。产品不得主动诱导用户给出全部示例答案。另跑冻结的[原始留言板阶梯](../../code/kernel/ladder/board/)并保留原步骤，不能把上面的补充输入记成原始用例成功。

### 3.2 用户版只留下足够的信息

| 地方 | 设计与动作 | 状态保护 |
| --- | --- | --- |
| 左栏 | 新建、最近项目、归档操作。底部一行切换用户版和开发者版及设置。归档列表、语言和维护入口收进现有设置 | 换项目再回来，草稿按项目恢复。原话、业务值和已命名标题不翻译 |
| 对话末尾 | 每轮一行「项目理解 V2 · 讨论中 · 只审学生留言」。最初没有版本时省略版号。新结论原位更新，不重复刷进度 | 同一轮只有一个入口。历史按轮次只读，旧档缺依据就标缺失。问答不创造新业务版 |
| 中栏消息区 | 打开后按业务分组，先看谁做什么、产生什么结果。改动与疑问贴在相应步骤，选中再看条件、例外和引用。单人小工具直接呈现输入和结果 | 只替换消息区。顶栏可返回，底部沿用原输入框。阅读时不抢焦点、不跳回顶部。按角色看分工不切身份 |
| 最近对话 | 在输入框上方轻点、向上拉或用键盘展开，覆盖中栏下部。能调高度、独立滚动、继续答题和发送。收起显示有新回复 | 发送后保留理解视图。初次 Esc 收最近对话，再次返回聊天。保留阅读位置、原问题、引用和未提交文本 |
| 右栏 | 当前身份、选择元素、独立窗口、候选影响、采用和放弃仍在原型旁。生成入口随阶段变化 | 理解打开时原型原宽、原位置、可继续交互。切身份分隔业务草稿和引用，已获授权的共享业务仍可见。点选只引用 |

**外观验收。** 以参考稿的排版密度和层次为准。用易辨认的线性图标、克制的自然主题预设头像、稳定的文字与间距层级。资料弹层支持取消、保存、键盘焦点返回和失败保留。常用动作一眼能找，卡片只用于真正需要聚合的内容。字体、边框、圆角、悬停、焦点、等待、禁用、空态和错误按同一项目设计。对照 1440×900、1280×800 的真实右栏与独立窗口，不单看全屏稿。记录变化前后截图、焦点顺序和一次完整办理过程。

## 4. 工程边界与决策记录

### 4.1 同一份业务，三类记忆

A 编译需求，B 规划工程过程，C 编排任务，Harness 执行。论文式（3）保持 `M = ⟨R, S, C, Q, I, K, A, P⟩`。角色归 R，类型化实体与关系归 S，写入归 C，读取归 Q，不变量归 I，质量契约归 K，验收规格归 A，界面绑定归 P。下面是工程建议，字段优先复用既有标识和存储。保持旧项目可打开和回放。

| 记忆 | 保存在哪里 | 何时更新 |
| --- | --- | --- |
| 业务 | 现有工作版、预览链、稳定对象 ID 和 RDL | 讨论先挂在对应轮次。采用业务差异时升业务版。试填、语言、阅读和外观不升版 |
| 设计 | 已采用页面和组件旁的设计记录。保存页面职责、主操作、布局、主题、已选组件、用户显式偏好及局部覆盖 | 预览保存候选副本，放弃恢复。采用时记录设计修订。明确要求换风格时才放开对应保护 |
| 决策 | 现有轮次、用户原话、实答、建议及其来源旁。保存作用对象、人员、生效范围、旧数据约定、否决和替代关系 | 有新依据才更新。按范围分拆，不全局覆盖。不让旧建议随新一轮检索复活 |

**建议记录要分开三件事。** 用户是否接受、行为是否已经做出、是否真正验证各自有独立证据。「已试用」是观察。「暂定、接受、拒绝、被替代」说明决定。「讨论、预览、采用」说明正在看的工作版。不要试图用一个状态值表示这三件事。

下面的结构示例描述内部投影，供接口对齐。字段和示例 ID 由程序从已有事实组装。模型只需给出业务主张和有依据的关联，缺失项留空。不要把整段 JSON 强加给模型。

```json
{
  "requestId": "r18",
  "baseVersion": 2,
  "phase": "discussion",
  "decisions": [
    {"id":"d7a","subject":"profile.avatar","origin":"user","status":"accepted","sourceRef":"r18/message","scope":{"actor":"owner"},"ruleRefs":["C.changeAvatar"]},
    {"id":"d7b","subject":"profile.selfRename","origin":"user","status":"rejected","sourceRef":"r18/message","replaces":"d4b","scope":{"actor":"owner"}},
    {"id":"d8","subject":"profile.nameAdministration","origin":"user","status":"unresolved","sourceRef":"r18/message","ruleRefs":[]}
  ],
  "observations": [{"subject":"profile.avatar","kind":"trial","ref":"trial-12"}]
}
```

- 例中的命令引用只有在对应版本中存在才可返回。把昵称由学校管理和具体谁能改分开。讨论中不可执行的部分只标拟议。旧档缺来源不得逆推出用户说过什么。
- 对话投影以项目、请求、工作版、预览链和观察身份定位。一个业务版可以对应很多不同的轮次。新消息写入前检查基版和请求是否仍有效。旧结果可存回原轮，不能改变当前生效版本。切身份清空未经授权的观察缓存，历史也不得泄露不可读字段。
- 暂定建议分小项，标明用途与影响。例如更换头像和本人改名要能分别保留。体验性补全只作用于已有权限下的显示。新增数据采集、扩大搜索范围、不可逆写入、资金、实名、公开身份和审批政策不能伪装成界面优化。
- 保持原有审阅入口。对仍有效的暂定业务展示「全部保留」和逐项调整，初始没有代选。未决与明确排除是两种状态。若排除会改动可执行业务，走现有变更预览、影响检查和采用，再从新工作版审阅。禁止生成一个看似已排除但后台仍可调用的版本。确认绑定当前版本、内容和建议摘要，变更后旧确认失效。已表达的决定不再反复问。

### 4.2 知识、模板和组件如何协作

先理解用户要完成的行为，再按该行为和项目限制检索。以用户原话、有效实答和明确纠正为准。先检查否定、适用条件、例外和生效时间，再考虑相似度。要能区分资料曾经被检索、进入提示、被模型适配、真的进入了规格或页面、已有行为证据。模型不使用某条参考也完全合理。

| 资源 | 第一次交付的最低内容 | 维护规则 |
| --- | --- | --- |
| 通用软件知识 | 身份与资料、作者展示、检索筛选、录入反馈、历史状态、导入预览。分别写出适用条件、可直接做的体验、需要用户决定的政策和反例 | 英文正文与中文显示共用稳定 ID。保留来源、版本、适用边界和核对日期。团队审核后发布新版本，旧项目保留引用 |
| 领域知识 | 先用已有计分、金额、库存和时间间隔实践检验适用性。记录哪些只提醒核查，哪些能为推荐背书 | 证据不足标 AI 建议。没有用户授权时，一条行业惯例不能决定项目的权限、财务或历史政策 |
| 交互与视觉知识 | 高频操作、首屏主次、空态和冲突反馈。区分内容阅读、密集办理、预约、计分、空间操作 | 只给适用片段和理由，允许不命中。按任务提供参考，避免向所有请求注入全部清单 |
| 模板 | 首批用信息流、密集表格、时间或空间交互三类对照。每份保留可运行片段、视觉对照、适用情形、替代选项和设计理由 | 按页面或局部取用。结构指标只建议。明确保留的布局、用户指定风格和已采用设计仍要兑现 |
| 组件 | 基础资源含图标、字体、头像、色彩和控件状态。交互层先做资料选择、列表操作和一种非表单操作。模板展示这些资源怎样组合 | 明确输入、事件、键盘行为、可访问名称、加载与失败状态、绑定和授权来源。找不到就自建，优秀项目组件经人工审阅再入库 |

**资料能力示例。** 触发条件是用户持续用身份协作且需要辨认内容作者，不要求出现“账号管理”四个字。宿主继续提供认证和当前主体，资料按稳定主体键关联，署名按授权查询。默认头像仅是显示。可修改预设头像属于暂定能力。企业统一名录只读指定字段，匿名场景不返回可反查真实身份的公开资料。组织要求保存发布时署名时保留快照，不能默认为任何场景都回写历史。对同名、改名、切换用户、失效用户和旧内容分别验收。

### 4.3 给模型的方向与提示词改法

以下是待合并到现有提示的语义片段。先用原始请求和现有路由复现限制，再替换冲突指令，避免叠加一份更长的总提示。保留现有传输和运行格式，在实际发送、解析后和渲染后三处看同一决定。

> **产品理解**　理解用户想办成的第一件事、谁参与、对哪个对象行动、别人随后看到什么。主动构思一个完整但符合用户规模的产品。结合日常使用补足容易遗漏的体验，尊重极简、排除项和已确认的选择。分清原话、可以唯一推知的事实、可试用的建议和会改变权益的分歧。只问用户必须决定的事，用业务后果解释建议。不要要求用户替系统做实现选择。

> **设计**　先决定打开这个页面最应该看见什么、最常用的操作放在哪里、做完怎样知道结果。选择或改造有帮助的参考，也可从头设计。让不同角色看起来在用同一款产品，各自只看有权查看的内容。提交、计算、拒绝与读取通过提供的真实绑定完成。说明只在用户需要时出现。不要用样例成功消息替代结果。

> **修改**　读清这句话改变了哪些人、动作、条件与起始时间。保留未涉及的业务、历史数据、已采用设计、明确拒绝和其他人的草稿。尽可能沿用已有实现，只修正受影响部分。若现有形式无法满足目标，指出需要扩大的区域和原因，设计可核对的候选。把用户可看到的变化说清楚。

> **复核**　先从用户原话与实际回答确定预期，区分旧记录、新操作与不同身份。再看候选和真实读回。说明哪些已经验证、哪些仍未知、哪个结果不一致。共享了生成端指导时记录影响，不凭借模型自述判定通过。

### 4.4 路由、渐进反馈和开发者版

| 用户动作 | 优先工作 | 必须保护的内容 |
| --- | --- | --- |
| 浏览、换身份、打开理解、历史或审阅 | 现有项目和授权数据，本地处理 | 0 次模型调用，0 次构建。主动补译另计 |
| 问「目前谁能删」 | 从当前规格与已确认决定取证，语义不清时才请模型解释 | 仅回答，保留当前草稿和预览 |
| 让一个按钮变大、改色 | 已选目标和已有样式路径 | 定位有效性、其他页面和业务版本，必要时只重建对应视图 |
| 加入一项可撤销能力 | 检索适用片段，修改关联的 S/C/Q/I/A/P 等实际涉及成员，复验读写 | 不扩大权限、不重新生成无关页面，遵守过去拒绝 |
| 新增审批、分批入库 | 先核对角色、时间、旧数据及例外，必要时澄清。对照允许修改、实际差异、必须复验三张清单 | 未定部分不执行，未受影响的原版可继续试用。旧单和新单分开验证 |
| 整体换风格 | 重做授权范围内的视觉构想，复用业务绑定和数据 | 明确重设计不等于允许修改业务 |
| 生成正式应用 | 已采用版和有效的审阅 → B 选择方法并绑定实践 → C 编排任务与检查 → Harness 返回产物与证据 | 生成、计划批准、正式交付分别沿用已有授权。试用数据不迁入 |

协调者按复杂度、风险、证据缺口和历史失败动态选择现有能力与推理等级。`grill-me`、`plan`、`boost` 保持内部策略。区分建议路线、实际派发、实际请求档位、重试和完成。只有独立工作且写入不冲突时才并行。复用已有任务产物时记录版本和有效范围。先做本地检查，出现实质缺口再增加模型调用。视觉模型要先证明可用、可按需调用且数据获准外发。未配置时保留浏览器证据和人工评审项。

沿用现有请求事件。每个可见进展都要有可回查的请求、顺序和来源。允许先展示有依据的理解，再展示已核实的可操作主流程，最后补齐相关区域。主流程要有真实 P 绑定、Kernel 读写、拒绝和回读，不能仅凭 HTML 已下载就标记可用。后续补齐若会改变已试操作的含义，另出候选。版本失效或用户中断后，已落库操作先查回，未落库的旧候选不覆盖新工作版。明确拒绝保留输入，已写入但读回失败只重读，结果未知先核实。

开发者版左下切换，保留四个顶层入口。选一条「只允许改头像」决定，**规格**能看到原话、问题去向、实答、知识取舍、适用范围、RDL 版本差异和待证项。**原型**能定位控件、主体、命令与查询，以及拒绝后的原值。**执行**按真实事件展示路由、依赖、等待、重试和计量，计划与执行分层。**交付**能对照已确认范围、工程方法、包、独立验收和安装结果。切页保留同一项目、轮次和业务对象。没有依据的关联留空，不虚构智能体协作或内部思维过程。保留现有知识与策略维护入口。

## 5. 可分批提交的开发顺序

下面路径均相对仓库根目录，测试命令在 `code/` 执行。新增的测试文件名是建议，优先把反例放进对应的已有套件。每批先在开发基线保留可复现的失败或缺口，再实现、复跑、查看实际界面并单独提交。已有行为满足条件时直接保留通过证据。每批结束重排优先级，先处理妨碍用户继续的失败，记录理由和仍未解决的项。不要同时重写整个工作台、需求引擎和交付链。

### 准备　固定开工点和可比较的输入

- [ ] 从第 0 节核实的 GitHub 基线和本任务书开始，记录本地提交、工作区状态、测试命令和现有失败。常规整批重构用一个短期开发分支。已进行的其他工作保持原状。工作区规范见第 8 节。
- [ ] 把「我想做一个轻量的留言板软件」作为唯一初始消息。保持原始用例不动，把新增交互脚本放到 `code/studio-prototype/tests/`。试用库、浏览器资料、构建、用量与诊断都用本批独立路径。提前写下预期，区分用户原话、模拟答复和 AI 建议。
- [ ] 在 [R10](../evidence/2026-12-30-goal/final-regression/receipt-r10.md) 与[上次浏览器日志](../evidence/2026-12-30-goal/browser-integration/full-browser-01.log)中找到受本批影响的用例。在当前提交复现并建立对照，保留退出码与未运行原因。禁止用旧通过率作为本轮实测。

### 1　用户能在聊天里看懂每次改口，同时继续操作原型

- [ ] 先扩 `code/studio-prototype/tests/project-understanding-u5.test.mjs`、`project-understanding-u5.browser.mjs` 和 `conversation-interrupt.browser.mjs`。覆盖无规格时的首次澄清、相同 V2 三条不同回复、打开中途收到新结论、插话、最近对话、回到历史、刷新和换项目。
- [ ] 在 `code/server/core/kernel-trial.mjs` 和 `kernel-requests.mjs` 复用 `requestId`、当轮来源、有效业务结论与预览归属。保存可供当时回看的轻量快照或可重放引用。对话不必每次复制完整项目。已完成的旧轮不指向可变的最新对象。
- [ ] 在 `code/studio-prototype/src/project-understanding-model.mjs` 扩展 `buildProjectUnderstanding` 的输入适配。缺规格时用已记录的事实和疑问，已有规格时把拟议与生效分开。`KernelConversation.jsx`、`KernelUnderstandingPill.jsx` 在各自轮次渲染一行，移除会产生第二个入口的末尾补位。
- [ ] 在 `KernelWorkspace.jsx`、`KernelProjectUnderstanding.jsx`、`project-understanding.css`、`conversation.css` 使阅读层只占中栏消息区。统一保留原编辑器、问题卡和原型实例。最近对话沿用同一份消息和事件处理，避免两个编辑器重复提交。焦点与滚动按消息 ID 恢复。
- [ ] 运行以下命令。两种桌面尺寸用鼠标和键盘实测。打开期间对右栏量取前后位置与宽度，允许 1 CSS 像素舍入。核对同一试用会话、草稿、业务版与请求数，普通查看不产生新模型请求。

```powershell
node --test studio-prototype/tests/project-understanding-model.test.mjs studio-prototype/tests/project-understanding-u5.test.mjs
node --test --test-concurrency=1 studio-prototype/tests/project-understanding-u5.browser.mjs studio-prototype/tests/conversation-interrupt.browser.mjs
```

提交建议为 `feat(studio): keep turn-specific understanding inside the conversation`。

### 2　同一条建议贯通需求、试用、纠正与交付

- [ ] 在 `code/kernel/test/default-projection-u4.test.mjs` 与 `code/studio-prototype/tests/confirmation-u3-h3-boundary.test.mjs` 先加接受一半、旧确认过期、拒绝后再次检索、纯样式改动和失去来源的反例。用原型行为和可调用命令验证，避免只改标签。
- [ ] 依次检查 `code/kernel/gen/platform-invariants.mjs`、`prompts.mjs`、`product-review.mjs`、`contract-helpers.mjs`、`pipeline.mjs`。区分宿主认证和业务资料。让模型按相关性构思，用 `normalizeAiDefaults` 核对作用和来源，避免固定展示上限静默截掉已进入原型的业务决定。问题数约束只用于用户需要回答的选择。
- [ ] 扩 `code/server/core/kernel-defaults.mjs` 的 `projectAiDefaults` 与 `kernel-trial.mjs` 的预览合并。把分项决定绑定有效原话和适用范围。拒绝后重新检查行为是否已撤销，未撤销时向用户说明，不伪报完成。旧建议没有来源时保留不确定状态。
- [ ] 用 `code/shared/studio/kernel-export.js` 现有审阅和 `code/server/core/kernel-delivery-evidence.mjs` 的 `defaultsReviewAccepted` 核对正式范围。试用成功不升级为同意。改动范围以后重新核对版本和建议摘要。在问题卡、试用和生成审阅之间不得增加一轮重复批准。
- [ ] 在隔离项目用两名同学设成同名，甲改头像、乙有未发草稿。甲的旧留言按已选署名策略显示，乙的草稿、删除权和原头像不变。拒绝改名后本人修改命令不可用，已确认头像仍可用。重新加载后再验一次。

```powershell
node --test kernel/test/default-projection-u4.test.mjs kernel/test/g5-platform-guidance.test.mjs studio-prototype/tests/confirmation-u3-h3-boundary.test.mjs
node --test --test-concurrency=1 studio-prototype/tests/defaults-u4.browser.mjs studio-prototype/tests/confirmation-u3.browser.mjs
```

提交建议为 `feat(kernel): track scoped product decisions through delivery review`。此时先把真实 Studio 的留言板从首句走到审阅返回。若建议仍只有文案，优先修正断点。

### 3　解除错误的布局限制，建立可复用的设计资源

- [ ] 在 `code/kernel/test/ui-guidance.test.mjs` 与 `native-presentation-pipeline.test.mjs` 做三个对照。同结构不同任务要能选不同布局，同一任务增加角色不能无故改变风格，已明确的布局不得被模型覆盖。保留原测试想保护的语义，记录哪些旧断言专门检查了已废弃的锁定行为。
- [ ] `code/server/knowledge/product-review-retrieval.mjs`、`decision-guidance.mjs`、`template-index.mjs`、`ui-pattern-library.mjs` 按动作、读写范围、频度与约束排序。以 `code/software_engineering_templates/practices/manifest.json` 指向的当前版为起点，创建新版本英文条目、中文展示和对应校验值。保留历史版本。核对维护入口、项目局部适配和旧版读取，修正实践说明里已移除的 `agent-v1` 路径。
- [ ] 逐处消除无明确风格时的强制 `lockShell` 和缺值默认锁定，包括 `guidance-pack.mjs`、`code/kernel/gen/guidance-prompt.mjs`、`presentation-gen.mjs`、开发者展示。把「建议布局」和「用户要求保留」拆开。保留权限、绑定和适用的页面约束。
- [ ] 在 `code/kernel/gen/ui-pipeline.mjs`、`visual-foundation.mjs`、`code/kernel/dsl/presentation.mjs`、`code/kernel/render/` 与 `code/kernel/client/aisep-client.js` 复用现有原生与自由页面能力。先让现有路径选对，再按实际差距允许局部组合。自由交互仍通过同一组 P 绑定与 Kernel 读写。缺少组件先在项目内解决，不给每个需求扩一个公共控件类型。
- [ ] 用资料、预约、计分和货架位置各做一次真实操作。对照生成前构想、实际设计资源、页面最终呈现和行为读回。检查空数据、错误、拒绝、换身份、独立窗口、选择引用、返回和键盘。存一组同尺寸截图并说明还需要人工判断的美学问题。

```powershell
node --test kernel/test/ui-guidance.test.mjs kernel/test/native-presentation-pipeline.test.mjs kernel/test/guidance-pack.test.mjs studio-prototype/tests/guidance-library-ui.test.mjs
node --test --test-concurrency=1 kernel/test/p3-free-ui.browser.mjs kernel/test/g9-readback.browser.mjs studio-prototype/tests/frame-readiness-p4.browser.mjs
```

提交建议为 `feat(design): offer task-based references and preserve adopted design`。资源版次和页面改动可分开提交，保证每个提交都能重现。

### 4　让连续修改足够小，复杂修改有独立证据

- [ ] 在 `code/kernel/test/evolution-scope.test.mjs`、`p2-change-scope.test.mjs` 和 `conversation-reference.test.mjs` 增加先加能力、再部分拒绝、再改外观、再改审批的连续脚本。冻结不应改动的字段、页面、显式偏好、草稿和旧数据对照。
- [ ] 查看 `code/kernel/gen/route-turn.mjs`、`route-triage.mjs`、`route-coordinated.mjs`、`route-context.mjs` 与 `scope-evidence.mjs`。让同一请求的目标、引用、权限、实际变更和需复验对象能对照。已知越界不发布，模糊引用让用户重新选择。不要看见元素引用就把业务要求压成样式修改。
- [ ] 复用 `native-patch.mjs`、`free-ui-guard.mjs` 和 `code/kernel/dsl/stability-guard.mjs` 做局部修改与保护。修复连带损坏时先缩小到被授权区域。旧版已知失败与新损坏分别记录。明确要求整页重设风格时允许重排，其余页面和业务不变。
- [ ] 用 `code/server/core/kernel-preservation.mjs` 和 `code/kernel/gen/expectation*.mjs` 保留未变的身份、动作、初态和拒绝路径。在变更生效范围内按原话、实答重新求预期。旧角色到新角色不一定一一对应。分开检验真实存量、今后新建和另一身份实际读回。不得通过放宽所有保护让旧脚本通过。
- [ ] 在现有请求通道报告真实进展。处理插话、取消、续答、刷新、乱序、迟到和已经提交但读回失败。验证旧轮不能覆盖新轮、只重试必要步骤、一次点击最多提交一次。模型费用按实际发送和重试计量。

```powershell
node --test kernel/test/evolution-scope.test.mjs kernel/test/p2-change-scope.test.mjs kernel/test/conversation-reference.test.mjs kernel/test/routing-effort.test.mjs kernel/test/conversation-interrupt.test.mjs
node --test --test-concurrency=1 kernel/test/p2-change-scope.browser.mjs studio-prototype/tests/conversation-reference.browser.mjs studio-prototype/tests/selection-final.browser.mjs
```

提交建议为 `feat(evolution): preserve unaffected behavior and handle later instructions`。在历史留言板失败和采购改口两例都给出新的前后对照后再宣称跨版本问题解决。

### 5　把同一条决定追到正式产物

- [ ] `code/studio-prototype/src/KernelTuple8View.jsx`、`KernelSwarmCanvas.jsx`、`KernelLibrary.jsx`、`kernel-developer-evidence.mjs`、`KernelDeliveryEvidence.jsx` 沿用现有四视图。选择具体决定，以业务动作串起实际引用和结果。缺失执行或依赖就显示缺口，避免静态图造成已运行的错觉。
- [ ] 在 `code/kernel/orchestration/process-planner.mjs`、`task-decomposer.mjs`、`capability-router.mjs`、`workflow-compiler.mjs`、`execution-boundary.mjs` 与 `code/server/core/kernel-delivery-evidence.mjs` 查已有证据。方法选择要实际改变阶段、前置材料或检查。任务显示依赖和执行者，失败时未满足前置的后继不能进入完成态。
- [ ] 在 `code/kernel/export/`、`code/kernel/adapters/native-acceptance.mjs` 和原有审阅中核对正式应用的规格、设计修订、确认范围和包标识。独立启动空库，建正式测试账号，重放核心业务和拒绝，重启再读。区分本机独立运行、外部 Harness、真实部署和真人签收。不要在开发任务中代替用户正式发布。
- [ ] 反向验证一次。刻意保留一条无法追到来源的旧档，再用缺产物的执行回执，界面分别要显示未知和未完成。换项目后没有残留，切回用户版仍在原位置。

```powershell
node --test kernel/test/studio-delivery-evidence.test.mjs kernel/test/coord-delivery-native-acceptance.test.mjs kernel/test/delivery-method-evidence.test.mjs studio-prototype/tests/developer-evidence-d2.test.mjs
node --test --test-concurrency=1 studio-prototype/tests/developer-evidence-d2.browser.mjs studio-prototype/tests/developer-workspace.browser.mjs
npm run test:kernel
npm test
npm run test:browser
```

提交建议为 `feat(delivery): trace reviewed decisions to verified application behavior`。浏览器和非浏览器全量分别保留退出码、失败名、跳过原因和受影响范围。对照基线逐条判断，不能把中途停止的套件记为通过。

## 6. 跨项目验收和证据

**先固定预期，再看生成结果。** 下表的第一句单独输入。补充信息只在后续对话出现，按实际问题记录回答。若系统早已得到明确答案，不能为了完成脚本继续追问。没有被问到且无法推出的假设要保留为未知。正例、拒绝、无关对照和刷新后结果分别记载。

| 首句 | 后续用户操作或补充 | 验收观察 |
| --- | --- | --- |
| 我想做一个轻量的留言板软件 | 依次设班内可读、本人删除、只改头像、不要点赞、只审学生、旧留言保持可见。待审只有作者和审核老师能看 | 学生甲发 A，乙审核前看不见 A，能看对照 B。教师审核后乙能看同一 A，不能删 A。学生不能审核。教师直接发布。已拒能力不复活。旧留言与已用设计保留 |
| 我们内部想要个匿名意见箱 | 强调浏览时不能看到提交者的身份。后续只改配色 | 不因资料知识引入公开昵称、头像或可反查关联。允许的视图拿不到真实身份。颜色变化不改匿名约束 |
| 做个公司内部通讯录 | 姓名取自组织名录，头像允许个人调整 | 本人无姓名写入能力，改头像不更换账户。两个同名员工归属独立。组织维护权不自动发给普通成员 |
| 做个乒乓球计分器 | 按常规单局试用，然后改为自定 7 分、领先 2 分 | 首版能发现 11 分及净胜两分的依据。10 平到 11 比 10 不结束，12 比 10 结束。自定义规则优先，验证 6 平、7 比 6、8 比 6。计分和撤回优先，避免后台表格 |
| 帮我做设备预约 | 明确每次 30 分钟，间隔 10 分钟。下一轮只改新预约的间隔 | 已有 09:00 至 09:30，09:39 拒绝无写入，09:40 可约，其他设备不受影响。旧记录处置按用户说明。布局能看清冲突 |
| 想管一下采购和库存 | 先明确按审批量入账，再改为新单分批实收，已记账旧单不重复入账 | 旧库存 20，新单 10 审批不增加，收 6 到 26，超收 5 被拒仍 26，再收 4 到 30。旧单登记不再增加，另一物料不变，重开保持。不能只验新建订单 |
| 想把货架在仓库平面图上拖一拖 | 要求不能重叠，接着只改货架颜色 | 允许新建交互。移动一件，刷新位置保持。重叠时拒绝且原位恢复。颜色变更不改坐标。点选引用不能触发移动 |

再由不接触实现提示的出题者保留一个陌生领域，在最后一批才交给生成端。若为了修复而把样本加入开发集，替换新的留出题并披露。论文二手手机质检与正式交付继续沿用[既有验收规范](03-cases-and-acceptance.md)，不要用留言板一例替代研究结论。

建议第一轮每题从空项目跑一次并把每次失败留下。核心留言板、采购和留出题再各独立跑两次，形成 8 题、14 条独立起始会话的初查。对短需求做稳定性结论时另行按相同题集与次数重复，不能用一次最好结果。开发中优先离线回放和局部浏览器验证。真实模型窗口按已授权成本运行，不足时如实写已测分母。未经另行授权不发送真实项目资料给外部服务。

### 可直接采用的验收断言

下面是测试设计，读数来自既有浏览器或 Kernel 夹具。`before`、`after` 为同一操作前后对照，`studentB` 记录另一位同学对相同业务键的可见集合。模型生成的截图或计划文字不能填这些值。

```js
import assert from 'node:assert/strict'

function checkReading(before, after) {
  assert.equal(after.trialSession, before.trialSession)
  assert.equal(after.draft, before.draft)
  assert.ok(Math.abs(after.rightWidth - before.rightWidth) <= 1)
  assert.ok(Math.abs(after.rightLeft - before.rightLeft) <= 1)
  assert.equal(after.modelCalls, before.modelCalls)
  assert.equal(after.builds, before.builds)
  assert.equal(after.composers, 1)
}

function checkReview(studentB, pendingId, controlId) {
  assert.notEqual(pendingId, controlId)
  assert.ok(studentB.before.includes(controlId))
  assert.ok(!studentB.before.includes(pendingId))
  assert.ok(studentB.after.includes(controlId))
  assert.ok(studentB.after.includes(pendingId))
  assert.equal(studentB.deleteDenied, true)
  assert.deepEqual(studentB.afterDenied, studentB.after)
}
```

对上例同时核对新查询的响应和实际可见 DOM。历史缓存、隐藏文本和另一条同文留言都不能充当回读。验证拒绝前后用独立、有权限的读者确认底层值。录制时不得保存真实账号、个人信息或私密配置。

## 7. 速度、成本和质量如何比较

下面都是工程目标，尚未实测。时点自用户发送算起。需要答题时同时报告端到端时间、等待用户的时间和回答后到可试的时间。不得悄悄重置用户看到的计时。复杂业务按实际消耗报告。

| 目标窗口 | 用户看到什么 | 起止证据 |
| --- | --- | --- |
| 0–2 秒 | 接收状态与计时，用户仍能输入 | 发送与服务端受理分开打点，未受理显示正在发送 |
| 5–15 秒 | 已有依据的项目理解 | 首次有效业务结论被渲染。没有结论就继续显示真实进度 |
| 15–30 秒 | 必要时出现关键问题 | 记录可交互的题卡时点，零追问标不适用 |
| 30–60 秒 | 简单项目主操作可试 | 按钮真实可用且有一条可核对的完成路径。另记用户首次成功回读 |
| 60–120 秒 | 普通小型项目主要关联路径和细节完成 | 展示含义与行为一致，未做完的项目明示，不用空白占位凑数 |
| 后续操作 | 普通试用反馈目标 200 毫秒内，浏览和切换近即时，局部样式 5–15 秒，普通功能修改 15–45 秒 | 视觉响应与业务完成分别计时，取同条件前后对照 |

每次运行记录输入、代码提交、资料版次、路由、实际模型与档位、模型调用数、重试与截断、已知输入输出及缓存 token、耗时分段、人工步骤、成功与拒绝读回、视觉缺陷、未解决项。每题给出重复次数、成功数、失败数和原始时长，样本足够再报告中位数和慢请求分位。没有用量数据写未知。不要把排队、失败、模型修复或重跑成本排除在外。

如比较直接 Coding Agent，冻结同一首句、后续答复、环境、数据、交付范围、重试口径和独立预期。交付包自测、按原话独立验收、K 的目标环境测量和真人判断分列。没有同条件证据不下优劣结论。

## 8. 开发工作区怎么收尾

这套约定管理 `E:\AISEP_New` 代码仓库，与 Studio 中客户项目的归档、版本采用和交付确认相互独立。

1. **开工先记现场。** 在正确工作区核对分支、HEAD、跟踪远端和已存在的改动。用一个协调者管理集成与提交。已有他人改动不接管、不回退，重叠时隔离任务。不要为了干净而改另一个工作树。此次开发前恢复点见第 0 节。历史提交可用 `git show` 查看，需要取回时先从对应提交另建恢复分支，明确要恢复的路径后再合并。
2. **过程中只留一份有效产物。** 代码、必要夹具、可复现脚本和说明随改动提交。每批在 `proposal/evidence/<日期>-<主题>/` 留一份入口回执及必要、脱敏的复现材料。用 `tmp/<日期>-<任务>-<唯一标识>/` 或系统临时目录隔离运行副本、构建、临时脚本、日志、浏览器资料和诊断。新产生的临时材料在验证后只清理本任务确认可弃的部分。用户数据、历史证据、被引用的原始记录和未知来源文件保留。
3. **按可独立验证的改动提交。** 执行相应验证，审查差异和未跟踪项。只暂存明确路径，检查暂存内容、大小和敏感配置。失败可留在工作分支的明确检查点，记录原因，不把检查点描述为可发布。禁止全盘清理、强制回退、自动藏起他人改动、全局忽略错误、覆盖提交历史或强推。
4. **收工确认两件事。** 本地从干净开工时，暂存、未暂存和未跟踪均归零。若有他人改动，只清本轮，列出原有或并发项。远端是否同步单列，按当次授权和既有集成流程推送，核实远端实际提交。没有新授权时不要把每次保存文件都变成自动推送。断网、权限不足或远端前进时保留本地提交并说明。被忽略的文件没有随 GitHub 备份，不能据此删除。
5. **交接最少写清** 当前分支与提交、用户现在能完成的操作、测试通过与失败、未测及原因、残留文件、远端是否核对、回执入口和下一个最重要的缺口。不要在仓库根目录留第二份计划、临时报告、压缩包或导出的演示站。

```powershell
git status --short --branch --untracked-files=all
git diff --stat
git diff --cached --stat
git diff --cached --check
# 提交后复核。第一条应没有输出，或只剩清楚列出的他人改动。
git status --porcelain=v1 --untracked-files=all
git rev-parse HEAD
# 获授权推送对应分支之后，再对照实际远端。以 main 为例。
git ls-remote --heads origin refs/heads/main
```

## 9. 交回评审的条件

开发者每完成一批都要回到真实任务，写下一件用户仍办不成的事、失败在哪一层、用什么反例验证、下一步如何调整。最终交给项目负责人和 Astra 的材料为**可直接打开的真实 Studio 项目、一份简短回执和可恢复的提交**。从一句话开始演示，连续改口、看理解、换人、试拒绝、放弃与采用、打开审阅、确认后独立运行，再从开发者版追到同一条决定。没有跑通的环节要能明确指出停在哪里。不要另建一套表演页面。

# 关联结果桌面实测 · 2026-12-15

**M 与 L 均已在原工作版的隔离副本中通过。** 两种桌面尺寸各跑一次 M、L 和原有多人留言板。用 Playwright 操作 Studio，未进入「查看全部操作」寻找结果。每次启动独立本地端口，先复制归档项目，试用只写临时目录。两个尺寸的工作版哈希均未改变。模型入口拦截次数、对外请求、新增工程运行和页面错误均为 0。没有真人批准、真实模型首轮或正式应用验证。

| 浏览器检查 | 1440 × 900 | 1280 × 800 |
| --- | --- | --- |
| M，晚班容量 1，录取甲，乙、丙依次候补 | [报名后](desktop-1440/M-before.png) · [拒绝保留输入](desktop-1440/M-denied.png) | [报名后](desktop-1280/M-before.png) · [拒绝保留输入](desktop-1280/M-denied.png) |
| 甲退出，原页显示乙已录取、丙候补第 1。再退出乙，丙录取 | [补位](desktop-1440/M-promoted.png) · [刷新](desktop-1440/M-reload.png) · [再次补位](desktop-1440/M-next.png) | [补位](desktop-1280/M-promoted.png) · [刷新](desktop-1280/M-reload.png) · [再次补位](desktop-1280/M-next.png) |
| 早班容量 2，丁和同名甲仍已录取，戊仍候补第 1 | [操作前](desktop-1440/M-other-before.png) · [操作后](desktop-1440/M-other-after.png) | [操作前](desktop-1280/M-other-before.png) · [操作后](desktop-1280/M-other-after.png) |
| L，按姓名选择上级，刷新恢复草稿，收起乙后丙隐藏，刷新后按 Enter 展开 | [选姓名](desktop-1440/L-parent.png) · [三代](desktop-1440/L-expanded.png) · [收起](desktop-1440/L-collapsed.png) · [展开](desktop-1440/L-restored.png) | [选姓名](desktop-1280/L-parent.png) · [三代](desktop-1280/L-expanded.png) · [收起](desktop-1280/L-collapsed.png) · [展开](desktop-1280/L-restored.png) |
| 搜索丙显示祖先路径，清空恢复折叠。添加新根保留旧分支状态，新增后代展开所在路径 | [搜索](desktop-1440/L-search.png) · [分支](desktop-1440/L-branches.png) | [搜索](desktop-1280/L-search.png) · [分支](desktop-1280/L-branches.png) |
| 留言板，甲乙各留不同草稿，切回乙并刷新后提交乙的回复 | [回复](desktop-1440/forum-reply.png) | [回复](desktop-1280/forum-reply.png) |
| 请求、试用版本、前后状态哈希、文本、耗时起止与断言 | [检查记录](desktop-1440/checks.json) | [检查记录](desktop-1280/checks.json) |

## 如何判定

- **M** 用[既有报名项目](../../2026-12-15-probes/next-M.json)和[原有失败观察](../../2026-12-15-probes/detail-M.json)。每次 11 个命令、1 次切换访客、13 次详情读取。逐行检查详情响应只含选中班级。让早班的丁从晚班退出时，试用修订从 8 到 9，业务哈希都为 `bed0bde0…`，保留输入。改填甲后修订 10，刷新前后哈希均为 `e1ead3cc…`。切到访客后没有关联视图或名单。单测另外覆盖可读主表、不可读子表以及查询自带的行筛选。
- **L** 用[既有层级项目](../../2026-12-15-probes/next-L.json)和[原有按编号读取](../../2026-12-15-probes/repeat-L.json)。每次 5 个新增命令，0 次详情请求。选择上级时有「无上级（顶层）」「甲」「乙」等选项，提交原类型的编号。折叠、展开和搜索均不提交试用命令或查询，修订保持 4，业务哈希保持 `b2785a19…`。
- **多人** 用[原留言板展示副本](../../2026-12-15-interaction/showcase.json)的再次复制。实测开始时该副本停在管理员身份，回放先选成员乙，再切甲、乙，最后回复。每次 3 次身份切换、1 个命令。
- 运行环境为 Node.js 24.15.0、Playwright 1.62.1、Chrome 159.0.8154.58。使用工作区运行时 `NODE_PATH`，浏览器只允许隔离服务的读取与试用操作。模型调用、消耗和重试均为 0。所有动作均由脚本完成。

## 依据与限制

[服务端关联](../../../../code/agent-v1/server/requirements/space/hci/linked-records.mjs)和[绑定判断](../../../../code/agent-v1/server/requirements/space/hci/relation-bindings.mjs)按写入表达式、必经条件和查询投影建立关系。在服务端先执行相同身份的授权查询，再取属于选中主记录的行。无行键名单只读，更新命令仅绑定可证明的主键输入，仍由原生规则决定结果。M 退出时仍填写参加人。原工作版没有调整容量命令，未测缩班，不新增录取或撤回政策。

[默认详情](../../../../code/agent-v1/ui/studio/linked-records.js)复用试用成功后的新修订和已有详情接口。[中文显示](../../../../code/agent-v1/ui/studio/relation-presentation.js)只翻译界面用语和状态，不改姓名与提交值。[层级](../../../../code/agent-v1/ui/studio/linked-hierarchy.js)用授权全表的可见行组织，要求单一追加写入、计数加一的编号、同源直接子项查询和适用场景的一致顶层标记。缺少证据时保留已有操作方式。缺父、成环的行不会成为可选上级，未改变原工作版对手工输入的校验规则。

## 回放与测试

[独立测试](../../../../code/agent-v1/tests/studio-relation-results.test.mjs)用文件夹与大纲等合成数据。保留[首次失败](test-first.log)、[补充测试首次失败](test-extra-first.log)、[旧版桌面观察](baseline/checks.json)、[新增顶层导致意外展开的失败](extra-first/checks.json)和[定向测试 53 项通过](targeted.log)。[最早一次试跑](before/checks.json)还暴露了脚本假设问题，之后允许既有试用查询并显式选择留言板成员。

复跑 [Playwright 脚本](verify.mjs) 时，在仓库根目录设置工作区运行时 `NODE_PATH`，使用新的输出目录名。脚本要求保留本机合成项目副本，结果写在本回执同级的新目录中。

```powershell
node proposal/evidence/2026-12-15-effects/relations/verify.mjs repeat-1440 1440
node proposal/evidence/2026-12-15-effects/relations/verify.mjs repeat-1280 1280
node --test code/agent-v1/tests/studio-relation-results.test.mjs code/agent-v1/tests/studio-participants.test.mjs code/agent-v1/tests/studio-record-board.test.mjs code/agent-v1/tests/requirements-prototype-trials.test.mjs code/agent-v1/tests/studio-trial-roles.test.mjs
```

## 全量回归

在 `code/` 执行两轮 `npm test`。两轮收集到的用例数和失败集合均有变化，不能把它们视为同一份静态代码的前后对照。两轮均未全绿，失败条目均在此次关联交互改动范围之外，未改动这些模块。

| 轮次 | 总计 | 通过 | 失败 | 跳过 | 失败位置与现象 |
| --- | ---: | ---: | ---: | ---: | --- |
| [首次全量](regression-1.log) | 921 | 915 | 5 | 1 | `requirements-effect-application.test.mjs` 的桌面导出与打开链接场景 1 项，`measure-semantics.test.mjs` 的观测和电表展示 2 项，`temporal-relations.test.mjs` 的预约与时间输入 2 项。 |
| [复测](regression-2.log) | 953 | 946 | 6 | 1 | `publication-evidence.test.mjs` 的离线发布场景 1 项，返回需要重新确认规格。`requirements-effect-tasks.test.mjs` 的效果检查、依赖与未决问题 5 项。 |

两轮各跳过 1 项，均因操作系统拒绝创建测试用文件符号链接。关联交互的定向测试与桌面实测结果见上文。

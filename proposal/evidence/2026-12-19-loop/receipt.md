# 12 月 19 日 Studio 试用指南和研发记录

**先打开[教室座位表](http://127.0.0.1:4360/?lang=zh-CN&project=p_20261219_bb6e85)。** 这是实际运行的电脑浏览器 Studio。九个项目可以从左栏切换，当前入口为 4360。所有示例使用虚构记录。试用操作会保存，以下步骤描述初始状态。右上角「生成应用」打开审阅，继续生成需要使用者确认。

[主提案](../../2026-12-19-aisep-proposal-v06.md) · [逐轮修改与失败记录](progress.md) · [十二题原始对照](../2026-12-19-heldout/receipt.md) · [技术方案](../../plans/2026-12-18-aisep-v2-development.md) · [用量](meter.json) · [文件索引](files.json)

## 可以直接试的九个项目

| 项目 | 推荐操作及可见结果 | 实际截图 | 相关试验 |
| --- | --- | --- | --- |
| [教室座位表](http://127.0.0.1:4360/?lang=zh-CN&project=p_20261219_bb6e85) | 点 A3 再点 B3，两人互换。点 A1 再点 B3，锁定会阻止交换。点「对面视角」，A1 移到画面的对角，编号、学生和锁定都保留。 | [宽屏](verified/seating-1440.png) · [小窗](verified/seating-1280.png) | [记录](r34/live-b/receipt.json) |
| [班级留言板](http://127.0.0.1:4360/?lang=zh-CN&project=p_20261219_933fe9) | 学生乙只看到老师的通知。切到老师甲，在三条待审中点「第二条 · 图书馆见」后审核通过。切回学生乙，只多出这一条。回看 V1、V2，原型仍用 V3。 | [宽屏](verified/board-1440.png) · [小窗](verified/board-1280.png) | [记录](board-final/receipt.json) |
| [分部门采购](http://127.0.0.1:4360/?lang=zh-CN&project=p_20261219_2935d7) | 换乙部门，看到 86.50 与 369.70 两笔总额。换甲部门负责人，只通过 86.50 这一笔。换回乙部门，能看纸张与文件夹，另一笔仍只显示总额。 | [宽屏](verified/procurement-1440.png) · [小窗](verified/procurement-1280.png) | [记录](r24/verified-desktop/receipt.json) |
| [看房五维对比](http://127.0.0.1:4360/?lang=zh-CN&project=p_20261219_fff0bd) | 先比较两套，勾选南庭后第四项不可选。点「查看数值」。编辑已选项再取消，核对数值恢复。 | [宽屏](verified/radar-1440.png) · [小窗](verified/radar-1280.png) | [记录](r33/final/receipt.json) |
| [养花配土换算器](http://127.0.0.1:4360/?lang=zh-CN&project=p_20261219_ce9ef3) | 已有 20 升、5∶2∶3 的配方，显示 10、4、6 升及 20、8、12 勺。将总量改成 10 看变化。点「复制并调整」后把一项份数改为零，应停止计算。 | [宽屏](verified/soil-1440.png) · [小窗](verified/soil-1280.png) | [记录](r35/portion/receipt.json) |
| [菜谱小本子](http://127.0.0.1:4360/?lang=zh-CN&project=p_20261219_c5d86e) | 点青柠薄荷气泡饮，查看食材和步骤。试着编辑再取消，查看是否回到原条目。 | [宽屏](verified/recipes-1440.png) · [小窗](verified/recipes-1280.png) | [记录](r26/verified/receipt.json) |
| [四拍练习器](http://127.0.0.1:4360/?lang=zh-CN&project=p_20261219_a0a8f2) | 点格子改变四拍的发声组合，播放后调速度，再暂停。给组合起名保存，重名可分开载入。 | [宽屏](verified/pulse-1440.png) · [小窗](verified/pulse-1280.png) | [记录](r11/saved-2/receipt.json) |
| [驿站取件](http://127.0.0.1:4360/?lang=zh-CN&project=p_20261219_87fc02) | 切居民，用 08806 取件，保留前导零。重复同一码应被拒绝。其他两件仍可办理。 | [宽屏](verified/pickup-1440.png) · [小窗](verified/pickup-1280.png) | [记录](r29/app-final/receipt.json) |
| [亲友通讯录](http://127.0.0.1:4360/?lang=zh-CN&project=p_20261219_695793) | 读书会里有林舟，不允许删除。摄影社、球友两个空组可单独删除。 | [宽屏](verified/groups-1440.png) · [小窗](verified/groups-1280.png) | [记录](r31/final/receipt.json) |

[留言板来源](board-final/receipt.json)、[七个样例来源](example-store/receipt.json)、[排座来源](grid-example/receipt.json)均从实际输出回放并用试用操作准备数据。样例显示的短耗时是回放耗时。真人没有批准发布这九个项目。真实模型调用、模拟业务选择、独立安装和已证实的行为分开记录。

## 这个版本验过什么

- **桌面首屏**　[九项目各两次](verified/receipt.json)，1440×900 与 1280×800 均通过。检查了业务版本、真实内容、右侧宽度和页面错误，打开期间没有发起对话请求。第一次[检查](running-final/receipt.json)发现留言板和采购没有当前执行版本的核对记录。用[现有核对入口](refresh-sample-evidence.mjs)重新执行 13 项和 1 项，前后工作版本、试用数据、身份相同，见[读回记录](sample-checks.json)。没有直接改写通过标记。其他旧项目也可能需要重新运行核对。
- **操作复验**　[四个重点项目在两种尺寸共八次](rehearsal-final/receipt.json)通过，在试用目录的独立副本执行，模型调用为零。检验留言批准后另一位学生的实际可见项、排座换位刷新和锁定拒绝、采购明细按组可见、看房选三套后第四套不可选及数值切换。[首次失败](rehearsal/receipt.json)是脚本预期两条待审，[画面](rehearsal/board-1440.png)实际三条。修正为检查三条并按文字选定其中一条，核对另两条没有出现在同学视图中。原始数据保留。
- **另外五个项目**　[十次实操](other-final/receipt.json)通过。改总量核对六个换算值、配比为零不计算、打开第二篇菜谱编辑后取消、选四拍中的一三拍再播放暂停、非空分组拒绝删除后刷新保留联系人、取件保留前导零且重复被拒绝。初次[脚本](other-actions/receipt.json)把已存配方的只读份数当成可改，误以为刷新会自动关闭删除表单。按可见操作复制配方、取消表单再返回后通过。合计九个项目、两种尺寸、18 次操作，均使用副本且没有模型请求。
- **全量回归**　[1,853 项测试](release-test.log)，1,852 项通过，0 项失败，1 项因 Windows 禁止创建模拟文件符号链接而跳过。[退出码为 0](release-test.log.json)。此前[两项下载失败](r31-test.log)，[独立复测](r31/downloads.log)及之后两次全量均通过，未查明最初原因。
- **工程检验**　[班级留言升级与恢复](r2/running/receipt.json)、[五账号采购](r24/verified-desktop/receipt.json)、[取件与重启](r29/app-final/receipt.json)和[分组删除](r31/final/receipt.json)在其他隔离项目中有独立应用证据。工程批准由测试脚本模拟。试用数据没有迁入成品。九个项目中还有只验证到原型的部分，尤其是定制图表没有完成对应的成品交付。
- **界面与交互**　[多轮项目理解](r35/final/receipt.json)按业务版本回看。[长文](r26/verified/receipt.json)、[计算](r35/portion/receipt.json)、[声光交互](r11/saved-2/receipt.json)、[位置图](r34/final/receipt.json)和[比较图](r33/final/receipt.json)各自按要完成的动作排布。图形的每个顶点没有单独核实，用户可切回原始数值检查。

## 最影响下一步的实验结果

**冻结候选在陌生题上仍然不够好。** 双方各 16 次执行，按既定限额做完首笔、反例、一次修改的题数均为 **0/12**。前两项各过一题。AISEP 的短句中七条没有匹配的动作，两条误入澄清，一条混淆了比较数量和字段上限。直接 Harness 超限保留的部分作品仍有可用行为。驱动错误、共同答复的影响和未确认终止保留在[逐题记录](../2026-12-19-heldout/matrix.json)中。样例在开发者已见题后完善，不能回填首次成绩。也没有证据证明本版优于直连。

**两次具体耗时观测**　一条跨部门采购曾[等了 420 秒](r20/base/receipt.json)未完成。相同原话在[确定统一审批和手填整数后](r21/separate/receipt.json)两次请求、2,399 个 token、约 3.9 秒到可试用。一次[看房实发](r32/live/receipt.json)在 39.815 秒可录入、39.958 秒存下第一笔、92.311 秒看到图。等待期间可先用数值。它们只能说明具体输入发生了什么。

## 研发用量和边界

| 工作 | 已知条数 | 已知 token | 说明 |
| --- | ---: | ---: | --- |
| 开发中的业务模型实发 | 109 | 862,762 | [逐次记录](meter.json)，单列于十二题之外 |
| Neon Extra High 代码审查 | 35 | 2,698,414 | 每轮一份有效答复。CLI 在项目根目录，输入该轮差异与指定上下文 |
| Carbon High 架构讨论 | 35 | 1,515,257 | 输入原始设计目标、审查意见和当前问题。反馈需独立复验 |
| 另行出题 | 1 份回执 | 67,263 | [记录](../2026-12-19-heldout/carbon-first.receipt) |
| 十二题 AISEP | 133 次请求 | 1,322,335 | 缺 1 次用量 |
| 十二题直接 Harness | 60 条 SDK 回报 | 3,274,514 | 14 次运行未确认底层终止 |

各客户端的调用与费用口径不同。未包含 Codex 自身消耗、供应商内部重试和未知开销。早期一次 CLI 空请求没有模型回合，一次重复请求已停止、用量未知。上表不能当作账单。可用[统计脚本](count-runs.py)复算。按修改时间整理的[167 份文件](files.json)用于查找源码，不等同于 Git 差异或作者认定。项目目录没有 Git 版本对照。

## 重开和复查

在 `E:\AISEP_New\code` 中运行以下第一行可复用或启动本次服务，第二行是最后一次全量测试的等价命令。旧服务 4357、4358 和较早的试用实例 4359 保留，数据与 4360 分开。自动审批拒绝了重启旧试用进程的合并命令，采用新目录避免影响正在使用的实例。

```powershell
node studio.mjs --port=4360 --data-dir=data/studio-20261219-release --reuse
node --test --test-concurrency=4 'test/*.test.mjs' 'agent-v1/tests/*.test.mjs'
```

[打开检查](check-studio.mjs)和[四项实操](check-release-actions.mjs)、[其余五项实操](check-other-actions.mjs)需在项目根目录、已配置 Playwright 和本机浏览器的环境中运行。前者只检查 4360 的页面，参数为新输出目录和 `grid-example`。后两个脚本各用一个新输出目录，从相应样例复制到临时目录后执行。若已试改样例，当前数据可能与初始验收值不同。重新执行应保留前次结果。

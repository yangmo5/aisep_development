# 从原话到另一位用户实际看到的内容

2026 年 12 月 18 日 · AISEP V2 第一批 · [开发清单](../../plans/2026-12-18-aisep-v2-development.md#first) · [实验入口](../../../code/experiments/business-understanding/check-studio.mjs) · [当前样例截图](studio.png) · [本轮 39 份源文件、测试与入口清单](files.json)

**可以从 [Studio 试用样例](http://127.0.0.1:4357/?lang=zh-CN&project=p_20261218_05b5b5) 开始。** 这是第一次实发答复在独立目录里的回放。两条待审留言来自试填。先切到学生乙，应看到零条。再切到老师，点「第二条 · 图书馆见」，审核通过。换回学生乙，只能看到这一条。也可以发「老师自己也能发。」看问题卡，或明确说「老师自己发的留言直接发布，学生发的仍然要审核。」直接看预览。采用会改变这个样例，放弃可以留在原版。

[独立实例的只读复查](studio.json)使用真正的 Studio 入口，打开前后的写请求数为零。核对程序在另一个副本做了 9 项检查。模拟采用仅用于本机实验。没有批准工程计划、生成或部署正式应用，也没写入原有项目。重开样例可在 `code/` 运行 `node studio.mjs --port 4357 --data-dir data/studio-business-1218 --reuse`，实际端口以终端为准。

## 首轮实发与之后的本地操作

浏览器从首页输入完整的一句话，程序比对模型请求里的最后一条用户消息。未附论坛规格、表数或后续答案。三次实发分别使用新建的隔离项目，每次只允许一次外部模型请求。模型为 `deepseek-flash`，推理为 `high`。两次留言板分属开发中的两个版本。下表耗时取按下提交键前到原型与中栏就绪的一次观察，包含浏览器时间。请求到响应头的时间另列在回执里，不能当成总耗时。

| 试验 | 首轮文字和返回结构 | 首轮可操作 | 输入 + 输出 token | 后续观察 |
| --- | --- | ---: | ---: | --- |
| [留言板首次](live/receipt.json) · [答复](live/answer.json) | 我想做一个轻量的留言板软件。`unified/11` 给出留言与回复 | 3.420 秒 | 6,781 + 481 | 追加审核后，乙先看不到，老师通过第二条后乙看到一条。未测后续增加的问题卡与直发分支 |
| [留言板再次](live-final/receipt.json) · [答复](live-final/answer.json) | 原话相同。`unified/12` 只给出留言 | 3.156 秒 | 6,847 + 359 | 走完立即可见、改为待审、放弃、重开、采用、切语言和项目、老师发帖需审或直发。直发后学生新旧待审仍隐藏 |
| [换班申请](handoff-live/receipt.json) · [答复](handoff-live/answer.json) | 组员提交的换班申请要组长审核通过，其他组员才能看到。`unified/12` 生成原班次、换班班次和说明 | 4.379 秒 | 7,045 + 657 | 无重复问题。组长只通过第二条，组员乙刷新后仍只见第二条。仅测申请可见性，未实现排班调度 |

合计 3 次、22,170 token。后续列出的操作均无新模型调用。关闭了独立的标题生成。供应方内部重试和最终费用未知。真人操作次数为零，浏览器中的点击和选择全部为程序回放。真实请求用 1440×900，1280×800 通过固定答复与本地回放核对。实发后还调整过来源处理、关联读取与问句识别，以下回放检验调整后的程序。

| 回放 | 观察和边界 |
| --- | --- |
| [固定结构](fixture/receipt.json) · [保留样例的一次回放](replay/receipt.json) · [最终双尺寸回放](replay-final/receipt.json) | 同一项目首轮可录两条、刷新、选择第二条并撤销引用。问题卡选项可回改并跨刷新保留。副本里只审核第二条，放弃不改变当前版，采用只带回规则。中英文、切项目再回来都核对当前身份和列表。最后换用两种直发说法，学生乙只见老师通知。浏览期间记录的写请求为空 |
| [首轮管理问题卡](question/receipt.json) | 两个项目分别选「审核后」和「立即」。回答前没有模型调用，回答后各使用一次固定答复。乙刷新后分别见 0 和 1 条。立即可见时老师先能看，具体管理权限留待明确 |
| [换班最初失败](handoff/receipt.json) · [修复后固定结构](handoff-fixed/receipt.json) · [最终原答复回放](handoff-replay/receipt.json) | 单独调用统一入口能成功，首页却先选用了所有人共享的流程。修正入口后，换班申请在两个尺寸下实际提交、按人审批、刷新读回成功 |

## 反例与修正

| 发现 | 如何验证 |
| --- | --- |
| [原有两项失败](../2026-12-18-development-baseline/README.md) | 恢复[薄启动脚本](../../../start-aisep.ps1)。[业务编号](../../../code/agent-v1/tests/business-number.test.mjs)独立查重，重复新增被拒，保留本条编号的编辑成功，改为他人编号被拒且无写入。缺少独立编号或作用域不清交完整分析。旧版单表仍按原始草稿哈希恢复 |
| [作者和审核人共用一个身份](failures/red.log) | [交接样例](../../../code/agent-v1/tests/actor-handoff.test.mjs)保留原始作者。学生和老师、制图员和审查员分开。[启动与交接定向回归](startup-and-actors.log)通过 34 项 |
| [旧记录或残缺结果可能显示成功](failures/red2.log) · [第五行被折叠](failures/hidden-result.json) | 事先确定检查入口，按工作修订、规格、执行实现、身份、来源与初态匹配。缺人、空对照、超时、重复或过期回执均不能宣称成功。实际偏差优先显示，未测仍有说明。正常 GET 只读已有回执 |
| [同源查询修改受阻](failures/red3.log) · [只限父记录](failures/red4.log) | [读取与写入核对](../../../code/agent-v1/tests/business-checks.test.mjs)包含列表、按键详情四组开关及实际关联详情。只有两处限制都生效才全过。对照、目标、持续待审三条内容相同但键不同。故意让关联读取和写入失去限制时，两项均报告偏差。权限变更保留原有条件和审核人的队列 |
| [补充回复的对照样本无权限](failures/child-control.log) | 老师有发帖权时未必有回复权。保留可写的学生对照和隐藏的学生回复，不能要求无权的老师添加回复。[复验结果](child-control.log) |
| [首页分流](failures/red5.log) · [附件来源](failures/red6.log) | 明确审核可见性优先走可限制读者的工作区。用户指定的附件保留 `imported` 来源。知识、系统建议、仅供参考内容不当作用户决定。`workflow-v3` 有固定模型的准备阶段测试，未实发带附件全流程 |
| [金额与免运费](failures/red7.log) · [多句例外](failures/red8.log) | [来源和独立条件](../../../code/agent-v1/tests/business-claims.test.mjs)中，建议箱、作品征评各有 8 种组合，实做自评、重复、关闭他人记录及正对照。只有动作和条件都对应才能核对。另在明确整元的单输入订单中，对起送门槛分别执行 29、30、31。只配置了 30 元下限时，雨天免运费始终未测。全班直发不能扩成全校 |

## 复验和限制

在 `code/` 运行 `npm run config` 复核实际统一入口、`workflow-v3` 和 `advisory`。`npm test` 三次回归依次为 [1,551 通过](regression-1.log)、[1,559 通过](regression-2.log)、[1,563 通过](regression-final.log)。每轮 0 失败、1 跳过。最终共 1,564 项，用时 115.25 秒。跳过项是操作系统拒绝创建测试用文件符号链接。

从 `code/` 重放不需要外部模型。浏览器脚本需要本机可解析的 Playwright 和 Chromium，本次通过 `NODE_PATH`、`CHROME_PATH` 指向现有安装。用新结果目录保存每次输出。`--live` 只用于有意发起的单次实发。

```powershell
node experiments/business-understanding/check-studio.mjs --out=../tmp/new-fixture
node experiments/business-understanding/check-studio.mjs --question --out=../tmp/new-questions
node experiments/business-understanding/check-studio.mjs --replay=../proposal/evidence/2026-12-18-business-understanding/live/answer.json --out=../tmp/new-replay
node experiments/business-understanding/check-studio.mjs --handoff --replay=../proposal/evidence/2026-12-18-business-understanding/handoff-live/answer.json --out=../tmp/new-handoff
```

当前能可靠识别的业务陈述有边界。[来源解析](../../../code/agent-v1/server/requirements/space/hci/business-claims.mjs)与[发布规则](../../../code/agent-v1/ui/shared/publication.js)覆盖部分中文表达。复杂角色、长文中的多重例外、英文自由描述、独立计算、分页或外部效果不能按这次结果推定已通过。测试身份仍属模拟。对照用的独立按键详情查询由测试注入，真实留言板使用可见父记录派生的详情。慢检查仍同步运行，尚无中断任务恢复机制。回执不等于完整业务版本历史。下一步要解决跨轮稳定身份、未核实条件进入工程审阅、失败后的局部修复和异领域复验。

# K7 独立应用与 L4 验收 · 2026-12-21

**L4 通过。** 从 Studio 已采用的 V4 导出，退出本次 Studio 进程后，仓库外的新应用以 0 条业务记录、0 个账号启动。四个新账号完成 HTTP 22/22 和 1440×900 Chrome 验收。重启、备份恢复与随包验收通过。[最终结果](verified/summary.json)用时 27.414 秒。**本轮确认由脚本点击，没有真人批准或上线。**

`kernel/K7` 先以 `772c7f9` 单独提交 [L4 规格](../../../code/kernel/ladder/board/L4.json)，再实现共享协议、[导出器](../../../code/kernel/export/index.mjs)和 [Studio 审阅](../../../code/agent-v1/ui/studio/kernel-export.js)。L0–L3 冻结文件、内核契约格式、预算和计分保持原样。首次[独立实测](isolated/summary.json)在 `a3318d7` 通过，用时 28.202 秒。随后移出冻结目录的执行脚本，并收紧验收失败诊断。最终代码 `aaa4c06` 的[文件清单](verified/files.json)与[首次清单](isolated/files.json)只有随包验收脚本及 README 两处差异，两次 22 条检查逐项相同。

## 复验与用量

在仓库根目录按[内核说明](../../../code/kernel/README.md)配置本机 Chrome 和 Playwright。下列命令为实际记录，重跑时另取新空目录。

```powershell
node code/kernel/ladder/run.mjs --suite board --to L4 --out proposal/evidence/2026-12-21-K7/isolated
node code/kernel/ladder/run.mjs --suite board --to L4 --out proposal/evidence/2026-12-21-K7/verified
```

- **归档回放。** [Studio 脚本](../../../code/kernel/ladder/l4/export-studio.mjs)每轮在一个空项目按冻结原话推进 V1 → V4，首轮自动答 2 题，后续 0 题。模型传输使用 [K6 第二批实发](../2026-12-21-K6/live-2/usage.jsonl)的 8 条回复。[第一次](isolated/usage.jsonl)与[复验](verified/usage.jsonl)各标记 8 条 `simulated`，保留原先的 52,380 token 和原文相对路径。K6 四级契约检查为 6/6、9/9、17/17、41/41，详见 [K6 回执](../2026-12-21-K6/receipt.md)。K7 使用该 V4 的固定接口映射，未重新估算生成通过率。
- **真实用量。** K7 新增产品调用、评测绑定、修复、计费 token 和运行中人工干预均为 0。无工作版及 L1–L3 预览时「生成应用」禁用。[审阅](verified/review.png)显示 V4、哈希、规则和交付内容。打开、返回时导出目录不存在。再次打开并确认后只创建一个目录，显示位置与启动、验收命令。三段 `callsByStage` 都为 0，计量日志不变。过期版号、错误哈希与缺少确认的请求均被拒绝。

## 离开 Studio 后实测了什么

[运行器](../../../code/kernel/ladder/l4/delivery.mjs)等 Studio 子进程退出，只复制导出目录，再释放原项目。在仓库外运行 Node.js 24.15.0，独立进程不继承 `NODE_PATH`，无需安装 npm 包。Studio 工作库有两行。导出的 24 个文件不含试用库、账号、会话、配置、用量或源码树路径。随包契约含原话和验收样例，初始行只在对应测试中使用。

| 检查 | 实测结果 |
| --- | --- |
| 本地认证 | 首次启动空库。[登录页](verified/login.png)无品牌和试用控件。匿名访问身份、能力、列表、发布、退出均为 401。用 CLI 为老师、学生甲、学生乙、班外人员分别建号，随机密码通过标准输入传入，输出中无密码。四次登录后的 `/api/me` 均与分配身份一致 |
| HTTP #1–11 | 空正文被拒，老师新发立即公开。学生甲新发的待审内容仅本人和老师可读。学生乙列表看不到，按编号也取不到 |
| HTTP #12–22 | 学生乙无权通过，老师通过后乙可读，乙删除他人记录被拒。班外列表、详情和发布都返回 403。甲撤回自己新增的一条成功。#2、12、16、17、18、19 前后业务行哈希完全相同 |
| [Chrome](../../../code/kernel/ladder/l4/export-browser.mjs) | 六次登录切换。老师发布「明天带书」，两位学生立即可见。[甲发布「哪本书」](verified/author.png)后，[乙尚不可见](verified/before-approval.png)。[老师通过该条](verified/approval.png)后，[乙刷新可见](verified/after-approval.png)且没有删除按钮。[班外账号](verified/outside.png)无读写权限，退出回到登录。页面错误 0 |
| 重启与恢复 | 停服备份 4 行，重启登录仍为 4 行。追加一行至 5 行，再停服另存当前库并恢复。重启后原编号 1、2、4、5 与备份时逐行 SHA-256 一致。损坏文件和其他契约的备份均被拒绝 |
| [随包验收](../../../code/kernel/export/acceptance.mjs) | 临时库 HTTP 回放 9 个场景共 30 步，另过 18 项匿名、会话、角色能力、空库读取与退出检查。正式库整文件哈希未变。上述 22 项独立业务预期来自冻结规格，单独计数 |

在导出目录按 [README](../../../code/kernel/export/README.md)操作。实际运行以 `--port 0` 选择空闲本机端口。每次备份、恢复前均停服，密码不进命令行。

```powershell
node app/cli.mjs add 老师 teacher
node app/cli.mjs add 学生甲 student
node app/cli.mjs add 学生乙 student
node app/cli.mjs add 班外人员 visitor
node app/server.mjs --port 0
# 完成 HTTP 与桌面操作，停服
node app/cli.mjs backup snapshot.sqlite
node app/server.mjs --port 0
# 追加对照记录，停服
node app/cli.mjs backup before-restore.sqlite
node app/cli.mjs restore snapshot.sqlite
node app/server.mjs --port 0
# 登录核对恢复结果，停服
node tests/acceptance.mjs
```

## 回归、失败与限制

在 `code/` 按顺序执行，[测试摘要](regression.json)保留失败和复跑结果。

| 命令 | 通过 | 失败 | 跳过 | 耗时 |
| --- | ---: | ---: | ---: | ---: |
| `npm run test:kernel` | 180 | 0 | 0 | 19.528 秒 |
| `npm run test:browser` | 15 | 0 | 0 | 103.158 秒 |
| `npm test` | 2,289 | 0 | 1 | 191.381 秒 |

- [导出测试](../../../code/kernel/test/export.test.mjs)核对随机盐 `scrypt`、`timingSafeEqual` 校验路径、服务端身份、退出失效、Cookie 标志和 64 KiB 超限返回 413。慢 `extern` 持有写事务时，另一个已登录查询先读到已提交状态。1 秒超时回滚后，排队写入成功。手写报修、报名及外部排序夹具也通过随包 HTTP 验收，只使用测试页面，未重生成姊妹领域界面。
- 测试先暴露缺失的导出入口和 L4 路径。接入后，Esc 快速重开出现两个确认按钮、省略 `head` 的页面被误拒、Windows 在工作线程关闭前清理临时目录失败。已分别修正对话框销毁、页面装载和关闭顺序。
- 首次 `npm test` 通过 2,288 项、失败 1 项、跳过 1 项。故意写错预期后，子进程未返回测试所需的 `vision_2_3` 诊断。单跑 8/8 和默认并行复跑通过，首次标准错误为空的原因未能复现。随后改为显式返回非零状态与只含位置和类别的 JSON，反例要求准确定位 `vision_2_3` 第 1 步。额外的全套串行诊断中途停止，未计成绩。一次定向浏览器测试缺 Playwright 路径而跳过，补齐后该项及完整浏览器套件均实际通过。全量余下 1 项跳过因 Windows 不允许创建测试符号链接。
- 正式服务限本机，内存会话重启后须重新登录。备份恢复只覆盖同契约整库，恢复会替换账号和业务数据。未做公网部署、并发容量压测、K8 正式迁移或 K9 独立预期生成。没有真人批准记录。

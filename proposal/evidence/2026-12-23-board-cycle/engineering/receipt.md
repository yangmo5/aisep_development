# Studio 交付轨迹验收

交付面板按所选修订的版本、契约、页面和完整包摘要匹配，只在已采用版或相应历史版中展示该包的阶段结果。其他包单列，未采用的预览提示先采用。源码树、差异、定位和手动刷新仍可用。[面板代码](../../../../code/studio-prototype/src/KernelLibrary.jsx)

随包验收、独立启动、升级预演和切换各读自己的本机记录。随包验收分开显示契约案例和独立业务案例，缺项显示无记录。CLI 预演和切换按实际结果补记版本、总行数、账号数、检查状态与失败码，记录绑定包和页面摘要。最近切换被拒时，仍可展开此前成功结果。正式部署需要独立证据，旧包缺少的记录继续显示无记录。[CLI](../../../../code/kernel/export/cli.mjs) · [本机记录](../../../../code/kernel/export/release-record.mjs)

## Chrome 与独立应用

| 场景 | 实测结果 | 证据 |
| --- | --- | --- |
| 合成用品登记，1440×900 中文和 1280×800 英文 | 在真实 Chrome 中操作预览、采用、审阅返回、显式确认导出、刷新、历史和源码 Diff。V2 导出后两类运行检查先显示无记录。首次预演后旧库有新写入，切换以 `STALE` 拒绝。再预演后迁移 2 条记录和 1 个账号，旧库与备份逐字节相符。重新启动新版后通过 HTTP 读到两条记录。 | [Chrome 回执](final-ui/chrome-delivery.json) · [未采用](final-ui/01-preview-1440-zh.png) · [切换拒绝](final-ui/03-rehearsal-and-refusal-1440-zh.png) · [切换成功](final-ui/04-cutover-1280-en.png) |
| 留言板归档，V4→V5 | 用 K6、K8 归档契约和页面重新导出，合成正式库含 180 条公开、20 条待审，隔离试用记录未进入正式库。CLI 实跑副本预演和切换，200 条旧记录逐行一致，4 个原账号直接登录。未登录 `401`，班外 `403`，学生乙读取 180 条。重复切换 `DESTINATION` 仍显示此前成功，切回 V4 历史后该包的升级状态为无记录。 | [归档回放](board-archive-final/replay.json) · [预演](board-archive-final/01-rehearsal-1440-zh.png) · [切换](board-archive-final/02-cutover-1280-en.png) · [重复切换拒绝](board-archive-final/03-cutover-repeat-refused-1280-en.png) · [V4 历史](board-archive-final/04-v4-history-1280-en.png) |

浏览器使用 Chrome 159.0.8154.113 和临时项目。合成项目的采用和导出由脚本点击。留言板工作版从归档重建，CLI 命令由脚本执行，两组均为 0 次模型调用。留言板包 V4 跑 9 案 30 步，V5 跑 11 案 48 步；两包的独立业务场景均无记录。这次归档切片复验了交付、升级与账号读取，完整 L5 编辑和审批另有专项验收。[归档输入 K6](../../2026-12-21-K6/live-2/usage.jsonl) · [归档输入 K8](../../2026-12-21-K8/integrated/generation/generation.json)

## 回归与复现

- Node 定向测试 48/48，含字面量守卫、导出、源码库、两组升级和新增证据用例。先前并行运行的导出测试进程提前退出，其单独复跑 11/11，随后串行组合全过。[Node 日志](node-regression.tap)
- Chrome 3/3，使用原有源码库、交付预览和新增交付轨迹用例。补验收计数前的回归在「契约案例数应可见」处失败，补齐后通过。[红灯](chrome-evidence-label-red.tap) · [最终 Chrome 日志](chrome-regression-final.tap)
- 独立安装用锁文件执行 `npm ci --offline --no-audit --no-fund`，安装 66 个包。最终 Vite 构建通过，保留大于 500 kB 的分包体积告警。[安装与构建](isolated-build.log) · [最终构建](isolated-final-build.log)
- 归档回放早期两次分别因缺 V1–V3 历史和本地复用连接被重置中止。补上完整归档历史并使用单次 HTTP 连接后通过；失败产物仍可查看。[第一次](board-archive/replay.json) · [第二次](board-archive-2/replay.json)

在仓库根目录运行以下命令。最后一个参数是新建的证据子目录名。[独立回放脚本](../../../../tmp/board-cycle-engineering/replay-board.mjs)

```powershell
node --test --test-concurrency=1 --test-reporter=tap code/kernel/test/delivery-record.test.mjs code/kernel/test/export.test.mjs code/kernel/test/kernel-library.test.mjs code/kernel/test/upgrade.test.mjs code/kernel/test/upgrade-evolution.test.mjs code/kernel/test/domain-guard.test.mjs code/studio-prototype/tests/delivery-record.test.mjs
node --test --test-concurrency=1 --test-reporter=tap code/studio-prototype/tests/kernel-library.browser.mjs code/studio-prototype/tests/kernel-delivery-preview.browser.mjs code/studio-prototype/tests/delivery-record.browser.mjs
node tmp/board-cycle-engineering/replay-board.mjs board-archive-recheck
```

## 对话失败恢复

[原现场](../../../../tmp/board-cycle-live/run-20261223-222804/screens/L2-unverified-change.png)中的 `UNVERIFIED_CHANGE` 现在说明独立核对未能确认改动，已采用的版本与试用数据保持原样。首次生成遇到 `CONTRACT_INVALID` 时，说明第一版尚未生成。两种提示均收起错误码，使用原题卡的「提交回答」或输入框的「发送」原样重试。刷新及切换语言或身份不会重发请求。只有提交时的身份才能从相同请求、题卡哈希及预览恢复原题序的答案。当前草稿优先保留。[对话组件](../../../../code/studio-prototype/src/KernelConversation.jsx) · [客户端恢复](../../../../code/studio-prototype/src/kernel-client.mjs)

实跑 Chrome，服务响应在隔离浏览器中模拟。反馈场景检查旧试用页和两个回答，切换身份时各自的草稿隔离，切回后仍能原样提交。另一次提交故意丢弃响应，由只读查询找回同一请求的失败结果。首轮场景还实测清空输入后从「上次发送的文字」取回原话，取回时请求数不变。用键盘提交后，实际 POST 除新请求编号外与首次一致。修改前新增用例 0/5。强调原样重试时，既有用例提醒仍需保留单题编辑的提示和操作。说明编辑由用户选择后，连同既有会话与续画用例共通过 33/33。模型调用为 0。[修改前](conversation-recovery-red.tap) · [首轮提示补测](conversation-first-retry-copy-red.tap) · [单题编辑回归](conversation-first-retry-regression.tap) · [最终回归](conversation-recovery-final.tap) · [中文反馈 1440](conversation-ready/unverified-card-1440-zh.png) · [英文反馈 1280](conversation-ready/unverified-card-1280-en.png) · [首轮原话](conversation-ready/first-version-input-1280-zh.png) · [首轮题卡](conversation-ready/first-version-card-1280-en.png)

```powershell
node --test --test-concurrency=1 --test-reporter=tap code/studio-prototype/tests/conversation-recovery.browser.mjs code/studio-prototype/tests/conversation-recovery.test.mjs code/studio-prototype/tests/kernel-conversation-reply.test.mjs code/studio-prototype/tests/kernel-resume.browser.mjs code/studio-prototype/tests/kernel-resume.test.mjs
```

## 主线回归

| 命令 | 结果 | 失败或跳过 |
| --- | --- | --- |
| `npm run test:kernel` | 961 项，961 通过 | 无。[原始日志](root-npm-test-kernel.tap) |
| `npm test` | 3,144 项，3,142 通过，1 失败，1 跳过 | Windows 不存在 PID 的 `taskkill` 用例使用 3 秒预算，3.05 秒时断言 `false !== true`。系统拒绝创建测试用文件符号链接，该条跳过。[原始日志](root-npm-test.tap) |
| `node --test --test-reporter=tap code/agent-v1/tests/harness-deepseek-termination.test.mjs` | 单文件复跑 5/5 | 不存在 PID 用例在单独运行时通过。上面并行批次保留失败结果。[复跑日志](root-taskkill-recheck.tap) |

后续生成管线改动用 9 个测试文件回归，包含计划解析、独立样例与回放、路由、产品审阅、生成和字面量守卫。追加修改落盘后复跑仍为 218/218。与上表的较早快照分开计。使用隔离安装目录重新构建含对话恢复的 Studio，构建通过，仍有单个分包超过 500 kB 的告警。[首次定向](integration-kernel-targeted.tap) · [追加修改后](integration-late-kernel.tap) · [隔离构建](isolated-handoff-build.log)

后续角色可见性保持、变更影响表和同记录观察共通过 26/26。早期两批各有 2 项、4 项影响表用例在读取 `length` 时失败。影响表的行数据更新后复跑通过。[第一批](integration-preservation.tap) · [第二批](integration-preservation-final.tap) · [复跑](integration-late-preservation.tap)

追加修改后再跑真实 Chrome 的对话恢复与同记录观察，共通过 4/4。早期批次的两项观察用例分别在等待需求轮次选择框和「原型」标签时超时。更新后，两项均可完成操作。检查过 1440×900 和 1280×800，模型调用为 0。[早期批次](integration-chrome.tap) · [复跑](integration-late-chrome.tap)

### 最终整合复跑

2026-12-23 23:36:54 至 23:42:00（UTC+08:00），在 `main` 共享工作树（HEAD `7c7c5e4`）的 `code/` 执行全量 `npm test`。用临时 Node 启动脚本限制为 6 个测试文件并发，沿用原脚本的测试范围。Node 24.15.0 报告 3,157 项（含子测试），3,156 通过、0 失败、1 跳过、0 取消，耗时 305.144 秒，退出码 0。上一批 Windows `taskkill` 的不存在 PID 用例本批通过。[完整 TAP](root-npm-test-bounded-233654.tap)

唯一跳过项为 `rejects symlink artifacts even when their bytes have the expected hash`。Windows 创建测试用文件符号链接时返回 `EPERM`，用例按设计跳过。`git diff --check` 返回 0，Git 提示部分工作树文件后续会从 CRLF 转为 LF。[跳过条件](../../../../code/agent-v1/tests/phone-inspection-generated-runtime.test.mjs)

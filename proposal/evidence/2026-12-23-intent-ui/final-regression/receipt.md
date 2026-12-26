# 2026-12-23 最终回归

系统 Chrome 的后端全量原批 **135/138**，校正批 **137/138**，均退出 `1`。校正批唯一红项在原时限下定向通过，原全量成绩保留。内核 **825/825**，短根 `npm test` **3006/3007**（1 跳过），React 单测 **106/106**，最终 React Chrome **18/18**，最终构建退出 `0`。Git 工作树与暂存区空白检查通过，定向未跟踪文件检查报告 2 处文件尾空行。

## 隔离与取证

各批在仓库外按工作树 SHA-256 复制源码、已有依赖与测试所需归档。浏览器批用 Windows 系统临时目录与系统 Chrome，每组独立的 `TEMP`、`TMP`、`TMPDIR` 和 Chrome 配置。后端单测第二批经授权使用 `E:\af-*` 短根，避开 8.3 别名。隔离清空凭证环境，本机 `.env`、用户库、缓存与旧构建均排除。运行使用归档、夹具和模拟模型响应。端口守卫拒绝 Node 测试连接或绑定 4383、4385，本回归仅查询两端口的监听者。 [运行器](../../../../tmp/closeout-20261223/final-sol/run.mjs) · [源码和夹具清单规则](../../../../tmp/closeout-20261223/final-sol/sources.mjs) · [守卫](../../../../tmp/closeout-20261223/final-sol/isolate.mjs)

实用版本为 Windows `10.0.26300.0`、Node `24.15.0`（x64，SQLite `3.51.3`、libuv `1.51.0`）、Node 随附 npm `11.12.1`、Git `2.45.1.windows.1`、Playwright `1.65.1`、Chrome `159.0.8154.113`、React `19.2.0`、Vite `6.4.6` 和 esbuild `0.25.12`。 [环境与测试文件清单](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/environment.json)

前两次只运行预检。配置临时 Windows 用户目录时，Chrome 无法正常启用 DevTools。保留最初卡住并只结束自有 Chrome 进程的输出，以及随后 Chrome 报 `DevTools remote debugging requires a non-default data directory` 的日志。修正隔离用户目录的 `AppData` 结构及 Windows 系统目录环境后，Chrome 从仓库外新配置目录打开回环页。合成子进程退出 9（`0x00000009`），两路原始输出和退出码均保存。 [首次预检](../../../../tmp/closeout-20261223/final-sol/preflight-20261223T001447858-214384/result.json) · [第二次预检原始错误](../../../../tmp/closeout-20261223/final-sol/preflight-20261223T001825633-15780/canary.stderr.log) · [通过的预检](../../../../tmp/closeout-20261223/final-sol/preflight-20261223T001949821-206528/result.json)

## 已完成的前端阶段

| 命令 | 实际结果 | 取证 |
| --- | --- | --- |
| Studio `npm run build` | 退出 `0x00000000` | [退出记录](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/30-studio-build/result.json) |
| Studio `npm test` | 106/106，0 失败，0 跳过，退出 `0x00000000` | [TAP](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/40-studio-test/command.stdout.log) · [退出记录](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/40-studio-test/result.json) |
| Studio `node --test --test-concurrency=1 tests/*.browser.mjs` | `kernel-resume` 与 `project-link` 合计 18/18，0 失败，0 跳过，退出 `0x00000000` | [TAP](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/45-studio-browser/command.stdout.log) · [退出记录](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/45-studio-browser/result.json) |

报销主要流程的独立实测留存修复前后各 8 组截图及逐行边界。画框等三条布局红测保留原断言，专项复跑 15/15。 [换行专项](../visual/step-wrap/receipt.md)

## 后端 Chrome 原批

08:22:06–08:33:59（本机 UTC+08:00），`npm run test:browser` 串行执行。TAP 共 138 项，135 通过、3 失败、0 跳过、0 取消，退出 `1`（`0x00000001`）。批次保留原始结果和仓库外隔离副本。结束时运行器没有发现属于本批的残留进程。 [TAP](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/50-code-browser/command.stdout.log) · [原始 stderr](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/50-code-browser/command.stderr.log) · [退出与宿主记录](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/50-code-browser/result.json)

| TAP 编号 | 原始失败位置和影响 |
| --- | --- |
| 44 · L4 导出 | `export-studio.mjs:139` 等角色表格可见超时。页面中表格仍折叠，脚本共 27 次定位到隐藏表格。该批未执行后续的确认导出、四账号和恢复验证。Studio 导出子脚本及 L4 阶梯各自退出 `1`。 [失败栈](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/50-code-browser/command.stdout.log#L265) · [内层退出](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/50-code-browser/trace/168664.jsonl) · [外层退出](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/50-code-browser/trace/216188.jsonl) |
| 58 · desktop Studio | `studio.browser.mjs:156` 查询折叠弹窗的 `innerText`，可见文本缺少原断言要求的 SHA-256。该用例因此中断。 [失败栈](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/50-code-browser/command.stdout.log#L414) |
| 127 · 时序试用 | `temporal-relations.browser.mjs:30` 缺冻结 G/H 定义，未执行两种视口下的写入、拒绝后刷新和已提交记录核对。归档索引已复制，定义位于常规隔离快照排除的 `code/data/studio-probes-first-G` 和 `code/data/studio-probes-first-H`。 [失败栈](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/50-code-browser/command.stdout.log#L969) · [冻结读取器](../../../../code/test/frozen-temporal.mjs) |

L5 升级原批通过，覆盖 200 行迁移以及 HTTP、Chrome 和随包验收。阶梯子进程与随包 `acceptance.mjs` 均实退 `0x00000000`。随包验收报告 12 个场景、53 步和 22 个独立 HTTP 检查，stderr 为空。本批没有复现历史的 `0xC0000409`。 [L5 阶梯退出](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/50-code-browser/trace/204336.jsonl) · [随包子进程退出](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/50-code-browser/trace/205796.jsonl) · [随包子进程原始输出](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/50-code-browser/trace/205796-1.stdout.log) · [历史诊断](../browser-diagnosis/receipt.md)

浏览器启动时的快照包含 08:19:34 的 `kernel/gen/expectation.mjs`，SHA-256 为 `7c3747d4d0cbe7db19dc2f3ab255e65d2af1933980a7b96ff91d7cca3643e344`。结束后对比，该生产文件字节相同，工作树只有新增预期用例的 `expectation-compact.test.mjs` 和 08:31:50 的 `kernel-workspace.css` 与原批隔离快照存在内容差异。 [原批源码前](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/source-before.json) · [原批源码后](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/source-after.json) · [差异范围](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/scope.json)

## 第 127 项定向复查

隔离启动器最初只复制了实验索引，遗漏 `frozen-temporal.mjs` 依索引读取的两份实验定义。对照读取器使用的 `first-G.json`、`first-H.json` 和 `layers.json`，按原相对路径只读复制两份 `space.json` 至新隔离副本。摄影棚预约 G 与舞蹈班点名 H 的 SHA-256 均和归档固定值完全相同。测试沿用原文件和断言。 [归档记录](../../2026-12-15-probes/receipt.md) · [精确路径和 SHA-256](../../../../tmp/closeout-20261223/final-sol/diagnose-temporal-20261223T003840801-205296/temporal-fixtures.json) · [复制逻辑](../../../../tmp/closeout-20261223/final-sol/temporal-fixtures.mjs)

| 定向命令 | 实际结果 | 取证 |
| --- | --- | --- |
| `node --test --test-concurrency=1 test/temporal-relations.browser.mjs` | 1/1，0 跳过，退出 `0x00000000`。两种视口内实际写入、拒绝后刷新保留草稿、表格只显示已提交记录。 | [TAP](../../../../tmp/closeout-20261223/final-sol/diagnose-temporal-20261223T003840801-205296/62-temporal-browser/command.stdout.log) · [退出记录](../../../../tmp/closeout-20261223/final-sol/diagnose-temporal-20261223T003840801-205296/62-temporal-browser/result.json) |
| `node --test --test-concurrency=1 --test-name-pattern="^frozen [GH] " test/temporal-relations.test.mjs` | G、H 原用例 2/2，0 跳过，退出 `0x00000000`。 | [TAP](../../../../tmp/closeout-20261223/final-sol/diagnose-temporal-20261223T003840801-205296/63-temporal-unit/command.stdout.log) · [退出记录](../../../../tmp/closeout-20261223/final-sol/diagnose-temporal-20261223T003840801-205296/63-temporal-unit/result.json) |

复查副本已回收。快照前后 SHA-256 清单相同，两条原用例与浏览器文件共用同一组已验证夹具。 [整批回执](../../../../tmp/closeout-20261223/final-sol/diagnose-temporal-20261223T003840801-205296/result.json)

## 后端单测和静态检查原批

| 命令 | 实际结果 | 取证 |
| --- | --- | --- |
| `code` · `npm run test:kernel` | 825/825，0 失败，0 跳过，退出 `0x00000000`。 | [TAP](../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/10-code-kernel/command.stdout.log) · [退出记录](../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/10-code-kernel/result.json) |
| `code` · `npm test` | 3007 项，3002 通过、2 失败、3 跳过，退出 `0x00000001`。 | [TAP](../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/20-code-test/command.stdout.log) · [原始 stderr](../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/20-code-test/command.stderr.log) · [退出记录及跳过清单](../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/20-code-test/result.json) |
| `git diff --check` 与 `git diff --cached --check` | 工作树和暂存区各退出 `0x00000000`。 | [工作树退出](../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/01-git-diff/result.json) · [暂存区退出](../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/02-git-diff-staged/result.json) |
| 定向未跟踪源码检查 | 118 文件，2 处 Git 空白错误，检查器退出 `0x00000001`。`code/studio-prototype/index.html:13`、`src/inter/inter.css:10` 各有一个多余的文件尾空行。Git 在两条子检查中均实退 `3`，原始输出是 `new blank line at EOF`。 | [逐文件结果](../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/03-untracked.stdout.log) · [退出记录](../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/03-untracked.result.json) |

- 1527 在 `scaffold-model-author.test.mjs:385` 期望任务完成，实际为 `failed`，任务报离线脚手架写作达到 18 次调用上限。该用例注入 `createScriptedAuthorModel()`。 [原始失败](../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/20-code-test/command.stdout.log#L9749)
- 2798 在 `studio-config.test.mjs:113` 的 Windows PowerShell 启动器路径失败。直接调用 Node 的同配置复用已通过，`start-aisep.ps1` 在测试分配的回环端口 64675 退出 1，报端口占用或实例配置不同。 [原始失败](../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/20-code-test/command.stdout.log#L17656)
- 737 因 Windows 拒绝创建测试用符号链接而跳过。2829、2830 因 G/H 冻结定义缺失而跳过。两份已校验定义补入后，仅对这两条按原断言复跑，2/2 通过。 [符号链接跳过](../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/20-code-test/command.stdout.log#L4496) · [G/H 原始跳过](../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/20-code-test/command.stdout.log#L17856) · [G/H 定向](../../../../tmp/closeout-20261223/final-sol/diagnose-temporal-20261223T003840801-205296/63-temporal-unit/result.json)

Hegel 的定向两项各通过 1/1。2798 对照发现 8.3 别名和规范路径文本参与实例标识计算，指向同一物理目录也会产生两个标识。1527 加深路径的对照中，迁移子进程收到 265 字符的 `--data-dir` 并报无法打开数据库，随后才触发原 mock 的调用上限。两项都在规范短根按原命令通过。 [Hegel 定向与路径对照](npm-diagnosis/receipt.md)

两组单测快照均含最终 `expectation.mjs` 与 SHA-256 为 `28f747f1d2e00b20aaa60a2807d0eb87e451e267c3dece4acced429bd4edc5dc` 的 `expectation-compact.test.mjs`。运行期间，Lovelace 更新了两个导出审阅测试入口，单测仍使用启动时的隔离副本。 [单测源码前](../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/source-before.json) · [单测源码后](../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/source-after.json) · [差异范围](../../../../tmp/closeout-20261223/final-sol/code-refresh-20261223T003417482-215288/scope.json)

## 生成审阅定向和校正后的 Chrome 全量

| 原 TAP 编号 | Lovelace 定向复验 |
| --- | --- |
| 44 · L4 导出 | `export.browser.mjs` 1/1，退出 0，零跳过。V4 审阅先核对「角色权限速览」默认折叠，再展开并核对完整表格。随后完成导出、四账号、备份恢复和随包验收。 [L4 TAP](export-detail/aisep-export-detail-z4dB1w/export.stdout.log) |
| 58 · desktop Studio | `studio.browser.mjs` 9/9，退出 0，零跳过。V1 审阅先核对「工程详情」默认折叠，再用 Enter 展开并通过原有 64 位契约哈希断言。随后保留 Escape、试用状态和导出回执验证。 [Studio TAP](export-detail/aisep-export-detail-z4dB1w/studio.stdout.log) |

[Lovelace 回执与真实退出](export-detail/receipt.md)

经确认，08:42:54 启动第二批完整 `npm run test:browser`。快照含这两处更新和最终内核期望逻辑，并按归档哈希补入 G/H 定义。完整素材清单 SHA-256 为 `05276733310e81576663c5a362842fccf9ef0d7c089afc50e7ce0e7296232a6b`，G/H 文件另有哈希清单。 [运行事件](../../../../tmp/closeout-20261223/final-sol/browser-corrected-20261223T004221864-215680/events.jsonl) · [源码清单](../../../../tmp/closeout-20261223/final-sol/browser-corrected-20261223T004221864-215680/source-before.json) · [G/H 清单](../../../../tmp/closeout-20261223/final-sol/browser-corrected-20261223T004221864-215680/temporal-fixtures.json)

08:57:51 退出 `1`（`0x00000001`）。138 项中 137 通过、1 失败、0 跳过、0 取消。第 44 项「角色权限速览」、第 58 项「工程详情」哈希和第 127 项 G/H 写入与读回均通过。第 125 项 L5 和随包验收通过。两批均未复现 `0xC0000409`，均无本批所属残留进程。校正批结束时只有 React 样式和 `code/README.md` 与启动快照不同。批中观察到 4385 监听者更换，对应 Confucius 单独记录的 08:44 重启，回归端口守卫全程启用。 [校正 TAP](../../../../tmp/closeout-20261223/final-sol/browser-corrected-20261223T004221864-215680/50-code-browser/command.stdout.log) · [原始 stderr](../../../../tmp/closeout-20261223/final-sol/browser-corrected-20261223T004221864-215680/50-code-browser/command.stderr.log) · [退出与宿主记录](../../../../tmp/closeout-20261223/final-sol/browser-corrected-20261223T004221864-215680/50-code-browser/result.json) · [范围](../../../../tmp/closeout-20261223/final-sol/browser-corrected-20261223T004221864-215680/scope.json) · [4385 重启回执](../studio/live-4385/final/README.md)

第二批新增第 60 项红测，`studio.browser.mjs:290` 提交权限改口后等待 `.kernel-impact` 超过原 6 秒上限。失败时页面仍在浏览器检查阶段，页面错误数组为空。用例在首次比较不同身份及语言的权限影响前停止。第一批及 Lovelace 定向的这条用例均通过。 [第二批失败栈](../../../../tmp/closeout-20261223/final-sol/browser-corrected-20261223T004221864-215680/50-code-browser/command.stdout.log#L366) · [第一批此项](../../../../tmp/closeout-20261223/final-sol/run-20261223T002028412-216676/50-code-browser/command.stdout.log#L490) · [Lovelace 定向](export-detail/aisep-export-detail-z4dB1w/studio.stdout.log)

08:59:38 在新隔离系统临时目录，以原文件、原 6 秒时限和完整断言，只运行第 60 项。中英权限影响、切换身份、放弃预览和无额外写入断言全部通过，**1/1，0 跳过，退出 `0x00000000`**，stderr 为空。用例本身耗时 12.87 秒。隔离目录已回收。该次证实路径能完成，尚未定位全量时这次超时的原因。 [定向 TAP](../../../../tmp/closeout-20261223/final-sol/diagnose-preview-20261223T005904097-218620/64-permission-preview/command.stdout.log) · [命令和退出](../../../../tmp/closeout-20261223/final-sol/diagnose-preview-20261223T005904097-218620/64-permission-preview/result.json) · [范围与回收](../../../../tmp/closeout-20261223/final-sol/diagnose-preview-20261223T005904097-218620/result.json)

## 后端短根单测

08:50:15 从 `E:\af-6jbzlH\ws\code` 启动原 `npm test`，`TEMP`、`TMP`、`TMPDIR` 为 `E:\af-6jbzlH\t`，G/H 定义已按固定哈希就位。探针核对 Node 与 Windows PowerShell 的工作目录、三个临时目录变量以及带中文和空格的 `--data-dir` 参数完全相同。系统临时目录的规范长路径方案只预检，短根方案经用户授权和 Chrome 批并发执行。 [运行事件](../../../../tmp/closeout-20261223/final-sol/unit-shortroot-20261223T004945056-189368/events.jsonl) · [路径探针](../../../../tmp/closeout-20261223/final-sol/unit-shortroot-20261223T004945056-189368/long-paths.json) · [G/H 清单](../../../../tmp/closeout-20261223/final-sol/unit-shortroot-20261223T004945056-189368/temporal-fixtures.json) · [规范长路径预检](../../../../tmp/closeout-20261223/final-sol/preflight-unit-paths-20261223T004821790-217736/result.json)

08:54:55 退出 `0x00000000`。共 3,007 项，3,006 通过、0 失败、1 跳过（Windows 拒绝创建测试用符号链接）、0 取消。脚手架 1527、Studio 实例复用 2798 和冻结 G/H 两个原用例均通过。批次前后源码及状态指纹相同，隔离目录已回收。 [TAP](../../../../tmp/closeout-20261223/final-sol/unit-shortroot-20261223T004945056-189368/20-code-test/command.stdout.log) · [命令退出与跳过](../../../../tmp/closeout-20261223/final-sol/unit-shortroot-20261223T004945056-189368/20-code-test/result.json) · [范围与回收](../../../../tmp/closeout-20261223/final-sol/unit-shortroot-20261223T004945056-189368/result.json)

## 最终 React 样式快照

08:43:10 的 `kernel-workspace.css` SHA-256 为 `c3648f9e11d496a8659ad894ce303854e20348dbcd81cfba9ce9e0da49f7af65`，构建副本与 Confucius 的落盘指纹和四项目 Chrome 实收指纹一致。报销步骤首轮前后仍索引到独立证据，最终角色列与说明的现场回放另附。 [样式指纹](../studio/live-4385/final/role-layout/css-change.json) · [Confucius 实图与边界](../studio/live-4385/final/README.md) · [报销步骤前后](../visual/step-wrap/receipt.md)

`npm run build` 在最终 CSS 快照上退出 `0x00000000`。Vite 主 JS 产物 653.10 kB，gzip 204.24 kB，保留分块超过 500 kB 的构建提示。 [构建输出](../../../../tmp/closeout-20261223/final-sol/studio-refresh-20261223T004538292-214508/30-studio-build/command.stdout.log) · [构建 stderr](../../../../tmp/closeout-20261223/final-sol/studio-refresh-20261223T004538292-214508/30-studio-build/command.stderr.log) · [退出记录](../../../../tmp/closeout-20261223/final-sol/studio-refresh-20261223T004538292-214508/30-studio-build/result.json)

08:58:02–08:58:27，后端 Chrome 退出后在同一最终 CSS 快照上串行完成 `kernel-resume.browser.mjs` 和 `project-link.browser.mjs`，**18/18，0 跳过，退出 `0x00000000`**。React 构建和浏览器两条命令各实退 0。外层取证运行器因快照启动后 `code/README.md` 更新单独退出 1 并保留隔离副本。实际测试范围的生产文件和测试文件在这期间一致。 [React TAP](../../../../tmp/closeout-20261223/final-sol/studio-refresh-20261223T004538292-214508/45-studio-browser/command.stdout.log) · [浏览器退出](../../../../tmp/closeout-20261223/final-sol/studio-refresh-20261223T004538292-214508/45-studio-browser/result.json) · [外层记录](../../../../tmp/closeout-20261223/final-sol/studio-refresh-20261223T004538292-214508/result.json)

## 收尾源码范围

08:51 工作树与暂存区的 `git diff --check` 均退出 0。未跟踪的最终 CSS 相对于 `NUL` 的空白检查返回 Git 的差异码 1，stdout 和 stderr 为空。该时清单含 1,995 个工作树清单条目和 1,328 个归档条目，SHA-256 为 `457789f0476e0b66b647e2f4121b3a94f1e263bb327ff019d0d5e6d3e73484f7`，与短根单测和最终 React 启动时一致。 [范围对比和退出码](../../../../tmp/closeout-20261223/final-sol/final-static-20261223T005107880-208264/result.json)

第 60 项结束时清单 SHA-256 为 `754f1f06323edfe39ed4eba486774cbe8f418bfb493a0c2cef6150ae936133d9`。相对 08:51 的清单只有 `code/README.md` 更新。校正批和定向所用 `studio.browser.mjs` 同为 `b255b54fb833205e73d534f193dead7558300377d0f7ab0c746e572964918f92`。最终 CSS 与 Confucius 的回执一致，最终期望逻辑仍为 `7c3747d4d0cbe7db19dc2f3ab255e65d2af1933980a7b96ff91d7cca3643e344`。第 60 项副本前后指纹一致。 [最终源码清单](../../../../tmp/closeout-20261223/final-sol/diagnose-preview-20261223T005904097-218620/source-after.json) · [定向范围](../../../../tmp/closeout-20261223/final-sol/diagnose-preview-20261223T005904097-218620/scope.json)

09:01:58 再核对当前工作树，清单指纹一致，工作树与暂存区的 `git diff --check` 均实退 0。 [收尾核对](../../../../tmp/closeout-20261223/final-sol/receipt-verification.json)

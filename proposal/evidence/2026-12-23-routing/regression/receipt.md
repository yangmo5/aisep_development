# 新版全量回归回执

## 准备完成

2026 年 12 月 23 日 18:39（北京时间）完成隔离预检。正式批等待最终代码指纹与合入信号。预检执行了文件读回、SQLite 合成读写、端口守卫和空白 Chrome 页面检查。

| 检查 | 结果 |
| --- | --- |
| 规范路径 | 副本根为 `E:\AISEP_New\tmp\route-regression\w`。Node 与 Windows PowerShell 5.1 对工作目录、临时目录、含中文及空格的 60 字符 SQLite 文件路径给出相同规范路径。SQLite 关闭后以只读方式重新打开并读回。 |
| Windows | `LongPathsEnabled=1`。Node 在 281 字符路径上完成合成文本写入及读回。已放置的输入最长路径为 197 字符。正式阶段各用独立短临时目录，两条 npm 原命令沿用上轮有效的 6 逻辑处理器亲和度。 |
| 依赖与配置 | Node 24.15.0、隔离 npm 11.12.1、Chrome 159.0.8154.113、Playwright 1.65.1。两套依赖为本地复制，npm 离线。候选产品源文件在正式批开始时按指纹固定。 |
| 原件 | 按上轮已验证清单复制 1,412 个既有归档输入，共 11,291,832 字节。逐文件 SHA-256 相符。仓库根启动器 SHA-256 为 `6490f9c6cfcfb6cf13a00dec12805b6c384bc49962a1dc2d8aa9dec41082800c`。K7 历史对象已由本机 Git 仓库取入隔离仓库。 |
| 端口 | 守卫拒绝外部和受保护端口的合成请求。4388、4392、4396、4408 仅盘点监听信息，预检前后分别保持 PID 222548、235244、244016、237012。 |

[准备结果](prepared.json) · [原件与副本清单](prepared-inputs.json) · [成功探针原始输出](prepare-1798022343615/probe.stdout.log) · [端口盘点](prepare-1798022343615/result.json)

首次准备探针的 PowerShell 命令缺少换行，解析退出 1。修正本轮探针后以同一批已复制归档复验，退出 0。 [首败原日志](prepare-1798022304236/probe.stderr.log)

## B 组原批对照

B 组原批共 3,123 项，3,118 通过、2 失败、3 跳过。两项失败分别是 Windows 无效 PID 清理达到 3 秒上限、共享副本找不到仓库根启动器，B 组均已定向复验。 [B 组回执](../B/receipt.md) · [原始结果](../B/all-suite.log#L3162)

- 冻结 G 和 H 各跳过一项。测试需要归档索引及其指向的两份 `code/data/studio-probes-first-*/.../space.json`。目前根目录存在两份原定义，共享副本对应路径缺失。隔离副本已放置 31,797 字节和 33,647 字节的原定义，分别与 `layers.json` 中的钉住哈希一致，只复制定义文件。上轮规范短路径封版中，这两条原测试均通过。 [B 组两条跳过](../B/all-suite.log#L3120) · [隔离文件清单](prepared-inputs.json) · [上轮原断言通过](../../2026-12-23-workspace/regression/final-freeze/20-code.stdout.log#L18297)
- 文件符号链接用例跳过一次。合成文件探针复现 Windows `EPERM`。正式批仍执行原用例，由原断言给出实际结果。 [B 组跳过](../B/all-suite.log#L752) · [探针结果](prepared.json)

## 正式批

收到最终指纹和合入信号后，从主仓库核对最终 `code/`，固定隔离副本后依次执行 `npm run test:kernel`、`npm test`、A/B/C 联调原文件和 React 协作 Chrome 原文件。联调使用原测试的合成或归档传输。记录工作树和暂存区 `git diff --check`，各阶段核对副本读回与活树变化。定向复跑沿用正式副本并另存原始输出。现阶段的正式测试、外发模型调用及旧 G3 批次启动次数均为 0。

[准备及正式入口](../../../../tmp/route-regression/run.mjs)

## 第一版合入候选 `e26688aad39d`

18:43 核对主仓库 2,057 个文件与合入读回的完整 SHA-256 `e26688aad39d36010bc182f546eb935cb5221533e9532ca21aba8fd13ab754db` 一致，固定隔离副本。按本轮信号先运行内核和后端两条原 npm 命令。 [合入读回](../../../../tmp/swarm-work/merge-plans/plan-bb0c1c/root-readback.json) · [执行指纹](merge-e26688aad39d/source-before.json) · [事件时间线](merge-e26688aad39d/events.jsonl)

| 正式命令 | 结果 |
| --- | --- |
| `npm run test:kernel` | 947/947 通过，零跳过，退出 0，43.331 秒。 [原始 TAP](merge-e26688aad39d/10-kernel.stdout.log) |
| `npm test` | 3,129 项，3,128 通过、0 失败、1 跳过，退出 0，376.972 秒。唯一跳过为 Windows 拒绝创建测试用文件符号链接。 [原始 TAP](merge-e26688aad39d/20-npm-test.stdout.log) · [跳过原文](merge-e26688aad39d/20-npm-test.stdout.log#L4496) |
| 工作树与暂存区 `git diff --check` | 均退出 0。工作树 stderr 保留 21 条 CRLF 转 LF 提示。 [Git 原始 stderr](merge-e26688aad39d/git-worktree.stderr.log) |

前一批无效 PID 清理、根启动器复用两项，以及补齐原件后的冻结 G/H 两项，均在本次后端全量首次通过。无正式测试失败或复跑。 [PID 清理](merge-e26688aad39d/20-npm-test.stdout.log#L3350) · [根启动器](merge-e26688aad39d/20-npm-test.stdout.log#L18379) · [G/H](merge-e26688aad39d/20-npm-test.stdout.log#L18565)

18:50:34（北京时间）收尾。两阶段主树和执行输入读回均零差异，4388、4392、4396、4408 监听 PID 保持不变，未发现本批残留进程。外发模型调用及旧 G3 启动各 0 次。定向联调与前端验证留到最终合入后按实际代码差异执行。 [执行结果及 Git 核对](merge-e26688aad39d/result.json)

## 最终候选 `456b06a96fdb`

环境组合入回执和第二份零差异计划均指向 `candidate-5PgWuT`。独立核对主仓库 2,059 项的 SHA-256 为 `456b06a96fdb9ff36c47c79b64baff216ed46b1d1648a9b035bddd0bec8b5946`。相对第一版有 6 处替换、2 处新增，八项前后哈希全部与合入计划一致。北京时间 19:00:51 启动最终候选的内核回归，按同一隔离副本串行运行各组。 [合入与零差异依据](final-456b06a96fdb-full/merge-readback.json) · [逐项差异](final-456b06a96fdb-full/candidate-diff.json) · [启动记录](final-456b06a96fdb-full/events.jsonl)

四个 Studio Chrome 环境变量指向隔离归档副本。原 4387 对照、报销真实图、短需求原始对话和记分板链路分别为 21、44、31、26 项，按照原始目录逐文件核对 SHA-256。原测试再将需要的夹具放入自己的临时项目。 [四套归档清单](studio-archive-inputs.json)

首次准备比较八条清单时，新增项在一边被排到末尾，导致入口在启动任何测试前退出。两份清单统一按路径排序、保留逐项字节断言后复验通过。 [准备首败](final-456b06a96fdb/result.json)

### 最终验收结果

2026 年 12 月 23 日 19:11:32（北京时间）收口。候选 `456b06a96fdb9ff36c47c79b64baff216ed46b1d1648a9b035bddd0bec8b5946` 满足本轮交付回归条件。原批于 19:10:18 收尾，保留退出 1 及 Studio 单测首败。构建产物读回后，同一隔离副本的 Studio 单测复跑退出 0。最终 `result.json` 采纳复跑的 40 及原批其余阶段，状态为 `pass: true`。 [最终状态](final-456b06a96fdb-full/result.json) · [首跑原始结果](final-456b06a96fdb-full/result.first-pass.json) · [单测复跑结果](final-456b06a96fdb-full/after-build-40/result.json)

| 检查 | 结果 |
| --- | --- |
| `code` · `npm run test:kernel` | 947/947 通过。 [TAP](final-456b06a96fdb-full/10-kernel.stdout.log) |
| `code` · `npm test` | 3,129 项中 3,128 通过、0 失败、1 跳过。Windows 拒绝建立合成文件符号链接。无效 PID 清理、根启动器及冻结 G/H 用例均通过。 [TAP](final-456b06a96fdb-full/20-npm-test.stdout.log) · [跳过](final-456b06a96fdb-full/20-npm-test.stdout.log#L4496) · [冻结 G/H](final-456b06a96fdb-full/20-npm-test.stdout.log#L18565) |
| 路由联调定向 | 11 个原测试文件，117/117 通过。 [命令](final-456b06a96fdb-full/30-routing.json) · [TAP](final-456b06a96fdb-full/30-routing.stdout.log) |
| `route-follow-up.browser.mjs` | Chrome 2/2 通过，覆盖真实浏览器首笔写入读回、资格判断和不确定目标对照。 [TAP](final-456b06a96fdb-full/35-route-follow-up-chrome.stdout.log) |
| Studio · `npm test` | 首次 122/123。构建后复跑 123/123，零跳过。 [首败 TAP](final-456b06a96fdb-full/40-studio-test.stdout.log#L714) · [复跑 TAP](final-456b06a96fdb-full/after-build-40/40-studio-test.stdout.log#L714) |
| Studio · 全部 Chrome | 7 个浏览器文件，31/31 通过，零跳过。四个真实归档变量均生效，包括 `AISEP_COLLAB_CHAIN_ARCHIVE`。 [TAP](final-456b06a96fdb-full/50-studio-chrome.stdout.log) · [环境与读回](final-456b06a96fdb-full/50-studio-chrome.json) · [截图](final-456b06a96fdb-full/50-studio-chrome-screens/) |
| Studio · `npm run build` | 退出 0。产物留在隔离副本，4 项打包文件哈希及字节数均经读回。Vite 报告压缩后有块超过 500 kB，主 JS 为 834.69 kB，gzip 259.16 kB。 [构建输出](final-456b06a96fdb-full/60-studio-build.stdout.log) · [警告原文](final-456b06a96fdb-full/60-studio-build.stderr.log) · [产物哈希](final-456b06a96fdb-full/60-studio-build.json) |
| Studio · `npm run test:sites` | 构建后 4/4 通过，零跳过。 [TAP](final-456b06a96fdb-full/70-sites.stdout.log) |
| `git diff --check` 和 `git diff --cached --check` | 正式批和复跑均退出 0。工作树日志有 21 条 Git 行尾转换提示。 [原批检查](final-456b06a96fdb-full/result.first-pass.json) · [复跑 stderr](final-456b06a96fdb-full/after-build-40/git-worktree.stderr.log) |

**首败。** 回归入口在构建前运行了 Studio 单测。`sites-worker.test.mjs:64` 的第 119 项按原断言访问 `dist/client/index.html` 时返回 `ENOENT`。同一副本按原 `npm run build` 完成构建，逐项核对 4 份产物后，复跑完整的 Studio `npm test`，第 119 项通过。Stage 50 和 70 沿用已经通过的原批结果。复跑入口只补写本批次的 `after-build-40/`。 [新 40 JSON](final-456b06a96fdb-full/after-build-40/40-studio-test.json)

```powershell
node tmp/route-regression/run.mjs retry final-456b06a96fdb-full after-build-40 --inside 40-studio-test
```

**源与输入。** 根 `code/` 仍为 2,059 项。原批启动、固定副本后、原批结束及复跑前后的五份源码清单 SHA-256 一致，各阶段主树和隔离文件读回无差异。四份原件和隔离归档的 122 个文件在收口时再次核对，哈希一致。4388、4392、4396、4408 各监听 PID 在原批和复跑前后保持一致，两批监督进程均已结束。真实模型外发和旧 G3 启动各为 0。 [运行前清单](final-456b06a96fdb-full/source-before.json) · [复跑后清单](final-456b06a96fdb-full/after-build-40/source-after.json) · [归档输入](studio-archive-inputs.json) · [过程时间线](final-456b06a96fdb-full/events.jsonl)

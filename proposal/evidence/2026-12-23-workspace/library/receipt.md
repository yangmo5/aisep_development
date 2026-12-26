# 知识库与代码交付工作台

2026 年 12 月 23 日 · Windows · Node.js 24.15.0 · Chrome 159.0.8154.113

`KernelKnowledge`、`KernelDelivery` 已由 React 工作台引入，共用项目、请求、规则和文件选中状态。两页读取本机同源 Kernel 项目。源码从实际 SQLite 快照及有效预览链读取，历史外观按请求定位。交付继续使用原有确认动作。为了让 React 服务收到新接口，在本机桥接的白名单中加入了一条 `GET /kernel`。 [页面模块](../../../../code/studio-prototype/src/KernelLibrary.jsx) · [桥接](../../../../code/studio-prototype/local/kernel-service.mjs)

## 知识库和源码

- 全库读取清单中的 5 个实践版本与可用中英译文，共 61 条带版本的实践。4 条界面实践共用来源修订摘要。可按标题、使用条件、做法、例外和出处检索。项目时间线保留当轮送审、排除与无发送记录，按题目编号关联实答。案例故意选择与首项依据不同的选项，Chrome 同时显示实践依据和真正提交的另一项。只用契约明确引用的、可唯一对应的原话或实答建立规则入口。缺失的历史检索与归因保留为无记录。 [项目时间线](01-knowledge-timeline-1440-zh-light.png) · [实践全库](03-knowledge-catalog-1440-zh-light.png)
- `GET /api/projects/{id}/requirement-space/kernel?view=sources` 默认返回已采用版。加 `requestId` 选择该项目的实际快照或有效预览。加 `file=contract.json` 读取该文件的原文、内容摘要与规则位置。`compare=1` 返回同一白名单文件在前一修订中的文本。接口也供 DSL 使用。正常查看未改变隔离的试用 SQLite 或日志，跨项目请求、非 Kernel 项目、绝对和相对路径、试用和正式数据库、清单之外的文件和跨站请求均被拒绝。 [规则源码](02-delivery-rule-source-1440-zh-light.png) · [接口测试](../../../../code/kernel/test/kernel-library.test.mjs)
- 交付页区分工作版文件、预计随包的复用文件、实际包、工作版业务检查、精确到页面的检查、随包验收、启动和部署。包清单按固定文件列表计算契约、页面、界面资源、扩展与全包摘要。随包命令在清单吻合时记录最近一次执行结果。旧包按既有清单重算，缺少执行记录时显示无记录。启动记录只证明当时监听成功。 [窄栏检查状态](04-delivery-checks-1280-en-dark.png) · [两包对照](05-delivery-packages-1280-en-dark.png)

## 隔离执行结果

| V1 页面 | 契约摘要 | 页面摘要 | 包摘要 | 随包验收和独立运行 |
| --- | --- | --- | --- | --- |
| 用品登记 | `a45102a748cb` | `1767c0878929` | `dd790c54d34c` | 1 个独立场景、2 步及 13 项通用检查通过。Chrome 登录、保存 2、刷新读回。 |
| 我的用品 | `a45102a748cb` | `69c769c218fd` | `3f3351d5aed11` | 1 个独立场景、2 步及 13 项通用检查通过。Chrome 登录、保存 3、刷新读回。 |

HTTP 专项走现有已采用版的显式导出动作，用两个系统分配的回环端口分别启动包。正式库初始均为空，试用身份无法登录。两版在 Chrome 中另从实际导出的相同源码启动，用键盘和鼠标完成登录、写入和刷新回读。浏览器工作台取证时先只执行旧包随包验收，保留新版的未测对照。两包从不同正式库读取自己的数据。把旧页的验收记录复制到新版后，新版仍显示无验收记录。更改已导出页面字节后，旧执行记录失去关联。另一份故意写错预期的正式包实际报 `ERR_ASSERTION`，并记录验收失败。 [独立包回执](independent-packages.json) · [Chrome 记录](chrome-workspace.json) · [原外观运行](06-standalone-v1-original.png) · [调整外观后运行](07-standalone-v1-appearance.png)

实际 React 页面在 1440×900 中文浅色、1280×800 英文深色核对。通过工作台分隔条把右栏收窄至 452 px，长源码只在代码框内横向滚动。浏览期间有 7 次源码 GET、1 次知识 GET、0 次写操作、0 次构建、0 次模型调用、0 个浏览器脚本错误。返回原型发一次既有业务查询，草稿 `7` 保留。 [Chrome 记录](chrome-workspace.json)

## 测试与边界

命令从 `code/` 执行，设置 `AISEP_LIBRARY_EVIDENCE` 可输出截图与机器回执。

| 命令 | 结果 |
| --- | --- |
| `node --test --test-concurrency=1 --test-reporter=spec kernel/test/kernel-library.test.mjs` | 4 / 4 |
| `node --test --test-concurrency=1 --test-reporter=spec studio-prototype/tests/kernel-library.browser.mjs` | 1 / 1 |
| `node --test --test-concurrency=1 --test-reporter=spec kernel/test/kernel-library.test.mjs kernel/test/export.test.mjs kernel/test/export-worker.test.mjs kernel/test/domain-guard.test.mjs kernel/test/upgrade.test.mjs` | 36 / 36，包含上述 4 个专项的前一轮 |
| `node --test --test-concurrency=1 --test-reporter=spec kernel/test/studio.test.mjs kernel/test/upgrade-evolution.test.mjs agent-v1/tests/product-review-retrieval.test.mjs agent-v1/tests/first-option-attribution.test.mjs` | 80 / 80，含子测试 |
| `node --test --test-concurrency=1 --test-reporter=spec test/studio-config.test.mjs kernel/test/domain-guard.test.mjs` | 16 / 16 |
| `npm --prefix studio-prototype test` | 110 / 110 |
| `git diff --check` | 通过 |

浏览器首轮发现夹具用了错误的客户端变量名，已修正为运行时的 `aisep`。第二轮把返回原型触发的只读查询计入了知识与交付页的流量，最终分别断言两个阶段。所有测试数据、账号、确认和回执均来自隔离回放。正式部署、真人确认及根目录全量回归仍无本切片实测。现有长期运行服务未参与。

# 原型与工程规划复核 · 2026 年 12 月 18 日

[讨论板](../../plans/2026-12-18-architecture-debate-board.md#L88)记录结论与分歧。下列检索、任务图和测试使用本地代码及合成输入。没有调用 DeepSeek 生成项目，未操作真实项目数据、授予用户批准、发布或部署。原型、工程与项目理解的架构对话另计。

## 复核方法

在 `E:\AISEP_New` 用 Windows PowerShell 和 Node.js 24.15.0 执行。两个脚本直接打印结果，不覆盖历史记录。

```powershell
node proposal/evidence/2026-12-18-architecture-discussion/check-retrieval.mjs
node proposal/evidence/2026-12-18-architecture-discussion/check-task-plan.mjs
node --test --test-reporter=spec code/agent-v1/tests/development-task-plan.test.mjs code/agent-v1/tests/requirements-effect-tasks.test.mjs code/agent-v1/tests/publication-evidence.test.mjs
```

| 检查 | 观察结果 | 结论边界 |
| --- | --- | --- |
| [18 条独立输入](retrieval.json) | 16 条短实践，59 份模板，513 个条款。「不用注册的留言板」预处理后为空，「留言板，不用注册」能命中帖子与回复 | [首轮实践](../../../code/agent-v1/server/index.mjs#L4638)与[模板查询](../../../code/agent-v1/server/requirements/space/hci/rag.mjs#L150)是两条路径。查询取前四条便于观察，未证明模型接收了它们 |
| [四个手工上下文](retrieval.json#L177) | 首次为空的社团开销，过滤后仍为空。按带单位的字段重选，元命中金额实践，积分不命中 | 手工对照不等于模型首轮能准确提取，未修改旧项目的绑定 |
| [三版作品目录](task-plan.json) | 20 个任务变为 21 个，再调整会员价舍入方式仍有 21 个。最后一次改动，16 个任务列入失效，5 个未受影响。存储和新增的实现可候选复用，链接检查也被列入失效 | [检查定义](../../../code/agent-v1/server/engine2/development-task-plan.mjs#L312)依赖查询和应用文件，重新核对有依据。16 个任务失效不等于需要 16 次模型调用。三版都为 `executionScheduled=false`，影响报告没有授予执行权 |
| [定向测试](planning-checks.log) | 32 项通过，0 失败，0 跳过。覆盖依赖环、数据和查询变更、缺少检查器、独占资源、旧回执和发布前校验 | 使用工程夹具和测试替身，部分测试实际读写隔离副本。未实现或验证 v2 的动态调度，未跑全套测试 |

## 对话和独立判断

[第二题三轮](topic-2-dialogue.json)与[第三题三轮](topic-3-dialogue.json)都由同一工作目录和同一 Antigravity CLI 会话的 `gemini-4-carbon-high` 回答。文件保留每轮问题、回复和 CLI 返回状态。会话累计计数不能相加，单轮收费未知。第一题早期回复有一次超时，不纳入这两题的六次成功记录。

12 月 17 日确实在副本上做过[旧库升级演练](../2026-12-17-engineering/receipt.md#L176)。第三题首轮对缺口的说法已在第二轮更正。能否动态插入新工作、是否值得拆分执行者、能不能保持不停机，都没有在本轮实验中得到证明。

<a id="current-understanding"></a>

## 追加复核 · 项目理解中的限制能否看见

[第四题三轮对话](topic-4-dialogue.json)沿用同一目录、同一会话的 `gemini-4-carbon-high`，三轮成功。模型提出的样例和测试建议没有作为用户批准。调用只计入设计讨论，时间取自提问与回复的落盘时刻，CLI 返回的累计读数不作逐轮用量相加。

在仓库根目录执行以下命令。第一个脚本需要 Node.js 能加载 Playwright，环境变量 `AISEP_CHECK_BROWSER` 可指向已安装的 Chromium 可执行文件。本轮使用 Chromium 147.0.7727.15。

```powershell
node proposal/evidence/2026-12-18-architecture-discussion/check-understanding.cjs
node --test --test-reporter=spec code/agent-v1/tests/trial-guide.test.mjs code/agent-v1/tests/transfer.test.mjs code/agent-v1/tests/review-revisions.test.mjs
```

[浏览器检查](check-understanding.cjs)在 380 像素宽的容器中挂载现有[项目理解组件](../../../code/agent-v1/ui/studio/project-summary.js#L34)，输入合成的成员、发布和回复定义，依次模拟新增限制、带限制的当前版、移除限制预览、返回原版。[输出](understanding.json)显示新增时有一行标记，移除时该行直接消失，零行标记，返回后原文恢复。这里检查 DOM 文本及变更标记，未通过完整 Studio 操作、未实发回复，未验证真人能否识别。三个既有测试文件合计 19 项通过，零失败、零跳过，不能用这些测试证明已经补上移除提示。

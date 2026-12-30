# Q-board 独立验收回执

2026-12-30，UTC+08。冻结工作区的一次真实 Studio + DeepSeek Flash + Chrome 合成试验。**L0 未通过，L1/L2 未发送、未测。** 基本发布和跨身份读取可用，但题卡没有询问冻结案例要求的发布与可见范围；项目理解所展示的纯空白拒绝规则没有落实，唯一一次自然纠正也未能生成有效版本。已打开的另一访问者页面在本次观察窗口内没有自动显示新留言，刷新后可读。以上是一次试验，不代表总体成功率。

## 测试边界和项目

- 首句严格为「我想做一个轻量的留言板软件。」；未向模型提前提供 L1/L2。真实问题只有「留言发布后，是否在留言旁显示当前使用者的名称或身份？」模拟者选了「显示当前使用者的名称或身份，便于区分发布者」。冻结用例要求追问的“谁能发布、发出后谁能看到”均未问；预设答复「任何人都能发，所有人立即可见。」因此**没有提交**。草案和 V1 采用共享可见的理解，是系统推断，不是用户回答。
- 本机实际项目：[打开隔离留言板](http://127.0.0.1:4763/?project=p_20261229_f0e090)。服务 PID 46140，独立端口 4763；数据在 `E:/AISEP_New/tmp/goal-20261230/board/studio/`。打开项目后可切换“陈晨”查看纠正失败和草稿；全新浏览器上下文中仍可从开发者版“执行”查看失败轮次。当前 V1 中 #1 为「大家好」、#2 为三个空格、#3 为「下午见」，均为合成试用数据。
- Chrome 为本机安装版，经 Playwright 使用隔离 profile，headless，1440×900。交互、回答及试用身份均由脚本模拟；不是用户批准。未导出、部署、推送、调用外部 Harness 或修改产品代码。项目按 Studio 标准 `loadEnvFile` 读取原配置；未手工打开、打印或复制配置文件。只写本任务的两个指定目录。
- 已运行的源码和依赖为 [snapshot-02](../../../../tmp/goal-20261230/board/snapshot-02/)，来源包括当前未提交和未跟踪代码，HEAD 仅作基准：`50e1bd268aafc73d7be2431ec47246a26f5fe177`，Node `v24.15.0`。源码冻结窗口 03:23:40–03:23:41，805 个源码文件、11,568 个安装依赖文件，逐项复算均一致。测试后再次校验 12,373 个冻结文件，0 项变化。首轮冻结时发现 3 个并行文件变化，已保留 [失败清单](snapshot-manifest.json)，未用于验收。[实际清单](snapshot-manifest-02.json)、[重点哈希及复验](snapshot-verification.json)，清单本身 SHA-256 为 `5c57f2f67b125acceed1e75dd1340135477bb618ea149ada6f0c0af580773f8d`。排除 `.env*`、`code/data` 和缓存；运行时新增缓存不在冻结文件清单中。

## L0 真实过程和独立观察

| 检查 | 实际结果 | 证据 |
| --- | --- | --- |
| 关键澄清 | 只问发布者名称/匿名；未问发布与读取范围。模拟者按实际题卡选显示名称 | [题卡](02-l0-clarification.png)、[实答](03-l0-answer-selected.png) |
| 首版与一次发布 | 用户版 V1 可交互；甲林夏发布「大家好」，成功显示编号 #1、正文及发布者 | [首版](04-l0-v1-ready.png)、[发布结果](08-l0-message-created.png) |
| 另一身份同条读取 | 乙陈晨在同项目读到 #1 和详情；刷新后仍在。全新浏览器上下文也以乙身份读到同一条记录 | [乙读取](10-l0-second-actor-read.png)、[详情](11-l0-second-actor-detail.png)、[刷新](12-l0-after-refresh.png)、[独立上下文](28-fresh-context-second-actor.png) |
| 真正空字符串 | UI 提交被 HTML `required` 拦截，列表保持 0；补充经真实试用桥接提交空字符串返回 `GUARD`，写入前后相同。桥接检查不是 UI 手势 | [表单](06-l0-empty-rejected.png)、[桥接记录](bridge-check.json) |
| 纯空白 | 项目理解将“去掉首尾空白后为空则拒绝、提示并保留输入”列为**暂定默认**。乙输入三个空格后却成功保存 #2，输入框关闭，列表和总数增加 | [展示的默认](15-l0-understanding-expanded.png)、[保存结果](21-l0-whitespace-result.png) |
| 已打开的另一页面 | 全新上下文乙先看不到「下午见」；甲发布 #3 后，乙页面约 15 秒时仍未出现；乙刷新后能读到相同 #3 和详情 | [乙前](30-l0-b-before-next-record.png)、[甲发布](32-l0-a-next-record-created.png)、[乙未刷新](33-l0-b-before-refresh.png)、[乙刷新](34-l0-b-after-refresh.png)、[乙详情](35-l0-b-new-record-detail.png) |
| 用户理解、规格和执行 | 用户理解展示共享操作与暂定空白规则；开发者规格的守卫只判断长度大于 0，执行区显示契约、页面及验收阶段；“独立验收 4/4”覆盖不到纯空格 | [理解](15-l0-understanding-expanded.png)、[规格](18-l0-developer-spec-loaded.png)、[执行](19-l0-developer-execution.png)、[对照产物](../../../../tmp/goal-20261230/board/studio/projects/p_20261229_f0e090/kernel/632348b7-1d8b-4763-b3c7-efda269c9502/comparison.json) |

“立即可见”需分开看：在同一页面内发布者立刻读到自己的新记录；已经打开的另一浏览器页面在本次约 15 秒观察期间未自动更新，但刷新后可见。系统未就公开范围获得实际回答，且这里只验证两个试用身份，不能证明任意真实访客的访问权限或网络推送能力。原 L0 空字符串拒绝成立；纯空白是用户界面自己明确展示的额外默认规则反例，并非冒充原话已指定。

## 第一次可见分歧与纠正

1. 首轮 [product-draft.md](../../../../tmp/goal-20261230/board/studio/projects/p_20261229_f0e090/kernel/139aec84-f78a-436a-9d67-1427808730d5/product-draft.md) 将空白处理列为待定；[intake.json](../../../../tmp/goal-20261230/board/studio/projects/p_20261229_f0e090/kernel/139aec84-f78a-436a-9d67-1427808730d5/intake.json) 将拒绝纯空白标为可撤销默认，[request.json](../../../../tmp/goal-20261230/board/studio/projects/p_20261229_f0e090/kernel/632348b7-1d8b-4763-b3c7-efda269c9502/request.json) 的 brief 也保留了该条件。
2. [首版契约模型原始输出](../../../../tmp/goal-20261230/board/studio/projects/p_20261229_f0e090/kernel/8268c0a5-ff28-428b-9023-04210f845b9e/raw/01.txt)和最终 [contract.json](../../../../tmp/goal-20261230/board/studio/projects/p_20261229_f0e090/kernel/632348b7-1d8b-4763-b3c7-efda269c9502/contract.json) 的守卫相同：`len(content) > 0`，所以三个空格通过。这是已保留产物中首次可见的条件丢失；没有保存完整模型网络请求，不能断言模型实际收到的每一段提示，也不能仅凭此次结果锁定提示或解析模块为根因。
3. [expectation-input.json](../../../../tmp/goal-20261230/board/studio/projects/p_20261229_f0e090/kernel/632348b7-1d8b-4763-b3c7-efda269c9502/expectation-input.json) 有原话、角色、实体、命令及查询摘要，未包含 brief 中的纯空白默认；[expectations.json](../../../../tmp/goal-20261230/board/studio/projects/p_20261229_f0e090/kernel/632348b7-1d8b-4763-b3c7-efda269c9502/expectations.json) 的四个场景覆盖共享读取、缺失字段和 `null`，没有纯空格。因此界面显示的 4/4 只能证明所列场景的结果，不证明该默认规则落实。另有契约自带空字符串场景；两种检查均不能代替上述真实跨浏览器反例。
4. 唯一一次自然纠正为「刚才只输入空格也发出了一条空留言。正文只有空白时不要发布，提示我补充内容并保留输入。」系统未再提问，两次契约模型调用分别生成 `trim` 和 `matches`，均被校验器作为未知运算符拒绝，HTTP 409、`CONTRACT_INVALID`；未产生可采用的候选或 V2。[第一次失败](../../../../tmp/goal-20261230/board/studio/projects/p_20261229_f0e090/kernel/b3f40609-a973-416c-93b0-9a8af3eb3c9d/contract-failure-1.json)、[重试失败](../../../../tmp/goal-20261230/board/studio/projects/p_20261229_f0e090/kernel/b3f40609-a973-416c-93b0-9a8af3eb3c9d/contract-failure-2.json)、[用户错误页](24-l0-correction-error-details.png)、[开发者执行](29-correction-developer-execution.png)。当前运行时表达式确无这两个运算符；本次没有生成可验证的替代方案，不能据此断言系统完全无法表达该规则。
5. 失败后 V1 和记录保留，刷新后纠正草稿仍在乙身份下；独立浏览器上下文的开发者执行区可看到失败轮次，但普通用户页在新上下文未显示该错误或草稿。[刷新证据](25-l0-after-failed-correction-refresh.png)、[新上下文执行](37-fresh-context-developer-failure.png)。

首版实际链路为：Studio 对话 → 同源 `kernel-trial` → `productDraft` / `productReview` → 题卡实答 → `contract` → 程序核验与 `expectation`、`ui` → 原生 P 页面。实际 UI 产物标记 `native: true`。这些步骤及结果见 [执行截图](19-l0-developer-execution.png)、[调用账本汇总](usage-final.json) 和隔离项目产物；模型/程序阶段完成不等于用户确认或独立验收全部通过。

## 模型用量和等待

| 阶段 | 真实调用 | 输入 tokens | 输出 tokens | 合计 | 模型耗时合计 | 墙钟等待 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 首句至题卡：productDraft + productReview | 2 | 2,325 | 5,046 | 7,371 | 20.373 秒 | 20.445 秒 |
| 实答至 V1：contract + expectation + ui | 3 | 12,975 | 16,147 | 29,122 | 47.696 秒 | 45.945 秒 |
| 一次纠正：contract + 一次内部重试 | 2 | 5,162 | 9,193 | 14,355 | 32.504 秒 | 32.538 秒 |
| 合计 | 7 | 20,462 | 30,386 | 50,848 | 100.573 秒 | 分阶段计；不含模拟者思考与切页时间 |

所有账本调用标记 `live`，模型 `deepseek-flash`；token 均有记录，重试 1 次。模型耗时是调用时长相加，存在并行，不能当墙钟。实际计费金额和缓存拆分未知。V1 时 5 次，纠正后 7 次；后续试用、刷新、身份与视图切换、新浏览器上下文及离线回放后仍为 7 次。未执行只读自然语言提问，未测其是否引发模型调用。

## 可复验入口与限制

```powershell
node E:/AISEP_New/proposal/evidence/2026-12-30-goal/board/verify-snapshot.mjs
node E:/AISEP_New/proposal/evidence/2026-12-30-goal/board/verify-recorded.mjs
node E:/AISEP_New/proposal/evidence/2026-12-30-goal/board/replay-v1.mjs
node E:/AISEP_New/proposal/evidence/2026-12-30-goal/board/summarize-usage.mjs E:/AISEP_New/tmp/goal-20261230/board/studio/projects/p_20261229_f0e090 E:/AISEP_New/proposal/evidence/2026-12-30-goal/board/usage-final.json
```

前两条核对快照和已有证据，预期退出 0；第三条在内存中用真实 V1 契约重现失败，因纯空格未被拒绝而**预期退出 1**，结果写入 [offline-replay.json](offline-replay.json)，不调用模型、不改试用数据。浏览器每一步的实际代码和时间在 [commands.jsonl](commands.jsonl)，响应及截图索引在 [events.jsonl](events.jsonl)，[driver.mjs](driver.mjs) / [browser-harness.mjs](browser-harness.mjs) 为交互驱动；真实重新生成会再次计费，且模型输出不保证相同，不能把离线回放当作另一次真实模型试验。

L1、L2、只读问答、正式应用导出和真人批准均未测。下一步应先处理“展示的暂定条件如何进入契约与验收”和“自然纠正使用受支持的表达或明确暴露不可表达”，再在新快照下复测 L0；通过后才继续阶梯。跨浏览器自动更新是否属于正式实时要求，应结合实际确认的业务选择另行判断。

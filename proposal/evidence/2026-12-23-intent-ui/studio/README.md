# 隔离 Studio 实验路径

本目录保存 `frame`、`advice`、`points` 的既有回执，以及 `shipment`、`practice`、`lab`、`expense`、`tools` 五个原型。稳定脚本位于上一级目录，后续运行不依赖 `tmp/intent-ui` 中的脚本副本。

- 启动器为 `../studio-launch.mjs`
- 归档模块为 `../studio-archive.mjs`
- 运行器为 `../studio-run.mjs`
- 离线测试为 `../studio-run.test.mjs`
- 实验数据根为 `E:/AISEP_New/tmp/intent-ui/studio`
- 进程记录为 `../studio-process.json`
- 启动日志为 `../studio-launch.jsonl`
- 每题进度日志为 `./logs/studio-progress-<case>.jsonl`

稳定运行器会把新的进度日志写入本目录。稳定启动器优先读取本目录的进程记录，并兼容读取旧的 `tmp/intent-ui/studio-process.json`，以便接管当前仍在运行的隔离实例。

离线测试命令如下。

```powershell
node --test --test-concurrency=1 --test-reporter=spec proposal/evidence/2026-12-23-intent-ui/studio-run.test.mjs
```

查看当前实例使用如下命令。

```powershell
node proposal/evidence/2026-12-23-intent-ui/studio-launch.mjs status
```

当前证据目录如下。`logs/` 保存五个项目的进度日志。

- `./frame/`，画框首轮原型
- `./advice/`，既有建议项目
- `./points/`，既有失败项目
- `./shipment/`，`p_20261222_5a952a`，已归档为 `prototype`
- `./practice/`，`p_20261222_e666f0`，已归档为 `prototype`
- `./lab/`，`p_20261222_688b56`，已归档为 `prototype`
- `./expense/`，`p_20261222_760775`，已归档为 `prototype`
- `./tools/`，`p_20261222_8ca01e`，已归档为 `prototype`

`lab` 和 `expense` 的答复以服务器终态 `turn.json` 和 `inspection.json` 为准。两次客户端连接都中断并缺少 `result.json`，服务已保存对应 V1。五项已归档用量合计 34 次模型调用、571,934 tokens。货币费用未知。

## 下轮复验

2026 年 12 月 23 日 04:35（UTC+8）只读确认，4385 的 `/` 返回 React 的 `#root` 和 `/src/main.jsx`，服务进程为 `210504`。此前检查的 13 个已知请求均返回 `running:false`，全局 `writesInFlight` 仍为 3。启动器的计数在 HTTP 响应 `finish` 时递减，客户端中断后可能残留。当前保留原进程与原项目。

- [现有 React 入口](http://127.0.0.1:4385/)
- [下一轮任务](../studio-tasks.md)已登记 `points-r2`、`lab-r2`、`advice-r2`，可用运行器 `prepare` 离线列出。案例名固定证据目录。运行器创建时从原话生成项目初始标题。
- 三个案例等待新版工作台启动指令。当前已创建项目数和已发送请求数均为零。独立判据与首轮原话分开。

## 新一轮 React Studio（实例 7b26d765-328b-4fb6-a904-84c371d5560e）

`points-r2`、`lab-r2`、`advice-r2` 使用的旧隔离服务为 `127.0.0.1:4385`、Node PID `209504`，数据根为 `E:/AISEP_New/tmp/intent-ui/studio`。旧实例在三项回执归档后才被安全排空。

- `points-r2`，`p_20261222_e7e98e`，已按唯一新题卡答复一次，选择左右两侧比分同时清零，答复后为 `prototype`，V1 可供测试者使用。答复请求为 `4900d975-8308-4849-b331-5d6af4f0b227`，4 次模型调用，49,234 tokens。
- `lab-r2`，`p_20261222_88c2a6`，已按两道新题各答复一次。选择设备管理员维护仪器清单、端点相接不算撞期。答复请求为 `7763cf33-3191-41f8-9148-26ca0e6ab1ae`，以 `UI_INVALID`（HTTP 409）失败，保留首败和完整原始回执，不重发。该请求内部先出现 `back_to_back_allowed.initial.reservation.start` 声明不合法，随后两次 UI 输出因长度截断，最终没有产生可安装的 UI 回执。8 次模型调用，218,052 tokens。
- `advice-r2`，`p_20261222_a98a7a`，已创建并按唯一新题卡答复一次，选择系统保留提交者关联但主持人任何可见位置不显示作者身份。答复后为 `prototype`，V1 可供测试者使用。答复请求为 `da79f6d4-45e2-422e-bbf9-7eee71ea404b`，4 次模型调用，60,911 tokens。

三项答复均为隔离实验的合成答复，归档中的 `simulatedAnswer` 不代表真人批准。`lab-r2` 的失败未触发重试，`points-r2`、`advice-r2` 的原始 `intent.json`、模型原文、`turn.json`、`inspection.json` 和 `receipt.json` 均保留。

### 4385 浏览器只读核验

2026 年 12 月 23 日在同一隔离服务上完成 `points-r2`、`lab-r2`、`advice-r2` 的最小真实浏览器链路检查，结果见 [browser-check-4385-r2.json](browser-check-4385-r2.json)。

- `points-r2` 的项目理解 V1、独立验收 5/5 和记分板原型均可读，清零按钮在初始零分状态按页面规则禁用。
- `lab-r2` 的原话和两道题卡可读，失败后仍停留在确认需求页，未出现答复后原型。
- `advice-r2` 的项目理解 V1、独立验收 4/4 和匿名意见表单均可读。
- 本次页面读取未点击业务命令、未提交答复、未调用模型。浏览器控制台没有 error 或 warn。

## points-r3 首轮（新实例）

2026 年 12 月 23 日在新版隔离实例 `ad9ce3e3-b2a2-4d5d-9399-5338f64b2794` 上完成一次真实首轮生成。实例 PID `169680`，端口 `127.0.0.1:4385`，数据根仍为 `E:/AISEP_New/tmp/intent-ui/studio`。源码指纹已更新，首轮使用 `gpt-6.2-sol` 协作配置下的既有 Studio DeepSeek Flash 产品调用，未发送答复。

- 项目 ID 为 `p_20261222_5a5c8e`，首轮请求为 `622d3515-fb2e-4dd8-b71b-f27d71f57b38`，状态 `clarification`。
- 题卡主动询问本局结束、胜负和后续得分。AI 推荐首项明确写出 11 分制、领先 2 分、10 平后需净胜 2 分以及终局锁分。
- 题卡没有把推荐项写成已选，项目仍等待用户答复。
- `productDraft` 把“没有上限，也不封顶”写进业务理解，并把该分歧列为无需首次决定。`brief` 本身没有直接写入胜负或锁分规则，但这段 draft 仍然把未提及的胜负处理提前推成了自由累计，属于尚未完全修好的残留误判。
- 本轮 2 次模型调用，已知 4,726 tokens，原始 `raw/01.txt`、`raw/02.txt`、`usage.jsonl`、`turn.json` 和 `receipt.json` 均已归档。

当前新实例核对为 `writesInFlight=0`、`disconnectedWritesInFlight=0`、`releaseJobsInFlight=0`、`closing=false`。points-r3 没有答复请求。

## points-r4 首轮（新提示复验）

4385 已加载新源码实例 `f3bc1d08-74a6-43cb-a837-eda45047d00b`，PID `188876`，端口 `127.0.0.1:4385`，数据根仍为 `E:/AISEP_New/tmp/intent-ui/studio`。

- 项目 ID 为 `p_20261222_574812`，首轮请求为 `0a523bf4-a8a1-48dc-88c2-fbd7769e3d6e`，状态 `clarification`。
- `brief` 只描述左右加分、比分显示和重新开局，没有把未提及的胜负处理写成确定规则。
- 题卡主动询问一局结束、胜者和终局后能否继续加分，推荐首项包含 11 分制、10:10 后领先 2 分和终局锁分，推荐项没有写成已选。
- `productDraft` 已不再把“没有上限”“不封顶”或“不判胜负”写成主流程事实，但在“待确认分歧”中仍列出“双方一直加到用户自己停”的无依据候选分支。按严格的草案禁写验收，这一处仍失败，已保留原始回执供提示链继续修正。
- 本轮 2 次模型调用，已知 6,622 tokens。原始模型输出、`usage.jsonl`、`turn.json` 和 `receipt.json` 均保存在 [points-r4](./points-r4)。

本轮未发送答复，服务端核对为 `writesInFlight=0`、`disconnectedWritesInFlight=0`、`releaseJobsInFlight=0`、`closing=false`。

## 4385 两项实测

意见箱 `advice-r2` 的两笔合成意见已提交并做成员、主持人和返回字段对照。乒乓球记分器 `points-r5` 的原题卡已按原文提交一次模拟回答，生成 V1 后完成两局按钮实测。新答复归档在 `points-r5-live`，与原题卡指向同一现有项目。可试链接、两种窗口截图、实发用量、请求和失败情况见[本轮回执](live-4385/README.md)。

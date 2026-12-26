# C 组协作运行记录回执

2026 年 12 月 23 日，隔离开发副本内完成。`route-turn.test.mjs` 原断言收到 `commands.create`。`studio-turn-note.test.mjs` 原断言收到两个实际前序 ID，分别是旧行为保留核验和最终页面任务。组间接口见 [C 组接口](interface.md)。

## 实测

| 运行 | 结果 | 覆盖 |
| --- | --- | --- |
| [A/C 与 D 回放定向](a-c-integration.txt) | 33 通过，退出 0 | 同一组输入文件在执行前后指纹一致。核对公开原因和产物、已核验的规则指向、依赖和父边、并行任务、失败重规划及失效前后回放。 |
| [C 与既有用例定向](c-focused.txt) | 69 通过，退出 0 | 新建和已有项目只读 GET，执行中、成功、失败、同 ID 重试、重开、非正常进程退出、旧 transcript 和 progress 客户端、用量与档位、确认后导出和失败阻断。 |

共享首轮回执中的 `public replan reasons and artifact names` 已复验通过。保留 `STYLE_REPLAN` 等实际发送值，也接受 `STYLE_FALLBACK` 等通用枚举。A/C 联调曾因过宽的规则名降级丢失 `commands.create`。现在 A 只传本轮已独立核验的 `verifiedRuleRefs`，C 将已验证引用保存到决定及同一轮的许可元数据，普通 GET 和重启读取给出一致结果。早期决定仍保留当时所知的规则类型。[共享首轮失败](../serve/shared-focused-01.txt)

模型测量用替身或归档。无 `modelClient` 注入的 Studio HTTP 用例接管 `fetch`，实际经过服务器的默认模型入口、调用计量及失败处理，外部模型请求数为零。导出由脚本确认，覆盖原确认、当前版本、会话及原有导出防线。未跑整仓，也未在 C 组执行实模或正式部署。

## 工作文件

- Studio 的 GET 路由、KernelTrial 生命周期及模型调用计量。 [index.mjs](../../../../tmp/swarm-work/code/agent-v1/server/index.mjs) · [kernel-trial.mjs](../../../../tmp/swarm-work/code/agent-v1/server/core/kernel-trial.mjs) · [usage.mjs](../../../../tmp/swarm-work/code/kernel/gen/usage.mjs)
- 运行持久化、决定来源和失效事件。 [kernel-orchestration.mjs](../../../../tmp/swarm-work/code/agent-v1/server/core/kernel-orchestration.mjs)
- C 组独立回归。 [HTTP 与集成](../../../../tmp/swarm-work/code/kernel/test/kernel-orchestration.test.mjs) · [记录与重启](../../../../tmp/swarm-work/code/kernel/test/kernel-orchestration-ledger.test.mjs) · [失效与公开词表](../../../../tmp/swarm-work/code/kernel/test/kernel-orchestration-supersession.test.mjs)

C 组只在隔离副本写入工作文件。本次取样时，根目录已包含部分同版文件，但根目录的 `pipeline.mjs` 仍缺契约回调。联调以隔离副本的指纹为准。

## 4388 依赖图补测

[4388 原实跑记录](../serve/live-run-BS81Za/observation-2026-12-23T10-04-20-462Z.json) 中 `verify` 和 `render` 同时在途，两个任务的 `dependsOn` 均为空。A 在解析、检查并保存契约后调用 `acceptContract(callId)`。记录由实际采用的模型回复指向 `contract.json`，再由产物指向两个任务。首装等待核验和最终页面两个节点，既有项目的预览等待行为保留核验和最终页面。

| 运行 | 结果 | 验证 |
| --- | --- | --- |
| [A 接入前的定向首败](contract-graph-before-a.txt) | 退出 1 | 两支工作已启动，缺少契约产物节点。 |
| [同一副本的定向合跑](contract-graph-focused.txt) | 37/37，退出 0 | 初次 `productDraft` 无效时只连到实际采用的第二份回复。两支任务在途时可从 GET 看到共同前序，完成后首装有两条前序。原规则引用、预览、失败重规划、失效回放、旧客户端和导出断言保留。 |
| [4388 原回复回放](contract-graph-replay.txt) | 通过，退出 0 | 在隔离 V1 中使用三份已归档回复。D 使用的图逻辑在同一帧显示两支任务正在执行，三条依赖分别连接作者、契约和两项任务。最终预览依赖 `preserve` 与 `render`。 |

两次运行的 18 个相关文件在前后取样中指纹一致。回放从仓库根目录运行 `node proposal/evidence/2026-12-23-routing/C/replay-4388.mjs`，外部模型调用为零。原 4388 服务与项目数据只读，等待协调组在合入候选上重新实发。 [回放脚本](replay-4388.mjs) · [来源指纹](contract-graph-sources.sha256)

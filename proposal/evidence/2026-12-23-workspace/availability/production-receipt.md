# 生产契约校验中的可点击目标

2026 年 12 月 23 日 · GPT-6.2 Sol Max · 本轮实发 0 次

原 B 归档在 31 项自测全部成功后，生产生成现在返回 `TARGET_CAPABILITY_MISSING`。同一条调用链使用既有唯一一次契约纠正接收 D，保留原场景、初值及全部 31 项断言。D 直接提交一次即通过。诊断各给出一条可复现的移除、选择和取消路径，列明场景、身份、读与写的步号、目标键以及每条同实体查询缺的入参。 [生产回放](production-archive-01/production.json) · [原始失败稿及诊断](production-archive-01/B-to-D/contract-failure-1.json)

## 生效范围

- `generateCandidate.check()` 在现有回放成功之后、处理 labels 之前读取回放报告。只有原场景的原生目标命令已经成功，同一身份读过该实体的明确 `_id`，读写之间没有成功写入，查询缺的参数与本次提交一致，且这一身份的所有可能授权查询都仍缺必填入参时，才报告目标无法进入 `caps.ids`。运行时的能力查询具备目标键和声明默认值。B 中的目标只能通过还需额外参数的读取路径授权。该检查使用已执行的读、写及断言结果，额外场景执行 **0**。 [检查实现](../../../../code/kernel/gen/action-availability.mjs#L22) · [生产接入](../../../../code/kernel/gen/pipeline.mjs#L577) · [现有能力投影](../../../../code/kernel/runtime/runtime.mjs#L280)
- 裸提交、另一身份的读取、成功写入前的旧读取、已拒绝的操作以及只由 `extern` 实现的读或写均不足以触发诊断。只要有一条参数可用的读取路径，就保留其可能性，包括依赖默认值、只投影业务字段或有 `extern` 的读取。可调用的查询仍需实际满足行条件才能列目标，这个分支和其他未执行路径留给后续实测。界面最终是否渲染正确按钮继续由浏览器验收。 [反例与边界测试](../../../../code/kernel/test/action-availability.test.mjs)
- 唯一纠正轮复查原有场景。原 B 重交仍返回 `TARGET_CAPABILITY_MISSING`；移除场景或删除原场景的读步骤返回 `TARGET_AVAILABILITY_SCENARIOS_CHANGED`。首败以原有 `contract-failure-1.json` 保存。首次接入前的红测和上一轮已安装但无按钮的反例均已保留。 [接入前红测](production-first-failure.tap) · [上一轮实际浏览器反例](chrome-control-Mlk2g6/chrome.json)

## 产品与浏览器复跑

三项均用固定响应从实际 Studio 试用生成入口装成 V1，并在 Chrome 用真实接口操作。纠正组的第一次契约缺单号授权读取，第二次补齐后页面在活动 1 显示两条可移除记录，活动 2 的目标留在对应页面。点击编号 2 后发送 `{pollId: 1, entryId: 2}`，得到 HTTP 200 并读到记录消失。两份原固定页面继续完成此前的操作、读回及拒绝无写入。 [浏览器回归 3/3](production-browser-01/browser.tap) · [纠正组点击](production-browser-01/chrome-recovered-BSmWb0/chrome.json)

| 工作版 | 原自测 | 独立逐步验收 | 可复用产物 |
| --- | ---: | ---: | --- |
| 投票 | 9/9 | 37/37 | [V1](production-browser-01/chrome-poll-Z6Y5uE/work-version.json) · [点击日志](production-browser-01/chrome-poll-Z6Y5uE/chrome.json) |
| 盘点 | 9/9 | 23/23 | [V1](production-browser-01/chrome-stock-CyrIEj/work-version.json) · [点击日志](production-browser-01/chrome-stock-CyrIEj/chrome.json) |

Kernel **853/853**。本切片单测含在其中，共 **9/9**。共享工作树的 `npm test` 为 **3019/3035 通过，14 失败、1 超时取消、1 跳过**。未通过项均位于 `agent-v1/tests`。首项为应用脚手架未按时输出就绪行，其余涉及桌面效果观测、预检、进程清理和生成应用执行，完整原因已保留。本切片在全量中也通过。本轮浏览器用隔离试用数据，无真人确认。 [Kernel 回归](production-kernel-01.log) · [全量日志](production-full-01.log)

## 盘点制页两次截断的来源

Studio 经 `generateUi` 的既有一次纠正流程调用 Kernel 用量计。用量计取 `min(剩余预算, 32768)`，模型客户端把结果写入非流式 `/chat/completions` 请求的 `max_tokens`。两笔账本都记录请求上限 **32,768**，响应都以 `length` 截断。首绘用 `reasoning_effort=high`，截断纠正切到 `low`，上限保持相同。用归档响应及本地 `fetchImpl` 复跑了当前请求序列，截获两笔同样的上限和档位，校验器收到 HTML 之前流程就以 `OUTPUT_TRUNCATED` 结束。 [用量计](../../../../code/kernel/gen/usage.mjs#L130) · [请求体](../../../../code/agent-v1/server/model.mjs#L313) · [实模账本](live-stock-01/answer.json) · [离线请求复跑](production-clipping-01/transport.json)

| 盘点制页 | 输入 tokens | 完成 tokens | 其中推理 tokens | 完成减推理 | 归档 HTML 字节 | 调用时间 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 首绘 high | 5,300 | 32,768 | 32,768 | 0 | 0 | 147.765 秒 |
| 纠正 low | 5,343 | 32,768 | 29,547 | 3,221 | 9,845 | 248.985 秒 |

两次制页的推理共占 **62,315 / 65,536** 完成 tokens，约 **95.1%**。表中的差额由账本相减得出，实际内容长度另按原始文本字节计量。`low` 压缩了推理，仍只留下 3,221 个完成 tokens 给其余内容。投票契约首稿是同样的上限，32,768 个完成 tokens 全部报为推理，归档输出为空。 [盘点实模账本](live-stock-01/answer.json) · [投票实模账本](live-poll-01/answer.json)

## 可执行的后续改法

1. 制页复用已验契约、宿主 CSS、能力绑定和固定的成功与拒绝呈现，缩小模型必须完整输出的 HTML。优先保留首笔动作、所选父对象、合法目标与读回，代码通过现有校验后再进入浏览器验收。使用当前归档先比对页面生成输入大小、实际 HTML 大小和同一组业务结果。
2. 单独验证制页的推理预算。若模型接口支持独立限制推理，给正文保留可测的份额；否则用既有纠正机会比较简化制页输入和更低推理的效果。以 `finish_reason`、完成与推理 tokens、安装、实际点击、读回和拒绝无写入一起判定。此前关闭推理的页面有业务与绑定缺项，复测须保留这些检查。 [既有关闭推理对照](../../2026-12-23-intent-ui/visual/render-recovery/receipt.md)
3. 只有当完整页面在推理受控后仍需要更多正文时，再评估只提高制页单次上限的成本与运行时间。保留同一份契约与独立预期做对照。本轮产品配置保持原值，这些改法尚未实模验证。

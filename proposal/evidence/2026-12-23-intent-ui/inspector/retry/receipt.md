# Studio 澄清失败恢复回执

2026 年 12 月 23 日，React Studio 本地合成浏览器验证。

## 原失败与界面改动

`poll-slots` 提交回答后，第一次业务规则输出因长度截断，第二次在 `sortTieAndHighlight.initial.TimeSlot.start` 校验失败。最终 HTTP 409 返回 `CONTRACT_INVALID`。改动前它落入通用的“请检查后重试”，容易被读成答错了题。界面依据实际收到的错误标识解释失败环节。 [原试用回执](../../studio/poll-slots/receipt.json) · [失败结果](../../studio/poll-slots/requests/a70b19b9-d193-4f6b-8556-ff40dd08140d/result.json)

| 收到的标识 | 中文默认提示 | English |
| --- | --- | --- |
| `CONTRACT_INVALID` | 生成的业务规则未通过检查。 | The generated business rules didn’t pass checks. |
| `EXPECTATION_INVALID` | AISEP 没能为独立检查生成可用的样例。 | AISEP couldn’t prepare valid examples for the independent check. |
| `OUTPUT_TRUNCATED` | 这次生成达到长度上限，没能返回完整结果。 | The generated response hit its length limit and was cut off. |

三类提示都可展开「错误详情」查看原标识，默认只显示业务说明和恢复办法。规则或独立检查阶段有时会把截断归入各自的最终校验错误。页面阶段已有经过核实的续画记录时，仍由原有校验和入口处理。 [错误文案](../../../../../code/studio-prototype/src/kernel-client.mjs) · [对话提示](../../../../../code/studio-prototype/src/KernelConversation.jsx)

## 保存和恢复

- 普通文字按项目和试用身份保存在当前浏览器的输入草稿。题卡草稿另核对题卡请求编号与版本标识。失败路径留着草稿，成功的正常轮次会清理当轮草稿。文字确实出现在输入框时提示可直接再发，空框则提示重新输入。 [工作台保存](../../../../../code/studio-prototype/src/App.jsx) · [提交与收尾](../../../../../code/studio-prototype/src/useKernelProject.js)
- 题卡提示用正在显示的有效选项和自填值判断。回答齐全可原样提交或只改一题，部分保留时补齐即可，缺失时明确请作答。首轮旧草稿仍走原有兼容路径。现有「重新载入」只读取项目状态。续画资格继续由服务端检查点和当前工作版核实。 [题卡与续画校验](../../../../../code/studio-prototype/src/kernel-resume.mjs) · [对话组件](../../../../../code/studio-prototype/src/KernelConversation.jsx)

## 验证结果

| 检查 | 结果 |
| --- | --- |
| 新用例在改动前 | 3 条均收不到新文案，保留原失败。 [日志](before.browser.log) |
| Chrome 恢复定向 | 9/9，含 3 条新增用例。刷新后仍为同一题卡，编号、哈希和回答都保留。切换语言、查看详情和编辑一题没有新增 API 请求。明确点击提交后只有选中的一题发生变化。另验证无答案、部分答案和普通输入的恢复提示。 [测试](../../../../../code/studio-prototype/tests/kernel-resume.browser.mjs) · [日志](after.targeted.browser.log) |
| Chrome 整个文件 | 12/15。画框在 1440×900、1280×800 及切换语言场景的对话栏横向溢出检查仍失败。在内存打包时还原改动前的组件和错误文案，三条断言同样失败。 [本次](after.browser.log) · [布局基线](layout-baseline.browser.log) |
| Kernel 客户端、续画与开发者查看定向测试 | 68/68，含合成 Kernel HTTP 路径的工作版和显式导出确认。 [日志](after.unit.log) |
| 空白检查 | `git diff --check` 返回 0。三份尚未被 Git 跟踪的改动文件另以 `git diff --no-index --check` 核查。 [日志](diff-check.log) |

浏览器使用内存打包、离线 Chrome 和合成 HTTP 响应。真实模型请求 0，4383 与 4385 均未访问。改动限于错误文案、对话报错和对应测试。未提交、推送或发布提案。

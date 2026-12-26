# 实验室预约续画核查

2026 年 12 月 23 日 06:56（UTC+8），只读检查 `lab-r2`。该项目缺少服务端续画点，归档也未通过全部独立核验。[原 Studio 项目](http://127.0.0.1:4385/?project=p_20261222_88c2a6)

- 归档中的模拟答复 `7763cf33-3191-41f8-9148-26ca0e6ab1ae` 为 HTTP 409 `UI_INVALID`，最终两次制页均为 `OUTPUT_TRUNCATED`。独立核验 8/9。缺失仪器时预期以 `TARGET` 拒绝，实际以 `GUARD` 拒绝，最终归档为 `aligned: false`。[原答复回执](../../lab-r2/receipt.json) · [最终核验结果](../../lab-r2/requests/7763cf33-3191-41f8-9148-26ca0e6ab1ae/generation/comparison.json)
- 只读请求确认旧答复无在途任务，对话只有原题卡。工作台没有 `canResumeView`、`resumeInput` 或 `viewError`，隔离项目的 `kernel/conversation.json` 没有 `interruptedView`。系统 Chrome 打开两道原题，末题按钮为灰色的「提交回答」，两题均无「只续画原型」入口。第二张截图只在隔离浏览器中预置了题目页码，两题选项保持空白。[请求、DOM 与文件核查](read-only.json) · [第一题](../../../visual/live-trials/lab-r2/01-recovery-readonly/01-question.png) · [第二题](../../../visual/live-trials/lab-r2/01-recovery-readonly/02-question.png)
- 核查前后均为 4385 的 PID `205604`，实例 `8d40bddc-5fd6-4630-9e71-7dfc8c25d6ae`。活动写入、断连写入和发布任务均为 0。对话文件和 39 份既有归档的内容校验一致。工作树的 `KernelConversation.jsx` 与启动指纹有差异。因缺少续画条件，实例保留供复核。[实例与校验记录](read-only.json)

本次新增模型调用 0 次。`lab-r3` 已登记独立原话，等待启动信号。项目未创建，独立验收判据保留在本地。[任务登记](../../../studio-tasks.md)

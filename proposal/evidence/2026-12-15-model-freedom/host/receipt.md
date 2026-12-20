# 局部视图宿主与生成接口回放 · 2026 年 12 月 15 日

**结论**　[修复前](before/report.json)的 s2 在两个窗口都回退。[修复后](after/report.json)，s1、s2 各在两个桌面尺寸通过定位、试听、换数据重挂、空数据、草稿保留及撤销清理。播放结束后的文字仍有错误。额外的 r2/relaxed 可以挂载和播放，时间刻度仍然不准。

| 原始回答 | 旧宿主 | 当前宿主 | 结束后界面 |
| --- | --- | --- | --- |
| [s1](../../2026-12-15-model-length/semantics/s1/response.txt) | 能播，内容高 316 px | 两个窗口均为 660×300，无横向、纵向溢出 | [仍称正在试听](after/semantics-s1-1440-ended.png)，1.25 秒另显示为 0:01.2 |
| [s2](../../2026-12-15-model-length/semantics/s2/response.txt) | [加载失败](before/semantics-s2-1280-fallback.png)，原生草稿可继续编辑 | 两个窗口均为 660×300，无溢出。蓝、绿标记的计算颜色符合原稿 | [仍称正在试听，出现 `[object Object]`](after/semantics-s2-1280-ended.png)，1.25 秒另显示为 1.3s |
| [r2/relaxed](../../2026-12-15-model-length/r2/relaxed/response.txt) | 循环内的 `const top` 触发脚本拒绝 | 1440×900 能挂载和播放。把标记偏移加到总时长上，刻度终点为 3.3 秒，条形起点约为 15.4% 和 38.4% | [仍称正在试听](after/r2-relaxed-1440-ended.png)。只计宿主兼容性 |

## 实测口径

- 使用本机无头 Chrome 159.0.8154.58，桌面窗口为 1440×900、1280×800。固定面板宽 660 px，默认高 300 px，另以 360 px 重挂测量。两个窗口的面板同宽，未覆盖 Studio 三栏内其他实际宽度。脚本只允许本机测试页和宿主模块请求。
- [回放脚本](replay.mjs)逐份核对原始请求和回答 SHA-256，并比较新旧声明。归档回答按原文送入离线回调，生成片段的 `sourceHash` 等于原始回答哈希。新旧宿主使用同一脚本和[原模拟适配器](../../2026-12-15-model-length/fixture.mjs)。[新提示预览](after/prompt-preview.json)中的示例与实际查询数据不同。
- s1、s2 的两个标记中心都在同一标尺的 25%、62.5%。将甲的偏移改成 0.875 秒并重挂后移到 43.75%。刷新后重新注入内存数据，空数据时无标记按钮。切换角色后宿主撤销、两个音频资源释放、无写入。没有验证 Studio 项目的持久化恢复。
- Playwright 鼠标点击甲，从 0.50 秒开始，实测 `playing=true` 且时间超过 0.61 秒。按 Enter 选择乙，从 1.25 秒开始，实测时间超过 1.32 秒。甲被切换打断，乙在 2.00 秒触发 `ended`，播放器 `playing=false`。读取播放器所选音频字节的 SHA-256，与预期两段合成 PCM 分别匹配。未做人耳试听。模拟适配器调用 `audio.play()` 后只返回 `{label}`，没有向片段推送结束事件。
- [合成候选](synthetic/receipt.json)另测 `label`、`saved:false` 不写入、重试成功、身份撤销、隔离、无效样式、消息超额和回退。[历史截断回答](truncated/receipt.json)的 `ok=false` 表示没有有效候选，`fallbackOk=true` 表示两个窗口均保留草稿并可继续原生操作，查询、写入、播放、创建框架与工作线程均为零。
- 本轮外部模型调用、模型传输请求、重试、构建、真人批准均为零。每个 `offlineCallback.calls` 只统计归档回调，模型名来自历史回执。未实测新提示的生成效果、真实传输等待或费用。

## 接口与测试

[宿主](../../../../code/agent-v1/ui/studio/prototype-view-host.js)保留 `mountPrototypeView` 参数，统一用 CSS 属性名校验和设置颜色，去掉默认 body 边距。局部名诊断覆盖普通块内声明和对象属性，不做完整 JavaScript 作用域解析。已有隔离、身份、声明、调用和节点预算仍生效。

[生成函数](../../../../code/agent-v1/server/requirements/space/agents/workflow/view-fragment.mjs)新增可选 `semantics` 与 `samples`。前者只传公开 JSON 字段说明、单位、关系和完成含义。后者按查询 ID 覆盖示例，沿用声明投影，未指定的查询自动补类型样例。调用方负责只传公开说明和合成值。命令与事件的返回样例列在 `resultExamples`。未提供结束通知时，提示只反馈已确认的开始动作。

生成默认 270 秒，上限 300 秒，外层可以设 `requestTimeoutMs:240000`。取消和授权过期仍可提前终止。请求 8,192 字符，原始 JSON 262,144 字符，HTML 与 CSS 各 24,576 字符，JS 65,536 字符。提示去掉了篇幅要求，生成函数不设 `maxTokens`。挂载超时默认仍为 5 秒。

[定向测试](../../../../code/test/prototype-view-host.test.mjs)先记录[初次红测](red-tests.log)、[尺寸](red-layout.log)、[样例契约](red-contract.log)和[合成反馈](red-feedback.log)，最终[24 项通过，无跳过](green-tests.log)。首轮 `red/` 某次在 iframe 布局前读到零尺寸，正式对照采用等到可见后重测的 `before/`。旧拒绝脚本曾因要求新旧宿主哈希相同而[提前中止](red-archive/receipt.json)，[兼容脚本](../../../../code/agent-v1/scripts/check-prototype-view-host.mjs)现分别记录版本并校验原请求、回答、声明及拒绝结果。`rejected/` 是增加合成反馈检查前的一次回放。未运行涉及配置文件的全量测试。

**最终复核**　为兼容模型有时返回的整个匿名异步函数，生成校验器在本次回放之后又改过一次。原 `after`、`synthetic`、`truncated` 使用[当时的代码摘要](../state-first2.json)。[最终独立重放](final/report.json)在修改后的生成校验器重新使用相同三份回答，s1 和 s2 在两个窗口的定位和播放仍通过，结束反馈错误和第三份刻度错误仍可复现。核验程序分别比对这两个版本，没有改写旧回执。

从项目根目录可只读核验已有证据。重新回放需 Node.js 可解析 `playwright`，本机 Chrome 可用，且指定新的输出子目录。

```powershell
node proposal/evidence/2026-12-15-model-freedom/host/verify.mjs
node --test code/test/prototype-view-host.test.mjs
node proposal/evidence/2026-12-15-model-freedom/host/replay.mjs replay-01
```

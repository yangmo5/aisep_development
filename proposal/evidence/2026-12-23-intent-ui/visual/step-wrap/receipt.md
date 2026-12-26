# Studio 中栏主要流程换行回执

2026 年 12 月 23 日，本机 UTC+08:00。修复前从当前工作树重新在内存打包，归档报销工作版的四条流程均保持完整文本，但按钮继承了通用的 `white-space: nowrap`，在窄列里无法换行。1440×900 的中文流程第 1、2、3 步分别超出按钮右边 126.5、58.7、145.5 CSS px。修复仅在 `.k-thread .kernel-design .kernel-step` 增加 `white-space: normal`，沿用卡片现有的 `overflow-wrap: anywhere`。原业务组件、文字和测试文件均保留。 [样式](../../../../../code/studio-prototype/src/kernel-workspace.css#L702)

| 视口和步骤文字 | 中栏滚动宽度/可视宽度，前 → 后 | 最大文字越界，前 → 后 | 修复后四步骤行数 |
| --- | --- | --- | --- |
| 1440×900 中文，用户版及开发者版 | 548/441 → 441/441 px | 145.5 → 0 px | 2、2、2、1 |
| 1280×800 中文，用户版及开发者版 | 546/392 → 392/392 px | 189.5 → 0 px | 2、2、2、2 |
| 1440×900 英文，用户版及开发者版 | 653/441 → 441/441 px | 249.7 → 0 px | 2、3、2、2 |
| 1280×800 英文，用户版及开发者版 | 650/392 → 392/392 px | 293.7 → 0 px | 2、3、2、2 |

8 组均为空对话历史、已有 V1 工作版。中文直接读取既有归档，英文使用同一契约和页面，在测试副本中换成四条英文流程，其中第 2 条有不带空格的长标识。所用文本满足正式校验的 72 字符上限。测试等本地字体就绪，并以每个文字节点的 `Range.getClientRects()` 逐行检查按钮、摘要卡和滚动中栏的界限，保留四条完整文字断言。左右和按钮垂直方向修复后均无越界。 [回放](replay.mjs) · [修复前原始读数](before/measurements.json) · [修复后原始读数](after/measurements.json)

| 截图 | 修复前 | 修复后 |
| --- | --- | --- |
| 1440 中文用户版 | [前](before/1440-zh-user.png) | [后](after/1440-zh-user.png) |
| 1440 中文开发者版 | [前](before/1440-zh-developer.png) | [后](after/1440-zh-developer.png) |
| 1280 中文用户版 | [前](before/1280-zh-user.png) | [后](after/1280-zh-user.png) |
| 1280 中文开发者版 | [前](before/1280-zh-developer.png) | [后](after/1280-zh-developer.png) |
| 1440 英文用户版 | [前](before/1440-en-user.png) | [后](after/1440-en-user.png) |
| 1440 英文开发者版 | [前](before/1440-en-developer.png) | [后](after/1440-en-developer.png) |
| 1280 英文用户版 | [前](before/1280-en-user.png) | [后](after/1280-en-user.png) |
| 1280 英文开发者版 | [前](before/1280-en-developer.png) | [后](after/1280-en-developer.png) |

| 浏览器验证 | 修复前 | 修复后 |
| --- | --- | --- |
| 报销页面 8 组 | 8 组越界，退出 1。 [TAP 外的回放输出](before.replay.log) | 8 组通过，退出 0。 [回放输出](after.replay.log) |
| `kernel-resume.browser.mjs` 完整文件 | 12/15，3 条中栏溢出，退出 1。 [TAP](before.resume.browser.log) | 15/15，0 跳过，退出 0。画框在两种尺寸和语言切换三处均通过原断言。 [TAP](after.resume.browser.log) |

样式文件 SHA-256 从 `e81e2edebcec20a88d9abd304411c2abdcbd5ef683945ce66caf1c75ea97602` 变为 `367a314578817f91fb48703d77f9306e534b6297e335540c4cf22d83a8d9e60d`。原测试文件前后均为 `78e30e1ad8d57677f16a2f246e727e4dc615d8c23c4e99811118e4e95d1efd59`。首次回放的英文样例超出既有 72 字符校验，补正夹具后得到完整基线，首次尝试一并保留。 [退出码](exit-codes.json) · [首次回放输出](initial-baseline.replay.log)

使用系统 Chrome 159.0.8154.113。真实回放前后各使用一个仓库外临时数据根和独立回环端口（55492、50061），测试结束后关闭浏览器、服务并回收数据根。Chrome 复跑原文件使用离线合成请求。两条路径的实际模型调用均为 0，未连接 4383、4385，未读取本机 `.env` 或用户项目。

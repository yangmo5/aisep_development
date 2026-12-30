# R5 · 自由页引用、锁定档位和项目标题

## 结果与边界

本轮未切分支、提交或推送。真实项目和私有配置没有被手工打开、复制或改写；共享工作区含其他组的并行改动，整份 Git 差异不能归为本轮。P4 的首击、独立运行和 H 的交付分支没有改动；U4 的版本标题逻辑保留。

- 自由页当前工作版和预览的引用带项目、会话、身份、工作版、预览请求、保存 HTML 摘要及目标。服务端重新读取保存页面，在禁脚本、阻断网络的 Chrome 上检查显式唯一 `#id`、可见性和作用范围；错身份、版本、预览、页面、缺失、重复、CSS 隐藏或不受支持的路径不作为修改目标。普通选择本身不触发模型或业务写入。旧式任意 CSS 引用可供只读讨论，但不能凭它授权修改。
- 服务端 `page-location-verified` 只证明保存 HTML 中唯一 ID 的静态定位和可见性，不证明任意脚本修改之后的运行时 DOM，也不是业务授权。正常 Studio 发送前额外核对同一个 iframe 节点仍连接、可见且 ID 唯一，失效时保留草稿；直接 HTTP 请求不能证明客户端动态 DOM 状态。动态创建或仅由脚本显示的节点可能无法作为修改目标，需要重新选择或用文字描述。未验证带入任意页面的全部运行时行为。
- `contract-helpers.mjs::checked` 的截断重试保留显式 `lockEffort:true` 和原档位；未锁定的自动重试仍可选择 low。[修复前反例](effort-title-red.log)和最终测试均保留。`route-coordinated.mjs` 中 boost 仍会先固定 render 为 low，可能覆盖计划的页面高档；该处由 P 独占，本轮没有修改，也不能把它算作已修复。
- `AISEP_TITLE_MODE=local` 不再自动请求标题模型，优先使用当前已有标题或原型结果。明确选择 AI 自动命名时仍可请求真实 AI 标题，手动名称不被自动覆盖，U4 已采用版本标题修复保留。标题调用单独记在 `kernel/title-<uuid>/usage.jsonl`，包括会话请求 ID、实际档位、用量和未知/失败；真实客户端关闭传输自动重试。该记录是单独账本，尚未证明 Studio 当前轮的 `trialWork` 汇总已把标题用量加进去，统计总量时需将其按请求去重合并。

## 固定桩、HTTP 与 Chrome

[定向非浏览器回归](targeted-final.log) 99/99，无跳过，包含选中路由、P3、R3、自由页 HTTP、强度、标题和 U4。模型与标题测试均为注入桩。自由页 HTTP 复用 P3 合成档案副本：点选标题后走现有样式预览，业务契约不变；错页、错身份、错版本、缺失或重复目标均拒绝。新增样式表隐藏反例[先失败](css-hidden-red.log)，改用静态 Chrome 检查后 [5/5 通过](css-hidden-green.log)。

[Chrome 159 隔离 Studio](chrome-controlled.log) 用固定模型桩完成真实选择、宿主提示、标题蓝色预览及刷新；动态重复、替换、失效摘要均不写业务，草稿保留。受控延迟发送前检查期间改草稿、切换身份再返回均未发送旧请求，重新选择后可继续。共有 2 次模拟模型调用、0 次业务命令；截图为[选择](chrome-controlled/01-picked-title.png)、[改色预览](chrome-controlled/02-style-preview.png)和[失效后保留](chrome-controlled/03-stale-preserved.png)。[既有引用链 Chrome](chrome-final.log)另通过身份、失败与切项目对照。

同一组 Chrome 中 `proto-picker-capture.browser.mjs:124` 失败：旧测试在 iframe 内找 `[data-aisep-pick-overlay]`，现在提示层由宿主显示。[失败日志](chrome-final.log)保留；新增 Studio 测试核对了宿主提示和选择行为，但未改该旧测试，也没有声称其余截图断言均通过。首次蓝色测试夹具因 inline 样式被真实 CSP 拒绝，改用页面样式表后通过，[原始失败](studio-first.log)保留。两次延迟校验新测试的初始失败是测试拦截器安装太晚，尚未真正拦截到回复；[诊断](chrome-draft-diagnostic.log)和后来在页面初始化前安装拦截器的[通过记录](chrome-controlled.log)均保留。

## 一次真实混合请求

[冻结输入与边界](mixed-case.md)为合成契约和「增加至少两件，同时按钮变蓝」，选中 `btn_own_change::button`。唯一一次真实请求由标准 `createMeter` 路径发出，禁用隐藏传输重试；[原始响应](mixed-live/raw/01.txt)同时给出 `delta >= 2` 和蓝色补丁。候选在隔离内存 Kernel 中创建数量 3，增量 1 被 `GUARD` 拒绝且读回不变，增量 2 成功，最终读回 5，见[结果](mixed-live-result.json)。这是单次候选和内核行为，不证明完整 Studio 预览或用户批准。

按 [usage.jsonl](mixed-live/usage.jsonl) 去重，本次确有 1 次 DeepSeek Flash `contract` 请求，自动档 low，输入 2,419、输出 458、合计 2,877 tokens（推理 346 为输出子集），耗时 1,766 ms，无重试，`finish=stop`。固定桩及浏览器回放不计入真实模型调用。此前 R1 混合失败不能据一个样本推断普遍解决。

## 隔离快照

非浏览器 `npm test` 第三次使用独立源码及依赖快照、隔离 HOME/npm 配置和临时目录，不包含本机 `.env` 和项目数据。源码清单 SHA-256 `55f1f1f5bdf5a1b77f0972b9c25763d032b74d358a8909d701b6f642fea5a02c`，第一段共 1,534 项：1,517 通过、13 失败、4 跳过；失败后 Studio build/test 未运行。[结果](isolated-npm-result-3.json)、[完整日志](isolated-npm-3.log)、[源码清单](isolated-code-sha256-3.txt)。这些是快照时点的结果，共享工作区持续并行修改，不能直接断言当前状态或将全部失败归因于 R5。逐项失败清单另见 [R6 归集](../accounting/failures.md)。

首次快照在发现 npm 可能读取默认用户配置后主动中断，未检查其是否存在或被读取；[中断日志](isolated-npm.log)保留。第二次使用隔离 HOME，但快照过滤误排除了依赖包内部 `dist`，造成模块缺失，属于无效测试环境并已中断，见[日志](isolated-npm-2.log)。修正路径过滤时另一次启动在复制前因 `Array.map(resolve)` 参数错误退出，随后已改为单参数回调。`git diff --check` 通过，仅提示其他并行文件的换行格式；相关模块语法检查通过。

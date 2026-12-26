# 首笔入口验收与冰箱原件复测

实验室原件在第二批真实试用中复现首笔登记禁用。这份回执记录之后的离线浏览器复放。真实 4385 的预约反例及拒绝码差异见[第二批试用](../batch-two.md)。

## 首笔入口

`validateUi(..., { checkCreate: true })` 在原有合成记录初始化和布局采样之后，另开独立 Chrome 页面。页面使用原 HTML、产品客户端及命令角色对应的 Studio 试用身份 `<role>-1`。页面的能力和读取来自空内存内核，按身份授权。浏览器内的提交请求不会执行。另建一个空内存内核，用同一身份和经页面校验的同组输入实际执行命令来确认是否可行。

- 按现有命令标记与本地操作区绑定控件，再核对字段名、表单归属及原生合法性。页面内可以有多个不同命令和同名字段。旧 K8 页面没有标记，通过同一局部区域的字段及实际注册的点击处理器核实字面命令。
- 在空库、真实身份、页面完成授权读取、输入有效、内核实际成功且可见的对应按钮在等待后的原生状态仍为 `disabled` 时，返回 `UI_ENTRY_DISABLED`。诊断带命令、试用身份和需要填写的字段，要求同步能力加载后的按钮状态并保留业务规则。首例即交给已有的纠正机制。
- 绑定重复、同表单另有提交入口、字段不合约束、前置条件或内核执行不通过、页面未就绪等只记在 `entries`。通过样本写为 `actionable`，表示试点击满足 Chrome 的点击条件。真实提交处理、输入组合、写后读回、其他同角色身份、尺寸或更久的异步状态仍需相应场景实测。首笔探针取每个角色的一个 Studio 试用身份以及一组有确定字段绑定的文本和整数值。目标记录动作、其他输入类型和无输入动作不触发这项纠正。
- lab 和跨领域用例先跑出红灯，原检查对 lab 没有拒绝。定向运行 20/20，另补动态字段变化 1/1，相关回归 87/87，均无跳过。[首轮红灯](red.txt) · [原生表单约束红灯](red-form-constraint.txt) · [同表单另一提交入口红灯](red-alternate-submit.txt) · [定向运行](final.txt) · [动态字段](dynamic-control.txt) · [相关回归](regression.txt)

## Studio 接线结果

Studio 的默认新项目路径已经接入首笔入口检查。`kernel-trial.mjs` 的 `inspectPage` 在没有当前工作版时把 `checkCreate:true` 传给 `validateUi`，已有当前版本时沿用原选项。注入式检查器仍由调用方决定。`generateUi` 的真实 `check()` 使用该检查器，HTTP 回放已证明首轮生成会经过这条路径。[Studio 调用点](../../../../../code/agent-v1/server/core/kernel-trial.mjs#L467) · [生成调用点](../../../../../code/kernel/gen/pipeline.mjs#L693)

隔离 HTTP 回放的首轮原话只执行 product-draft 和 product-review。显式确认生成后，调用序列包含 contract、expectation、ui 和一次 ui 修订。实验室原件首稿返回 `UI_ENTRY_DISABLED`，修订只发生一次，修订页安装后契约逐字段保持一致。首笔成功路径一次生成启动两个独立 Chrome 检查页，失败后的显式续画只重新执行 UI 阶段。纯查看、重复提交、已安装项目的排版反馈和试用点击没有触发模型或首笔检查。

本次直接收口命令为

```text
cd code
node --test --test-concurrency=1 --test-reporter=spec kernel/test/ui-entry.browser.mjs kernel/test/studio-entry.browser.mjs
```

结果为 24/24 通过，0 失败，0 跳过，总耗时约 87 秒。测试使用隔离临时项目、离线响应和独立 Chrome。实际 Studio HTTP 入口走到了 `startServer({ newTrialBackend: 'kernel', engine: 'v2' })`，没有连接 4385，没有调用模型，没有写入真实项目。

此前的检查器回归回执为 87/87，通过项覆盖实践、发货、报销的可执行首笔表单，以及无效身份、无效输入、重复绑定、备用控件、同表单另一提交入口和动态控件变化等观察边界。[相关回归](regression.txt) · [动态字段](dynamic-control.txt)

## 接线边界

| 范围 | 状态 |
| --- | --- |
| 新建 Kernel 项目首次生成 | 已通过隔离 HTTP 回放，lab 原件触发一次有效 UI 纠正 |
| 首稿失败后的 `UI_INVALID` 续画 | 已通过，检查点可恢复 |
| UI 传输中断后的显式续画 | 已通过，隔离重启后只重做 UI 阶段 |
| 已安装项目、纯查看和试用操作 | 已通过不启动首笔检查 |
| 4385 上五个真实试用项目重新从 Studio 生成 | 未测，未触碰 4385 |
| tools、frame、advice、fridge 通过新 Studio HTTP 首次生成入口 | 未测 |
| practice、shipment、expense 通过新 Studio HTTP 首次生成入口 | 未测，当前只用离线归档页验证首笔检查结果，4385 业务试用另有回执 |
| lab 真实登记修复后的产品页面 | 未测，原始 4385 页面仍保留禁用现场 |

本次只修正已由 lab 反例证明的入口禁用判断，并保留不确定绑定、无效字段、业务拒绝和备选控件为观察项。没有改 `pipeline.mjs`，没有新增模型调用上限，也没有为一个命令启动多余浏览器。

`npm test`、`npm run test:kernel` 和 `npm run test:browser` 本次均未运行。工作区另有既有未提交改动，本次未清理或纳入此回执。

## 冰箱 C′

复用原生成 HTML，SHA-256 与归档相同。原双窗检查脚本的副本仅改输出目录，在离线 Studio 右栏和独立窗口各从新合成库开始，两个窗口都禁用外部网络与模型。[生成 HTML](../../visual/live-second-tmsabS/food/C/ui/index.html#L237) · [散列和探针](fridge-probes.json)

| 核对 | 结果 |
|---|---|
| 布局 | 初始化采样覆盖 1440×900、760×720、480×720，样本无横向溢出或已报告命中问题。实际流程的 1280×800 右栏及 1440×900 独立窗口，归档帧也未见横向溢出。[布局读数](fridge-probes.json) · [右栏认领后](fridge-UOK6QT/food/C/studio/04-claimed.png) · [独立窗口认领后](fridge-UOK6QT/food/C/standalone/04-claimed.png) |
| Studio 操作选择标记 | 严格按 `data-aisep-command="claimFood"` 在目标行定位时，两窗均停在认领前。原件有可见按钮，只缺命令标记。按可见行补测仍记录缺标记。[严格首败右栏](fridge-RI6UTk/food/C/studio/result.json) · [严格首败独立窗口](fridge-RI6UTk/food/C/standalone/result.json) |
| 模拟初始化探针 | `listFoods`、1 条带 ID 的合成记录、可见的「登记食品」「认领」，命令列表为空。新空库首笔探针仅检查志愿者登记按钮的可点条件，`claimFood` 是目标记录动作。[探针原始结果](fridge-probes.json) |
| 真操作 | 两窗各登记两条同名「青苹果」。居民一在 ID 1 内用鼠标点唯一可见的「认领」，页面发送 `claimFood {id:1}` 并收到 `ok`。页面随后发出的查询和 SQLite 独立读取均见 ID 1 已认领、ID 2 仍可认领。居民二刷新读到相同状态；对 ID 1 的 `GUARD` 无写入由独立内核验证，居民二页面未发出该笔命令。[右栏原始记录](fridge-UOK6QT/food/C/studio/result.json) · [独立窗口原始记录](fridge-UOK6QT/food/C/standalone/result.json) |

真实模型调用 0 次。冰箱运行使用另开的离线合成库，4385 的五个试用项目已经在前一阶段归档。两类回执都是验证记录。

## 本轮收口与测试入场记录

- UI 首笔、离线回放和真实操作责任在本轮收口。`code/agent-v1/server/core/kernel-trial.mjs` 的默认新项目路径已实际传入 `checkCreate:true`，`UI_INVALID` 与 `VIEW_INTERRUPTED` 的恢复点已由隔离 HTTP 回放覆盖。之后没有重新生成 4385 项目，也没有触碰真实项目、服务、配置或模型。
- 交接前 product-review 定向测试已记录 70/70 通过。首轮测试曾出现一个入场断言问题，`product-review.test.mjs:81` 的正则 `[^。]*` 跨过了中文句号，导致断言误匹配。该问题只修正了测试断言，随后 70/70 通过。本轮已将 `code/kernel/gen/product-review.mjs` 与 `code/kernel/test/product-review.test.mjs` 交给 Singer，交接后不再改写这两个文件，也不把 UI 变更写入其中。Singer 线程为 `01a29f78-a022-7a80-a780-1142d2a1f4a5`，其修改范围已限定为这两个文件。
- Linnaeus 串行复核未进入代码检查。宿主测试入场失败的原始回执是 `Failed to create unified exec process: CreateProcessWithLogonW failed: 1920`，PowerShell、`cmd.exe`、Node REPL 和线程终端读取均未能建立。线程仍停在 `waitingOnApproval`，因此没有产生复核结论，也没有形成新的代码修改。该失败属于复核宿主入场问题，不能作为 UI 根因结论。
- UI/entry 最近一次定向命令为 `cd code; node --test --test-concurrency=1 --test-reporter=spec kernel/test/ui-entry.browser.mjs kernel/test/studio-entry.browser.mjs`，结果为 24/24 通过、0 失败、0 跳过，约 87 秒。相关 87/87 检查器回归和 1/1 动态控件回归沿用既有回执，本轮未重跑。
- `npm test`、`npm run test:kernel` 和 `npm run test:browser` 未运行。tools、frame、advice、fridge 未通过新的 Studio HTTP 首次生成入口复测，practice、shipment、expense 仍只有离线入口检查，4385 五个真实项目仍未重新生成。lab 真实登记按钮的禁用现场仍保留。

## 子代理记录更正

上一段把既有子代理的协作状态写成了本线程主动交接，表述不准确。Singer 和 Linnaeus 都是用户已经独立开启的子代理。本线程误创建的线程 ID 是 `01a29f78-a022-7a80-a780-1142d2a1f4a5`，创建后没有采用其结果。当前已知的 Linnaeus 线程 ID 是 `01a29f6c-0e4f-7571-b33d-dcc440928eb9`，其状态为 `waitingOnApproval`，宿主在执行前返回 `Failed to create unified exec process: CreateProcessWithLogonW failed: 1920`，没有产生复核输出。

上述线程状态只记录为协作背景，不能替代全量检查结果，也不能改变本回执的测试范围。本文的 UI/entry 结论仍只依据已列出的定向回放和浏览器测试回执。全量测试是否完成应以独立执行记录为准。

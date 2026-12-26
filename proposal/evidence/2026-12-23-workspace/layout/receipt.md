# 改稿界面对照回执

2026 年 12 月 23 日。开发会话已核对为 GPT-6.2 Sol Max。

Kernel 制页在原有单页检查后，用同一 Chrome 进程重放上一份成功 HTML。连续预览使用最近成功的一稿。开发者版打开「理解 → 从需求到结果 → 核对与页面 → 桌面尺寸实测」，可展开本轮观察。记录使用声明的命令和输入名，显示三档视口下的首屏关系与复查建议。 [方案第 4.1 节](../../../plans/2026-12-23-aisep-prototype-change-and-developer-views.md) · [开发者版实图](developer-layout-comparison.png)

## Chrome 对照

| 对照 | 实际观察 |
| --- | --- |
| 故意下移主按钮 | 480×720 的按钮由首屏内移到首屏下方，与数量输入明显分开。760×720、1440×900 的原输入和按钮仍在首屏同行。 |
| 报销保留位置后加选填备注 | 重放历史两份成功 HTML，三个尺寸的金额、事由和提交按钮仍在首屏同行。 [原视觉回执](../visual/receipt.md#报销跨轮保留) |
| 明确要求更改布局 | 三个尺寸均记录输入与按钮由同行变为分开。候选一次生成，Studio 两轮连续改稿也成功打开预览。 |
| 重名和缺证据 | 去掉绑定、同一操作区放两个同标记按钮、换成另一个命令均无法配对。合成身份角色、查询参数或合成记录编号不一致，旧稿缺失或未就绪时只留下原因。 |
| 首稿和完全相同的 HTML | 两次分别只启动当前制页检查的一个浏览器，均只打开候选页。配对用例同样只启动一个浏览器，共打开两个隔离页。 |

在临时项目和回环端口中，从真实 React Studio 对话框提交两次，确认第二轮制页收到的底稿是第一轮成功预览。两次均由真实生产入口运行 Chrome 检查，第二轮的 HTTP 回执和开发者详情显示相同事实，展开详情时固定回复计数保持 4。产品模型实发 0，试用业务写入 0。 [逐尺寸结果及耗时](chrome-comparisons.json)

## 范围与成本

对照只在初始化后以同尺寸、相同合成身份和可比读回配对。输入与动作依赖已声明的稳定绑定，记录范围依赖页面实际收到并绑定的编号。对照结果只保存尺寸与几何关系等事实，业务字段值、查询参数和记录编号留在隔离探针内。两稿无法核对扩展环境、布局未稳定、缺少唯一绑定或初始化后方可到达的状态均没有对应结论。位置变化按观察呈现，继续试用和采用沿用已有流程。

三组得到布局对照的旧稿阶段为 **610–632 ms**。缺少就绪状态的旧稿约 **1.30 s**，旧页打开后的可选检查预算为 **2 s**。该计时包含旧稿重放和配对，候选稿继续复用原三档测量。依赖变动 0，真实模型请求和 token 均为 0。

## 定向复验

- 新 Chrome 对照 **7/7**，含真实工作台接入，无跳过。既有单页显示及记录探针 **15/15**，无跳过。
- 制页修订、产品复核管线及领域守卫 **48/48**。React 检查器的布局与外观修订 **4/4**。静态语法和 git diff --check 通过。
- 首次反例确认生产入口原先没有对照字段。归档复查发现两稿的合成能力状态均为不可用，原实现因此漏测实际显示的按钮。保留能力一致性要求后，按实际几何记录位置。工作台首跑的固定回复缺用量字段，补齐合成用量后通过。合成记录差异用例首跑的新增实体未声明字段，调整为合法测试契约后重跑通过。

~~~powershell
$env:AISEP_LAYOUT_EVIDENCE = Join-Path $PWD 'proposal/evidence/2026-12-23-workspace/layout'
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/ui-layout-comparison.browser.mjs
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/ui-display.browser.mjs code/kernel/test/ui-record-probe.browser.mjs
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/view-revision.test.mjs code/kernel/test/product-review-pipeline.test.mjs code/kernel/test/domain-guard.test.mjs
~~~

检查器定向从 code/studio-prototype 执行。

~~~powershell
node --test --test-name-pattern 'layout results distinguish|limits without sizes|shared layout findings|presentation-only change keeps' --test-reporter=spec tests/kernel-inspector.test.mjs
~~~

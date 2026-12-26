# UI 首稿对照结果

本轮按冻结的 [next-plan.md](next-plan.md) 执行了练琴和欠货两题的四份请求。请求体来自 [audit.json](brief-comparison/inputs/audit.json)，每份只发送一次，最大并发为 2，重试和修复次数为 0。练琴沿用 `low`，欠货沿用 `high`，模型为 `deepseek-flash`。当前配置使用默认 DeepSeek 端点，历史端点身份没有独立证据。

## 结果摘要

- 四次真实模型尝试均返回 HTTP 200。练琴 B、练琴 C、欠货 B 产出可用 HTML。欠货 C 在 `high` 档位消耗完 32,768 个推理 token，结束原因为 `length`，原始回复字节为 0，页面评价留空。
- 四次服务调用合计 107,814 token。输入 11,796，完成项 96,018，其中推理 82,567，缓存 5,888。请求级计量完整，实际金额仍需账单单价核对。
- 三份可用页面在旧宿主 CSS 下完成 9 次隔离浏览器回放，覆盖 Studio 480、Studio 760 和独立窗口 1440。练琴 B、练琴 C 和欠货 B 的脚本均通过。回放没有模型调用，业务数据来自隔离内核和合成试用库。
- 练琴 C 的首屏更紧凑，新增列表、完成状态和逐项动作更容易扫描。练琴 B 的暖米色和衬线排版更有个性，空库首屏留下较大的空白。欠货 B 的订单表、已发件数、还欠件数和逐单登记动作均能对应。欠货 B 的读回失败场景出现两条重复的“重试读取”提示。
- 本轮没有据此决定正式指令策略。欠货 C 的截断使高复杂度项目的 B/C 视觉对照缺少第二个可用样本。

## 真实服务调用

| 请求 | 档位 | 状态 | 输入 token | 完成项 | 推理 token | 缓存 token | 合计 | 结束 | 请求摘要 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 练琴 B | low | HTML | 2,549 | 26,903 | 22,617 | 2,304 | 29,452 | stop | [`60641c77…`](brief-comparison/inputs/practice/B-without-brief.json) |
| 练琴 C | low | HTML | 2,410 | 17,230 | 13,122 | 128 | 19,640 | stop | [`ba3d7bb8…`](brief-comparison/inputs/practice/C-shorter-instruction.json) |
| 欠货 B | high | HTML | 3,488 | 19,117 | 14,060 | 3,328 | 22,605 | stop | [`84645695…`](brief-comparison/inputs/shipment/B-without-brief.json) |
| 欠货 C | high | `OUTPUT_TRUNCATED` | 3,349 | 32,768 | 32,768 | 128 | 36,117 | length | [`8d46348b…`](brief-comparison/inputs/shipment/C-shorter-instruction.json) |
| **合计** |  | **4 次** | **11,796** | **96,018** | **82,567** | **5,888** | **107,814** |  | [服务摘要](brief-comparison/live-rGyXjt/summary.json) |

四份请求的 `wireSha256`、业务摘要和计量器回执保存在 [live-rGyXjt](brief-comparison/live-rGyXjt/)。浏览器复验摘要把 `modelCalls` 记录为 0，避免把离线有效交互计入服务费用。[浏览器摘要](brief-comparison/live-rGyXjt/browser-qm2PMY/summary.json)

## 有效业务交互

| 页面 | 回放范围 | 结果 | 关键业务检查 | 证据 |
| --- | --- | --- | --- | --- |
| 练琴 B | Studio 480、Studio 760、独立窗口 1440 | 3/3 通过，每次记录 4 个 runner action writes | 新增两首同名曲目，目标分钟可区分，勾选指定一首，刷新保留完成态，另一身份看不到私有记录，读回失败后保留输入并允许重读 | [回放摘要](brief-comparison/live-rGyXjt/browser-qm2PMY/practice/B/standalone-1440/browser.json) · [空库](brief-comparison/live-rGyXjt/browser-qm2PMY/practice/B/standalone-1440/01-empty.png) |
| 练琴 C | Studio 480、Studio 760、独立窗口 1440 | 3/3 通过，每次记录 4 个 runner action writes | 与 B 使用同一业务契约，完成新增、选择、刷新和身份隔离路径 | [回放摘要](brief-comparison/live-rGyXjt/browser-qm2PMY/practice/C/standalone-1440/browser.json) · [两件记录](brief-comparison/live-rGyXjt/browser-qm2PMY/practice/C/standalone-1440/02-two-pieces.png) |
| 欠货 B | Studio 480、Studio 760、独立窗口 1440 | 3/3 通过，每次记录 5 个 runner action writes | 两笔 12 件订单，指定单按 5 再 7 发货，余量从 12 到 7 再到 0，超发输入保留并提示当前最多可发数量，只读成员能读回 | [回放摘要](brief-comparison/live-rGyXjt/browser-qm2PMY/shipment/B/standalone-1440/browser.json) · [部分发货](brief-comparison/live-rGyXjt/browser-qm2PMY/shipment/B/standalone-1440/03-partial.png) · [超发反馈](brief-comparison/live-rGyXjt/browser-qm2PMY/shipment/B/standalone-1440/04-over-limit.png) |
| 欠货 C | 无 | 无可用页面 | 服务回复截断，未进入交互评分 | [截断回执](brief-comparison/live-rGyXjt/shipment/C/result.json) |

`runner action writes` 是隔离浏览器脚本的动作计数。它用于描述有效业务交互覆盖，和四次真实服务调用的 token 计量分开保存。

## 视觉和交互判断

练琴 B 的首屏以暖米色、衬线标题和橙色主按钮建立了鲜明风格。空库文案直接指向“添加第一件”，输入和主动作位于同一行。宽屏中内容集中在页面上方，剩余空间较多。练琴 C 采用更紧凑的中性卡片和无衬线层级，输入区下方直接出现 `2 pieces · 0 ticked off` 和两行记录。目标分钟、完成态和 `Tick off` 操作在同一行，逐项扫描成本更低。[练琴 B 空库](brief-comparison/live-rGyXjt/browser-qm2PMY/practice/B/standalone-1440/01-empty.png) · [练琴 C 双记录](brief-comparison/live-rGyXjt/browser-qm2PMY/practice/C/standalone-1440/02-two-pieces.png)

欠货 B 把订单号、订购总件数、已发件数和还欠件数放进同一张表，当前还欠件数以暖色突出。登记动作贴近对应行，部分发货后 7 件余量清楚可见。超发场景保留了用户输入 8，并把“本次最多可录 7 件”放在输入行下方，恢复路径包含重新输入和取消。[欠货部分发货](brief-comparison/live-rGyXjt/browser-qm2PMY/shipment/B/standalone-1440/03-partial.png) · [欠货超发](brief-comparison/live-rGyXjt/browser-qm2PMY/shipment/B/standalone-1440/04-over-limit.png)

欠货 B 的模拟写入成功、首次读回失败场景同时出现“已登记订单，但清单尚未更新，请重试读取”和“读取欠货清单失败，请重试读取”两条提示。相同问题在 480、760 和 1440 三个表面都被记录为 `repeatedRetryButtons: 2`。练琴页面的同类失败场景只显示一条重试入口。[欠货读回失败](brief-comparison/live-rGyXjt/browser-qm2PMY/shipment/B/standalone-1440/06-read-failure.png) · [欠货读回重试](brief-comparison/live-rGyXjt/browser-qm2PMY/shipment/B/standalone-1440/07-read-retry.png)

## 宿主 CSS 修复和回归

主实验页面使用旧宿主 CSS，摘要记录的基线为 `7078c2544c2c`。正式组合版同步写入 [内核基础样式](../../../../code/kernel/client/aisep-base.css) 和 [参考基础样式](../../../../code/docs/ui/reference/aisep-base.css)。常规宿主规则放入低优先级 `@layer aisep-defaults`，表单纵排改为显式 `.aisep-form-stack`。作者声明的横向表单和控件高度因此可以优先生效。

| 页面 | 宽度 | 旧基线 | 组合版 | 结果 |
| --- | ---: | --- | --- | --- |
| 工具柜登记表 | 480 | `column`，输入高 120px，表单高 191.1px | `row`，输入高 34px，表单高 36.3px | 编号、放入工具和结果处于同一首屏区域 |
| 工具柜登记表 | 760 | `column`，输入高 120px，表单高 191.1px | `row`，输入高 34px，表单高 36.3px | 键盘焦点可见，重复提交仍由内核拒绝 |
| 实验室仪器登记 | 480、760 | 宿主纵排扩大登记区 | 组合版降低占用 | 历史页面的登记按钮保持原有禁用逻辑 |

离线 CSS 回归覆盖 21 份归档 HTML，宽度为 480、760 和 1440。原始 HTML 的 21 份摘要校验保持一致，宿主 CSS 基线文件未被回归脚本覆盖。比较范围登记了 3 个缺页名 `studio-points`、`round2-food-B` 和 `round1-food-B`，没有为它们伪造页面。组合版没有新增横向溢出或丢失首屏控件命中，保留了 `[hidden]`、`hidden="until-found"`、可见焦点和 `prefers-reduced-motion` 行为。 [CSS 回归摘要](host-css-production-TKOtez/summary.json) · [复现脚本](host-css-regression.mjs) · [宿主 CSS 诊断](host-css-review.md)

工具柜的直观前后对照保存在 [旧基线](host-css-production-TKOtez/tools-760-baseline.png) 和 [组合版](host-css-production-TKOtez/tools-760-production.png)。实验室页的禁用入口保存在 [旧基线](host-css-production-TKOtez/lab-baseline-disabled.png) 和 [组合版](host-css-production-TKOtez/lab-production-disabled.png)。

## 未通过项

### studio-entry 综合套件未通过

- 一次 83 项运行通过 82 项，`Studio HTTP corrects the archived lab entry once and installs the unchanged contract` 在 `page.waitForResponse` 等待 6 秒后超时。
- 另一份 83 项运行通过 80 项，除同一实验室入口超时外，重启恢复路径还出现 `UI_INVALID` 和 `VIEW_INTERRUPTED` 回执为空。
- 失败位置集中在 `code/kernel/test/studio-entry.browser.mjs`。这组综合套件未纳入 CSS 结论，也没有用本轮生产样式修改掩盖失败。CSS 对照仍以 [CSS 回归摘要](host-css-production-TKOtez/summary.json) 和页面逐项测量为准。

## 后续判断

当前证据支持把“业务对象决定首屏、关键反馈贴近对应记录、完整保留应用接口和绑定约定”继续作为候选指令方向。练琴的 C 页面显示出更高的信息密度和动作可扫描性。欠货 C 的截断、端点历史身份未知和缺少账单单价，使本轮无法把这种观察提升为正式策略结论。下一次决策应先确认是否接受这一候选方向，再决定是否补充高复杂度页面样本。

## 追加记录：条件去重已接入生产

生产 `generateUi` 已接入条件化拼装。当存在完整有效的 `design` 且 `contract.sources` 非空时，界面提示不再重复注入已经由 `design` 和来源共同覆盖的 `brief` 及对应指令。缺少 `design`、设计无效、只有 `direction` 或没有来源时仍保留原有兜底路径。相关改动位于 `code/kernel/gen/pipeline.mjs`、`code/kernel/gen/prompts.mjs` 和 `code/kernel/gen/view-design.mjs`，已有定向测试覆盖条件分支。

这项生产接入只证明减少了重复输入，不能单独证明复杂项目一定不再截断。练琴和欠货对照中的历史端点身份、账单单价与欠货 C 的完整高复杂度样本仍有限。本追加记录不改变前面的真实服务计量、截断记录或 studio-entry 综合套件未通过结论。

本轮离线选择核验另外确认，生成页面缺少 `data-aisep-command` 时，React 工作台仍可按记录容器标识选择、拦截原页面动作，并在 binding 失效后要求重新选择。详见 [selection-path.md](selection-path.md) 和 [离线 React 证据](selection-path-replay/selection-path-evidence.json)。

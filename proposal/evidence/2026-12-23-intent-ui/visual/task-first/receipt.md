# 任务优先制页回执

2026 年 12 月 23 日。实验用 `lab-r2` 和 `points-r5` 的冻结契约和设计各生成一次页面。浏览器在独立内核和临时 SQLite 中以 Chrome `159.0.8154.113` 回放，视口为 480×712、760×800、1440×900。`lab-r2` 的基线是对齐前的暂存 HTML，配合冻结契约回放，制页时的设计与候选输入有差异。`points-r5` 基线使用同一份冻结设计。补写回执读取既有原图和日志，新增模型调用 0 次，新增浏览器运行 0 次。[冻结输入及基线来源](cases.mjs) · [归档页浏览器结果](browser-archive-eCbj3I/summary.json) · [候选页浏览器结果](browser-candidate-4YBVVF/summary.json)

## `points-r5` · 计分

- **归档页。** Studio 原图中的深色计分板有清楚的双侧配色，比分、状态和操作集中在上部。进行中显示「胜方 未定」，结束后两个禁用加分按钮仍比「重新开局」宽而醒目。隔离回放三个尺寸均完成右方首分、10:10、11:10 继续、左方 12:10 终局、重开、右方 0:11 终局和刷新。点击禁用按钮未发写请求，直接请求被内核拒绝且库不变。每个尺寸各记录 2 次内联样式 CSP 拦截。[Studio 左方终局](../live-trials/points-r5/02-left-narrow-studio/04-left-wins-twelve-ten.png) · [Studio 右方终局](../live-trials/points-r5/03-right-wide-chrome-window/04-right-wins-zero-eleven.png) · [隔离终局原图](browser-archive-eCbj3I/points-r5/1440/05-left-terminal.png) · [点击与拒绝](browser-archive-eCbj3I/points-r5/1440/browser.json)
- **新低档页的画面。** 白卡让两侧比分和动作占用更多宽度。左方终局时加分按钮淡化，深色实心「重新开局」成为可见主动作。进行中仍有「胜方：未定」，底部仍常驻规则说明，下半部仍空。480、760 宽的加分按钮位置稳定。1440 宽时左右按钮在首分转入常态时各水平移动 37.5 px，此后持续加分位置不变。[右方首分原图](browser-candidate-4YBVVF/points-r5/1440/02-right-first.png) · [1440 终局](browser-candidate-4YBVVF/points-r5/1440/05-left-terminal.png) · [480 终局](browser-candidate-4YBVVF/points-r5/480/05-left-terminal.png)
- **新低档页的点击。** 生成和 `ui-check` 通过。三个尺寸的首份浏览器记录都已完成右方首分和左方 12:10 终局，数据库胜方为左方。原脚本的胜方文案断言漏掉冒号，读到「胜方：左方」后提前停止，三个 `fail` 原样保留。恢复实验已有的另一组离线回放接受冒号，重用同一份 HTML，在三个尺寸完成终局禁用点击无请求、服务端 `GUARD` 拒绝无写入、重开、右方终局及刷新。低档候选两组都记录 0 次 CSP 和页面脚本错误。[生成检查](live/points-r5/ui-check.json) · [首份失败详情](browser-candidate-4YBVVF/points-r5/1440/browser.json) · [同页复验](../render-recovery/browser-low-SGlZqA/summary.json) · [右方终局原图](../render-recovery/browser-low-SGlZqA/points-r5/1440/07-right-terminal.png)

左方终局的底部空白按 PNG 中最后一条内容或卡片底边以下的整宽背景估算。百分比相对各张截图本身，未计左右留白。

| 左方终局 | 480×712 | 760×800 | 1440×900 |
| --- | ---: | ---: | ---: |
| 归档页 | 约 413 px（58%） | 490 px（61%） | 590 px（66%） |
| 新低档页 | 约 301 px（42%） | 392 px（49%） | 507 px（56%） |
| off 诊断页 | 约 356 px（50%） | 381 px（48%） | 468 px（52%） |

## `lab-r2` · 仪器预约

- **归档页。** 清单与日程共用标签栏。1440 宽时工作区约 792 px 宽，登记、行内编辑及确认提示紧贴记录。两台仪器维护后底部约空 619 px（69%），成员日程有三条记录时约空 435 px（48%）。冲突提示在预约按钮旁，输入的时间和已有时段仍可见。三个尺寸实际点过两台登记、改名、预约、相接时段和不同仪器同段预约。点重叠时段得到 `GUARD`，输入保留且库不变。成员的越权登记由单独的直接请求得到 `ROLE`；管理员的读取响应含三条预约。名为 `07-schedule-reader` 的截图停在清单，查看预约读回应以请求记录为准。三个尺寸的 CSP 和页面脚本错误均为 0。[维护原图](browser-archive-eCbj3I/lab-r2/1440/02-inventory-maintained.png) · [冲突原图](browser-archive-eCbj3I/lab-r2/1440/05-conflict.png) · [成员日程原图](browser-archive-eCbj3I/lab-r2/1440/06-member-schedule.png) · [点击与读取](browser-archive-eCbj3I/lab-r2/1440/browser.json)
- **新低档页。** HTTP 200 返回 `length`，32,768 个完成 token 全用于推理，原始 HTML 为 0 字节。生成记为 `OUTPUT_TRUNCATED`。三个浏览器条目的 `NO_COMPLETE_HTML` 都源于同一次生成失败，截图及点击均缺样，无法评价新构图。[生成错误](live/lab-r2/ui-failure-1.json) · [浏览器缺页记录](browser-candidate-4YBVVF/summary.json)

## 计量和 off 对照

Task-first 两笔都实发 DeepSeek Flash `low`，每笔额度 32,768，每题一次、零重试。共 65,204 已知 token，低于所设 130,000 token 上限。模型时间合计 188.021 秒。此前离线统计的 42 条视觉请求中，`high` 截断 7/11，七次均耗尽推理且没有 HTML，`low` 截断 7/31。两档承担的题目和轮次不同。本轮 `lab-r2` 的实发说明低档也可能把整笔完成额度用在推理上。[历史用量统计](archived-usage.json) · [本轮实发与计量](live/summary.json)

| 项目 | Task-first 实发 `low` | off 同输入实发 |
| --- | --- | --- |
| `lab-r2` | 输入 3,559，完成 32,768，其中推理 32,768。合计 36,327，109.720 秒。截断 | 合计 8,023，推理 0，9.969 秒。出页，`ui-check` 通过 |
| `points-r5` | 输入 4,265，完成 24,612，其中推理 20,355。合计 28,877，78.301 秒。出页，`ui-check` 通过 | 合计 6,606，推理 0，5.552 秒。HTML 完整，`UI_RECORD_BINDING` 拒绝 |

off 两笔在隔离传输中实际发送 `thinking.type=disabled`，省略 `reasoning_effort`。计量标签保留覆盖前的 `lab-r2: high` 和 `points-r5: low`。两笔合计 14,629 已知 token、15.521 秒，零重试。[同输入 wire 与原始用量](../render-recovery/comparison.json)

- **`lab-r2` off。** 1440 宽时表单和清单或日程并排，成员清单和管理员日程的底部分别约空 598 px（66%）和 516 px（57%）。成员看到带启用按钮的登记表单，管理员也看到预约表单。内核拒绝越权写入，每个尺寸另有 9 次内联样式 CSP 拦截。授权范围内的登记和预约操作仍可完成。[成员看到登记表单](../render-recovery/browser-off-UpJDmc/lab-r2/1440/06b-member-inventory.png) · [管理员看到预约表单](../render-recovery/browser-off-UpJDmc/lab-r2/1440/07-schedule-reader.png) · [点击与拒绝](../render-recovery/browser-off-UpJDmc/summary.json)
- **`points-r5` off。** 诊断回放实际点完左右终局、重开和刷新，保留了拒绝结果。页面去掉了胜方占位，首分切入常态时按钮上移 188.4 px，终局仍是两块禁用加分按钮占最大面积。`Game` 缺可见 `_id` 绑定，生成检查拒绝，点击证据仅证明诊断副本的可观察业务操作。[终局原图](../render-recovery/browser-off-SmnY7G/points-r5/1440/05-left-terminal.png) · [诊断回放](../render-recovery/browser-off-SmnY7G/summary.json)

## 撤回方向与当前档位

已撤回把 off 用于生产或自动截断纠正的方向。计分旧 `design.flow` 把一个左方首分的正例写成了顺序，原图之外的实际点击已经验证右方可先得分。当前设计约定要求把可任选的动作并列，并保留影响结果的边界值。样式继续用宿主支持的 `<head>` 内 `<style>` 与 class 或 `data-*` 切换状态。这两个样本只支持新低档计分页的终局动作层级有所改善，通用构图和复杂制页的效果仍待验证。[冻结计分设计](../../studio/points-r5-live/requests/28772d21-5002-42e1-93c4-8e5c8b9ab832/generation/design.json) · [正式页面设计约定](../../../../../code/docs/ui/generated-app.md)

按当前冻结的 `usage.mjs` 和已有计量回归，自动档简单新页首发 `low`，同一制页任务实际截断后的纠正用 `high`。复杂普通新页首发 `high`，收到 `OUTPUT_TRUNCATED` 时用 `low` 请求紧凑完整稿。符合条件的局部外观编辑或恢复制页，默认首发 `low`，纯截断的纠正用 `high`。同一轮持续显式固定 `low` 或 `high` 时使用所选值。可纠正的非截断错误走常规 `high` 纠正，预算及既有重试上限照旧。实验限每题一笔，两个方向的动态切换由已有计量测试验证。[选档及截断记录](../../../../../code/kernel/gen/usage.mjs#L132) · [双向策略回归](../../../../../code/kernel/test/meter.test.mjs#L189)

旧文需要按上面的条件解读。恢复实验回执里的「纯截断的下一次 UI 请求沿用 high」以及总回执里的「既有纯截断后的下一次制页仍用 high」都漏了复杂普通新页的 `high → low` 分支。早期视觉 README 的「初稿及最多一次常规修复均为 low」是该批历史实验的固定设置。[恢复实验旧文](../render-recovery/receipt.md#L52) · [总回执旧文](../../receipt.md#L119) · [早期实验口径](../README.md#L22)

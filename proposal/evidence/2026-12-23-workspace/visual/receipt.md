# 生成页面与连续修改回执

计分、报销、预约各有一份可在新 Studio 载入的模型稿及一份作者参考。报销两次真实模型制页保留了金额框和提交键的位置，480、760、1440 三种宽度的实测坐标和尺寸一致。制页首稿仅 1/3 完整，三项迁移试验均截断，现有证据不足以判定自动生成的视觉质量已稳定提升。 [可用快照](candidates/index.json) · [过程及用量](process.md)

## 可集成改动

- 首屏按任务选择或混合构图。高频操作把主值与操作面合在一起，终局留主值和下一步。连续录入让主字段、提交和结果对齐。按对象办理时只选一次，再显示该对象的现状与操作。用文字和焦点表现状态，服务端拒绝后在原处保留输入与恢复办法。 [提示与布局依据](../../../../code/kernel/gen/prompts.mjs) · [契约引导](../../../../code/kernel/gen/view-design.mjs) · [设计说明](../../../../code/kernel/gen/design.mjs)
- 可选网格、读数、字段、操作行、局部滚动、播报区由生成页随身携带。样式层低优先级，页面自主定义构图、比例和配色。嵌入与导出沿用已有 CSP 哈希及离线资源路径。 [组合样式](../../../../code/kernel/gen/visual-foundation.mjs)
- 改口收到最近一份成功 HTML、本轮请求和稳定编号差异。可回传最多 16 处唯一、互不重叠的局部替换，也可回传完整页。失败纠正仍用同一底稿。新增字段对照旧主动作、输入、位置和键盘顺序。RDL 与 Thin 的改口提示约定只改变未来规则，按已存状态处理历史记录，留住未涉及的验收。RDL、Thin 与制页都使用同一可操作性提示。完整重画的布局保留仍依赖提示和逐案交互验收。 [管线](../../../../code/kernel/gen/pipeline.mjs) · [局部编辑约定](../../../../code/kernel/gen/view-revision.mjs) · [通用操作提示](../../../../code/kernel/gen/action-availability.mjs)

## 实拍与作者自评

| 任务 | 480、760 与独立运行 | 同条件看图 |
| --- | --- | --- |
| 计分 | [480 终局](browser/design/score/embed-480/04-terminal.png) · [760 键盘首分](browser/design/score/embed-760/02-first-point.png) · [独立窗口终局](browser/design/score/standalone-1440/04-terminal.png) | 模型首稿显示清楚的主值和左右区分，但把加分做成独立的大按钮，终局仍抢注意力，进行中还占一行显示「胜方未定」。作者参考把数字和点击区合并，平局前后热区保持，终局只留比分、胜方与重开。作者偏好参考稿。 [归档](browser/baseline/score/embed-480/04-terminal.png) · [模型](browser/initial/score/embed-480/04-terminal.png) |
| 报销 | [480 录入及两种结果](browser/design/expense-field/embed-480/02-results.png) · [760 负责人审批](browser/design/expense-field/embed-760/04-pending.png) · [独立窗口回读](browser/design/expense-field/standalone-1440/06-reloaded.png) | 模型稿落实金额与提交同一行，备注插在下一行，位置延续是最明确的改进。首屏还有上沿过密、录入和记录区层次弱的问题。作者参考拉开两个工作区，金额和状态在列表右侧对齐。单条待办仍有较多留白。 [归档](browser/baseline/expense/embed-760/02-results.png) · [模型](browser/visual/expense-field/embed-760/02-results.png) |
| 预约 | [480 已占用及输入](browser/design/booking-redraw/embed-480/03-occupied.png) · [760 冲突](browser/design/booking-redraw/embed-760/04-conflict.png) · [独立窗口冲突](browser/design/booking-redraw/standalone-1440/04-conflict.png) | 模型重画保留一个仪器选择，宽屏把占用和输入并排，登记收起。第二个旧会话冲突后保住输入，界面却仍显示无占用；部分宽屏内层控件挤出卡片。作者参考刷新本身份的当前仪器并保留失败输入，窄栏按阅读顺序堆叠。480 宽时有占用记录的主按钮接近首屏下缘。 [归档](browser/baseline/booking/embed-760/03-occupied.png) · [模型反例](browser/final/booking-redraw/standalone-1440/04-conflict.png) |

浏览器实际完成计分首分、10 平、12:10 锁分、刷新和重开；报销完成 200 元直接通过、300 元待批、跨同事不可见、负责人审批、重复审批拒绝和刷新；预约完成登记、相邻时段、跨会话冲突拒绝无写入、切仪器和刷新。作者参考在上述三种尺寸共 9 组完成，模型三案共 9 组完成。两组各自的成功回放无 CSP 报错、外部请求和页面级横向滚动。上轮存档的计分页复放仍有 CSP 样式提示，分批发货对照有一次控件等待失败。 [回放目录](browser/) · [迁移对照首败](browser/baseline/shipment/embed-760/result.json)

真实 React Studio 对三份模型稿及三份作者参考各跑两种窗口，共 12 组完成当前按钮点击、服务响应及 SQLite 读回。1280 窗口右栏 661 像素，1440 窗口右栏 748 像素。程序集成用作者参考展示视觉目标，模型稿适合回放已生成结果。预约快照继续携带归档的独立验收 1/6，计分快照的归档独立验收为 7/7，报销快照仅有本轮记录的制页检查与定向回放。 [作者实拍和响应](studio/candidate-design/result.json) · [模型实拍和响应](studio/candidate-model/result.json)

## 报销跨轮保留

两个模型响应均用局部替换。布局阶段改了金额位置和尺寸；业务结构变更阶段从该 HTML 继续修改，新增备注并显示实际回读。三个尺寸下金额与提交按钮的坐标和宽高完全相等，备注在下一行。采用回放中两条旧行保留，旧备注为 null，只有预览的试填留在副本。 [两轮坐标和旧行断言](continuity-recheck.json) · [修改前](browser/visual/expense-layout/embed-760/01-entry.png) · [新增字段后](browser/visual/expense-field/embed-760/01-entry.png)

真实 React Studio 中通过对话框连续提交两句，重放归档的两份原始模型局部替换。契约和验收使用固定响应，外部模型 0 笔。两稿尺寸一致，120 元试单从第一份预览留到第二份，一次采用升到 V2，工作库只留下原先待批的 300 元单。该轮验收来源是隔离回放，快照索引继续保留各模型制页原有的证据边界。 [一稿及试填](studio/continuity-replay/02-layout-preview.png) · [二稿及备注](studio/continuity-replay/03-field-preview.png) · [采用后](studio/continuity-replay/04-adopted.png) · [回放结果](studio/continuity-replay/result.json)

500 元门槛为固定契约回放。旧 300 元仍进入负责人待办并可审批，新 200、201、300、500 元直接通过，新 501 元待批。该次变更在预览副本验证后放弃。保留条件已进入通用生成提示，真实模型对新门槛的首稿、未见领域迁移及长期连续修改的视觉质量仍待验证。 [原始断言](continuity.mjs) · [已执行结果](continuity-recheck.json)

## 快照复用

从工作树根目录运行下列命令。每次给新报告名。浏览器回放打开新的 SQLite 与端口，独立模式调用项目导出器并实登；Studio 回放从新项目加载 `contract.json`、`ui/index.html` 及存在的 `labels.json`、`design.json`、`verification.json`。快照里没有试用数据和账号。 [七份快照及证据指纹](candidates/index.json)

```powershell
$visual = 'proposal/evidence/2026-12-23-workspace/visual'
node "$visual/browser.mjs" inspect-01 candidates score-design embed 480
node "$visual/browser.mjs" inspect-01 candidates expense-note-model embed 760
node "$visual/browser.mjs" inspect-01 candidates booking-design standalone 1440
node "$visual/studio.mjs" inspect-01 candidate-design
node "$visual/studio.mjs" inspect-02 continuity
node "$visual/continuity.mjs" continuity-01
```

`studio.mjs` 默认读取 `code/studio-prototype/dist/client`。要在系统临时目录构建并验证当前树，可从 `code/studio-prototype` 运行本地 `node ./node_modules/vite/bin/vite.js build --outDir <新临时目录>`，再把该目录作为 `studio.mjs` 第三个参数。

## 首败与回归

- 五次完整制页在输出上限处截断，保留原稿。报销首稿、练琴与工具柜几乎全在推理，预约与发货只留出不完整的 HTML。最后调整了完整稿与局部替换的提示衔接，未用额外模型调用评估这段文字的独立效果。 [原始计量](process.md)
- 预约浏览器首轮误把可折叠入口当普通按钮，补识别后嵌入页通过；独立窗再遇一次异步读回等待，调整等待后同一页面通过。计分独立与真实 Studio 初次加载因验收摘要缺少场景数组而失败，交付快照用同一契约完整的归档验收复验通过。模型原始输出均完整保留。 [预约首败](browser/visual/booking-redraw/embed-480/result.json) · [独立窗首败](browser/corrected/booking-redraw/standalone-1440/result.json) · [Studio 首败](studio/design-confirmed/result.json)
- 报销 Studio 连续回放首败来自固定验收脚本把原话编号写死。并行 Chrome 回归时也曾等不到 20 秒内的制页检查响应。按实际收到的来源编号取值，并等待当前请求完成后，原两份局部替换与采用流程通过。 [编号错误](studio/continuity-diagnosed/result.json) · [响应超时](studio/continuity-final/result.json)
- 制页、局部修改、设计约定和 domain guard 定向 72/72，全 Kernel 853/853。Chrome 扩展回归 113/113，无跳过，覆盖操作区、首笔入口、真实回读、页面显示及 Studio 入口。共享树较早的整仓 `npm test` 是 3,025 通过、1 失败、1 跳过。失败项为旧应用在多个版本间的 CSV 下载，单独重跑通过。跳过是 Windows 拒绝创建合成符号链接。 [测试摘要](regression.json)

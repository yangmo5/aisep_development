# 首次制页试验过程

## 规模与接口

本轮取原报销、迁移练琴和异形计分三个归档契约，各发一次 `ui` 请求。沿用现有 `createMeter`、DeepSeek Flash、动态档位、32,768 completion token 上限以及项目预算。每例以独立目录和一次调用为上限。浏览器验证使用新端口和隔离数据库。 [实验入口](generate.mjs) · [报销输入](runs/expense/prompt.json) · [练琴输入](runs/practice/prompt.json) · [计分输入](runs/score/prompt.json)

宿主给出普通 `<title>`、`<style>`、`<main>` 和 `<script>` 可改底稿，也接受完整 HTML。输入只投影公开动作、查询字段、显示名、原话及已有构图方向，契约完整形状留给既有动态档位判断。宿主低优先级样式及本地可组合布局供页面选用。`aisepView` 在页面内使用现有 `aisep.caps/query/command`，给出授权查询、目标绑定、写后读回、不重复提交和就地反馈。可按案例独立布局与配色。两次完整返回都采用局部普通 HTML，组合后继续走现有 `generateUi` 与 `validateUi`。完整 HTML 回退有单测覆盖。 [实验模块](first-view.mjs) · [单测](first-view.test.mjs)

## 实模账本和首败

| 归档 | 上轮首稿 | 本轮账本 | 本轮首稿结果 |
| --- | --- | --- | --- |
| 报销 | `low` 截断，36,652 token，250.37 秒 | `high`，输入 1,741，输出 32,768，含推理 29,104，共 34,509，111.93 秒 | CSS 完整，录入标记到反馈元素处截断，尚无读写脚本。保留一稿。 [首败](runs/expense/result.json) · [原文](runs/expense/raw/01.txt) · [旧账本](../runs/first/expense/usage.jsonl) |
| 练琴 | `low` 截断，35,934 token，246.82 秒 | `low`，输入 881，输出 18,680，含推理 15,167，共 19,561，56.99 秒 | 完成生成但外层文字触发严格解析。按普通 HTML 路径提取同一唯一围栏后通过页面检查。Chrome 发现输入标记值为空，使用可见字段输入有效值再点击，原生 `submit` 在嵌入沙箱没有到达内核。 [首败](runs/practice/result.json) · [原文](runs/practice/raw/01.txt) · [同稿重放](recovery/practice-fence/result.json) · [点击证据](browser/diagnose/practice/experiment/embed-760/result.json) · [旧账本](../runs/transfer/practice/usage.jsonl) |
| 计分 | `low` 完整且通过浏览器任务，32,017 token，94.75 秒 | `low`，输入 1,118，输出 8,506，含推理 6,044，共 9,624，26.14 秒 | 生成完整，检查判定首笔入口存在。模型把 `view.run` 直接放在绘制函数里，按钮没有实际点击绑定，480 和 760 均点不到首分。 [原文](runs/score/raw/01.txt) · [页面检查](runs/score/ui-check.json) · [480](browser/first/score/experiment/embed-480/result.json) · [760](browser/first/score/experiment/embed-760/result.json) · [旧账本](../runs/first/score/usage.jsonl) |

合计 **3 次真实请求、63,694 token、195.06 秒**。其中输入 3,740，输出 59,954，含推理 50,315，模型重试 0 次。金额未由项目计量器返回。浏览器、快照恢复、独立运行和命令重放均为零新增模型调用。旧报销的实验档位为 `low`，本轮项目动态策略选 `high`。报销后缩短了实验指令并减少重复设计投影。单案一稿同时受采样、提示版本与档位影响，只能记录完成度与实际开销。 [报销账本](runs/expense/usage.jsonl) · [练琴账本](runs/practice/usage.jsonl) · [计分账本](runs/score/usage.jsonl)

练琴首屏配色接近基线，重复解释较多且混入中文标签。原归档页的控件布局更紧凑，新增、目标编号绑定、完成和刷新均跑通。计分稿有两个明显入口，但用了同色面，开局前看不到左右计分板，且首分停住。旧模型稿有更强的左右识别度，单次 Chrome 跑到了终局、拒绝、刷新和重开。两个实验稿均留作失败证据。 [练琴同状态旧图](browser/control/practice/archive/embed-760/01-empty.png) · [练琴新图](browser/first/practice/experiment/embed-760/01-empty.png) · [计分旧终局](browser/control/score/previous/embed-760/04-terminal.png) · [计分新首屏](browser/first/score/experiment/embed-760/01-empty.png)

## 报销恢复及范围

1. 保留实模输出完整的样式和录入标记。从断处接入个人结果和负责人待办。从上轮同契约模型稿核对两条读路径、本人范围、审批目标和拒绝恢复。复用宿主助手实现同样的业务交互。只显示已授权的数据，提交人显示沿用现有 Studio 别名的投影。 [恢复脚本](expense-recovery.mjs) · [补全交互](expense-recovery.js) · [上轮模型稿](../runs/revision/expense-layout/snapshot/ui/index.html)
2. 保留原稿底色、主动作色、文字层次和状态色。把事由放一整行，把大号金额和提交放同一行，调整金额提示、记录分隔和焦点样式。首轮视觉检查后把背景固定铺满窗口，消除独立窗口短内容时的断带。 [CSS 补全](expense-recovery.css) · [短内容旧图](browser/verified/expense/experiment/standalone-1440/04-pending.png) · [最终图](browser/release/expense/experiment/standalone-1440/04-pending.png)
3. 第一次恢复通过 `validateUi`，真实嵌入点击却暴露了原生表单在脚本沙箱里无法提交。同一报销稿改用 `type=button` 的点击和 Enter 监听，保留 HTML 校验和输入。独立首个浏览器回放另因测试工具误把导出服务 `url` 属性当作函数失败，按真实接口修正后验证登录、拒绝和刷新。 [嵌入首败](browser/first/expense/experiment/embed-480/result.json) · [导出回放首败](browser/first/expense/experiment/standalone-1440/result.json) · [修复后测试](browser/release/expense/experiment/embed-480/result.json)
4. 快照采用归档原契约，以及来自相同契约哈希的完整独立验收，恢复标为人工补全的模型视觉稿。采用状态仍为待用户决定。已用临时 Studio 在 1440 × 900 和 1280 × 800 实测。三案的调用均止于第一稿，浏览器诊断和报销恢复沿用已有输出。底稿实验和新增绑定助手只在本目录启用。 [候选快照](candidate.json) · [隔离 Studio](studio/isolated/result.json)

定向执行 `node --test --test-concurrency=1 --test-reporter=spec proposal/evidence/2026-12-23-workspace/visual/second/first-view.test.mjs code/kernel/test/domain-guard.test.mjs code/kernel/test/view-design.test.mjs code/kernel/test/view-revision.test.mjs`，23/23 通过。目标可用性检查与独立预期继续沿用共享管线。按本轮范围收证，整仓回归由汇总轮统一执行。 [生成入口](../../../../../code/kernel/gen/pipeline.mjs)

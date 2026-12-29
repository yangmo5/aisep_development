# Prototype Instructions

Run the local server yourself and open the preview in the browser available to this environment. Do not give the user server-start instructions when you can run it.

Before making substantial visual changes, use the Product Design plugin's `get-context` skill when the visual source is unclear or no longer matches the current goal. When the user gives durable prototype-specific design feedback, preferences, or decisions, record them in `AGENTS.md`.

When implementing from a selected generated mock, treat that image as the source of truth for layout, component anatomy, density, spacing, color, typography, visible content, and hierarchy.

Build app UI in `src/`. Keep `.openai/hosting.json`, `worker/index.js`, `scripts/prepare-sites-build.mjs`, and `tests/sites-worker.test.mjs` intact so the same local prototype can be handed to Sites. Before a Sites handoff, run `npm run build` and `npm run test:sites`; the build must leave `dist/client/index.html`, `dist/server/index.js`, and `dist/.openai/hosting.json`.

## Studio 视觉偏好

保留桌面三栏、对话内业务理解和右侧试用的结构。优先打磨真实操作中的字体、控件和边界。中文使用本地 Noto Sans SC 界面字形，英文和数字使用 Inter，控制中英文混排时的字重与断行。沿用 `src/tokens.css` 和 `src/controls.css`。用留白和对齐减少表格线，明确区分默认、悬停、键盘焦点、选中、不可用与报错。对照 1440 × 900 和 1280 × 800 的真实样例再交付。不要为展示样式增加入口。

当前工作台在左下角提供“用户版 / 开发者版”切换。两个视图共用同一项目、同一份 Kernel 工作版和同一份试用数据。用户版保持业务语言和简洁界面，右侧默认显示可操作原型。开发者版显示真实内核契约、角色规则、来源、独立检查、处理阶段和模型用量，保留原型入口，禁止伪造阶段或另存一份业务状态。视图切换不请求模型、不重置身份、不丢失输入。旧的琴房、留言板和折扣项目仍是浏览器本地样例，必须明确标注“样例”，不能当作真实 Kernel 项目。新项目直接从 Studio API 创建 Kernel 项目。

工作台的体验要延伸到代码生成和应用交付。用一个入口衔接审阅、生成进度、检查结果和打开应用，源码与检查细节按需查看。

项目理解可以点开一条业务规则，查看来源、本轮改动、当前身份的试用结果与同版检查。历史理解只读，核对过程不能代替用户执行业务动作。对话里的进度只展示真实事件，区分样例、规则预期、实际验证和未测。未落实的改口要跟到生成审阅，防止误交付旧版。开发方法用业务语言说明实际步骤差异，技术细节按需展开。

试用身份入口放在原型工具栏，头像、人名、角色和选中状态与真实身份编号绑定。只有当前查询能证明时才标注共享或个人可见，角色名和试用别名不推导权限。验证切人后的读取范围、输入草稿、键盘操作和在同一条记录上的结果。

「从需求到结果」按请求和版本呈现，问题卡只保留原始选项、真实回答与可核对的引用。规则可以同时引用多题，不凭字面相似度推断来源。旧版缺少关联时直接说明。区分规则场景、起始状态、页面检查和实际操作，空库没有首条记录的创建路径时，显示具体问题。历史轮次不得打开其他轮次的试用页。

2026 年 12 月 23 日确认保留当前桌面交互风格。用户版沿用简洁三栏和现有聊天风格，优先呈现对话、业务理解和可操作原型。

当前开发者版顶栏扁平化提供「原型、8 元组 DSL、多 Agent 协作、知识与技能、系统策略、交付」六组一级导航。概览、规则、变更对照与样式记忆统一收纳在「8 元组 DSL」内。保留按轮次查看材料的能力，开发者仍可在已有轮次按需查看原话、推导、分歧去向、知识依据、实际选择、界面方向与检查。界面只按真实记录呈现过程，分清已测与建议。

生成原型按实际业务设计，界面和交互质量须达到工作台水准。生成的应用围绕自己最重要的内容、操作和结果设计，不能套用 Studio 的品牌外壳。改口时只改本次要求涉及的内容，保留其余业务规则、已采用的外观和无关交互。

开发者版「运行」默认打开协作任务依赖图。连线来自实际前置或父任务，调用归属用虚线。节点直接标明模型、Kernel 程序或工具。执行时间确有重叠时才标「同时执行」，旧项目只展示已归档阶段。看板、成员和动态共用同一运行记录，选中节点能定位前置、已记录的用量和产物及节点动态。回放按记录时点展示，后续失效不能覆盖较早的完成状态。1280 右栏优先确保图与详情均可查看，展开工作区后并排。可用 `?project=…&view=collaboration` 一次性直达，保持常规入口、原有编辑草稿和用户版体验。

单任务的图保持紧凑。跨级依赖线绕开中间卡片，键盘可达每个节点。运行中的详情以实际开始时间显示已用时，回放以所选时点为准。用量只随模型调用展示，预期产物标「生成中」，无值的字段按需省略。执行安排按该时点的来源标「默认安排」或「模型建议」，可展开对应的业务理由。

复制协作链接时用 `run` 带上正在查看的运行。首次进入按同项目记录定位，缺失时沿用默认运行。普通对话保留已记录的短业务说明及原始语言。预览、采用和失败以工作版和回执状态为准，同一轮只提示一次预览操作。

生成单据和多字段列表时，参考本机 Odoo 的字段组、共享列和动作层级。用实际工作区宽度验证长短状态、金额和操作的对齐。一个任务只用一个主标题，避免重复导航、统计和层层套框。保留用户指定的配色、交互和业务含义。单列内容与高频操作工具按自己的任务布局。

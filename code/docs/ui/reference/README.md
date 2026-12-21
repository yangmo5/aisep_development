# AISEP 参考模板与视觉规范

2026-12-21 · 同时约束 **AISEP Studio 工作台** 与 **生成的业务原型**。本目录只含静态 HTML/CSS 参考模板，无外部字体、CDN、图标库或 JS 框架。

## 模板与截图

| 文件 | 用途 | 截图 |
| --- | --- | --- |
| [tokens.css](tokens.css) | 共享视觉 token（中性灰阶、单一蓝强调色、字号、圆角、间距） | — |
| [studio.css](studio.css) | Studio 三栏壳层与对话/问题卡/项目理解/宿主工具栏组件 | — |
| [aisep-base.css](aisep-base.css) | 独立单文件基础样式表（≤250 行、无业务词），供生成原型注入使用 | — |
| [studio.html](studio.html) | Studio 试用态（内嵌 `prototype.html` iframe） | [1440×900](screenshots/studio-1440.png) · [1280×800](screenshots/studio-1280.png) |
| [studio-question.html](studio-question.html) | Studio 首轮提问态 | [1440×900](screenshots/studio-question-1440.png) |
| [prototype.html](prototype.html) | 班级留言板 L2 老师视角（仅用 `aisep-base.css` 与 12 行布局样式） | [1440×900](screenshots/prototype-1440.png) |

## 设计原则

- **中性底色 + 单一强调色**：背景暖灰 `#f7f7f5`，内容纯白 `#ffffff`，唯一强调色 `#2f5bd3` 只用于链接、焦点环、选中强调与「本轮变化」提示线；主按钮用墨色 `#1c1917`。
- **细线代替卡片阴影**：用 1px `#e7e5e4` 分隔区域和列表行；除浮层/对话框外不使用阴影。
- **左对齐与克制留白**：文字、表单与空状态左对齐，4px 间距阶梯，少而清晰的按钮。
- **文字与小圆点表达状态**：状态标签 = 文字 + 6px 圆点，不依赖大面积彩色胶囊。
- **用真实业务数据排版**：不用占位大标题或装饰性统计卡片。

## 去 AI 痕迹清单（自查必过）

以下做法在 Studio 和原型中均禁止：

- 背景或文字渐变
- 图标方块 + 渐变大标题头
- 圆角大于 8px 或浮空阴影卡片
- 卡片嵌套卡片
- emoji 或 ✨ 类装饰符号
- 薄荷绿 / 青绿 / 紫色发光强调色
- 满屏药丸胶囊标签（pill badges）
- 居中巨型空状态 + 大段引导文案
- 绿色或彩色「AI 建议」文字
- 每个小标题前加图标
- 全大写眉标（uppercase eyebrow labels）
- 入场动画
- 说教式文案（「让我们…」「轻松…」「智能…」「为您…」）及感叹号

## Token 速查

| 类别 | Token | 值 |
| --- | --- | --- |
| 底色 | `--bg` / `--surface` / `--surface-2` | `#f7f7f5` / `#ffffff` / `#fafaf9` |
| 交互 | `--hover` / `--selected` | `#f1f0ee` / `#ecebe8` |
| 边线 | `--line` / `--line-strong` | `#e7e5e4` / `#d6d3d1` |
| 文字 | `--ink` / `--ink-2` / `--muted` / `--faint` | `#1c1917` / `#44403c` / `#78716c` / `#a8a29e` |
| 强调 | `--accent` / `--accent-soft` | `#2f5bd3` / `#eef2fd` |
| 状态 | `--ok` / `--warn` / `--danger` | `#2f7d4f` / `#9a6700` / `#b42318`（各配浅底 `*-soft`） |
| 字号 | 徽章 / 辅助 / 控件 / 正文 / 小节 / 标题 | `12 / 13 / 14 / 15 / 16 / 20 px`，字重仅 `400 / 500 / 600` |
| 圆角与尺寸 | 控件 / 面板 / 控件高 / 紧凑高 / 列表行 | `6px / 8px / 32px / 28px / ≥44px` |
| 间距 | 4px 阶梯 | `4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 px` |
| 焦点与动效 | `:focus-visible` / 过渡 | `2px solid var(--accent)`（偏移 2px）/ `120ms` 仅背景与透明度 |

## 组件清单

- **Studio**：项目列表行（单行 32px，悬停显「…」）、对话消息（用户浅底右对齐，AISEP 无底左对齐）、问题卡（顶线 + 单选细线行，首项描边「推荐」徽章与灰色理由）、项目理解（顶线表格 + 2px 蓝线「改动」行）、输入框（带可移除描边引用标签）、引用标签、宿主工具栏（40px，试用身份 / 选择元素 / 重置试用数据）、原型框（白底 1px 边框 8px 圆角）、空状态（左上角一行灰字）。
- **原型（`aisep-base.css`）**：应用头（`header.app` 52px）、下划线标签页（`nav.tabs`）、工具栏（`.toolbar`）、表单（`form`/`label`/`input`/`textarea`/`select`）、列表行（`ul.list > li`，带 `data-aisep-entity` 和 `data-aisep-id`）、状态标签（`.tag[data-tone]`）、提示（`.notice[data-tone]`）、详情侧栏（`aside.detail` + `dl`）、空状态（`.empty`）。

## 文案规则

- 按钮用短动词（发布、通过、删除、提交回答、生成应用）。
- 不用感叹号，不说「AI 为您…」「已智能…」。
- 错误提示写清三件事：原因、已保留输入、下一步怎么办（例如「正文不能为空，已保留你的输入。」）。

## Studio 与原型的边界

- **原型只表达业务软件本身**：使用业务名称和用户身份，不出现 AISEP 品牌、对话或规则面板。
- **Studio 控件留在原型框外**：试用身份、选择元素、重置试用数据、版本说明和「生成应用」都在宿主工具栏与顶栏。
- **单色品牌标识**：Studio 左侧 wordmark 改为墨色 `AISEP`，取消旧版绿色图标块。

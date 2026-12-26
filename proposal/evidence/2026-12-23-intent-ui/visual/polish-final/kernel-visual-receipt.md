# Studio 原型视觉与项目选择验收

在本机 Chrome 159.0.8154.113 的 1440 × 900 和 1280 × 800 视口实拍，设备像素比为 1。使用原型生产构建，通过现有 Studio API 创建项目，将归档的共享冰箱和乒乓球页面及契约加载到各自的临时 SQLite。归档中缺少可关联的对话轮次或核验记录时，开发者版显示未记录。每个尺寸独立回放。全程使用隔离端口，4385 无写入或重启。

[实测数据](kernel/interaction-replay.json) · [回放脚本](kernel-workbench-replay.mjs) · [问题原图](../live-trials/advice-r2/01-narrow-studio/02-member-a-submit.png)

## 实测结果

- 两个尺寸均创建三个同前缀乒乓球项目。侧栏保持单行，中间省略后露出「单打」「双打」。悬停或用 Tab 聚焦时显示完整标题和真实更新时间，两项完全同名的双打项目另显示各自的项目编号。按 Escape 关闭提示后焦点仍在项目行。
- 搜索前缀同时命中三个项目，全部显示完整标题和更新时间。多项命中时，Enter 先把焦点移到结果，用户再选中项目。完整编号可以直接搜索。通过侧栏和搜索分别打开同名项目，右侧实际从各自的 Kernel 读出左方 1 分或右方 1 分。三个项目的原名未变。
- 共享冰箱用志愿者登记食品，切到开发者版后，居民认领同一条记录。返回用户版仍可见已认领状态。两个视图及语言切换保留项目、契约版本、当前身份和草稿。角色切换按原有规则隔离草稿，切回原身份可继续编辑。新项目显示空状态，空输入时发送按钮禁用。已存在工作版的空历史直接显示业务理解。
- 试用身份、语言菜单、视图切换和生成审阅均经键盘操作核对。生成审阅打开与返回保留草稿，并把焦点交回生成按钮。回放共执行两项试用写入，模型调用为 0，没有触发正式导出或生成。两个目标尺寸均加载本地中英文界面字体，主页面横向溢出为 0，已测工具栏控件完整可见。

## 旧回执里的零轮廓和 404

- [旧回执](interaction-replay.json)只存了控件的样式值，缺少目标元素、输入方式和容器样式。在真实 Kernel 项目中以 Tab 复测，聊天文本框自身的 outline 仍为 0，原本由浅色容器边框和阴影反馈焦点。已在容器增加实测 2 px 蓝色轮廓。另一个实际键盘缺陷是语言菜单关闭后焦点掉到页面，现已复用身份菜单的返回焦点逻辑。
- 用 4327 本地预览直接请求 `/favicon.ico` 得到 404，页面标签图标缺失。最终隔离回放的资源和 API 无失败、控制台无错误。标签页图标未纳入本轮改动。
- Product Design `user_context_preflight.py` 在本机以只读方式运行，结果为 `missing`。未发现插件保存的 AISEP 偏好，验收沿用仓库内的设计约定。

## 变更文件

| 文件 | 改动 |
| --- | --- |
| [ProjectDirectory.jsx](../../../../../code/studio-prototype/src/ProjectDirectory.jsx) · [App.jsx](../../../../../code/studio-prototype/src/App.jsx) | 项目标题和真实目录信息，侧栏提示，搜索键盘选择，语言菜单 |
| [kernel-client.mjs](../../../../../code/studio-prototype/src/kernel-client.mjs) · [useKernelProject.js](../../../../../code/studio-prototype/src/useKernelProject.js) | 保留服务器更新时间，已有操作成功后刷新目录元数据 |
| [TrialToolbar.jsx](../../../../../code/studio-prototype/src/TrialToolbar.jsx) · [KernelConversation.jsx](../../../../../code/studio-prototype/src/KernelConversation.jsx) | 身份与语言共用焦点行为，已存在工作版的空历史展示 |
| [visual-polish.css](../../../../../code/studio-prototype/src/visual-polish.css) · [styles.css](../../../../../code/studio-prototype/src/styles.css) · [kernel-workspace.css](../../../../../code/studio-prototype/src/kernel-workspace.css) · [dialogs.css](../../../../../code/studio-prototype/src/dialogs.css) | 工作台控件、字体密度、边框、项目卡、焦点与原生生成审阅 |
| [kernel-client.test.mjs](../../../../../code/studio-prototype/tests/kernel-client.test.mjs) | 同名项目按确切编号识别并保留时间，兼容已有浏览器状态 |

## 截图与运行

| 画面 | 1440 × 900 | 1280 × 800 |
| --- | --- | --- |
| 用户版、业务理解与试用 | [截图](kernel/user-understanding-1440.png) | [截图](kernel/user-understanding-1280.png) |
| 侧栏单行和键盘项目提示 | [截图](kernel/project-keyboard-details-1440.png) | [截图](kernel/project-keyboard-details-1280.png) |
| 搜索区分同名项目 | [截图](kernel/project-search-same-names-1440.png) | [截图](kernel/project-search-same-names-1280.png) |
| 开发者版内核面板 | [截图](kernel/developer-kernel-1440.png) | [截图](kernel/developer-kernel-1280.png) |
| 生成审阅 | [截图](kernel/generation-review-1440.png) | [截图](kernel/generation-review-1280.png) |

- 原型子项目 `npm test` 通过 105 项，Chrome 既有两组回放另通过 15 项。`npm run build` 成功，仍有 Vite 的大包提示。`git diff --check` 通过。
- 验收限于 Chrome、隔离项目与生成审阅。正式生成、跨浏览器和真人验收未覆盖。早先启动的 CLI 在收到本会话独立执行要求后已退出，后续修改和验收由当前会话完成。未提交或推送。

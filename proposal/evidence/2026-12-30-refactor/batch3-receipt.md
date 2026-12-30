# Batch 3 验证回执：任务驱动设计参考、解除错误壳层锁定与实践库 2.3.0

- **日期**：2026-12-30
- **分支**：`refactor/aisep-20261230`（基于 Batch 2 提交 `074eb96e`）
- **对应方案**：[04-antigravity-implementation-plan.md](../../../proposal/docs/04-antigravity-implementation-plan.md) §4.2、§4.3、§5 批次 3

## 1. 基线对照（修改前可复现失败）

在 `074eb96e` 基线上，先在 `code/kernel/test/ui-guidance.test.mjs` 与 `code/kernel/test/native-presentation-pipeline.test.mjs` 写入 3 个对照测试，实跑复现以下 3 处失败（退出码 1，11/14 通过、3 失败）：

1. `ui-pattern-library.mjs:273` 对未明确指定风格的需求设置 `lockShell: !userExplicitStyle`（返回 `true`），导致 `guidance-pack.mjs` 默认注入 `lockShell: true` 与 `canonicalViews: true`，并在 `summarizeGuidancePack` 中对缺失值以 `?? true` 默认锁定。
2. 同结构不同任务被角色/实体计数规则强制套用固定壳层；同一 1 实体任务从 1 角色增加到 2 角色时，风格参考从 `single-user-utility` (`single`) 无故翻转为 `record-ledger-crud` (`sidebar`)。
3. `presentation-gen.mjs` 在 `lockShell === true` 时覆盖模型按任务选出的 `navigation` 与 `theme`，且在 `scope.status === 'unknown'` 的非重设风格演进中未保护已采用的 `theme`/`navigation`。
4. 实践库停留在 `2.2.0`（18 条），缺少方案 §4.2 要求的 6 项通用软件知识主题；`code/software_engineering_templates/README.md`、`practices/README.md` 和 `skills/frontend-implementation.md` 残留已删除的 `agent-v1/` 路径引用。

## 2. 本批工程改动

### 2.1 解除错误壳层锁定并拆分「建议布局」与「用户保留布局」
- `code/server/knowledge/ui-pattern-library.mjs`：
  - 彻底移除无明确风格时的 `lockShell: !userExplicitStyle` 强制锁定，统一输出 `lockShell: false`。
  - 新增 `extractExplicitLayoutPreferences(text, design)`，区分 `layoutMode: 'suggested' | 'user-preserved'`、`suggestedLayout`（建议参考，不强制覆盖）与 `preservedLayout`（仅包含用户显式要求的导航/预设/主色/密度/圆角）。
  - 按任务类型、操作频度、读写范围与约束排序（区分 `focused-workspace`、`review-workbench`、`live-console`、`stateful-console`、`schedule-booking`、`spatial-canvas`、`record-ledger`、`multi-subsystem`）：同结构（2 角色 1 实体）不同任务返回不同建议布局；向同一任务增加参与/只读角色不无故翻转视觉风格；双角色计分台仍命中 `live-interactive-console`。
- `code/server/knowledge/guidance-pack.mjs`：移除强制 `lockShell`、移除自动附加 `canonicalViews: true`，消除 `summarizeGuidancePack` 中的 `?? true` 默认锁定，透传 `layoutMode`、`taskArchetype`、`suggestedLayout`、`preservedLayout`。
- `code/kernel/gen/guidance-prompt.mjs`：`formatUiGuidance` 对未指定风格输出「建议布局参考（可按任务调整）」，仅对显式 `preservedLayout` 输出「用户要求保留的布局/风格」，消除未请求时的「锁定壳层基准」。
- `code/kernel/gen/presentation-gen.mjs`：
  - `stabilizePresentationShell` 停止以 L3 默认值覆盖模型按任务选出的 `navigation`/`theme`，改为仅落实用户显式 `preservedLayout`（同时保留 `subsystemPolicy` 的 `flat`/`fk-tier`/`design` 结构整理）。
  - 新增 `preserveAdoptedShell`：当已有已采用设计且本轮未要求改布局/换风格时，保留已采用的 `theme`、`navigation`、`brandTitle` 与 `overrides`；明确要求换风格或布局调整（如「布局再舒服些」）时放开对应候选供审阅。
- `code/server/core/kernel-knowledge-library.mjs`、`code/studio-prototype/src/kernel-library.mjs`、`code/studio-prototype/src/KernelLibrary.jsx`：开发者知识视图将未锁定的模式卡由「壳层锁定」改为「建议布局 / Suggested layout」，显式保留时显示「用户保留布局 / User-preserved layout」。

### 2.2 发布实践库新版 `2.3.0`（保留 `1.0.0`–`2.2.0` 不可变历史）与清理 `agent-v1` 失效路径
- 新增 `code/software_engineering_templates/practices/2.3.0.json` 与 `2.3.0.zh-CN.json`（共 24 条：完整继承 `2.2.0` 的 18 条并新增 6 条通用软件知识：`identity-profile`、`author-display`、`search-filter`、`entry-feedback`、`historical-state`、`import-preview`，均含适用条件、指引、例外、检查步骤、依据与公开来源），在 `manifest.json` 登记新版 SHA-256 摘要并更新 `current: "2.3.0"`；`1.0.0`–`2.2.0` 原始字节与摘要零改动。
- `code/software_engineering_templates/practices/engineering-methods.json` 升至 `1.2.0`，补齐 6 条新实践的工程方法投影。
- `code/server/knowledge/practices.mjs`、`product-review-retrieval.mjs`、`decision-guidance.mjs`：接入 6 条新实践的任务检索与匿名排除护栏（匿名意见箱请求自动排除 `identity-profile` 与 `author-display`，不反向注入公开昵称或头像）；将 `entry-feedback` 归入实现期检查，不挤占澄清题卡预算。
- `code/kernel/gen/platform-invariants.mjs` 与 `code/kernel/gen/product-review.mjs`：微调表述长度，保持 `productReviewPrompt.length < 2300`（实测 2283 字符）同时完整保留 Batch 2 的宿主认证与资料分离、细粒度 `aiDefaults` 规则。
- 修正 `code/software_engineering_templates/README.md`、`practices/README.md`、`skills/frontend-implementation.md` 中的已删除 `agent-v1` 路径引用（复查全目录 `Select-String 'agent-v1'` 为 0 命中；59 份 `*_template.md`、`catalog.json`、`registry.json` 零字节变动）。

### 2.3 已废弃旧断言变更记录（保留核心保护语义）
- `code/kernel/test/guidance-pack.test.mjs`：将原先专门断言「未指定风格时 `lockShell === true` 且 `canonicalViews === true`」的旧断言更新为断言 `lockShell === false`、`layoutMode === 'suggested'`、`canonicalViews === undefined`，并新增 `preservedLayout` 与 `2.3.0` 6 条通用实践检索/匿名排除断言；保留全部 59 模板哈希校验、6 张 UI 模式卡命中、`subsystemPolicy` (`flat`/`fk-tier`/`design`) 及 L1–L4 适配演化断言。
- `code/kernel/test/guidance-module-a.test.mjs`：将旧 `锁定壳层基准` 提示断言与旧 `lockShell: true` 覆盖测试拆分为两项：无 `preservedLayout` 时尊重模型任务选择并继续通过 `subsystemPolicy: 'flat'` 清理伪子系统；有 `preservedLayout` 时把模型漂移恢复到用户显式要求并保留 `brandTitle`。
- `code/kernel/test/kernel-library.test.mjs`：将 `catalog.editions` 与 `catalog.current` 更新为包含 `2.3.0`，同时显式断言历史 `2.2.0` 与 `1.0.0` 仍可解析。
- `code/studio-prototype/tests/guidance-library-ui.test.mjs`：补充断言开发者面板展示「建议布局 / Suggested layout」而非「壳层锁定 / Shell locked」。

## 3. 验证结果（非浏览器与浏览器分开报告）

### 3.1 非浏览器单元与集成测试（本地隔离运行，0 次实时模型调用）
```powershell
cd code
node --test kernel/test/ui-guidance.test.mjs kernel/test/native-presentation-pipeline.test.mjs kernel/test/guidance-pack.test.mjs kernel/test/guidance-module-a.test.mjs kernel/test/guidance-module-bc.test.mjs kernel/test/kernel-library.test.mjs kernel/test/product-review.test.mjs kernel/test/g5-platform-guidance.test.mjs kernel/test/domain-guard.test.mjs studio-prototype/tests/guidance-library-ui.test.mjs
```
- 结果：**77/77 通过，0 失败，0 跳过**（含 `domain-guard.test.mjs` 6/6、`kernel-library.test.mjs` 4/4、`guidance-pack.test.mjs` 8/8、`ui-guidance.test.mjs` 12/12、`native-presentation-pipeline.test.mjs` 2/2）。

### 3.2 浏览器端真实交互测试（隔离 HTTP + SQLite + Chrome 无头，0 次实时模型调用）
```powershell
cd code
node --test --test-concurrency=1 kernel/test/p3-free-ui.browser.mjs kernel/test/g9-readback.browser.mjs studio-prototype/tests/frame-readiness-p4.browser.mjs studio-prototype/tests/batch3-design-scenarios.browser.mjs
```
- 原有 3 套浏览器套件（`p3-free-ui.browser.mjs` 5/5、`g9-readback.browser.mjs` 14/14、`frame-readiness-p4.browser.mjs` 1/1）：**20/20 通过，0 失败，0 跳过**。
- 新增 4 场景真实操作套件（`studio-prototype/tests/batch3-design-scenarios.browser.mjs`）：**1/1（含 4 完整场景）通过，0 失败，0 跳过**，覆盖：
  1. **资料（公司通讯录）**：命中 `2.3.0` `identity-profile`，同名为 `林夏` 的 `member-1`（研发部）与 `member-2`（设计部）隔离；`member-1` 改自身头像为 `溪蓝` 成功，`member-2` 行不出现越权按钮且后端 `updateAvatar` 返回 `GUARD` 零写入；点选 `card_dir::title` 仅生成引用标签不改数据；切换至 `member-2` 清空旧引用；刷新后保持。
  2. **预约（设备预约 30 分钟 + 10 分钟间隔）**：命中 `interval-policy`；空态可见；预约 `3D 打印机 A` `09:00–09:30` 成功；`09:39` 触发 `GUARD` 拒绝、保留表单输入 `09:39` 且零写入；`09:40` 成功；`激光切割机 B` `09:15–09:45` 不受影响；刷新保持 3 条。
  3. **计分（乒乓球计分器）**：命中 `live-interactive-console`（`inline-console` + 直接大按钮，无弹窗遮挡）；点击及键盘 `Enter` 推进至 `10:10` → `11:10`（仍为 `进行中`）→ `12:10`（`甲方胜` 并锁定）；终局后调用 `addA` 被后端 `GUARD` 拒绝；点击 `开新一局` 恢复 `进行中`。
  4. **货架位置（仓库平面图自由交互 HTML）**：通过 `generateUi` 真实校验（无 `localStorage`、无首屏自动写入、全部经 `aisep.query`/`aisep.command`）；移动 `A1` 至 `(10, 35)` 成功；试移至 `B1` 重叠区 `(50, 10)` 被 Kernel AABB `GUARD` 拒绝并保持 `(10, 35)`；修改货架显示颜色为琥珀色不改坐标；开启「选择元素」点击 `A1` 仅添加记录引用，发出 0 次 `moveShelf` 命令；在独立窗口 (`?trialWindow=1`) 读到同一 `(10, 35)` 实时坐标，关闭返回及刷新后均保持。

### 3.3 视觉截图检查（1440×900 与 1280×800）与需人工判断的美学项
本轮在临时目录保存并逐张目视检查了 5 张 Chrome 截图（`01-profile-1440x900.png`、`02-booking-1440x900.png`、`03-scoring-1440x900.png`、`04-shelf-1440x900.png`、`04-shelf-1280x800.png`）：
- 三栏比例稳定，无横向溢出或控件重叠，底部单输入框与引用标签清晰可读。
- **需人工继续判断的美学改进点**：
  1. 原生表格中的预设头像当前以彩色圆点徽章文字呈现（`• 溪蓝` / `• 灰石`），若希望更接近参考稿中的圆形自然主题头像，后续可在原生渲染器中为头像语义提供轻图标或圆形色块组件。
  2. 零模型回退生成的 `live-interactive-console`（计分器截图）中，页面主标题、计分卡标题与下方历史表标题三处重复出现「乒乓球计分器」，且仅 1 局时下方历史表格占去约三分之一高度；模型生成路径应避免重复标题并在单局场景收紧辅助列表。
  3. 设备预约当前以线性表格展示 `09:00–09:30` / `09:40–10:10`，冲突拦截行为正确，但相比按设备分组的时间条视图，肉眼扫描空闲间隔仍偏慢。

## 4. 阶段复盘与进入 Batch 4 前的优先级判断

- **仍未解决的核心问题**：
  1. 历史回执 `board-round3/receipt.md` 记录的教师审核 L2 失败：`kernel-preservation.mjs` 在 `UNVERIFIED_ROLE` 诊断中构造 `sourceIds` 时仅收集当前轮 `originals`，遗漏旧规则自身的授权来源（如 `s6`「作者可以删自己的」），导致补充角色复核因缺来源报 `ROLE_EVIDENCE_UNGROUNDED`。
  2. `board-round3/receipt.md` 另指出 `visibleTo` 渲染缺失（宿主 `/api/caps` 未返回当前身份角色集合导致同能力不同角色节点无法按 `visibleTo` 隐藏）。
  3. 连续演进链（加能力 → 部分拒绝 → 改外观 → 改审批/分批入库）的跨版本范围保护、非 1:1 角色映射、历史存量与新操作分离、点选元素不把业务修改压成纯样式修改，以及中断/迟到回复防护。
- **下一步**：立即按方案 §5 批次 4 推进，先补反例测试再收紧路由、变更范围、保持检查与历史-新操作对照。

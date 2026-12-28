# AISEP 8 小时通宵自进化实证日志（2026-12-29）

- **基线提交**：`d851ce20`（回滚安全标签 `pre-overnight-20261229`）
- **基线项目**：`p_20261228_796a40`（8 实体 5 角色 3 子系统 Mega-ERP，Studio `http://127.0.0.1:4318/`）
- **启动时间**：2026-12-29 00:56 (+08:00)

## Epoch 0（开跑前基线指标）
- 8 实体 Mega-ERP `p_20261228_796a40`：V1 `309.5s` / 12 calls / 6 次重试（按 `retry>0` 计）/ 峰值输出 `16,177` tokens / 0 截断 / 7 组标签 `105/105 (100%)`；
- E1（局部限额 `<= 500`）：`9.4s` 澄清卡 + `55.9s` 增量编译，8/8 实体 & 13/13 未改命令哈希不变，9/9 试用记录存续；
- E2（点选样式 `#0f766e`）：`1.0s` / 1 次 `ui` 调用 / 0 契约调用；
- Stage 4 导出 `V2-4e51d6c9`：53 契约步 + 123 独立步全过，`4/4 K` 全过（`httpP95=2.11ms`, `startup=227.4ms`, `5xx=0%`, `authIsolation=100%`）；
- 待清零真实缺陷：**10 项（D1–D10）**。

---

## Epoch 1 完成记录（00:56 – 01:17，耗时 21 分钟）
- **目标**：清零 `p_20261228_796a40` 实测暴露的 10 项真实缺陷（D1–D10）。
- **验证结果**：
  - 前端构建：`studio-prototype` `npm run build` 0 报错通过（4.31s）；
  - 回归单测：13 个测试文件 **85/85 通过**（含 `domain-guard` 6/6、`overnight-epoch1`、D4/D5/D10、`blueprint-model` 8 实体碰撞 0）；
  - 真实 Chromium 像素与 DOM 核验（1440×900 & 1280×800，项目 `p_20261228_796a40`）：**D1–D10 10/10 全过**（`h1` 计算色 `rgb(15, 118, 110)`；销售员 0 越权新建按钮；蓝图展开/折叠碰撞 0、裁切 0；2-hop 外键展开 `#1 · SUP-SZ-001 · MAT-MCU-32 · 30`；编码芯片单行不折行；顶栏 `已导出 V2` 右缘 0 溢出；泳道 0 裸英文 ID；控制台 0 条 404）。
- **中途拦截自愈**：`epoch1-verifier` 实测拦截 D8 顶栏按钮右侧溢出（+57.3px@1440 / +11.9px@1280），`runtime-ux-fixer` 返工精简后归零。
- **自进化复盘 → Epoch 2 调整**：
  - Epoch 1 提前 69 分钟收官，将余量集中投入 Epoch 2：直接剖析 `p_20261228_796a40` 真实失败日志根治 8 实体多波次 6 次重试、修复 E1 明确数值+保留旧数据改口误触 `grill-me` 澄清卡，并将 `pipeline.mjs`（1,769 行）拆解瘦身至 `< 900` 行。

---

## Epoch 2 完成记录（01:18 – 01:36，耗时 18 分钟）
- **目标**：根治 8 实体多波次 6 次重试、修复明确数值+保留旧数据改口误触 `grill-me`、并将 `pipeline.mjs` 按「一核两态」瘦身至 `< 900` 行。
- **关键改动**：
  - **多波次重试根治**（[cold-start-decomposer.mjs](file:///e:/AISEP_New/code/kernel/gen/cold-start-decomposer.mjs)、[platform-invariants.mjs](file:///e:/AISEP_New/code/kernel/gen/platform-invariants.mjs)、[modular-compiler.mjs](file:///e:/AISEP_New/code/kernel/dsl/modular-compiler.mjs)）：解剖 `p_20261228_796a40` 6 次真实重试（共浪费 93.4s），通用加固：(a) `extractWaveContractPayload` 剥离已知顶层包装键避免平铺 Wave 1 误报额外字段；(b) `inputBoundsVsGuard` 统一契约起草与盲验收按 `command.input` 声明区分 `TYPE`/`GUARD`；(c) `compileContractDelta` 确定性补全非 `extern` 声明式 `effects` 缺失 `modifies`/`sources` 及 `effect.id` 顶层 depth-0 `["row", fk, 1]` 归一化（零领域词、不放宽任何安全/语义边界）。
  - **路由精准化**（[thinking-mode.mjs](file:///e:/AISEP_New/code/kernel/gen/thinking-mode.mjs)）：扩展 `EXPLICIT_DISPOSITION_CUE` 识别「已有(试用)记录保持原样/不变/不动/不追溯」等显式存量处置表述（守住未声明处置仍必触 `grill-me` 的底线）；同步补强中文配色/排版词与双语序保底句剥离，并防止纯只读提问误入点选改样式快车道。
  - **一核两态瘦身**（[pipeline.mjs](file:///e:/AISEP_New/code/kernel/gen/pipeline.mjs) 1,769 行 → **830 行**）：拆出 [ui-pipeline.mjs](file:///e:/AISEP_New/code/kernel/gen/ui-pipeline.mjs)（218 行）、[contract-helpers.mjs](file:///e:/AISEP_New/code/kernel/gen/contract-helpers.mjs)（521 行）与 [plan-and-revise.mjs](file:///e:/AISEP_New/code/kernel/gen/plan-and-revise.mjs)（361 行），11/11 对外导出完全兼容、零循环依赖、零 npm 依赖。
- **实测前后对比（隔离端口 + 真实 DeepSeek Flash，同款 8 实体 5 角色 3 子系统 Mega-ERP）**：
  - 8 实体冷启动耗时：模型累计 `376.1s` → **`160.9s`（墙钟 `143.6s`）**，提速 ~57%（首轮复测 `186.6s` / `166.1s`）；
  - 8 实体冷启动调用与重试：`13 calls / 6 次重试` → **`7 calls / 0 次重试`**（首轮 `8 calls / 1 次重试`），0 截断，单波最大输出 `16,550` tokens；
  - E1 局部限额演进（带真实 SQLite 存量 3 条记录）：澄清卡 `3 题 (9.3s)` → **`0 题`**，执行耗时 `64.9s` → **`24.2s` 墙钟**（3 calls / 0 重试），8/8 实体、13/14 命令、8/8 查询哈希不变，3/3 记录存续，实测 `qty=501` 返 `denied/GUARD`、`qty=100` 返 `ok`；
  - D4/D5 活体验证：V1/V2 `design` 全量留存，`labels.values` 英文括号后缀 0 处；
  - Stage 4 导出（`kernel-native`）：`passed=true`（73 契约步 + 84 独立步），**`K = 9/9`（0 失败）**，`httpP95 = 1.6ms`；
  - 回归单测：15 个测试文件 **104/104 PASS（0 fail, 0 skip）**，含 [overnight-epoch2.test.mjs](file:///e:/AISEP_New/code/kernel/test/overnight-epoch2.test.mjs) 与 [thinking-mode-epoch2.test.mjs](file:///e:/AISEP_New/code/kernel/test/thinking-mode-epoch2.test.mjs)。
- **自进化复盘 → Epoch 3 调整**：
  - 8 实体 ERP 已压进 144 秒 / 0 重试，但尚有两个未验证盲区：(1) `wave-retry-analyst` 剖析出的基线重试 #4（模型在 UI `modal.content` 偶发输出数组而非单节点对象）在多模态异构页面上是否复现；(2) 内核与呈现 DSL 离开 ERP 语境后的真实跨域泛化能力（回合制规则机、双向盲审隐私隔离、极简个人高频复利工具）以及 10 实体 4 子系统集团级规模上限。
  - Epoch 3 按计划启动 4 类跨域压力矩阵 + 10 实体 4 子系统压测，并将 `modal.content` 数组规范化等任何实测暴露的通用 DSL/渲染摩擦交由 `root-cause-fixer` 零领域硬编码根治。

---

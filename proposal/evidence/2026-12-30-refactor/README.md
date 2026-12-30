# AISEP 重构总回执与交接索引（2026-12-30）

依据 [重构与工作区管理方案](../../docs/04-antigravity-implementation-plan.md) 在独立分支 `refactor/aisep-20261230` 上完成第 0 节至第 5 批重构，并通过非浏览器全量单测、生产构建、真实浏览器套件与 §6 跨领域场景验证。本目录汇总全部批次的独立证据，供项目负责人与 Astra 独立审查。

## 一、分支、恢复点与分批提交清单

- **当前分支**：`refactor/aisep-20261230`（未推送 `main`，`main` 保持在重构前恢复点 `333438d6`）
- **远端恢复点（`origin/main` 已核实）**：
  - 恢复点 #1（清理前完整快照）：`156f7cc24a8554fce1396698fac24a73d5c1f665`
  - 恢复点 #2（清理后重构起点）：`333438d682fec656fa9dc2fde7c1d1222ab978f9`
- **本分支 5 批可独立验证提交**：
  1. `3165c6c0` `feat(studio): keep turn-specific understanding inside the conversation` — [第 1 批回执](batch1-receipt.md)
  2. `074eb96e` `feat(kernel): track scoped product decisions through delivery review` — [第 2 批回执](batch2-receipt.md)
  3. `b7a5cd16` `feat(design): offer task-based references and preserve adopted design` — [第 3 批回执](batch3-receipt.md)
  4. `19b43341` `feat(evolution): preserve unaffected behavior and handle later instructions` — [第 4 批回执](batch4-receipt.md)
  5. 本批 `feat(delivery): trace reviewed decisions to verified application behavior` — [第 5 批回执](batch5-receipt.md)

## 二、用户现在可完成的真实操作

- **中栏项目理解与并行试用**：从首次澄清（无规格讨论中）到同版多轮改口、历史只读回看与实时更新，均在中栏消息区内展开，右侧原型保持原宽可操作且同会话/草稿不变；中栏底部维持单输入框与可收起的「最近对话」抽屉。
- **细粒度暂定建议贯通全链路**：可逆产品建议按项拆分（如头像与本人改名分开列），在项目理解、试用拒绝与「生成应用」审阅之间双向核对；排除某项后通过新工作版实际移除对应命令，未确认项不会自动进入正式包。
- **任务驱动设计与实践库 `2.3.0`**：解除无依据时的强制 `lockShell` 锁定，区分「建议布局」与「用户要求保留的布局」，跨业务修订自动保留已采用设计；实践库发版至 `2.3.0`（24 项，历史 `1.0.0`–`2.2.0` 与 59 份原模板完整不变），并清理了 `agent-v1` 失效路径。
- **局部演进、非 1:1 角色保持与打断保护**：支持交换律等价守卫与非 1:1 职责拆分保持检查；显式整页重设风格仅解锁壳层主题而冻结业务规则；同名模糊目标 0 次模型调用请用户重选；点选元素带业务规则不再被压成样式；支持中断、防并发重复提交与迟到响应隔离。
- **开发者四视图跨决定追踪与反向诚实展示**：在「规格」选中具体业务决定即可跨**原型定位 / 规格 / 执行 / 交付**追查，缺来源旧档显式标「来源未知」，缺产物执行回执显式标「未完成」，移除无真实节点时的静态拓扑伪造，切换项目零残留，切回用户版保留原草稿与原位。

## 三、全量验证汇总（非浏览器 / 真实浏览器分列）

| 维度 | 命令（于 `code/`） | 通过 | 失败 | 跳过 | 说明 |
| --- | --- | ---: | ---: | ---: | --- |
| 服务端 + Kernel 全量单测 | `node --test --test-concurrency=4 test/*.test.mjs kernel/test/*.test.mjs` | 1,622 | 0 | 1 | 1 跳过为外置可选 `AISEP_QA_ARCHIVE`；`domain-guard` 6/6 全过 |
| Studio 生产构建 | `npm --prefix studio-prototype run build` | 构建成功 | 0 | 0 | Vite 6.4.6 完整产出 `dist/client/` |
| Studio 前端全量单测 | `npm --prefix studio-prototype test` | 174 | 0 | 0 | 含第 1/2/5 批新增全部单测 |
| Studio 真实浏览器套件 | `npm --prefix studio-prototype run test:browser` | 60 | 0 | 5 | 含第 1/2/3/5 批与 §6 浏览器测试；5 跳过为外置归档变量未设 |
| Kernel 真实浏览器套件 | `node --test --test-concurrency=1 kernel/test/*.browser.mjs` | 237* | 1 | 0 | *首次 235/238，2 项定时抖动（`g10-native-focus`、`g7-time-input`）复跑 9/9 全过；仅基线即失败的历史 L4 归档用例 `export.browser.mjs`（`OUTCOME_EVIDENCE_MISSING`）维持失败 |

## 四、§6 跨领域场景覆盖矩阵（均使用隔离 SQLite / 真实 Chrome，非外网真实模型重复统计）

| §6 场景 | 对应自动化验证入口 | 已核实核心行为 |
| --- | --- | --- |
| 1. 轻量留言板（含 `checkReview`） | `kernel/test/evolution-scope.test.mjs`、`studio-prototype/tests/defaults-u4.browser.mjs`、`project-understanding-u5.browser.mjs` | L1→L2 角色拆分恢复不改写契约；`studentB` 审前不见待审 A、可见对照 B、审后见 A、删 A 返 `GUARD` 且数据不变；同名同学头像/草稿/排除改名与重载一致 |
| 2. 匿名意见箱 | `studio-prototype/tests/section6-cross-domain.browser.mjs` | 检索自动排除 `identity-profile`/`author-display`；跨身份浏览 DOM 与查询响应均无 `_createdBy`；整页翠绿改色不升业务版且匿名约束冻结 |
| 3. 公司内部通讯录 | `studio-prototype/tests/batch3-design-scenarios.browser.mjs` | 姓名只读、本人改头像不换身份、同名成员独立归属、普通成员无组织维护权 |
| 4. 乒乓球计分器 | `studio-prototype/tests/batch3-design-scenarios.browser.mjs` | 11 分制 10 平→11:10 不结束→12:10 结束；自定 7 分净胜 2 分 6 平→7:6→8:6；即时计分与撤回交互 |
| 5. 设备预约 | `studio-prototype/tests/batch3-design-scenarios.browser.mjs` | 30 分钟+10 分钟间隔；09:00–09:30 已约，09:39 返 `GUARD` 无写入，09:40 可约，其他设备不受影响 |
| 6. 采购和库存（20→26→拒→30） | `kernel/test/evolution-scope.test.mjs` | 真实 SQLite V1→V2 迁移；旧单 #1 不重复入账，新单 #2 审批不增库存（20）→收 6（26）→超收 5 拒（26）→再收 4（30），无关物料 B 全程 15，重启持久 |
| 7. 仓库货架平面图 | `studio-prototype/tests/batch3-design-scenarios.browser.mjs` | 自由 HTML 经 `aisep` 绑定拖拽移动、刷新保持、重叠拒绝恢复原位、改色不改坐标、点选引用不触发移动，1440×900 与 1280×800 截图核验 |
| 8. 陌生留出域（剧场道具借还台账） | `studio-prototype/tests/section6-cross-domain.browser.mjs` | 策展员建档、场务借出、重复借出返 `GUARD`、越权建档返 `ROLE`、损坏锁定后禁止再借出、浏览器刷新与 SQLite 持久一致 |

## 五、未测项、残留与下一个最重要缺口

- **未测项**：本次离线重构未对真实 DeepSeek 在线模型执行 §6 的 8 题 14 会话重复稳定性采样，也未进行真实外部部署或真人签收。
- **工作区与隔离**：所有 `.env`、密钥、`code/data/studio/` 真实项目数据及另一 worktree（`C:/Users/MoreYoung/.codex/worktrees/c823/AISEP_New`）均未改动；59 份原模板完整不变；提交后 `git status --porcelain=v1 --untracked-files=all` 归零。
- **下一个最重要缺口**：
  1. 在项目负责人授权的真实 DeepSeek 模型额度窗口下，执行 §6/§7 跨领域多轮真实模型端到端实测与分段耗时/token 统计。
  2. 决定是否更新历史冻结 L4 录制用例 `kernel/test/export.browser.mjs` 的录制队列以补齐结果锚点证据（当前保持重构前基线一致，未削弱保持检查）。

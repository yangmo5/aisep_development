# 2026-12-31 AISEP 现场版本交付与实测回执

> **交付范围**：严格按 [05 现场开发与交付实施计划](../../docs/05-live-studio-delivery.md)、当时的主提案 v06（Git `8a52dbe6`，现见[主提案 v07](../../2026-12-30-aisep-proposal-v07.md)）、[Astra 独立审阅](../2026-12-30-refactor/astra-review.md) 与 [12 月 31 日现场操作卡](../../presentation/2026-12-31-studio-live-card.md) 完成。
> **严守边界**：离线夹具回归、真实在线 DeepSeek 生成、`kernel-native` 本机导出、`deepseek-harness` 工程生成、独立黑盒验收与真人批准六类证据严格分列；本回执不含任何 `.env`、API 密钥、账号口令、原始提示词或模型内部推理。

---

## 第一屏：明天现场直接打开所需全部实测值

### 1. 可直接打开的链接、完整启动命令与冷启动复核时间

- **最近一次冷启动彩排时间（本地时间 / UTC，基于最终代码提交 `7918c2b2`）**：`2026-12-30 19:26:45+08:00`（`2026-12-30T11:26:45.678Z` → `11:26:57.915Z`，全新 Chrome 会话按现场操作卡 3 标签页 + 计分器复核，**10/10 通过、0 页面报错**）
- **持久化 Studio 数据目录（位于 Git 忽略的 `tmp/` 下，未随 GitHub 备份，请勿删除）**：
  `E:\AISEP_New\tmp\live-20261231-main\studio`
- **独立应用目录 A（`kernel-native` 本机应用，位于仓库外，未随 GitHub 备份）**：
  `C:\Users\MoreYoung\aisep-live-20261231-app`
- **独立应用目录 B（`deepseek-harness` 工程生成同 V5 对照，位于仓库外，未随 GitHub 备份）**：
  `C:\Users\MoreYoung\aisep-live-20261231-harness-app`

**启动命令（分终端执行，先确认对应端口空闲）：**

```powershell
# 终端 1：启动隔离 Studio（端口 4328，复用已验证数据目录；若 4328 被占用可改用 -Port 0 从输出读实际端口）
Set-Location -LiteralPath 'E:\AISEP_New'
.\start-aisep.ps1 -Port 4328 -DataDir 'E:\AISEP_New\tmp\live-20261231-main\studio' -NoBrowser

# 终端 2：独立启动 Path A 本机应用（端口 4391，Studio 关闭后亦可独立运行）
Set-Location -LiteralPath 'C:\Users\MoreYoung\aisep-live-20261231-app'
node app/server.mjs --port 4391

# （可选）终端 3：独立启动 Path B 工程生成应用（端口 4393，同一 V5 契约对照）
Set-Location -LiteralPath 'C:\Users\MoreYoung\aisep-live-20261231-harness-app'
node app/server.mjs --port 4393
```

**现场操作卡三标签页与对照项目直达地址：**

| 现场标签 / 用途 | 直接打开地址 | 项目 / 目录 | 状态 |
| --- | --- | --- | --- |
| **① 现场临时修改专用项目**（接观众/导师临时挑战，不动 ② 与 ③） | `http://127.0.0.1:4328/?project=p_20261230_48c7a2` | `p_20261230_48c7a2`（真实 DeepSeek V1） | 冷启动彩排通过 |
| **② 主展示：班级留言板（已验证 V5）** | `http://127.0.0.1:4328/?project=p_20261230_3d2179` | `p_20261230_3d2179`（已采用 V5，备好待审记录） | 冷启动彩排通过 |
| **③ 主展示：独立应用（Path A `kernel-native`）** | `http://127.0.0.1:4391/` | `C:\Users\MoreYoung\aisep-live-20261231-app` | 关 Studio 独立实测通过 |
| **（加分对照）独立应用（Path B `deepseek-harness`）** | `http://127.0.0.1:4393/` | `C:\Users\MoreYoung\aisep-live-20261231-harness-app` | 关 Studio 独立实测通过 |
| **（跨领域短项目）乒乓球计分器（已验证 V3）** | `http://127.0.0.1:4328/?project=p_20261230_010b2b` | `p_20261230_010b2b`（11→7 分制 + 撤回 + 样式保持 V3） | 冷启动彩排通过 |

---

### 2. 最适合展示的项目、版本标识、双路径包 ID 与 A/B/C 实测记录

- **主展示项目**：`p_20261230_3d2179`（真实模型从单句「我想做一个轻量的留言板软件」演进至 **已采用 V5**）
  - **V5 业务契约 SHA-256**：`13f9fbc00491da75dba9ae515e30d4ae45897e34f07a03bdff3b4e27b5a20687`
  - **V5 原型页面 `pageHash`**：`e9645f14fd32a0b31ab2261a568eaa038075cdfbbbadc61bfde3420ca886ae65`
  - **同一采用版 V5 的两条交付路径（严格区分，未静默替换）**：
    - **Path A · 本机应用（`kernel-native`，Kernel 按已采用规格导出，0 模型调用）**：
      - 包 ID：`V5-72970066-669d-4eb1-8f68-884420e7a54f`
      - `releaseHash`：`c3703a32300e5cf34557afd536af44eb5ae38af81f1a0088ad6a910f2a6e76a7`
      - `pageHash`：`e9645f14fd32a0b31ab2261a568eaa038075cdfbbbadc61bfde3420ca886ae65`
      - 仓库外运行目录：`C:\Users\MoreYoung\aisep-live-20261231-app`
    - **Path B · 工程生成（`deepseek-harness`，`single-guided / full-stack-spec`，`deepseek-v4-flash (low)`，0 修复重试，562.8s）**：
      - 包 ID：`V5-79c1987c-4c1d-4d88-86d7-de8755f79047`
      - `releaseHash`：`2fb5d395415efa5c50b5f99a6cc3104d99c0dedf7cd26b7ae63922a75beaf48d`
      - `pageHash`：`cd78e874f7a11d91541e7433295702276f6ef54de08b4d4194f6823f71a5d80d`（Harness 重写独立商用前端 `ui/index.html` 与登录页并重封 `release-manifest.json`）
      - 仓库外运行目录：`C:\Users\MoreYoung\aisep-live-20261231-harness-app`

**Studio 试用库（`p_20261230_3d2179`）与独立正式库记录对照（试用记录未迁入正式应用）：**

| 环境 | 角色 / 测试身份（不含口令） | 旧留言 B（对照） | 教师直发对照 | 学生待审 A「图书馆见」 | 学生待审 C「操场见」 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| **Studio 试用库 · R5 实测阶段** | `member-1`（林夏·本班师生）/ `member-2`（陈晨·本班师生）/ `teacher-1`（许言·老师）/ `visitor-1`（沈清·班外人员） | **`#2`**「周五班会」（V2 创建，跨 V3/V4/V5 保留） | **`#4`**「老师通知：周四带实验报告」 | **`#5`**（已实测审前不可见→教师通过→乙读回同一 `#5`） | **`#6`**（保持待审，乙始终不可见） | 24/24 跨身份检查全过 |
| **Studio 试用库 · 12/31 上台现态** | 同上（直接切右上试用身份） | **`#2`**「周五班会」 | **`#4`**「老师通知：周四带实验报告」 | **`#7`**（彩排后重发的新待审，未消费；已自删旧 `#5` 免混淆） | **`#6`**（待审，未消费） | 上台直接让教师通过 `#7`，`#6` 留待审 |
| **独立应用 A（`4391` · `kernel-native`）** | CLI 实建 4 账号：`studentA` (`member`)、`studentB` (`member`)、`teacher1` (`teacher`)、`outsider1` (`visitor`) | 无试用旧库（空库起步验证通过） | **`#1`**「老师通知：正式应用对照」（教师刷新读回通过） | **`#2`**「图书馆见」（审前乙无、通过后乙可见同一 `#2`） | **`#3`**「操场见」（仍待审，乙不可见） | 另测 `#4` 本人自删；重启与副本备份恢复通过 |
| **独立应用 B（`4393` · `deepseek-harness`）** | CLI 实建同 4 角色账号：`studentA` / `studentB` / `teacher1` / `outsider1` | 空库起步验证通过 | **`#1`**「老师通知：工程生成对照」 | **`#2`**「图书馆见」（审前乙无、通过后乙可见同一 `#2`） | **`#3`**「操场见」（仍待审） | 重启持久与越权拒绝无写入通过 |

> **演示前口令提示**：独立应用 CLI 测试账号的临时随机口令仅存在于自动化验证内存中，未写入仓库或日志。若明天需在投影上手动登录 ③（`4391`），请在上台前于 `C:\Users\MoreYoung\aisep-live-20261231-app` 运行 `node app/cli.mjs add demo_teacher teacher`（以及 `demo_a member`、`demo_b member`），在终端无回显交互提示中输入演示口令并提前登录标签页 ③。

---

### 3. 首句到首可操作耗时、核心前后对照、实拍截图、拒绝无写入证明与剩余问题

- **首句到首个可操作结果实测耗时（真实 DeepSeek Flash，单条主线非并发）**：
  - **留言板（`p_20261230_3d2179`）**：单句「我想做一个轻量的留言板软件」直出 V1 原型并完成首次发布与刷新读回，端到端 **`98.8s`**（5 次模型调用，0 追问）；后续 R2 班内权限（澄清 `7.7s` + 演进 `71.7s`）、R3 头像不可改名（`91.9s`）、R4b 教师直发与旧留言不变（`57.6s`）、R6 纯问答（`1.8s`）。
  - **临时挑战项目（`p_20261230_48c7a2`）**：单句触发 1 题权限澄清 **`25.8s`**，点击「全部按推荐直接开始」后生成可交互 V1 原型 **`79.2s`**（不含人工等待共 `105.0s`）。
  - **乒乓球计分器（`p_20261230_010b2b`）**：单句「做个乒乓球计分器」触发 1 题规则推荐（主动给出 11 分制 + 领先 2 分 + 结束锁定）**`50.6s`**，选推荐后生成可交互 V1 **`135.7s`**；改 7 分制 **`77.7s`**（0 重试）；加撤回 **`275.8s`**（3 重试）；纯视觉加粗比分 **`9.6s`**（`presentationOnly: true`，业务版保持 V3）；纯问答 **`3.0s`**。
- **最有说服力的改口前后对照**：
  - **Studio V5 审核前后同一记录对照**：学生甲发出「图书馆见」与「操场见」后，学生乙（`member-2`）审核前仅见 `#1 / #2 / #4`，列表、详情与查询响应均无 A/C（[审前学生乙 1440](screenshots/board-r5-before-approval-studentB-1440.png)）；教师在待审队列仅通过 A（[教师待审 1440](screenshots/board-r5-teacher-pending-1440.png)）；学生乙刷新后看见**同一条 A（`#5`）**且 C（`#6`）与旧 B（`#2`）状态不变（[审后学生乙 1440](screenshots/board-r5-after-approval-studentB-1440.png)、[1280](screenshots/board-r5-after-approval-studentB-1280.png)）；历史项目理解清晰对照 V1→V5 权限演进且右栏保持可操作（[历史理解对照 1440](screenshots/board-r6-history-understanding-1440.png)）。
  - **仓库外独立应用（Studio 已关）重做对照**：
    - Path A (`kernel-native`)：[登录](screenshots/standalone-native-login-1440.png) · [审前学生乙 1440](screenshots/standalone-native-before-approval-studentB-1440.png) · [教师待审 1440](screenshots/standalone-native-teacher-pending-1440.png) · [审后学生乙 1440](screenshots/standalone-native-after-approval-studentB-1440.png) · [1280](screenshots/standalone-native-after-approval-studentB-1280.png) · [班外受限 1440](screenshots/standalone-native-outsider-noaccess-1440.png)。
    - Path B (`deepseek-harness`)：[登录](screenshots/standalone-harness-login-1440.png) · [教师视图 1440](screenshots/standalone-harness-teacher-1440.png) · [审后学生乙 1440](screenshots/standalone-harness-studentB-after-1440.png) · [1280](screenshots/standalone-harness-studentB-after-1280.png)。
  - **开发者版四标签页追踪同一用户决定（V5）**：[规格](screenshots/dev-spec-trace-1440.png) · [执行 DAG](screenshots/dev-exec-trace-1440.png) · [交付与证据](screenshots/dev-delivery-trace-1440.png) · [原型定位](screenshots/dev-proto-trace-1440.png)（切回用户版保留草稿与试用身份）。
  - **跨领域短项目实拍（乒乓球计分器 V3）**：[首轮 11 分推荐](screenshots/pingpong-r1-clarify-1440.png) · [右栏 1440](screenshots/pingpong-v3-right-pane-1440.png) · [右栏 1280](screenshots/pingpong-v3-right-pane-1280.png) · [独立窗口 1440](screenshots/pingpong-v3-standalone-trial-1440.png) · [独立窗口 1280](screenshots/pingpong-v3-standalone-trial-1280.png)。
  - **其余关键实拍**：[留言板首版 V1 1440](screenshots/board-r1-v1-1440.png) / [1280](screenshots/board-r1-v1-1280.png) · [V5 独立窗口 1440](screenshots/board-v5-standalone-trial-1440.png) / [1280](screenshots/board-v5-standalone-trial-1280.png) · [英文切换保留草稿](screenshots/board-r6-lang-en-1440.png) · [临时挑战 V1](screenshots/adhoc-v1-ready-1440.png) · [冷启动彩排现场](screenshots/cold-start-rehearsal-board-1440.png)。
- **拒绝后未写入实测证据（SQLite 整库行内容 SHA-256 前后一致）**：
  - 独立应用 A（`4391`）拒绝前全表摘要：`41553e20e35c7cbf7bae1d87df12fb062ac08aaf1ab60045a071b891fd394e0a`。
  - `studentB` 越权删除 `#2`（「图书馆见」）→ 返回 `HTTP 403 / GUARD`，事后全表摘要仍为 `41553e20e35c7cbf...`（**0 写入**）。
  - `outsider1`（`visitor`）调用 `listMessages` / `listMessages?_id=2` / `listPendingMessages` / `listProfiles` / `postMessage` → 全部返回 `HTTP 403 / ROLE`，事后全表摘要仍为 `41553e20e35c7cbf...`（**0 写入**）。
  - Studio 试用库 R4 预览试填并点击放弃 → 原 V3 工作库 0 写入；R2/R5 `member-2` 越权删 `#2`/`#5` 返回 `GUARD` 且记录完好；`member-1` 越权审核返回 `ROLE`。
- **剩余问题与现场恢复办法（如实披露）**：
  1. **无实质变更短句返回 `409 NO_BUSINESS_CHANGE`**：在 `p_20261230_3d2179` 上发送「不要点赞功能。」（当前本无点赞）、「把个人资料区整理一下」、「界面再简洁一点。」时，管线返回 `409 NO_BUSINESS_CHANGE` 而非温和确认或自动走纯样式重绘（但业务版 V5、旧数据与头像均未损坏；对比乒乓球计分器「我想让比分更醒目一些」正确走通 `presentationOnly: true`）。**现场恢复**：临时挑战优先提出具体可见样式要求（如「只把发布按钮改成深蓝色」），且务必在标签 ①（`p_20261230_48c7a2`）操作，保持 ② 与 ③ 完整。
  2. **窄屏右栏多列表格列隐藏**：乒乓球计分器在 1440×900 嵌入右栏窄视口中，`查看对局` 表省略了 `右方得分` 列（需点「详情」或在「新窗口试用原型」全宽查看，见 `pingpong-v3-standalone-trial-1440.png`）。
  3. **英文界面折叠胶囊轻度拥挤**：英文模式下中栏底部 `Project understanding V5 · Discussing` 与 `View overview ↗` 在窄宽度下间距偏紧（见 `board-r6-lang-en-1440.png`），不影响功能与草稿保留。
  4. **独立应用账号与重启恢复**：若服务停止或页面异常，勿清库；回到对应独立目录执行上方 `node app/server.mjs --port 4391` 重启即可恢复全部已提交数据。

---

### 4. 代码提交、远端备份、全量回归、模型用量与未测项

- **分支与提交（均基于 `47098fb8` → `1c967b21`，未合入 `main`，未强推）**：
  - `bcd5596b`：`fix(preservation): preserve unaffected steps on authorized removal and verified additive projections`（任务 3 授权移除不跳过整条场景 + 已证新增列投影保持）
  - `a052bab5`：`fix(defaults): enforce durable scoped refusal matching and block export on active rejected commands`（任务 2 拒绝决定跨改写/换 ID/伪称同意稳健匹配 + 交付阻断）
  - `db63cf55`：`fix(delivery): enforce exact release/URL matching and full user-decision tracing across developer tabs`（任务 5 同版多包精确匹配、移除首个运行项兜底、开发者四标签真实 runs/releases 与用户决定入口）
  - `2cc0c7cf`：`fix(ux): add mid-turn progressive understanding, localize form labels, avoid sandbox form submit, and prefer writable default actor`（任务 4 轮中渐进理解、表单中文化、消除沙盒提交报错、优先可写默认试用身份）
  - `34d294ca`：`fix(kernel,studio): clarify migration backfill defaults, verifier non-concurrency, and dedup UI titles`（迁移回填 `default` 语义提示、校验非并发约束、卡片与理解去重）
  - `73313e6a`：`test(kernel): add new L4 recording verifying teacher-view readback and standalone recovery`（任务 5 新增 L4 教师读回与仓库外启动/恢复录制，保留历史 `export.browser.mjs` 不动）
  - `87defad7`：`fix(kernel): reject impossible query denial codes during expectation parse and allow coordinated alignment parse retry`（解析阶段拒收 query 不可能拒绝码 `GUARD/TARGET` + 1 实体协调对齐解析重试）
  - `f669ba5e`：`fix(preservation): allow provenance-verified narrowed reads and GUARD->TARGET peer-hiding transitions`（基于写入来源证明的同级隐藏收窄读回与 `GUARD→TARGET` 保持）
  - `7e14e462`：`fix(delivery): trace answered feedback-round clarification questions in prepareStudioDelivery`（修复多轮 `feedbackRequestId` 澄清未计入已答问题导致本机导出误阻断）
  - `15e03661`：`fix(preservation): require input-independent visibility for narrowed historical reads`（收紧收窄读回为仅对输入无关的角色可见性生效，确保阈值/输入相关用例严格走原归档对照路径）
  - `7918c2b2`：`fix(render): keep button[type=submit] with preventDefault and reportValidity in native-runtime`（全量浏览器回归发现 `2cc0c7cf` 改 `type="button"` 破坏 13 个 Kernel 与 1 个 Studio `button[type="submit"]` 用例，恢复 `type="submit"` 并以 `e.preventDefault() + reportValidity()` 兼顾沙盒防错与原生提交）
  - 本回执提交：见 `git log -1 --oneline refs/heads/refactor/aisep-20261230`（仅新增本目录 `proposal/evidence/2026-12-31-live/`）
- **远端备份核对**：推送目标仅限 `origin/refactor/aisep-20261230`（推送后立即以 `git rev-parse` 与 `git ls-remote` 逐字核对 SHA 一致）；`refs/heads/main` 保持 `333438d682fec656fa9dc2fde7c1d1222ab978f9` 不动，未强推、未改写历史。本目录 `screenshots/` 下 31 张实拍截图保存于本机 `E:\AISEP_New\proposal\evidence\2026-12-31-live\screenshots\`（按仓库 `.gitignore:22` 规则 `/proposal/evidence/**/*.png` 忽略，未随 GitHub 备份，请保留本机目录）。
- **本轮全量回归结果（工作区 `E:\AISEP_New\code`，最终代码 `7918c2b2`）**：
  - **非浏览器全量（`npm test`）**：
    - `test/*.test.mjs` + `kernel/test/*.test.mjs`（`--test-concurrency=4` 首次）：`1,629` 通过、`1` 失败（`export.test.mjs:200` Windows Node 24 SQLite 并发子进程退出码 `3221226505`）、`1` 跳过（`the real QA archive keeps a different query frozen when one query is named # The separate QA archive is not available.`）。
    - 单项串行复跑 `node --test --test-concurrency=1 kernel/test/export.test.mjs`：**`11/11` 通过**（exit 0）。
    - 生产构建 `npm --prefix studio-prototype run build`：**通过**（`vite build`，`6.13s`，exit 0）。
    - Studio 单元测试 `npm --prefix studio-prototype test`：**`176/176` 通过**（exit 0）。
    - 合并计：**`1,806` 通过、0 逻辑失败、1 跳过**；`7918c2b2` 后复验 `domain-guard.test.mjs` + `native-presentation-pipeline.test.mjs`：**`8/8` 通过**（含 `domain-guard` 6/6）。
  - **Studio 浏览器全量（`npm --prefix studio-prototype run test:browser`）**：
    - 首次运行（`15e03661`）：`60` 通过、`2` 失败、`5` 跳过（原因：`isolated archive source not supplied` 1 项、`# SKIP` 3 项、`set AISEP_UNDERSTANDING_QA_PROJECT` 1 项）。
    - 根因定位与修复后复跑（`7918c2b2`）：`section6-cross-domain.browser.mjs`（`button[type="submit"]` 修复）与 `delivery-record.browser.mjs`（Windows SQLite 并发偶发崩溃）均**通过**，合计 **`62` 通过、`0` 失败、`5` 跳过**。
  - **Kernel 浏览器全量（`node --test --test-concurrency=1 kernel/test/*.browser.mjs`）**：
    - 首次运行（`15e03661`）：`225` 通过、`14` 失败（其中 13 项均为 `2cc0c7cf` 改 `type="button"` 导致，1 项为保留未动的历史归档 `export.browser.mjs`）。
    - `7918c2b2` 修复 `native-runtime.js` 后复跑全部受影响的 6 份 Kernel 浏览器套件（`g3-native-console` 4/4、`g3-native-ux` 13/13、`g7-studio-time` 1/1、`g7-time-input` 6/6、`g9-readback` 14/14、`sandbox-form-submit` 1/1）：**`39/39` 全部通过**（首次合跑中 `g9-readback:331` 偶发 1 次超时，单文件复跑 `14/14` 通过）。
    - 合并计：**`238` 通过、`1` 失败**——唯一失败项为按任务书要求保持未动的历史旧 L4 录制 `code/kernel/test/export.browser.mjs`（在 V3→V4 教师视角缺少结果证据处中止）；任务 5 新增录制 `code/kernel/test/export-teacher-readback.browser.mjs`（补齐教师发帖后教师视角读回、空库、四账号、重启与备份恢复）**已通过**。

---

## 详细实测记录与证据分列

### A. 同一用户决定的六层贯通追踪（任务 1 核查）

以留言板 V4→V5 用户决定 **「老师发的直接公开，以前发过的照旧。老师也要能直接发布留言和查看全部留言。」** 为例：
1. **用户原话与实答**：原话直接记录在 `p_20261230_3d2179/kernel/conversation.json` 与 `practice-adaptations.json`（第 4 轮适应）；前序 R2 澄清实答（「现在先直接公开给班里人」）记录在 `feedbackRequestId` 轮次并被 `7e14e462` 正确纳入交付追溯。
2. **业务约束与参考版本**：`p_20261230_3d2179/kernel/guidance-pack.json`（`aisep-guidance-pack/1`，`packHash: b7d92782...`，实践库 `2.3.0`、模板 `2026-12-16`、工程方法 `1.2.0`、UI 模式 `1.0.0`）。
3. **模型可公开业务结论**：新增教师对 `postMessage` 与 `listMessages` 的角色授权，保留 `Message.reviewStatus.default = "approved"` 与学生发帖入 `pending`、教师发帖入 `approved` 的条件分支（不展示内部推理）。
4. **解析后 RDL 与界面绑定 P**：`contract.json`（SHA-256 `13f9fbc00491...`）中 `roles: ["member","visitor","teacher"]`；`postMessage` 授权 `["member","teacher"]`；`listMessages` 授权 `["member","teacher"]`；`approveMessage` 与 `listPendingMessages` 仅授权 `["teacher"]`；原型 P 绑定 6 处。
5. **页面动作与查询读回**：Studio R5 24/24 实测全通；开发者版 `规格 → 变更 → 原型定位 → 执行 → 交付` 全链路关联 `V5-72970066-669d-4eb1-8f68-884420e7a54f`（及后续生成的 `V5-79c1987c-4c1d-4d88-86d7-de8755f79047`）。
6. **交付包与独立行为**：仓库外 Path A（`4391`）与 Path B（`4393`）均在 Studio 停服后空库起步，完整重放教师直发、学生审前不可见、教师单条审批、学生乙读回同一 ID、越权拒绝 0 写入、停服重启与副本备份恢复。

### B. 真实在线模型计量（含全部失败与重试，0 缺失）

使用配置：`deepseek-flash`（Kernel 需求/契约/预期/页面，`low` / `high` 自动档位）与 `deepseek-v4-flash`（Path B `deepseek-harness`，`low`），Node.js `v24.15.0`。

| 项目 ID | 用途与结果 | 模型调用数 | 重试数 | Prompt Tokens | Completion Tokens（含推理） | 总 Tokens | 累计模型耗时 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `p_20261230_3d2179` | **主展示：班级留言板 V1→V5（成功）** | 38 | 7 | 212,012 | 273,959（213,514） | 485,971 | 1,421.2s |
| `p_20261230_010b2b` | **短项目：乒乓球计分器 V1→V3（成功）** | 38 | 11 | 316,393 | 239,874（137,871） | 556,267 | 1,262.4s |
| `p_20261230_48c7a2` | **现场临时挑战专用项目 V1（成功）** | 6 | 1 | 26,847 | 29,289（21,770） | 56,136 | 105.4s |
| `p_20261230_cc9a47` | 修复前失败留档 Run 1（R2b `_createdBy` 投影阻断→修 `bcd5596b`） | 10 | 0 | 35,718 | 44,616（35,898） | 80,334 | 339.2s |
| `p_20261230_7a3c8f` | 修复前失败留档 Run 2（R2b `default` 迁移回填→修 `34d294ca`） | 12 | 3 | 69,024 | 55,238（38,998） | 124,262 | 395.5s |
| `p_20261230_3a0eab` | 修复前失败留档 Run 3（R2b query 不可达 `GUARD`→修 `87defad7`） | 12 | 3 | 49,862 | 56,974（46,047） | 106,836 | 402.9s |
| `p_20261230_c030c2` | 修复前失败留档 Run 4（R1 偶发校验脚本 ID 拼误，未放宽审校门禁） | 7 | 2 | 25,995 | 49,032（40,086） | 75,027 | 309.3s |
| **Studio Kernel 合计** | 7 个真实在线项目（`missing: 0`） | **123** | **27** | **735,851** | **748,982（534,184）** | **1,484,833** | **4,235.9s** |
| **Path B 工程生成** | `V5-79c1987c`（`deepseek-v4-flash / low`，125 trace，0 修复） | 1 run | 0 | 116,125（+5,254,656 cacheRead） | 66,586 | 5,437,367 | 562.8s |

> 说明：普通试用操作、查看项目理解、切换身份、切换中英文、打开「生成应用」审阅并返回原型均实测 **0 模型调用**；Path A `kernel-native` 导出为 **0 模型调用**（耗时 `46.3s`，含 875 次本地 HTTP 验收请求）。

### C. 四类评价边界与未测项说明

1. **开发离线回放 / 回归测试**：覆盖任务 2/3/4/5 反例、新增 L4 教师读回录制 `code/kernel/test/export-teacher-readback.browser.mjs`、以及全量非浏览器与浏览器测试（详见上文回归统计；历史 `code/kernel/test/export.browser.mjs` 按要求保留不动）。
2. **真实在线生成与交互实测**：完成班级留言板（完整 R1→R7 + 4 份修复前失败留档）、乒乓球计分器（完整 R1→R5）、以及独立临时挑战 V1 项目。
3. **独立黑盒验收（Studio 停服、仓库外目录）**：Path A（`C:\Users\MoreYoung\aisep-live-20261231-app`）与 Path B（`C:\Users\MoreYoung\aisep-live-20261231-harness-app`）均独立运行 `node tests/acceptance.mjs`（exit 0，9 契约场景 / 55 步 + 24 独立场景 / 180 步，4/4 质量契约通过，`httpP95Ms: 1.88ms / 1.86ms`，`startupMs: 275.9ms / 282.6ms`，`unresolved: 0`）并经真实 Chrome 完成四账号隔离、越权无写入、重启持久与单独副本备份恢复。
4. **真人评价与正式批准**：**尚未进行**。所有脚本仅在隔离验收项目扮演测试用户，不能替代项目负责人或导师的现场审阅、美学判断与正式发布批准。
5. **未测项与跨领域扩样分母（[04 第 6 节](../../docs/04-antigravity-implementation-plan.md#6-跨项目验收和证据)）**：
   - 本轮为确保 12 月 31 日演示可恢复版本、双交付路径实测与冷启动彩排优先落地，真实在线模型仅完成 04 §6 八题中的 **2 题**（班级留言板 1 份通过 + 4 份修复前失败留档 + 1 份独立 V1；乒乓球计分器 1 份完整通过）。
   - 其余 **6 题**（匿名意见箱、内部通讯录、设备预约、采购库存、仓库货架拖拽、陌生留出题）的新版真实在线 14 起始会话采样尚未执行（仅保留既有离线回归覆盖），将在 12 月 31 日现场演示后按 §6 独立补齐。
   - **下一个最重要缺口**：① 将「无业务变化 / 局部整理」类短句的路由从 `409 NO_BUSINESS_CHANGE` 改进为可理解的确认或纯样式重绘；② 完成 04 §6 剩余 6 个领域 + 重复稳定性采样（14 条独立起始会话）。

# 路线 B（V1 → V2 增量演进）执行回执 · Gate 1 阶段

**Run ID**：`route-b-v1-to-v2-20261213`
**执行时间**：2026-12-13T14:30Z → 2026-12-13T14:57Z
**执行方案**：[2026-12-13-route-b-v1-to-v2-evolution-plan.md](../../2026-12-13-route-b-v1-to-v2-evolution-plan.md)
**Node / OS**：v24.15.0 · win32

> **同条件**：`deepseek-v4-flash / low` 计划用于 Gate 2/3；本轮只执行 **Gate 1（0 Token）**，未调用任何模型。脱敏：只含结构化计数与结论，不含密钥、密码、Cookie 或原始模型输出；V1 原始证据未被修改（全部在克隆上操作）。

---

## 0. 结论（先看这里）

**Gate 1 的前置补丁与离线验证已完成并通过**；**Gate 1 的离线 `DEPLOYMENT_CONTINUATION` 冒烟与 Gate 2/3 未执行**，因为 Gate 2/3 需要一套"在既有 V1 Requirement Space 上合入 V2 增量需求"的 One-Agent 演进驱动（`V2-A1`），该驱动尚未实现，本轮不伪造其结果。

| Gate 1 项 | 状态 | 证据 |
| --- | --- | --- |
| 前置补丁（遗留行补默认值） | ✅ 完成 | §2 |
| 单测 1：V1 旧行 → V2 语义 | ✅ 2 例通过 | `agent-v1/tests/route-b-v2-legacy-defaults.test.mjs` |
| 单测 2：离线 `DEPLOYMENT_CONTINUATION` 冒烟 | ❌ 未实现 | 需要 `rev_002` 发布 + 合法 stop 收据的离线部署夹具，未在本次范围内 |
| B 组克隆 V1 基线可用 | ⚠️ 部分 | 克隆与库快照完成；**B 组 V1 库没有账号表**，见 §3.2 |
| 隔离 0 改动 + `npm test` | ✅ | 见 §5 |

---

## 1. 冻结 V2 增量需求

- 文件：`code/data/route-b-v1-to-v2-20261213/v2-requirement.txt`
- **SHA-256**：`cb9cd1de5cd00c995d9199032e258e756950eb10324372c23e9fa9ef46356852`（`1,806` 字节）
- A/B 两组使用同一份英文原文，未做任何改写。

---

## 2. 前置补丁：遗留 JSON 记录的元素级默认值（通用，不写死 `locked`）

**文件**：`agent-v1/server/harness/application-scaffold-seeder.mjs`（`businessServiceModule`）

1. `runtimeSpecification` 为每个 `list` 字段保留**紧凑元素列投影** `elementFields: "topicId:text,locked:bool"`（相比嵌套 `valueType` 更省字节，服务仍 ≤18 KB）。
2. 生成的 `business-service.mjs` 由该投影构建 `ELEMENT_DEFAULTS`；`resolveWorld()` 对每条记录**只补齐缺失列**（`!Object.hasOwn(row, column) || row[column] === undefined`），绝不覆盖已有值。
3. 因此 V1 存量行 `{topicId,title,body,authorName}` 在 V2 里读作 `locked = false`，`reply.post` 的 `locked eq false` 守卫与 `topic.lock` 的 `locked eq false` 守卫都按声明默认值工作。

**服务体积**：`16,918` 字节（Route B 新增元素投影后从约 15.9 KB 增至 16.9 KB；测试上界由 16 KB 调整为 **18 KB**，仍远小于早期 53.9 KB）。

---

## 3. V1 冻结起点与克隆（0 Token）

工作目录：`code/data/route-b-v1-to-v2-20261213/`（`group-a/`、`group-b/`、`baseline.json`）

### 3.1 A 组（AISEP One-Agent）

| 项 | 值 |
| --- | --- |
| 只读源 | `tier0-route-a-graduated-20261212-124000/aisep-a2-replay/projects/p_20261213_484aaf` |
| 克隆文件数 | **203** |
| 数据库 | `deployment-application-data/2a421bf3…/application.sqlite` |
| 表 | `aisep_auth_sessions`、`aisep_auth_users`、`entity_reply`、`entity_topic` |
| 存量主题 | `t-2`、`t-1` |
| 存量回复 | `r-2`（可见）、`r-1`（**hidden=true**）、`r-3`（可见） |
| 账号 | `tier0_member_c4742abe`、`tier0_moderator_c4742abe` |

### 3.2 B 组（裸 DSH Direct）

| 项 | 值 |
| --- | --- |
| 只读源 | `tier0-oneagent-vs-dsh-20261212-124000/dsh-direct-app`（`server.mjs` 19,774 B + `package.json`） |
| 克隆文件数 | **2** |
| 数据库 | `forum.sqlite`（原库带 94,792 B WAL，克隆后 checkpoint 落盘） |
| 表 | **`topics`、`replies`（没有账号表）** |
| 存量主题 | `t-2`、`t-1` |
| 存量回复 | `r-2`（visible）、`r-1`（hidden，以 0/1 整数表示）、`r-3`（visible） |
| 账号 | **无**（B 组 V1 未持久化任何账号） |

> **对公平对照的影响（必须披露）**：`V2-00` 第 1 条"V1 原有 member/moderator 账号免注册登录"在 B 组**无对应实体**——B 组 V1 应用根本没有账号持久化。要完成 A/B 对比，B 组必须以另外的方式建立账号（或该项仅对 A 组判定），否则两组在该断言上不可比。

---

## 4. 单测 1：V1 旧行在 V2 语义下的行为（2 例，全绿）

`agent-v1/tests/route-b-v2-legacy-defaults.test.mjs`：用**真实编译**的 V2 草稿（topic 增加 `locked`、新增 `action.topic.lock`、`reply.post` 增加 `locked eq false` 守卫）生成服务，并在进程内以 V1 存量形态（**不含 `locked` 键**）调用：

1. `query.topic.list` → 两条旧主题均为 `locked: false`；
2. `reply.post` 到未锁定旧主题 → `allowed`，回复数 2→3；
3. `member` 锁定 → `ROLE_DENIED`；
4. `moderator` 锁定 `t-1` → `allowed`，`t-1.locked=true`、`t-2.locked=false`，**title/body/authorName 与所有回复逐字节不变**；
5. 锁后 `member` 与 `moderator` 发回复均 `GUARD_DENIED` 且**世界不变**；
6. 未锁定 `t-2` 仍可回复；重复锁定 `t-1`、锁定不存在的 `t-missing` 均 `denied`；
7. V2 新建主题初始 `locked: false`。

---

## 5. 隔离与回归

| 目录 | 文件数 | treeHash | 今日修改 |
| --- | --- | --- | --- |
| `agent-v1/server/requirements` | 235 | `2b224e7420d28278…` | **0** |
| `agent-v1/ui` | 150 | `4edc8fd737ed69f9…` | **0** |
| `public` | 6 | `1e71a31711bd2679…` | **0** |

- 全量回归：`npm test`（`code/`）**exit 0，tests 680 / pass 679 / fail 0 / skipped 1**，墙钟 `9m40s`。
- 离线预检：未重跑（本轮改动仅影响脚手架生成器；`npm test` 已覆盖 `application-scaffold-seeder`、`route-a-rdl-service`、`cut3b-*` 等全部相关套件）。

---

## 6. 未完成项与下一步（Gate 2/3）

| 未完成 | 原因 | 下一步 |
| --- | --- | --- |
| Gate 1.2 离线 `DEPLOYMENT_CONTINUATION` 冒烟 | 需要 V2 `rev_002` 的发布记录 + 合法 stop 收据 + V2 profile 的离线夹具；直接构造等于伪造认证链 | 复用 `a2-replay` 的 S2 + import + publish 路径，在克隆项目上离线跑一次 `rev_002` 发布与 `POST /deployment`（0 LLM） |
| Gate 2 `V2-A1` + `V2-S2` + `D2-01`–`D2-04` | 需要"在既有 V1 Requirement Space 上合入增量需求"的 One-Agent 演进驱动（现有 `--dsl-only` 只支持从零起草） | 新增 `route-b.mjs`：克隆项目上以 V2 原文调用 A1 → fast-confirm → 读 `space.json` 校验 `D2-01`–`D2-04` |
| Gate 3 A 组 `V2-A2` vs B 组 `V2-B` + `V2-00`–`V2-04` | 依赖 Gate 2；B 组还需一层 HTTP 契约适配器（`server.mjs` 不是 AISEP 生成物） | 先做 A 组 `V2-A2`（复用 A-lite 的 build/deploy 路径），再为 B 组写适配器与统一验收套件 |
| B 组账号连续性 | B 组 V1 无账号表 | 要么在 B 组 V2 提示词里要求新建账号体系并单独判定，要么把 `V2-00.1` 限定为 A 组并披露 |

> 本轮**未调用任何模型**，未产生 Token 成本；Gate 2/3 所需的演进驱动与 B 组适配器是下一步的明确工作项。

# `code/kernel/` 工作约定

本目录承载 AISEP 的新主路径：**一个业务内核，两个出口**。架构路由、接口设计与递进验收标准见[架构与自主路由规范](../../proposal/docs/02-architecture-and-routing.md)与[递进案例与验收](../../proposal/docs/03-cases-and-acceptance.md)。

## 目录分工

- `runtime/`：零依赖业务内核（`rdl-k/1` 契约、表达式、SQLite 存储、命令与查询执行、`extern` 沙箱、能力投影、场景回放），可整体复制进导出应用。
- `gen/`：生成管线（首轮理解、契约生成与修复、界面生成、改口预览、独立预期）。可 import `code/server/model.mjs` 的模型客户端。
- `ladder/`：冻结的留言板阶梯话术、抽象检查步骤、运行器与绑定脚本。`ladder/board/` 留给 K4。
- `test/`：单元、集成、守卫测试（由 `code/package.json` 的 `npm run test:kernel` 运行）。手写契约保存在 `test/fixtures/`，`gen/` 不得引用，守卫测试强制检查。

## 工作方式

- 按方案第 5 节的任务卡顺序推进；每张卡在独立分支 `kernel/<卡号>` 上工作。
- 先写测试再实现，小步提交；`cd code; npm run test:kernel` 和 `npm test` 都通过后合入 `main` 并推送。
- **遇到方案没有覆盖、需要改变契约格式或架构的决定，停下列出选项与证据，不要自行扩展。**
- 每张卡只写一份简短回执：`proposal/evidence/<YYYY-MM-DD>-<卡号>/receipt.md`，写明结果、运行命令、失败项、未完成项，并区分**真实模型调用 / 归档重放 / 模拟 / 未测**。
- 任务卡完成时不重写主提案；主提案只在 K3、K5、K7 里程碑或路线变化时换版（见根目录 `AGENTS.md`）。

## 必须遵守的约束

- `runtime/` 不 import `code/server`，不引入任何 npm 依赖。
- `runtime/` 与 `gen/` 不得出现阶梯与夹具的业务字面量（留言、公告、班级、老师、学生、维修、报名、`board`、`message`、`teacher`、`student`、`repair` 等），由守卫测试强制检查。
- 表达不了的逻辑写 `extern` 或记入 `gaps[]`；禁止返回 `unsupported` 后降级，禁止删条件换取通过。
- K6 之前不修改 `code/server/`（允许 import 其模型客户端）；不改变 `legacy`、`rdl-v2` 的行为。
- 系统能确定的字段由系统填写，不要求模型输出。
- 模型调用一律记入 `usage.jsonl`；脚本回放、自动点击不算产品用户确认。
- 不打印、不提交、不手工打开或复制 .env 内容；运行时通过与 Studio 相同的 loadEnvFile（code/server/model.mjs）加载模型配置是允许的。
- 任何日志、回执和输出文件都不得包含密钥或私有配置。

# `code/kernel/` 工作约定

[论文](../../paper/AISEP.pdf)图 2 和 §3 定义软件工程层。[架构与自主路由](../../proposal/docs/02-architecture-and-routing.md)记录实现映射，[案例与验收](../../proposal/docs/03-cases-and-acceptance.md)说明证据范围。A 需求编译、B 过程规划、C 任务编排和 Harness 执行分别核验。试用与正式应用可复用同一业务内核，交付时仍须核对所采用的版本及实际产物。

AISEP-RDL 按式（3）使用 `M = ⟨R, S, C, Q, I, K, A, P⟩`。R 角色、S 类型化状态模型、C 命令、Q 查询、I 不变量、K 质量契约、A 验收规格、P 界面绑定。`rdl-k/1` 是运行格式。场景归 A，实体归 S，来源、需求义务与诊断另记。核对[任务引用](orchestration/task-decomposer.mjs)时，标识覆盖、原型行为与应用验收分别报告。

## 目录分工

- `runtime/`：零依赖业务内核（`rdl-k/1` 契约、表达式、SQLite 存储、命令与查询执行、`extern` 沙箱、能力投影、场景回放），可整体复制进导出应用。
- `gen/`：生成管线（首轮理解、契约生成与修复、界面生成、改口预览、独立预期）。可 import `code/server/model.mjs` 的模型客户端。
- `ladder/`：冻结的留言板阶梯话术、抽象检查步骤、运行器与绑定脚本。`ladder/board/` 保存对应输入与演示脚本。
- `test/`：单元、集成、守卫测试（由 `code/package.json` 的 `npm run test:kernel` 运行）。手写契约保存在 `test/fixtures/`，`gen/` 不得引用，守卫测试强制检查。
- `dsl/`、`render/` 与 `client/` 处理界面绑定、原生界面和试用通信。纯外观修改单独验证，业务变化回到规格及场景。
- `orchestration/` 处理项目过程计划、交付任务、依赖、能力路由和工作流约束。对话策略与正式任务图分开看。
- `export/` 与 `adapters/` 处理独立应用、升级、交接材料与外部执行。核对目标实现上的行为和 K 测量。

## 工作方式

- 执行既有 K 系列任务卡时按对应任务书推进，每张卡在独立分支 `kernel/<卡号>` 上工作。
- 先写测试再实现，小步提交；`cd code; npm run test:kernel` 和 `npm test` 都通过后合入 `main` 并推送。
- **遇到方案没有覆盖、需要改变契约格式或架构的决定，停下列出选项与证据，不要自行扩展。**
- 每张卡只写一份简短回执：`proposal/evidence/<YYYY-MM-DD>-<卡号>/receipt.md`，写明结果、运行命令、失败项、未完成项，并区分**真实模型调用 / 归档重放 / 模拟 / 未测**。
- 任务卡完成时不重写主提案；主提案只在 K3、K5、K7 里程碑或路线变化时换版（见根目录 `AGENTS.md`）。

## 必须遵守的约束

- `runtime/` 不 import `code/server`，不引入任何 npm 依赖。
- `runtime/`、`gen/`、`client/`、`export/`、`dsl/`、`render/` 与 `orchestration/` 禁止嵌入阶梯与夹具的业务字面量。具体词汇与例外见[领域守卫](test/domain-guard.test.mjs)。守卫覆盖范围有限，知识检索和项目指导中的业务假设要另行核对。
- 表达不了的逻辑写 `extern` 或记入 `gaps[]`；禁止返回 `unsupported` 后降级，禁止删条件换取通过。
- 工程模板提供建模和检查依据。业务政策追溯至原话与实答。编写独立预期时披露与生成端共享的指导内容，另用冻结案例或用户原话检验遗漏。
- 系统能确定的字段由系统填写，不要求模型输出。
- 模型调用一律记入 `usage.jsonl`；脚本回放、自动点击不算产品用户确认。
- 不打印、不提交、不手工打开或复制 .env 内容；运行时通过与 Studio 相同的 loadEnvFile（code/server/model.mjs）加载模型配置是允许的。
- 任何日志、回执和输出文件都不得包含密钥或私有配置。

# R7 非浏览器回归与 Kernel 选取回执

截至 2026-12-30 07:48（本机 UTC+08），工作开始与本次记录的 Git HEAD 均为 `50e1bd268aafc73d7be2431ec47246a26f5fe177`。多人并发修改且有大量未提交文件；HEAD 不是工作树版本。下面的全量结果以各次逐文件哈希清单为准，复制发生在并发期间，不能声称是原子快照。本轮未发真实模型请求，未读取、复制或输出本机 `.env`、真实用户项目或私有配置；历史模型归档回放和固定桩都不是新出站。对五份快照源码及依赖只检查禁用配置的文件名，均为 0，未读取文件内容：[记录](snapshot-sensitive-name-audit.log)。

**隔离事故：** 前四份快照的部分并行测试把合成输出路径硬编码到共享工作区。已确认既有文件 `E:/AISEP_New/tmp/goal-20261230/evolution-v2/tests/preservation-failure.json` 的创建时间为 04:45:02，执行期间被这些测试更新；第四次执行附近观察到 07:39:41 的修改时间。`preservation-outcome-evidence.test.mjs` 将该固定目录传给会写入同名诊断的恢复函数。运行还在 `evolution-v2` 至 `evolution-v5` 的测试目录下创建了随机命名的合成子目录。该固定文件不在 Git 跟踪中，此前未保存原始内容，无法准确恢复或判断全部更新的归属；未删除现场。前四份结果因此只能称为源码、HOME 与依赖隔离，不能称为完全文件系统隔离。

## 快照与可复跑入口

[`isolated-check.mjs`](isolated-check.mjs) 独立执行与 `code/package.json` 的 `npm test` 相同的三个阶段，前一阶段失败也继续后两阶段。它复制指定源码、已安装依赖、公开 `code/.env.example` 和具名归档；过滤 `.env`、`runtime-policy.json`、真实项目数据和符号链接，使用隔离 HOME、npm 配置及临时目录。最新入口在复制的测试中仅将已知 `E:/AISEP_New/tmp/goal-20261230/` 输出前缀重定向至快照临时目录，记录修改前后哈希，对其余工作区绝对路径报错；不改共享测试源码。这是针对已知路径的保护，不是操作系统文件系统沙箱。Windows 下先创建空的 `AppData/Local` 和 `AppData/LocalLow`，以提供正常的隔离用户目录骨架，不复制真实用户配置。为执行原来跳过的四项，入口从 R4 合成设备预约归档只提取契约、呈现、标签及合成身份，从有[合成与只读说明](../qa/receipt.md)的 QA 项目只读提取 `_versions` 最新一行并写入新建的最小隔离 SQLite；不复制原库、业务试用记录、配置或模型记录。读取前后核对原库哈希；具名输入缺失或存在 WAL 时主动报错，不静默跳过。测试用固定 PyMuPDF 版本在独立 venv 中安装：[`python-environment.json`](python-environment.json)、[`prepare-python.mjs`](prepare-python.mjs)。依赖、运行库和本机 Chrome 可用性仍是复跑前提，源码复制不是原子操作。

```powershell
node proposal/evidence/2026-12-30-goal/nonbrowser-regression/prepare-python.mjs "C:/path/to/public/Python/python.exe" new-run
# 从 new-run-python-environment.json 读取新隔离解释器路径后替换下面的路径
node proposal/evidence/2026-12-30-goal/nonbrowser-regression/isolated-check.mjs new-run --python="C:/path/to/isolated/venv/Scripts/python.exe"
```

第一份快照 06:58–07:02：Kernel 1,561 项，1,540 通过、17 失败、4 跳过；Studio 构建通过，Studio 测试 165 项中 162 通过、3 失败。清单 SHA-256 `1e2d9b66dbf7e16885841dfe4285646bb8dc62c0aa7a9725bd0a260bd6061423`；[结果](baseline-r7-result.json)、[Kernel 日志](baseline-r7-kernel.log)、[Studio 日志](baseline-r7-studio-test.log)。

第二份快照 07:12–07:15：Kernel 1,575 项，1,558 通过、13 失败、4 跳过；Studio 构建通过，Studio 测试 165 项中 164 通过、1 失败。清单 SHA-256 `8e3ee948df761d9d771c1f9fbebc43641c2fa4e3eb0429241742429d24aae386`；[结果](rerun-r7-result.json)、[Kernel 日志](rerun-r7-kernel.log)、[Studio 日志](rerun-r7-studio-test.log)。这份快照早于 Windows 空目录骨架修复。4 个跳过中 3 项因设备预约归档未复制，另 1 项因独立 QA 工作版归档未提供；未将其算作通过。

修正环境后的第三份快照 07:30–07:33：Kernel 1,586 项，1,572 通过、10 失败、4 跳过；Studio 构建通过，Studio 测试 165 项中 164 通过、1 失败。清单 SHA-256 `1e2498b63cf44c8d8e82d8249b5d44fc782dc10dbb54ab68fd0af9791362f888`；[结果](fixed-r7-result.json)、[清单](fixed-r7-sha256.txt)、[Kernel 日志](fixed-r7-kernel.log)、[Studio 日志](fixed-r7-studio-test.log)。原 #1 的三个归档主题、生成投影检查、PDF、6-act、隔离 Studio 交付及原来两项角色保留检查均通过；并发文件有变化，不能把测试数或逐项结果变化全部归因于本轮修改。

补入上述最小合成夹具后的第四份快照 07:38–07:42：Kernel 1,590 项，1,581 通过、9 失败、0 跳过；Studio 构建通过，Studio 测试 165 项中 164 通过、1 失败。原先跳过的三项设备预约呈现测试和一项 QA 范围保护测试均实际执行通过。清单 SHA-256 `ba87d9a5841fd2d46fa5e753fbd598dae7e86b83b0c1a5e6944e64d4a0498b8d`；[结果](fixtures-r7-result.json)、[Kernel 日志](fixtures-r7-kernel.log)、[Studio 日志](fixtures-r7-studio-test.log)。此运行仍有上述共享路径问题，故仅作测试结果证据。

重定向共享路径后的第五份快照 07:42–07:46：Kernel 1,590 项，1,581 通过、9 失败、0 跳过；Studio 构建通过，Studio 测试 165 项中 164 通过、1 失败。清单 SHA-256 `48df6a349c82343f98ea207a4a112823f12a98f5c1a522bb5de0717a85b3c1c7`；[结果与五个测试的路径映射及哈希](bounded-r7-result.json)、[清单](bounded-r7-sha256.txt)、[Kernel 日志](bounded-r7-kernel.log)、[Studio 构建](bounded-r7-studio-build.log)、[Studio 测试](bounded-r7-studio-test.log)。已核实固定文件 `preservation-failure.json` 在快照自身的 `test-outputs` 中产生；这项重定向没有修改业务断言。结果文件的旧 `note` 未描述最小合成夹具和路径映射，以本段及结构化 `fixtureSources`、`redirectedTestPaths` 为准。

## 已处理和定向证据

- 原失败 #2：Harness 健康测试改用隔离 HOME、真实存在的 Node 可执行文件及公开测试入口构造运行条件，并增加入口缺失时健康检查失败的反例；没有声称调用了真实 DeepSeek Harness。原 #3–6 的 VM DOM 桩补齐可见状态与事件接口，保留原业务断言，未修改 G9 独占的 native runtime。
- 原 #7：隔离 Python 安装公开 `PyMuPDF==1.26.7` 后，文本 PDF、扫描 PDF 等文档测试在第二快照通过。原 #13：快照只复制公开 `.env.example`，第二快照对应测试通过。
- 原 #10：6-act 在前两份快照通过。原 #11：第二快照中的隔离 Studio 真实本地交付检查、重启与身份隔离均通过；此处的模型输入仍是固定桩，不表示真实模型或真人批准。基线另有一个打包 HTTP 子进程异常退出，单独重跑和第二快照通过，不能据此保证 Windows 子进程永不失败。
- Kernel 选择：[`aisep-client.js`](../../../../../code/kernel/client/aisep-client.js) 使用 `crypto.randomUUID()`，不可用或抛错时使用 `crypto.getRandomValues()` 产生 16 字节令牌；两者不可用时清除旧选择并拒绝本次选取。真实隔离 HTTP Chrome 覆盖普通 HTTP、安全上下文、UUID 抛错回退、随机源均不可用与恢复、旧/错误令牌、重复标识、隐藏及移除目标，并核对选择无业务写入：[测试](../../../../../code/kernel/test/r7-selection-origin.browser.mjs)、[最终日志](selection-after-4.log)。宿主对随机源不可用的展示仍沿用原取消路径。
- Boost 页面 effort 只调整 [`route-coordinated.mjs`](../../../../../code/kernel/gen/route-coordinated.mjs) 的分派，显式 high/low 优先，未指定时 boost 保持 low；普通纯样式仍为低档且不引入验证调用。固定模型桩经真实 meter 检查实际请求参数：[测试](../../../../../code/kernel/test/r7-render-effort.test.mjs)。
- Studio 停止控件断言更新为当前真实的 `Stop generating` 控件，单文件 6/6：[日志](targeted-isolated-studio.log)。基线 Studio 403 经同一快照路径对照定位到 Windows 8.3 短路径，规范真实路径通过；入口现使用规范临时路径：[对照](studio-path-probe.log)。项目理解的 `wording` / `ai_default` 差异属于 U 的并行范围，未改其实现或测试。
- 组合定向复验使用空隔离 HOME 和记录的输入文件哈希：归档、生成、Harness、VM、effort 及 Chrome 选取共 84/84，0 跳过：[命令入口](targeted-check.mjs)、[日志](targeted-isolated-kernel-2.log)。结果不替代全量。

## 归档 UI 失败的环境对照

第二快照原 #1 的三个归档主题均在 UI 层失败；同一快照单独回放 3/3、三组并发回放各 3/3。保留测试原断言并采集首个失败后，观察到 Playwright 已为 Chrome 指定独立临时 profile，但新隔离 HOME 的首次启动报告无法使用远程调试：[失败日志](targeted-isolated-kernel.log)。

受控 A/B：两个全新空 HOME 分别启动 12 次，均第 1 次失败、后 11 次成功；提前创建空的 Chrome 默认目录无改善。只在隔离 HOME 内预建空 `AppData/Local` 与 `LocalLow` 后 12/12 成功，再用三个全新 HOME 并发各运行 3 次，均 3/3：[未准备](chrome-missing-default.log)、[空默认目录](chrome-empty-default.log)、[空目录骨架](chrome-prepared-paths.log)、[三组复验 1](chrome-prepared-repeat-1.log)、[2](chrome-prepared-repeat-2.log)、[3](chrome-prepared-repeat-3.log)。这支持隔离环境准备与观察到的首次启动失败相关，不证明其他所有 Chrome 故障均由此造成，也没有跳过页面业务校验。归档和生成测试只增加失败时保留诊断，不改变原断言。

## 未解决及接口

- 原 #12 在第二快照仍失败。原话从公开留言调整为“只有班里的人能进”，候选移除旧 `guest` 角色和 `immediate` 验收场景，范围守卫阻止了冻结项删除及旧场景回放失败；恢复路径因此未走完。即使在隔离副本中保留旧查询输入，也仍有角色和场景问题：[诊断](scope-probe-2.log)、[复现脚本](diagnose-scope.mjs)。需要范围/呈现侧将本轮原话与真实回答支持的身份变化、旧场景中仍有效的即时可见要求逐项对齐，并独立复验未授权变更与无写入。不能因使恢复测试通过而放宽守卫、假定所有旧规则已获删除授权，或仅删除原业务断言；本轮未覆盖 P 的独占模块。
- 对接观察：`generateUi` 已收到 `changeContext` 和 `impactScope`，但自由页的 `assessFreeChange` 当前只用前者重新计算范围；现有 `computeImpactScope` 本身也调用同一 `deriveScopeEvidence`，所以单纯把已有对象向下传并不能证明角色迁移或旧场景删除已经获得授权。需保留带来源的真实授权与控制场景证据，不能从候选差异倒推出许可。
- 第五快照的 9 项 Kernel 失败：`preview-chain.test.mjs` 6 项，`preview-read-preservation.test.mjs` 2 项，以及原 #12 的 `studio.test.mjs` 1 项。其中旧清单 #8–9 归 Q6，其余保留证据涉及 Q/H 并行工作，未修改对应实现。第三快照新出现的 `preservation-operation-bridge-q7.test.mjs` 失败在第四、第五快照通过。第五快照 Studio 唯一失败是 `batch2-visuals.test.mjs` 的 `wording` / `ai_default` 差异，属于 U 的项目理解范围。准确堆栈见 [Kernel 日志](bounded-r7-kernel.log)与 [Studio 日志](bounded-r7-studio-test.log)。
- 第二快照 `generation.test.mjs` 的一次 UI 重试消耗了未提供的模拟回复；尚不能仅凭原日志证明与归档同因。它在修正环境后定向及第三快照均通过，并增加失败时记录首个 UI 诊断。
- 本轮没有声称全量已通过；未覆盖 U 的 Studio 旧拾取器，也未修改 H3 导出分支、G9 native runtime 或 P 自由页保护实现。

结束核对：`git diff --check` 退出码 0，只有工作区已有的换行格式提示；HEAD 未变化。修改的是共享工作树，未提交、推送或切换分支。快照复制与并行写入仍不是原子操作，后续整合必须按最新代码重新验证。

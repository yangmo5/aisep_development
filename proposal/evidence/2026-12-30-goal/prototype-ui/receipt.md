# G3 原型视觉与交互回执

2026-12-30，本轮基于多人并行工作区，HEAD 为 `50e1bd268aafc73d7be2431ec47246a26f5fe177`。结论以本回执末尾的文件哈希为准；未提交、未推送。浏览器为本机 Chrome 159.0.8154.113，数据全部为隔离的合成数据；本轮没有外部模型调用。

## 结果和边界

- 对 QA 真实生成的 P 和规格做隔离回放。无查询权限的空卡片不再占位；有权限但无记录、缺查询条件、查询失败分别展示实际状态，失败或缺数据不伪造成零。相同查询和状态构成的重复指标可以展开，带筛选的流程统计注明范围。
- 右栏窄表优先展示标识、主要内容、数值及状态，操作列保持可见；其余字段可在详情中查看。详情保留字段样式覆盖和记录标识；显式样式覆盖的列不作为次要列自动隐藏。查询筛选输入、固定按钮参数和拒绝后的草稿保留；已失效的动作禁用并提示重新选择。
- 备用布局把单文本、单创建且仅投影正文和标识的记录显示为正文流；包含其他投影时仍保留所有列。行操作也出现在有相应能力的非主查询中。备用控制台的两个大号读数与其余指标分别绑定不同字段，超过四个整数字段时不再截掉后续读数；无记录时显示 `—`。没有查询权限的角色不再看到孤立的数值标签，但仍能使用获准的创建动作。
- R 的两处报告已复现并复验：创建弹窗从卡片头移动到工作区后，旧断言因固定树位置失效，现检查弹窗、命令、字段和角色；旧控制台断言要求至少两个 `last` 指标，但两个大号文本已分别承担实时读数，现按查询和字段检查三个不同绑定，并用 Chrome 检查五个不同值的实际显示、操作后读回与刷新。没有以减少字段来通过。
- **需协调的范围外缺口：** [`presentation-gen.mjs`](../../../../code/kernel/gen/presentation-gen.mjs) 的结构守卫只要求一个 `display` 或两个指标。[离线反例](probe-console-guard.mjs) 将三个结果的候选界面缩成只含 `alpha`，本地 `ask` 桩仍得到 `mode: native`，见[结果](console-guard-observation.json)。这是生成器侧守卫缺少结果绑定完整性检查的证据，不是真实模型输出；该文件不在本轮写入范围，尚未修复。

## 视觉和实际交互证据

原始对照为 QA 的[主管批准截图](../qa/10-v1-approval.png)。以下前后对照固定同一合成项目的规格、P、身份、试用初态和窗口：先在线备份 SQLite，再在各自临时副本中插入同一笔待审合成记录。`before` 运行 QA 留存代码快照，`after` 运行当前工作区；Studio 外壳也有并行改动，不能把所有外观差异都归因于本切片。回放脚本显式使用 `demo: true`、`loadEnv: false`、无模型客户端，复制项目时排除 `.env` 和数据库侧文件。

| 场景 | 前 | 后 |
| --- | --- | --- |
| Studio 主管，1280×800 | [before](before-studio-manager-1280.png) | [after](after-studio-manager-1280.png) |
| Studio 主管，1440×900 | [before](before-studio-manager-1440.png) | [after](after-studio-manager-1440.png) |
| 独立 Kernel HTTP 宿主，1280×800 | [before](before-kernel-manager-1280.png) | [after](after-kernel-manager-1280.png) |
| 独立 Kernel HTTP 宿主，1440×900 | [before](before-kernel-manager-1440.png) | [after](after-kernel-manager-1440.png) |
| 留言板备用布局，700 像素内容区 | [before](before-board-700.png) | [after](after-board-700.png) |
| 多读数控制台，1280×800 | — | [after](after-console-1280.png) |

Studio 脚本在主管身份下用键盘选择第 2 条合成单，观察到 `aisep:picked` 指向该记录且没有命令写入；然后用两个浏览器制造过期驳回，服务拒绝后草稿仍在且提交按钮禁用。另一会话批准后切至仓库登记，再切至采购员及刷新，均读到同一单的“已到货”。记录、命令和尺寸见 [Studio 观察](after-studio-observations.json)；[详情](after-studio-record-details.png)、[失败恢复](after-studio-stale-rejection.png)、[仓库](after-studio-warehouse-readback.png)和[采购员读回](after-studio-buyer-readback.png)单独留图。

留言板用两个合成身份发帖与读取，见[观察](after-board-observations.json)。控制台以两条记录的五个不同数值验证：首条 `2,5,7,9,11`，第二条 `13,17,19,23,29`；实际命令只作用于第二条，操作及刷新后为 `13,18,19,23,29`，见[观察](after-console-observations.json)。附加浏览器测试中，无权读取的创建者实际提交记录，另一有权身份刷新后读到五个字段；还覆盖空数据占位、字段覆盖、详情键盘可达、固定参数及非主查询的行操作。

## 命令与复验

均从工作区根目录运行：

```powershell
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/g3-native-ux.browser.mjs
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/g3-native-console.browser.mjs
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/guidance-module-a.test.mjs code/kernel/test/short-prompt-stability.test.mjs
node --test --test-concurrency=1 --test-reporter=spec code/kernel/test/dsl-native-render.test.mjs code/kernel/test/dsl-presentation-and-stability.test.mjs code/kernel/test/domain-guard.test.mjs code/kernel/test/native-presentation-pipeline.test.mjs
node proposal/evidence/2026-12-30-goal/prototype-ui/capture-studio.mjs after
node proposal/evidence/2026-12-30-goal/prototype-ui/capture-native.mjs after
node proposal/evidence/2026-12-30-goal/prototype-ui/capture-board.mjs after
node proposal/evidence/2026-12-30-goal/prototype-ui/probe-console-guard.mjs
git diff --check -- code/kernel/dsl/presentation.mjs code/kernel/render/native-runtime.js code/kernel/render/native-app.css code/kernel/test/guidance-module-a.test.mjs code/kernel/test/short-prompt-stability.test.mjs
```

定向结果分别为 **15/15、2/2、22/22、13/13**，无跳过；`git diff --check` 通过。日志分别为 [原型交互](test-browser-ux.txt)、[控制台](test-console.txt)、[R 回归](test-r-regressions.txt)和 [DSL/守卫](test-dsl-regressions.txt)。控制台截图在同一浏览器测试中通过进程环境变量 `G3_CONSOLE_CAPTURE_DIR` 指向本证据目录生成。

失败同样保留：最初 R 的测试分别为 guidance **10/11**（旧位置读取 `headerActions[0]` 为 undefined）和 short-prompt **9/11**（两处要求至少两个 `last` 指标，实际一个）；[第五个读数遗漏](attempt-03-console-regression.txt)与[无查询权限时孤立标签](attempt-04-console-role.txt)均先在 Chrome 失败再修复。早期选择脚本两次误等题卡占用输入区时不存在的引用胶囊，见 [attempt 01](attempt-01-studio-selection-failure.json) 和 [attempt 02](attempt-02-studio-selection-failure.json)；后续改为核对实际选择消息与无写入，未宣称胶囊已验证。

## 限制

- QA 的“库存明细”实际仍查询采购单，无法证明按物料累计的真实库存；本轮没有伪造余额，也没有修复规格和业务数据。
- 独立截图使用 Kernel HTTP 宿主，不能当成正式导出或交付应用的实测。未做全量 npm、真实模型、自定义 HTML 方案、完整语言切换或真人批准；脚本动作不等于用户确认。题卡显示时的引用胶囊未验证。
- 只对所列合成数据、身份、窗口和浏览器做了定向验证；当前多人工作区其余文件仍在并行变化。

## 本次代码 SHA-256

| 文件 | SHA-256 |
| --- | --- |
| `code/kernel/dsl/presentation.mjs` | `1149C215AFB175EDEB7A8756A7A3EF8860A8D5B841C41B9EBADA944B15B48E0B` |
| `code/kernel/render/native-runtime.js` | `73E4AB66AC8E1C3B0E1E8EBAB03F54EAA49EBDF599A00D671B20F30AA1F9AA5F` |
| `code/kernel/render/native-app.css` | `A332FD450D1E889843FA6788DFD2ADB99738CCE4F425218A22F492A69A653D50` |
| `code/kernel/test/g3-native-ux.browser.mjs` | `57DB8A63E19F743792F0DFA2D45BF7D4537084780E5C345CDD380BE9F4F3F3E0` |
| `code/kernel/test/g3-native-console.browser.mjs` | `9584D58BF877455DF0BA4A59FBD913821CAA31D6B1081B9BDE87D84183696383` |
| `code/kernel/test/guidance-module-a.test.mjs` | `89B0B357B283A629C00EF10B4581F8CFFB56A03737B2E1659E789861F2C9006B` |
| `code/kernel/test/short-prompt-stability.test.mjs` | `2732C47A334CDBC3FACDEBD317BDC61D1E9F32E98F73D5FF6F05198D197728FC` |

旧测试文件包含本轮之前已存在的其他并行改动；本切片只调整上述两处与备用布局有关的断言。QA 快照的 `native-runtime.js`、`native-app.css`、`presentation.mjs` 哈希依次为 `248C368B64D8B91609BDD9EDEED4D04585C0271B3F2B601A4D67C6FE9903D52E`、`F5F903CB0E8D9EA96D95462149A1DAFE74DDD413C015B1CFAFF0FFFD64BC682C`、`11E5B3B17DBD41E8CABBB3240D49522792F0058050B4FF7FE4B824678B36F3DA`。

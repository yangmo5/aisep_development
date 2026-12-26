# 冻结 G3 零实发准备 · 2026-12-23

已备好一个正式批次的题组、归并程序和启动顺序。**本阶段模型请求、12 题摸底和正式轮次均为 0。** 当前等待整仓与原预约六案回归的共同候选，以及负责人再次下达实测指令。桌面会话元数据显示本会话使用 GPT-6.3 Astra Ultra。正式运行和候选 Chrome 启动检查留给 GPT-6.2 Sol Max。这里的浏览器依赖核对是版本与解析路径检查。

准备依据为根目录和内核协作约定、主提案第 7–10 节、实施方案末尾和原 G3 回执。 [根目录约定](../../../../AGENTS.md) · [内核约定](../../../../code/kernel/AGENTS.md) · [主提案 v04](../../../2026-12-23-aisep-proposal-v04.md) · [实施方案](../../../plans/2026-12-23-aisep-prototype-change-and-developer-views.md) · [原 G3 回执](../../2026-12-22-G3/receipt.md)

## 冻结边界

- 开发集只含一个 JSON，共 `D01` 至 `D12`。原文件 SHA-256 为 `5b53d89bcf86ae805667932e3aefbaa7f50186051580c759125b34d07c452e61`，与旧启动记录和冻结提交相符。每题严格按 `run-1 → run-2 → run-3`，每轮从空目录开始，按 `L0` 原话、`L1` 改口推进。三份输入逐字保留原 JSON 对象，拼回顺序与原数组一致，已逐值校验原话、固定答复、必问项、身份、各级判据及注释。 [冻结开发集](../../../benchmarks/dev/2026-12-21-dev-v1.json) · [题组清单及摘要](inputs.json)
- 原 `bench.mjs` 的字节与旧归档快照相同。原 `format.mjs` 与快照按 Git 规范化为同一对象，工作树换行字节不同。CLI 始终启用 `strict:true`、原生界面校验和正式桌面操作。通过要求到达 L1，各级独立预期对齐、冻结检查全过、真实 Chrome 通过、用量完整且无停止。拒绝、读权限、改口及刷新相关判据照原题执行。自动答复、点击和采用均属评测动作。 [命令入口](../../../../code/kernel/ladder/bench.mjs) · [原判据格式](../../../../code/kernel/ladder/README.md) · [严格运行器](../../../../code/kernel/ladder/runner.mjs)
- 每题每轮计量 `L0+L1` 合计 20 次调用、400,000 token，含生成、独立预期、有限修复与评测绑定。单请求补全上限为剩余额度与 32,768 中的较小值。`bench` 每轮新建计量器，原客户端的隐含重试固定为 `0`。调用额度按实际发起记，预算准入预留输入和补全，响应记供应商的可核用量，未知用量判停。36 轮的名义总额度为 720 次、1,440 万 token。本批沿用所有原生上限、修复规则与等待时间。 [计量器](../../../../code/kernel/gen/usage.mjs)
- 一份正式批次只含 36 个指定题轮，两个门槛须同时达到 **31/36** 和 **9/12 题三次全过**。运行中保留所有首败、停止和用量未知。留出集与直连 Harness 对照仍是独立阶段。 [原 G3 方案](../../../plans/2026-12-21-g3-overnight-generalization.md)

## 上次归档复算与可比性

只读逐份核对正式根汇总、题汇总、36 份 `bench.json`、运行回执、`usage.jsonl` 以及通过等级的桌面截图文件。两份原根汇总 SHA-256 均为 `43f18ae04b9ea9a9c7a7d986bf25a89aa68bf8db5fafb562fb22774a990d549a`。按正式题序切成三组再合计，和原汇总逐字段一致。历史临时摸底批次未进入复算输入。 [复算结果](baseline-audit.json) · [正式原汇总](../../2026-12-22-G3/summary.json)

| 口径 | 2026-12-22 正式归档 |
| --- | --- |
| 执行版本与模型 | `7486bfa55f1e2169f8f86134e3dba0e816599099` 的内核快照，`rdl`，账本模型均为 `deepseek-flash`，Node v24.24.0 |
| 通过 | **24/36**，**5/12** 题三次全过 |
| 首败 | 提问 3、契约 1、独立预期 5、界面 0、绑定 0、检查 0、浏览器 3 |
| 调用与用量 | 246 次，产品 192、绑定 54，含 7 次修订调用。已知 2,564,828 token。D04 第 3 轮与 D06 第 2 轮各有一次 `bad-response`，因此总量为 `null` |
| 耗时 | 运行器累计 6,738,373 ms，启动到退出约 6,738,727 ms。产品调用累计 5,979,074 ms，绑定调用累计 554,938 ms |

可作同题、同三次顺序、同名模型与同名义预算的**版本级**对照。当前模型客户端文件 SHA-256 与旧启动记录一致。候选生成提示、独立预期、绑定与桌面读回实现已经演进。旧计量器给 UI 请求传 `low`，候选对本批常规 UI 初稿传 `high`，并在无原生超时覆盖时给相应长阶段 300 秒请求时限。最终请求表达由模型客户端按服务端点构造。旧账本缺逐请求推理档，旧启动记录缺生效的超时覆盖值和 Playwright/Chrome 版本，供应商模型别名也缺具体修订号。因此分数和用量可作端到端版本对照，单模块收益、逐请求同条件与绝对耗时归因仍待独立控制。 [旧启动记录](../../../../tmp/g3/live.json) · [旧计量器快照](../../../../code/.g3-7486bfa55f/gen/usage.mjs) · [当前模型客户端](../../../../code/agent-v1/server/model.mjs)

正常 React Studio 从 `npm run start:studio` 经同源 Kernel 服务和项目目录进入。它保留真人题卡作答、会话与身份，真实首稿可经过产品复核、知识上下文和首笔检查，有条件并行制页与独立预期，并支持预览、采用与交付审阅。冻结 CLI 直接调用内核阶梯，按需要送题库的固定回答，另用模型绑定冻结断言，再在隔离库和真实桌面检查。G3 分数覆盖这条阶梯的 L0/L1，对工作台三栏和实际用户流程的结论另取同候选回归。 [Studio 同源入口](../../../../code/studio-prototype/local/kernel-service.mjs) · [Studio 试用入口](../../../../code/agent-v1/server/core/kernel-trial.mjs)

## 环境和候选登记

- 本地已解析 Node **v24.24.0**、`node:sqlite` **3.54.1**、Chrome **159.0.8154.113** 和 Playwright **1.65.1**。两处浏览器入口均先从 `code/node_modules` 解析 Playwright。原启动脚本记录的 `NODE_PATH` 备用安装当前为 1.62.1，设置 `NODE_PATH` 不会覆盖更近的安装。核对时 Chrome 绝对路径是 `C:/Program Files/Google/Chrome/Application/chrome.exe`，本地时区 `Asia/Shanghai`，E 盘约余 115.8 GiB。资源采样时主机可用内存约 1 GiB。 [界面探针](../../../../code/kernel/ui-check.mjs) · [桌面浏览器](../../../../code/kernel/ladder/browser.mjs)
- 本次准备的工作树 `HEAD` 是 `babffd9fa4a3a711bffbf841df7a7567a9337a45`。1605 个相关路径的当前内容指纹是 `5d06d4bad90dd99e61386371bada68e66b1bcd4e4de44e1639bf470c4eee6d7a`。清单包括已跟踪源码及非忽略的新文件，涵盖内核、Studio 入口与相关依赖声明。准备时工作树有并行修改，最终冻结以回归组给出的共同候选、回执和实跑前内容指纹为准。全量回归、关键浏览器结果、原六案的逐步通过与跨人冲突反例，以及原批跳过均随候选核对。 [准备时源码文件清单](source-preflight.json) · [当前回归证据入口](../regression/receipt.md)
- CLI 原生从与内核同树的 `code/.env` 补齐进程缺项。正式在共同候选的现有工作树运行，保持该相对路径，启动 shell 沿用同一模型配置，不人为覆盖模型、超时、推理档或重试。预备只读公开源码与旧账本，访问私有 `.env` 为 0。正式从原生账本检查每个实际调用的模型标识为 `deepseek-flash`，若首个结算即暴露配置或模型不符则停止当前进程，留存已发请求。

## 批次安排与停止条件

固定 `b01` 为本轮唯一批次。选 **3 个独立 CLI 进程按 a、b、c 串行**，分界保留原总题序。各进程最多一个桌面浏览器实例或一个模型请求正在工作。三组各自拥有输入文件、输出根、原生运行回执和账本。Chrome 使用全新上下文和库，浏览器 HTTP 由内核绑定 `127.0.0.1:0`。业务请求只在临时实例中执行，现役 4383、4385、4386、4387 端口访问为 0。 [临时监听实现](../../../../code/kernel/http.mjs)

| 组 | 题目 | 轮数 | 原归档该组累计耗时 |
| --- | --- | ---: | ---: |
| a | D01–D04 | 12 | 34 分 33 秒 |
| b | D05–D08 | 12 | 37 分 58 秒 |
| c | D09–D12 | 12 | 39 分 47 秒 |

按历史总耗时留出约两小时及正常波动余量。避开整仓回归和浏览器套件叠跑。首发前，用同一 Sol Max 会话、候选、Node、Playwright 和 Chrome 跑下列合成探针，确认本机实际能启动并完成页面读回正反例。每组前后重核候选源码摘要和该组输入摘要，记录实际浏览器依赖版本。若发现分组依赖跨题进程状态、无法证明输入等价，或恢复方案会改变题轮顺序，在任何实发前改用原目录单批串行。源码或依赖不稳定时先等待共同候选稳定。

```powershell
# 以下均为接令后的操作示例。本次准备只运行组清单、源码指纹与旧账本审计。
$g3Node = (Get-Command node -All | Where-Object Version -eq '24.24.0.0' | Select-Object -First 1).Source
if (!$g3Node) { throw 'Node v24.24.0 is required' }
$env:CHROME_PATH = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
$g3Temp = New-Item -ItemType Directory -Path 'tmp/g3f/os' -Force
$env:TEMP = $g3Temp.FullName
$env:TMP = $g3Temp.FullName
$env:TMPDIR = $g3Temp.FullName
& $g3Node --test --test-concurrency=1 --test-reporter=spec --test-name-pattern='headless UI validation observes initialization|a numeric text input is submitted|an initial read or the verifier' code/kernel/test/ui.browser.mjs code/kernel/test/action-scope.browser.mjs
```

首发前可用 `node tmp/g3f/frozen-g3.mjs prepare` 复核组文件和冻结集，用 `node tmp/g3f/frozen-g3.mjs fingerprint` 生成候选清单。以下三条原 CLI 命令每次只执行一条，组完成并核对后再启动下一组，输出路径首次使用。

```powershell
& $g3Node code/kernel/ladder/bench.mjs --authoring rdl --set tmp/g3f/sets/a.json --runs 3 --out proposal/evidence/2026-12-23-workspace/frozen/b01/a
& $g3Node code/kernel/ladder/bench.mjs --authoring rdl --set tmp/g3f/sets/b.json --runs 3 --out proposal/evidence/2026-12-23-workspace/frozen/b01/b
& $g3Node code/kernel/ladder/bench.mjs --authoring rdl --set tmp/g3f/sets/c.json --runs 3 --out proposal/evidence/2026-12-23-workspace/frozen/b01/c
```

单批备用命令是 `& $g3Node code/kernel/ladder/bench.mjs --authoring rdl --set proposal/benchmarks/dev --runs 3 --out proposal/evidence/2026-12-23-workspace/frozen/b01/single`。启用后只使用该目录。

每组分别记录 UTC 起止、PID、退出码、标准输出和错误日志，均归入 `frozen/b01`。正常业务首败沿用原运行器并保留。CLI 在完整组中有失败时也会返回 `1`，以根汇总、12 个 `bench.json` 和账本齐全判断组已完成。只读关注 `usage.jsonl` 的配置、鉴权和限流信号。上游持续限流或连续出现同类网关故障、机器资源耗尽、候选变化、配置或模型不符时，停止本批自有进程并保全目录。文件变慢时按原生请求时限观察进度。已启动的题轮保留原结果或中断状态，缺轮时只报告已完成数与实际可核调用，正式门槛记未完成。CLI 要求空输出目录，已有轮次不重发、不补选。

## 汇总方法

- 使用 [离线归并脚本](../../../../tmp/g3f/frozen-g3.mjs) 的 `audit split` 或 `audit single`。先核对题序、每题三次、各层首败、用量与桌面证据，再按 36 轮和 12 题求分母。每次和每题都计一次，任有缺失或重复时停在审计失败。保存逐题三轮、首败层、停止码与门槛结论，不按组平均百分比。
- 分别求实际调用、修订调用、已知 token 和未知调用数。任何一条用量未知则总 token 为 `null`。产品和绑定各自对账并保持各自未知值。中断时尚未结算的请求另记未知，已知账本只报告下限。用供应商可核用量与旧账对比。
- `bench.ms` 按题轮相加，与旧批 6,738,373 ms 作同指标比照。产品、绑定的 `ms` 都是调用累计时间。另报各进程实际墙钟及全批首启到末次退出的墙钟，显式标明组间等待。原批墙钟来自启动记录。时限、浏览器版本、模型服务波动和宿主资源随证据一起记录。

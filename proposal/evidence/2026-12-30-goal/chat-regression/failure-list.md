# Studio 浏览器回归首轮清单

2026-12-30 05:46–05:52，本机 Chrome 159，无外部模型调用。23 个浏览器测试文件逐个执行，原始过程见 [索引](baseline-index.txt) 与同目录 `baseline-*.log`。快照排除 `.env` 和项目数据，服务与项目使用隔离目录、随机端口；参考归档先作 SQLite 备份。以下是**首轮观察，尚未把测试定位、环境故障和产品回归混为一类**。

已通过的文件：`kernel-delivery-preview`、`delivery-record`、`confirmation-u3`、`conversation-interrupt`、`developer-workspace`、`stability-receipt-d2`、`version-regression-u4`；`project-understanding` 的一项通过、一项缺归档跳过；`developer-evidence-d2` 因未提供指定档案跳过。

待逐项复验或修复：

| 文件 | 首轮结果和直接观察 |
| --- | --- |
| `kernel-workspace` | 3 项失败、1 项跳过。临时网络隔离错误地阻止了 `127.0.0.1`，需修正后重跑；最初夹具 URL 少结尾 `/` 的环境前置失败另存于 `isolation-bootstrap/`。 |
| `conversation-recovery` | 2 项停在已移至设置中的旧 `button.language`；需按现有设置入口重跑，保留原恢复、身份和语言断言。 |
| `kernel-resume` | 15 项失败，涉及旧差异区、导航、恢复和引用选择器；需逐项辨别入口变化和业务回归。 |
| `project-link` | 3 项失败。桩未处理新增的只读 delivery/providers 请求；另两项项目切换断言失败，需排除桩影响后核实。 |
| `batch2-visuals` | 3 项等旧 `.k-ai-defaults` 入口超时；需对照现在的项目理解入口与保留的默认项行为。 |
| `conversation-reference` | 1 项等 `record-reference` 超时；属于 R5 引用并行范围，本轮不改引用段，记录并复验。 |
| `defaults-u4` | 1 项缺指定留言板归档；需将对应合成档案备份到隔离快照后再测。 |
| `kernel-collaboration` | 3 项等旧“运行”“理解与规则”或“依赖图与明细”控件，2 项因归档未提供跳过；需按四个顶层入口核对。 |
| `kernel-library` | 1 项等旧语言按钮超时；需经设置切换后复验源文件、交付包和知识断言。 |
| `kernel-observations` | 3 项缺 `fixtures/ui/index.html`，需核对目录 URL 和真实夹具，不直接判产品失败。 |
| `kernel-rules` | 子进程以失败结束但 spec 日志未显示根因，需单独采集并重跑。 |
| `project-understanding-default` | 1 项点击旧控件超时，需核对暂定项的新入口。 |
| `project-understanding-u5` | 1 项因合成归档存在未完成澄清卡而找不到输入框；U5 已改为选择并保留题卡答案，真实独立副本复验通过，见 [U5 回执](../overview-final/receipt.md)。 |
| `proto-picker-capture` | 1 项断言失败，需核对受控 Chrome 隔离对拾取器测试的影响；不改 R5 并行代码。 |

首轮环境启动问题，包括隔离引导一度导致 Chrome 关闭、回环地址被错误映射，原始日志保留在 [isolation-bootstrap](isolation-bootstrap/)。后续复测应以修正隔离后日志为准；未跑到的业务断言不能算通过。

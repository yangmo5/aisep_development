# 2026-12-30 集成回归

## 固定版本与隔离

固定代码 SHA：`489e8e165df76a94e9b8f45b08ce7e8bdf622202`，分支 `refactor/aisep-20261230`。三条通道各有独立归档快照、依赖副本、进程临时目录和测试数据；浏览器测试使用本机 Chrome 159，测试服务使用临时端口，不连接或重启独立运行的服务。Node `v24.15.0`。各通道于本地时间 22:07 左右启动。

快照先提取 `f7606ab8d1857e648d7196b76e6f9709c7fb41f9` 的 `git archive`，再提取 `489e8e16` 相对其新增的角色集成测试与回执两个文件；已核对两次提交之间无其他文件变动，两个覆盖文件分别与 `489e8e16` 的 Git 对象哈希一致。依赖副本对应的 package 文件和 lockfile 在这两个 SHA 间一致。快照元信息及归档哈希：`tmp/2026-12-30-sprint-regression-f7606ab8/snapshot.meta`。

历史测试夹具来自只读历史归档的隔离副本，不是上述 Git SHA 自带内容。317 个文件复制前、复制后与源文件再读的 SHA-256 一致，清单在 `tmp/2026-12-30-sprint-regression-fixtures/manifest.json`；另外 D2 可选归档 74 个文件的清单在同目录 `optional-d2/manifest.json`。完整日志与进程元信息在 `tmp/2026-12-30-sprint-regression-f7606ab8/{unit,studio,kernel}/`。测试中的模型响应、模拟和历史归档不代表新增真实模型运行或真人批准。

## 预回归和夹具排查

Studio 浏览器预回归使用 `22d72723825e343d5284d7ce16052b407fcc4daf`，21:52:14 至 21:58:59：69 项中通过 60、失败 4、跳过 5。4 项失败均因纯 Git 归档中缺少测试依赖的历史夹具。日志：`tmp/2026-12-30-sprint-regression-pre-22d72723/studio-browser.log`。

补充校验过的隔离夹具后定向复跑 6 项：原 4 项全部通过，D2 可选归档 1 项通过；另一项 QA 因误选了不同项目归档而失败，未将其计作产品通过。按原测试回执改用指定的 `p_20261229_71fab3` 归档后，该项单独复跑 1/1 通过。日志分别为同目录 `studio-browser-retest.log`、`studio-qa-retest.log`。预回归不能代替以下固定 SHA 的测试。

## 首跑与故障定位

`489e8e16` 的 `npm test` 于 22:07:47–22:11:31 完成第一段：1786 项中通过 1781、失败 5、跳过 0；第一段失败后，Studio 构建与 Studio 单测均未执行。五项失败原样留在 `unit/first.log`：

1. `bench.test.mjs` 和 `generation.test.mjs`：首跑脚本错误覆盖全局 `USERPROFILE`、`LOCALAPPDATA` 与 `APPDATA`，Chrome 报默认数据目录不可用。移除全局覆盖后，生成项在旧固定快照定向通过；新固定 SHA 的全量复跑中两项均已通过。未增加模型调用预算。
2. `policy-and-attachments.test.mjs`：同一环境覆盖使 Python 找不到已安装的 `fitz`。复跑将已安装的用户包目录加入 `PYTHONPATH`，不改 Python 安装。
3. `export.test.mjs`：子进程异常退出 `3221226505`。在新固定 SHA 的串行复跑中该项通过；首跑时三个通道并行，不能仅凭这一现象断言唯一原因。
4. `route-turn.test.mjs`：作者先把候选值从 4 改为 5，独立验收期望为 6；定向修订器按当前候选 5 要求补丁，而旧模拟响应仍以 4 为 `from`，被拒绝后发生意外重试。`a48f3b95` 只将第二次响应基准改为 5，并检查修订请求的 guard、ensures 及调用次数。原预算、独立验收和页面重绘断言保留。修正环境后 `generation` 与 `route-turn` 两组定向测试 70/70，见 `tmp/2026-12-30-sprint-regression-f7606ab8/unit/route-generation-retest.log`；失败追踪见同目录 `route-trace.log`。

Studio 与 Kernel 浏览器首跑在 22:12 因上述隔离错误主动中止，未完成，不能用局部通过数充当总结果；原日志和中止元数据分别在 `studio/first.*`、`kernel/first.*`。各选一项原失败用例在正确环境下复跑通过。

## 修正环境后的固定代码回归

固定代码 SHA `00746e2e811668329d7ebbf56be6ba60f2a653d9`；基于 `a48f3b95` 归档叠加该 SHA 唯一变化的两个输入保持文件，逐一核对 Git blob，依赖清单与依赖副本来源一致，见 `tmp/2026-12-30-sprint-regression-a48f3b95/snapshot.meta`。日志在该目录 `unit/`、`studio/`、`kernel/`。按 `npm test`、Studio 浏览器、Kernel 重点浏览器串行，使用独立临时目录和测试数据；不覆盖全局用户目录，不操作独立服务。

| 通道 | 复跑 | 跳过与限制 |
| --- | --- | --- |
| `cd code; npm test`，包括 Studio 构建 | 22:23:00–22:26:28；核心 1797/1797、Studio 单测 192/192，构建成功，退出码 0 | 两组均失败 0、跳过 0 |
| Studio 全部浏览器测试 | 22:26:45–22:34:32；73 项中通过 69、失败 1、跳过 3 | 失败为旧英文标题定位，见下；三项可选归档未配置 |
| Kernel 重点浏览器测试 | 改在包含候选接线的 `9b6c46dd` 执行，见下 | 不把结果记到本 SHA |

Studio 唯一失败在 `confirmation-u3.browser.mjs:182`，等待旧标题 `Review these provisional decisions` 超时；`ed391473` 已把标题改为 `Review the prototype and provisional decisions`。`9ad037c0` 只更新相应英文定位及回执，业务确认、拒绝和交付断言未删。三项跳过分别要求额外的记分板链路归档、大型在线运行图归档、旧绿按钮预览归档；运行时未配置这些可选来源。

修正英文标题后，在包含 4339 候选代码 `ca9f3663` 的固定 SHA `9b6c46dd7403ff12bb5396ad98c59ba6d5171aa1` 归档上复跑该真实浏览器用例：1/1 通过，失败和跳过均为 0，见 `tmp/2026-12-30-sprint-regression-9b6c46dd/studio/english.log`。完整 Studio 套件仍以 `00746e2e` 为准；`ca9f3663` 与之后的输入授权改动需结合下列增量结果判断，不能将旧 SHA 的全套结果直接改写为最终 SHA。

同一 `9b6c46dd` 的 Kernel 重点浏览器从 22:37:18 至 22:45:36，12 个测试文件共 81 项：通过 79、失败 2、跳过 0。覆盖角色身份、教师导出读回、授权拒绝、查询范围、时间输入、刷新与升级。两处失败分别是 `g5-native-guard.browser.mjs:131` 等待提交响应 5 秒超时，以及 `g9-readback.browser.mjs:198` 等待结果未知提示 5 秒超时；随后相同 SHA、相同隔离快照单独串行复跑两项均通过（2/2，跳过 0）。日志及准确文件列表见 `tmp/2026-12-30-sprint-regression-9b6c46dd/kernel/{focused,failures-retest}.log` 和 `focused.meta`。首跑失败保留为未复现的间歇问题，复跑通过不能证明根因或修复。

## 后续整合版完整测试

`6506f36a` 的完整复跑于 22:47:37 开始；时间复核随后提交，为覆盖这一实际改动，仅中止了本任务的已核实测试进程树，22:49:08 留下中止记录，未完成的日志不计为通过。随后归档固定 SHA `36e72b4d1680ac20cd6d6cd66c4b414a136579be`，包含 `9909780d` 输入授权、`c996db2c` 时间复核和 `65104dcb` 身份属性边界。22:49:47–22:53:21 的 `npm test` 退出码 0：核心 1818 项中 1817 通过、0 计数失败、0 跳过，另有 **1 项 TODO 的断言实际失败**；Studio 构建成功，Studio 单测 192/192、无跳过。TODO 失败是定向修订提示未包含宿主身份属性指导，不能把该次结果写成全部通过。

该快照直接由 Git 归档构建，317 个附加历史夹具逐个核对 SHA-256；依赖通过目录联接使用本任务的隔离副本，测试串行，不连正式服务。清单、运行元数据与日志位于 `tmp/2026-12-30-sprint-regression-36e72b4d/`。后续 `c9e65cf2` 接入缺失的定向修订指导并把 TODO 转为常规断言；`3ce10bcd` 增加原生界面绑定展示。两项均不在以上完整测试 SHA 内，后续固定快照定向结果另记。

在包含上述两项提交的 `27a2620338fe91ad0b19ce2dc3d2e144705d580e` Git 归档上，22:54:41–22:54:47 串行定向运行身份边界、修订路由和时间验收测试：34/34、0 失败、0 跳过、0 TODO；新增原生界面绑定浏览器测试 1/1、0 失败、0 跳过。日志与快照元数据在 `tmp/2026-12-30-sprint-regression-27a26203/`。此 SHA 未重跑完整 `npm test` 或完整浏览器套件。

收尾时同事另提交 `c7e18f31d6bb9a8a49b43493521e79e3c699bb62`，为既有时间输入增加生成指导；其回执记录定向 24/24 通过，尚未重跑真实 DeepSeek。该提交不在 `27a26203` 快照或上述任何完整测试中，结果与本轮完整回归分别计量，详见 [time.md](time.md)。

## 角色与尚未覆盖的变更

角色连续性和字段来源的定向证据见 [role-field-terra.md](role-field-terra.md)；非协调 Studio 路径的补充见 [角色集成回执](../2026-12-30-goal/role-continuity/receipt.md)。`489e8e16` 包含角色复核生产接线、独立预期绑定、修订预算与 Studio 集成测试。真实模型端到端修复尚未实测。

`489e8e16` 不含之后的设备 checkpoint 与 V7 输入适配；`00746e2e` 包含 V7 的保守拒绝，`ca9f3663` 接入来源绑定 checkpoint，`9909780d` 接入独立输入授权复核。设备负责人报告 checkpoint 定向组合 72/72、真实已采用 SQLite 副本与原话的离线模拟复核 48 步通过；这些不是实际模型或真人批准。

在 `ca9f3663` 隔离 Studio 的一次真实时间改口中，22:30:42 发送、22:32:16 返回 `409 UNVERIFIED_CHANGE`，仍停留 V1、无可采用预览；记录了 7 次 DeepSeek Flash 调用、其中 4 次重试、共 95,913 tokens，原始操作记录在 `tmp/terra-time-20261230-2228/real-turn.json`。负责人用真实候选与独立验收的原始比较离线复现 9 处差异，首项为同一时间的 `Z` 与 `.000Z` 表示；独立复核返回 `unresolved`，尚未到 checkpoint。候选还删除了旧命令输入，独立时间比较即使修复也不能绕过输入授权复核。后续以 [time.md](time.md) 的补充回执为准，真实链路仍未通过。

`9909780d` 的负责人定向报告 64/64；对上次真实 V7 候选及 V6 数据的只读离线副本回放，`profileAvatarFlow` 第一步仍失败、复核调用为 0。候选把姓名无条件设为 `actor.id`，不能证明它满足用户要求的身份姓名或登录账号来源；结果保存在 `tmp/2026-12-30-input-authority-review-2240/real-v7-result.json`。现有试用 actor 仅携带 `id/roles`，不能据此虚构身份属性或授权，真实 V7 仍未通过。

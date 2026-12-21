# K6、U2 与 U3 桌面验收 · 2026-12-21

**通过。** 最终产品提交 `53ec786`。两种尺寸都在同一项目内连续完成 L0 → L3，业务版从 V1 升至 V4。L2 明示并经点击清空 1 条试用记录。L3 保留 5 条原记录，包括 3 条待审。每个尺寸各 10 段试用操作的模型调用增量全部为 0。[内核任务卡](../../plans/2026-12-21-kernel-and-board-ladder.md)和[桌面翻新方案](../../plans/2026-12-21-ui-refresh.md)的冻结输入、计分、契约格式和预算均未修改。

## 同一项目的四级操作

[桌面脚本](desktop.mjs)启动真实 Studio、独立临时项目目录和 Chrome。每个尺寸从一个空项目开始，逐轮核对项目编号，通过输入、Enter、点击和下拉选择操作宿主与原型，仅读取数据库做断言。两轮各自独立，均在 V4 切到另一尺寸和英文后再恢复。脚本没有代用户作正式批准。

| 阶段 | Studio 观察与断言 | 归档契约的冻结检查 |
| --- | --- | ---: |
| L0 · V1 | 首轮分别回答发布资格和可见范围。空正文拒绝且未写入，发布后换人、刷新仍可读 | 6/6 |
| L1 · V2 | 同结构保留原记录。作者可删，旁人没有可用删除按钮，班外身份列表为空 | 9/9 |
| L2 · V3 | 「结构变化，采用后将清空 1 条试用记录。」空副本可放弃，原记录可见。重新预览并点「清空并采用」后工作库为 0 行。师生新发先待审，作者可见，逐条通过后同学可见 | 17/17 |
| L3 · V4 | 引用「临时停课」无写入。预览试填未进入工作库，放弃、刷新回 V3。重新预览并采用，5 行逐行 SHA-256 相同。「操场见」「临时停课」「原版通知」仍待审。老师新发立即可见，学生新发通过后才对同学可见 | 41/41 |

[1440×900 结果](after-1440/result.json)和[1280×800 结果](after-1280/result.json)含步骤、清空提示、行哈希与 `trial` 调用差值。两轮均检查当前理解只高亮老师的变更，展开 V3 不替换原型，重置和刷新后保留 V4 与三个历史版。按 [1440 日志](after-1440/usage.jsonl)和 [1280 日志](after-1280/usage.jsonl)计数，同时断言试用未消费任何归档回复。

表中 73 项由[补充脚本](check-archive.mjs)对 `live-2` 四份真实契约运行原有[操作检查](../../../code/kernel/ladder/checks.mjs)和[改口检查](../../../code/kernel/ladder/change-checks.mjs)，覆盖按编号读取、越权拒绝与版本隔离。[结果](check-archive.json)列出固定的评测映射，经渲染后按钮名与 `bind` 校验。此项只回放契约，L0–L2 分库，L3 承接 L2。连续四级以 Studio 的项目与工作库记录为准。

## 生成、失败与回放

两次在翻新前的 1440×900 Studio 真实调用 `deepseek-flash`。每次限 20 次、400,000 token，每阶段至多一次修复。首轮各 2 题，后续各 0 题，脚本按冻结意图填写。表中时间为模型请求耗时之和，思考已计入输出。评测绑定模型调用与运行中人工干预均为 0。

| 实发批次 | 结果 | 产品调用（含修复） | 输入 | 输出（其中思考） | 总 token | 耗时 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [live](live/result.json) · [用量](live/usage.jsonl) | L0–L2 完成，L3 契约失败 | 10（2） | 40,060 | 25,529（12,789） | 65,589 | 103.002 秒 |
| [live-2](live-2/result.json) · [用量](live-2/usage.jsonl) | L0–L3 完成，4 份契约一次通过，8 段试用 0 调用 | 8（0） | 27,383 | 24,997（14,537） | 52,380 | 87.371 秒 |

- `live` 的 L1 [第 4 次输出](live/raw/04.txt)在 `memberOnlyAccess.actor` 使用未声明的 `guest`，[第 5 次](live/raw/05.txt)修复。L3 的 `queuedTeacherMessagesUnchanged.initial.message[0]` 在[第 9 次](live/raw/09.txt)缺 `_rev` 和 `_createdAt`，[唯一修复](live/raw/10.txt)还缺 `_createdBy`。契约校验先于冻结操作检查，故没有失败的操作编号。[界面](live/failure.png)停在 `CONTRACT_INVALID`，未采用。
- 随后明确自测历史行所需的全部系统列，回传缺列路径和列名，统一传递上一版契约与外部实现，未替模型填造旧行。[第二批问题卡](live-2/raw/01.txt)之后第 2、4、6、8 次为契约，第 3、5、7 次为界面。首次界面回复的单个 HTML 围栏由解析器提取，L3 沿用 L2 界面。
- [翻新前 1280](before-1280/result.json)与翻新后两种尺寸均按 `live-2` 归档回放。仅替换生成请求的模型传输。每份 `usage.jsonl` 标为 `simulated` 的 8 条记录沿用归档 token 数，实际新增 API 调用和计费 token 均为 0。三份回放的 `raw/` 均逐字节核过，翻新前 1280 的原文从 `live-2` 补齐。最终双尺寸另加空输入、班外读取、三条旧待审、变更高亮和语言切换断言。

## 数据边界与界面

[原复现](probe.json)在 `94bccdc` 的 L1 → L2 有一行和空库均报 `Migration required`。[同输入复测](probe-after.json)均能预览与采用。按本轮明确授权，试用结构变化时统计旧行，在新结构空副本预览，`impact` 与 `visibility` 为空。放弃后原库字节不变。采用在 `BEGIN IMMEDIATE` 内复查 `stamp` 和基版号，重建业务表，清空 `_requests`，更新 `_meta` 并向 `_versions` 追加一版。同结构保留记录并计算各身份影响。直接打开不匹配库仍拒绝。[测试](../../../code/kernel/test/change.test.mjs)覆盖过期写入、多表、幂等和回滚。

`AISEP_STUDIO_TRIAL_BACKEND=kernel` 只影响新项目。每个角色提供甲乙两个试用身份。中栏从契约和 `diffRules` 渲染角色、动作、条件、结果与变化。[提示词](../../../code/kernel/gen/prompts.mjs)按目标能力编号限制行级按钮，区分无权限、规则拒绝、输入问题与目标不可见，失败保留输入。U2 采用墨色 AISEP 字标，重新构建并校验 47 个共享值。[现行设计约定](../../../code/docs/ui/DESIGN.md)精简为一页，[历史稿](../../../code/docs/ui/DESIGN-history.md)与改前文件逐字节一致。

| 尺寸与任务 | 翻新前 | 翻新后 |
| --- | --- | --- |
| 1440×900 首轮提问 | ![原问题卡](live-2/L0-question.png) | ![新问题卡](after-1440/L0-question.png) |
| 1440×900 L2 试用 | ![原试用界面](live-2/L2-trial.png) | ![新试用界面](after-1440/L2-trial.png) |
| 1280×800 L3 采用 | ![原采用结果](before-1280/L3-adopted.png) | ![新采用结果](after-1280/L3-adopted.png) |

另见[首页](after-1440/home.png)、[清空提示](after-1440/L2-clear.png)、[记录引用](after-1280/L2-reference.png)、[影响预览](after-1280/L3-preview.png)、[只读历史](after-1440/history.png)。

## 回归与复现

在 `code/` 依次运行 `npm run test:kernel`（171/171，5.443 秒）、`npm run test:browser`（串行 14/14，74.351 秒）、`npm test`（2,280 通过，0 失败，1 跳过，185.842 秒）。`node agent-v1/scripts/build-ui-tokens.mjs --check` 通过。三种后端的定向测试共 20 项通过，含服务重启和只读项目工具。单元与浏览器回归中的模拟模型不计入实发。

中间一次全量回归有 1 项失败。[旧运行时测试](../../../code/agent-v1/tests/phone-inspection-generated-runtime.test.mjs#L94)在[平台文件校验](../../../code/agent-v1/server/cases/phone-inspection/generated-runtime.mjs#L132)报 `DEPLOYMENT_FILE_CHANGED`，大小不符或超限。同期修改了其校验范围内的 `rdl-v2/storage.mjs`，报错未给文件名，具体原因未证实。完成修改后全量通过，单跑 `node --test agent-v1/tests/phone-inspection-generated-runtime.test.mjs` 也通过 31 项。两者均因 Windows 拒绝创建测试文件符号链接而跳过同一项，未变更跳过条件。

在仓库根目录运行以下命令。按[内核说明](../../../code/kernel/README.md)准备 Chrome 和 Playwright，桌面输出目录须为新路径。省略最后的归档路径会实际调用模型。

```powershell
$e = 'proposal/evidence/2026-12-21-K6'
node "$e/probe.mjs"
node "$e/check-archive.mjs"
node "$e/desktop.mjs" tmp/k6-1440 1440 "$e/live-2"
node "$e/desktop.mjs" tmp/k6-1280 1280 "$e/live-2"
```

**未测与范围。** 本轮接入纯文字需求，未测多模态和真人批准。正式应用导出留给 K7，正式库结构迁移不在本轮范围。没有隐式给旧行赋值，也没有迁移现有旧后端项目。

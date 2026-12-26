# React Studio 正常产品连续修改实测

2026 年 12 月 23 日，北京时间 13:52–14:01 发出三轮请求。**500 元改口被独立验收拦住。独立 V1 副本接续两轮纯样式修改成功，重新导入也能打开第二步预览。** 共 7 笔真实 DeepSeek 请求、102,391 token，含产品自己的一次规则纠正。按官方公开费率估算 ¥0.1626–¥0.2406，实际账户扣款未知。 [逐笔账本](LEDGER.md) · [完整复核](final-verification.json)

## 三轮原话与结果

| 轮次 | 原话 | 正常 HTTP 接口结果 | DeepSeek 实发 |
| --- | --- | --- | ---: |
| 01 · 业务改口 | 从现在起500元以内提交就过，只改新单 | HTTP 409 `UNVERIFIED_CHANGE`。V1 保留，原话进入「未落实的要求」。没有题卡、候选预览或制页。 [原 HTTP 响应](round-01-response.json) · [终态](round-01-result.json) · [Chrome](screens/main-blocked-claimant-1440.png) | 3 笔，62,655 token |
| 02 · 独立视觉分支 | 调整一下金额输入框和记录列表的视觉层次，保留功能 | HTTP 200，在干净的另一份 V1 副本装入第 1 步界面预览。输入与列表的样式实际改变。 [原 HTTP 响应](round-02-response.json) · [一期原型](screens/fallback-layout-claimant-1440.png) | 2 笔，22,276 token |
| 03 · 接续同一预览 | 让已通过的状态更醒目一点，其他都别动 | HTTP 200，以第 1 步的请求号为父稿装入第 2 步。页面源码仅改「已通过」标签样式。 [实际请求](round-03-request.json) · [原 HTTP 响应](round-03-response.json) · [第二步原型](screens/fallback-emphasis-claimant-1440.png) | 2 笔，17,460 token |

第 01 轮结束并保存原始失败后才启动第 02 轮。三轮均未出题卡。收到有效的第 1 步视觉预览后只接发一次具体样式原话。

## 500 元停在独立验收

规则首稿和纠正稿的提交效果均按 `amount <= 500` 写入 `approved`，大额仍写入 `pending`。负责人待办和审批保留原来的待批且超过 200 元条件，仍覆盖旧 300 元待批单。两份规则各自的自测均为 6/6，独立验收两次均只有 2/6 场景匹配，另有一处拒绝码不同。正式试用仍读取 V1，因此 500 元规则的 Chrome 试单无法进行。 [首份规则](native/main/df0ee945-e730-49dc-bd9d-117db3b90172/contract-before-alignment.json) · [纠正后规则](native/main/df0ee945-e730-49dc-bd9d-117db3b90172/contract.json) · [独立首跑](native/main/df0ee945-e730-49dc-bd9d-117db3b90172/comparison-1.json) · [独立复跑](native/main/df0ee945-e730-49dc-bd9d-117db3b90172/comparison.json)

首个场景默认 `c1`。模型原稿显式切 `c2` 后，下一次读本人编号仍断言空表，但省略了这一步的 `actor`。按协议，省略回到场景默认 `c1`，所以实际读到 `c1` 自己的 500 元单。原稿显式切 `m1` 查待办后，同样省略了后续按编号查待办与审批的身份。这些步骤落在 `c1`，实际被 `ROLE` 拒绝。相同现象出现在多条分歧。源文件只改变了两条规则的来源引用，复验仍有相同的 14 项分歧。零元反例期待 `TYPE`，运行得到 `GUARD` 且无写入。 [独立模型原件](native/main/6f46d9b9-adcd-4dbc-8108-7e0ba7fafc88/raw/02.txt) · [展开后的独立稿](native/main/df0ee945-e730-49dc-bd9d-117db3b90172/expectations.json) · [提示和展开实现](../../../../code/kernel/gen/expectation.mjs#L19)

失败后两档 Chrome 看见原话仍在「未落实的要求」，右栏和中栏理解都显示 200 元，旧 300 元仍待点头。1440×900 的开发者 DSL 仍显示已采用 V1。 [失败原型](screens/main-blocked-claimant-1440.png) · [V1 DSL](screens/main-blocked-dsl-1440.png) · [页面读回](chrome-main-blocked.json)

## 两步视觉预览的 Chrome 读回

| 核对项 | 1440×900 和 1280×800 |
| --- | --- |
| 第 1 步样式 | 金额框从 172×40 到 180×46 像素，金额字号从 19 到 22 像素，提交键仍在右侧同一行。记录行间距、金额字重和状态标签边框实际改变。 [V1 基准](screens/fallback-baseline-claimant-1440.png) · [第 1 步](screens/fallback-layout-claimant-1440.png) |
| 第 2 步样式 | 「已通过」从浅绿底深绿字改为深绿底白字，12 px／600 改为 13 px／700。其余源码只读对照相同，金额框与提交键几何、待批标签样式相同。 [第 2 步](screens/fallback-emphasis-claimant-1440.png) · [1280 实图](screens/fallback-emphasis-claimant-1280.png) · [起稿和接续源码](snapshot-fallback-emphasis/summary.json) |
| 真实提交与刷新 | 在第 1 步用鼠标提交 300、501 元，用 Enter 提交 500 元。三次实际命令和页面自己的读回都成功。这条视觉分支仍执行 200 元线，故新 300、500、501 元和旧 300 元均待点头。旧 200 元保持已通过。第 2 步与刷新保留同编号及结果。 [提交与读回](chrome-fallback-layout.json) · [第二步与刷新](chrome-fallback-emphasis.json) |
| 换人 | 同事乙只看见自己的 422 元单。两位负责人各能看到旧 300、新 300、500、501 元以及乙的 422 元待办。旧 300 元的审批按钮可用，记录保留在待批。 [同事乙](screens/fallback-emphasis-colleague-b-1280.png) · [负责人](screens/fallback-emphasis-manager-1280.png) |
| 理解、提示与 DSL | 两次预览均为 V1，同事和负责人仍看到 200 元规则。DSL 默认选中正在试用的预览，页面契约与工作台的可执行契约一致。两轮均复用 V1 的 5/5 独立验收。 [开发者 DSL](screens/fallback-emphasis-dsl-1440.png) · [第一步验收来源](snapshot-fallback-layout/summary.json) |

系统 Chrome 为 159.0.8154.113。两步样式各 44 项浏览器核对通过，无页面错误或外部请求。Chrome 产生的 3 笔写入均为试用业务操作。开页、换人、刷新、查 DSL 和重新导入均未增加模型调用。 [浏览器与真实调用复核](final-verification.json)

## 可导入项目与隔离边界

完整项目目录为 `E:/AISEP_New/tmp/workspace-proof/import-check/studio/projects/p_20261223_b010f7`。目录包含已采用 V1、完整对话、两步未采用的界面预览、预览试填库和原始生成记录。把完整目录放入另一个隔离 `AISEP_STUDIO_DATA_DIR` 的 `projects/` 下可载入同一项目。已在独立随机端口 57944 重新载入，两档 Chrome 共 12 项通过，74 个文件在导入前和 Chrome 核对后均逐字节相同。采用与正式交付均为 0。 [导入副本清单](import-manifest.json) · [重开后的页面](screens/import-check-imported-claimant-1440.png) · [重开后的 DSL](screens/import-check-imported-dsl-1440.png)

起点为 4386 的 `p_20261223_b010f7`，即先前已在隔离试验中模拟采用加宽金额和提交键同一行的 V1 合成项目。原有问答和记录按文件复制。原项目的 60 个文件逐字节核对一致。4387 showcase 是归档契约和定向实发制页的组合，其结果与本次全原生请求分别记账。 [旧现场](../live/README.md) · [4387 来历](../showcase/README.md) · [源项目摘要](source-manifest.json)

53329、62449、57944 分别承载业务改口、独立视觉分支和导入复核。使用 React Studio 的实际 Vite 配置、原生产品模型客户端和计量。只隔离数据、缓存、临时文件与端口。独立传输计数在可能发出第 10 笔前会终止试验，日志显示没有触发。Codex 当前线程为 GPT‑6.2 Sol Max。工作与证据仅写入 `tmp/workspace-proof` 和本回执目录。 [业务实例](main-instance.json) · [视觉实例](fallback-instance.json) · [导入实例](import-check-instance.json) · [真实传输计数](transport.jsonl)

本次只启动三个隔离实例，未操作旧服务。取证前后 4385、4386 的 PID 一致。期间观察到 4387 的 PID 从 182232 变为 225216，原因未知。共享源码中的 `KernelLibrary.jsx` 在实测期间有写入时间变化，知识库视图未纳入本次实测。首次核对导入目录时，PowerShell 无法读取已打开的 SQLite 文件，随后用 Node 读取全部 74 个文件，哈希均匹配。 [最终复核](final-verification.json) · [保留的首次文件复核](verification-first-pass.json)

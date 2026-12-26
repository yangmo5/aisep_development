# Concise 对照离线审计与结算

本轮已收口，未再发送模型请求。对照只处理开发题 `02、03、05、07、08、10、13、16`，保持第三版 D 的首稿、复核输入数据、解析管线、meter、DeepSeek Flash、`high`、JSON 输出格式和 32,768 上限。生产代码未修改，Studio 和留出题未运行。

## 冻结与边界

- 紧凑复核提示为 959 个中文字符及中文标点，SHA-256 为 `97d7f4dd20f1e1553c9db62b3f0043d4cb5af029ae5122a9027279a04d9d17b6`。
- 紧凑方案摘要为 `09aa18773fed352c2e59a6768030c9097dd8435b4e782d34da5d428bcf17880c`。
- 第三版冻结摘要为 `4e5d7fb1ca1137e15c50ac05d87ee4c890ac7bcda454435fc12824be83adbe1c`。
- [紧凑提示](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/diagnosis/concise/prompt.txt) · [冻结定义](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/diagnosis/concise/freeze.json) · [离线核验](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/diagnosis/concise/offline-check.json) · [执行方案](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/diagnosis/concise/plan.md)

离线回放逐题复现了八份第三版 D 结果，核对了首稿复用、复核提示替换、解析、原纠正后缀、失败保存和重复请求拒绝。假数据 meter 复验了首败后纠正，产生 2 次模拟调用，实际调用为 0。

## 调用、用量与费用

| 项目 | 结果 |
| --- | ---: |
| 首稿新调用 | 0 |
| 首稿复用 | 8 份 |
| 紧凑复核实际调用 | 10 次 |
| 紧凑复核逻辑调用 | 10 次 |
| 已知总 token | 103,391 |
| prompt token | 18,220 |
| completion token | 85,171 |
| reasoning token | 77,062 |
| 模型耗时之和 | 363.607 秒 |
| 批次墙钟 | 363.712 秒 |
| 并发 | 1 |
| 未结算发起 | 0 |
| 用量未知 | 0 |
| 传输失败 | 0 |
| 输出截断 | 0 |
| 货币实费 | 未知 |

原始回执没有供应商账单和缓存计价明细，因此只能核实 token、调用次数和耗时。实际运行通过项目原有 `loadEnvFile` 从 `code/.env` 解析运行配置，凭据未写入日志、回执或报告。

第三版全批基线为 30 次实际调用、164,100 token、780.949 秒墙钟，逻辑量为 64 次、319,656 token。第三版总计量见 [third/dev/summary.json](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/third/dev/summary.json)。

## 逐题结果

| 题 | 原话 | 状态 | 实际调用 | token | 模型耗时 | 题卡与精简结果 |
| --- | --- | --- | ---: | ---: | ---: | --- |
| 02 | 合唱团要个小工具，让团员给下次排练提意见，大家别有心理压力。 | 不可判定 | 2 | 38,359 | 147.098 秒 | 首次和纠正均在 `choices` 校验失败，保留两次原始输出 |
| 03 | 公司有好几间小会议室，大家想自己挑空档订，别撞车。 | 不可判定 | 2 | 18,145 | 58.405 秒 | 首次和纠正均在 `choices` 校验失败，保留两次原始输出 |
| 05 | 社区旧书角要登记捐入和领走，同一本只能领走一次，书名一样的可能有好几本。 | 不可判定 | 1 | 15,038 | 54.878 秒 | 首次在 `choices` 校验失败，纠正因总调用上限已用尽而未发送 |
| 07 | 想做个两人练球的小记分牌，每次加一分，谁先到七分谁就赢，平分不加赛，能重新来。 | 可解析 | 1 | 2,057 | 3.494 秒 | 0 题。保留 0:0、双方各加 1、先到 7 分结束、平分不加赛和重新开始 |
| 08 | 订花工作室想管一下订单和花材。接了单就得知道手里的花还够不够，取消了别一直占着。 | 可解析 | 1 | 3,192 | 6.598 秒 | 1 题。保留盘点建库存、可用量扣除未取消占用、缺料处理选择和取消只释放一次 |
| 10 | A reading group needs private feedback on submitted drafts. Writers can see comments on their own work, never the reviewers’ names. | 不可判定 | 1 | 6,273 | 19.805 秒 | 首次在 `choices` 校验失败，纠正因总调用上限已用尽而未发送 |
| 13 | 小店两家门店之间要调货，在途的东西别让两头都能卖。 | 可解析 | 1 | 16,038 | 61.856 秒 | 3 题。处理建单分工、何时占用及撤回，保留在途不可售、收货转可售和超量失败 |
| 16 | 小型服装厂接客户订单，分批发货，想知道每单还有多少件没发。 | 不可判定 | 1 | 4,289 | 11.473 秒 | 首次在 `choices` 校验失败，纠正因总调用上限已用尽而未发送 |

全部 10 次模型响应的 `finish` 均为 `stop`。不可判定题没有输出截断。02 和 03 各完成了首败后的产品允许纠正，纠正仍未通过解析。05、10、16 的首败已保存，工具写入 `repair-not-sent.json`，没有越过总调用上限补发。

## 失败保留

五道不可判定题的失败位置均为 `choices`。解析器报告逐项 `open` 去向没有完整解决。原始模型响应、`productReview-failure-*.json`、输入、meter 行和首败都保存在各题目录中。

- [02 题卡目录](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/diagnosis/concise/dev/D/02) · [03 题卡目录](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/diagnosis/concise/dev/D/03)
- [05 题卡目录](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/diagnosis/concise/dev/D/05) · [10 题卡目录](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/diagnosis/concise/dev/D/10) · [16 题卡目录](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/diagnosis/concise/dev/D/16)
- [07 结果](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/diagnosis/concise/dev/D/07/result.json) · [08 结果](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/diagnosis/concise/dev/D/08/result.json) · [13 结果](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/diagnosis/concise/dev/D/13/result.json)

## 复用说明

八题首稿均未重新请求模型。复用证明来自第三版 D 的首稿归档，底层来源为第三版 C 的首稿或 `diagnosis/open-count/1-draft` 的六份已计量首稿。紧凑复核提示改变了请求指纹，八题没有复用第三版复核响应。第三版 D 的原始复核数据、实践、检查、解析和 meter 仍保留在原目录。

## 离线审计结论

[summary.json](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/diagnosis/concise/summary.json) 已核对调用次数、token、耗时、首稿复用、原始响应摘要、未结算状态和失败记录。离线审计结果为 `complete: false`，原因是 5 道题没有形成可解析的最终题卡。该状态保留了首败和上限停止记录，未以模拟结果补齐。

当前结果可以比较三道可解析题的业务输出。五道不可判定题不计入覆盖率或改进结论。货币费用仍待供应商账单，无法从 meter token 反推出实费。

首次离线命令曾使用 Windows 反斜杠路径，Node 将 `--import` 参数误作模块名并在配置加载前退出。随后使用正斜杠入口完成冻结和审计，未产生模型请求或实验记录。该异常不计入本轮调用和费用。

[离线审计脚本](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/diagnosis/concise/audit.mjs) · [运行脚本](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/diagnosis/concise/run.mjs) · [已结算回执](E:/AISEP_New/proposal/evidence/2026-12-23-intent-ui/diagnosis/concise/dev/finished.json)

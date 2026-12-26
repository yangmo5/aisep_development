# 独立验收输入核对

2026 年 12 月 23 日。`lab-r3` 的预约类型错误已在 compact 独立预期解析时定位。预期作者有原有的一次盲纠正机会。第二稿仍违反公开接口时返回 `EXPECTATION_INVALID`，该样本不会进入契约修订。[实现](../../../../code/kernel/gen/expectation.mjs) · [专项测试](../../../../code/kernel/test/expectation-compact.test.mjs)

## 归档回放

答后归档里编号为 5 的 `expectation` 调用给 `bookInstrument.startTime`、`endTime` 和 `instrumentBookings` 的预期返回值填了 `09:00` 一类字符串。接口声明为 `time`，内核在权限和预约冲突检查前返回 `TYPE`。报告中有 15 个命令步骤出现 `TYPE`，后续 10 个查询因前置写入失败读不到记录。原流程又发出编号为 7 的契约修订。用归档预期重放，修订前后都是 **1/6**。[原始预期](../studio/lab-r3/requests/df5b9193-23ff-4f9e-8329-267bd29f7f20/model/e608044a-b71e-471c-8fd7-d8af8ad7152f/raw/05.txt) · [公开接口](../studio/lab-r3/requests/df5b9193-23ff-4f9e-8329-267bd29f7f20/generation/expectation-input.json) · [原始 1/6](../studio/lab-r3/requests/df5b9193-23ff-4f9e-8329-267bd29f7f20/snapshot/verification.json)

| 离线核对 | 结果 |
| --- | --- |
| 把原稿交回一次 | 识别 30 处命令入参错误和 26 处预期返回错误。18 处入参期望成功，12 处入参遮蔽了 `GUARD`。原稿原样重交后报 `EXPECTATION_INVALID`，回放和契约修订均未启动。 |
| 单独交一份类型正确的稿件 | 仅将上述 56 个时分写成 `2026-01-02` 的完整 UTC 时间戳。固定日期只用于这份离线稿件。保留六个场景、36 步、身份、编号、来源、步骤顺序及所有拒绝断言。修订前契约 **6/6**，归档修订后契约也 **6/6**。本次没有请求契约修订。 |
| 记分归档 `points-r5` | 原始 compact 稿直接通过 **7/7**，一次解析，无纠正。 |
| 预约归档 `lab-r2` | 原始 compact 稿直接进入比对，**8/9**。合法关联编号指向不存在的仪器，样本期望 `TARGET`，契约返回 `GUARD`。分歧完整保留并进入原有 `EXPECTATION_MISMATCH` 路径。 |

[离线结果与原件指纹](lab-r3-replay.json) · [仅修正类型的独立预期](lab-r3-corrected.json) · [复跑脚本](replay-lab-r3.mjs)

## 适用范围

- 命令和查询分别使用公开 `input` 声明与运行时同一套 `validValue` 检查。省略值按声明取默认值，无默认值按 `null` 校验。显式 `null` 按原值校验。无效入参与成功或业务拒绝断言并存时，纠正提示指向字段，并保留原有拒绝原因及读回。纠正前后提交给作者的公开签名和来源相同。
- `time` 使用 `YYYY-MM-DDTHH:mm:ssZ` 或 `YYYY-MM-DDTHH:mm:ss.SSSZ`。查询返回仍要逐行逐值精确匹配。其中两种写法即使代表同一时刻，也保留原始拼写进行比较。成功命令仍严格比对返回编号。公共类型允许时，时分文本继续作为文本处理。
- 有意声明的 `TYPE` 反例继续回放，包括公开入参合法、写入后因实体约束或引用完整性而产生的 `TYPE`。历史 strict 稿仍按原协议解析和回放，已有的分层拒绝证据也照常输出。合法输入上的权限、找不到目标、业务守卫、列表顺序与值差异继续走原有比对。
- 类型正确稿件从原稿和公开签名构造，随后才执行回放。真实模型会不会一次纠正成功，以及 4385 的在线完整流程，尚未实测。

## 复跑

在仓库根目录运行。脚本的默认输出是 JSON。加 `--write` 可在本目录重写两个派生 JSON。

```powershell
node proposal/evidence/2026-12-23-intent-ui/expectation-input/replay-lab-r3.mjs
$focused = rg --files code/kernel/test -g 'expectation*.test.mjs' -g 'g3-expectation.test.mjs'
$broader = 'contract','runtime','replay','time-comparison','input-bounds','fixtures','ladder-queries',
  'generic-ladder','generation','domain-guard' | ForEach-Object { "code/kernel/test/$_.test.mjs" }
node --test --test-concurrency=1 --test-reporter=spec @focused @broader
git diff --check -- code/kernel/gen/expectation.mjs code/kernel/test/expectation-compact.test.mjs
```

先写反例并确认失败，再实现。离线回归 **231/231**，覆盖留言板、维修、报名、两个实体的通用阶梯、记分和预约。归档脚本两次运行输出一致。本次实发模型请求 **0 次**，未访问在线服务。阶段计量沿用已冻结的回执。[阶段计量](../final-audit/receipt.md)

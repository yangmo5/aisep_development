# D2 开发者视图回执

## 来源与边界

- `qa-round2` 和 `board` 是合成业务项目，其既有档案由真实 DeepSeek 调用产生。本次从各自项目目录复制到隔离临时目录，再由测试复制到另一个临时数据根中读取；未连接 4761，未向这两个档案发送写操作。本次浏览器检查的模型客户端遇到请求会报错，实际调用 0 次。
- 本机交付截图使用 U3 同一 `kernel-library-fixture.mjs` 合成夹具，经真实 Studio、Kernel 服务与 `kernel-native` 生成新的本机应用和交付包。测试点击确认不是真人批准。记录到自动检查执行 1 次、可追溯预期 1 场景 2 步，独立性未知；没有部署记录。
- H3 派发、重叠、失败、依赖阻塞画面来自真实事件接收器的**合成事件回放**，不是实际 Harness 运行。只有记录到派发的任务使用可观察的起止时间；旧档案只有结果登记时间的任务不据此推断并行。无派发的受阻任务显示受阻记录时间。
- 两个真实模型档案的失败运行均记录 `CONTRACT_INVALID`。同轮对话没有出现在其会话归档里，因此界面不提供假链接，也不借用其他轮次；原始候选的更多诊断仍需查看原档案，当前接口没有对应的页面定位。

## 前后对照与实测截图

前后图使用同一合成开发者夹具，来自隔离 Chrome 自动操作。截图运行中的模型响应为桩；测试还模拟了对隔离策略文件的维护，不代表真实模型或用户批准。

| 场景 | 修改前 | 修改后 |
| --- | --- | --- |
| 规格，1440×900 | [原规格](before-specification-1440.png) | [决策链与折叠规约](after-fixture-specification-1440.png) |
| 执行，1440×900 | [原执行](before-execution-1440.png) | [记录与任务图](after-fixture-execution-1440.png) |

- [真实模型采购档案，规格 1440](after-qa-specification-1440.png)
- [真实模型采购档案，失败运行 1280](after-qa-failed-execution-1280.png)
- [真实模型留言板档案，失败运行 1280](after-board-failed-execution-1280.png)
- [合成本机生成包及回执 1440](after-synthetic-delivery-1440.png)
- [合成生成结果的执行记录 1440](after-synthetic-execution-1440.png)
- [英文深色执行记录 1280](after-synthetic-execution-dark-en-1280.png)
- [合成 H3 失败、重叠和依赖阻塞 1280](after-synthetic-failure-events-1280.png)
- [Chrome 机器回执](browser-result.json)

## 定向验证

在 `code/studio-prototype`：

```powershell
node --test --test-reporter=spec tests/developer-evidence-d2.test.mjs tests/kernel-navigation.test.mjs tests/kernel-tuple8-evidence.test.mjs
node --test --test-concurrency=1 --test-reporter=spec tests/developer-workspace.browser.mjs tests/kernel-delivery-preview.browser.mjs
node --test --test-concurrency=1 --test-reporter=spec tests/kernel-rules.browser.mjs
node --test --test-concurrency=1 --test-reporter=spec tests/delivery-record.browser.mjs
node --test --test-concurrency=1 --test-reporter=spec tests/confirmation-u3.browser.mjs
$env:AISEP_D2_ARCHIVE_ROOT='C:/Users/MOREYO~1/AppData/Local/Temp/aisep-d2-2758227092e04628b4bdcd9df2c966de'
$env:AISEP_D2_EVIDENCE='E:/AISEP_New/proposal/evidence/2026-12-30-goal/developer'
node --test --test-concurrency=1 --test-reporter=spec tests/developer-evidence-d2.browser.mjs
npm run build -- --outDir C:/Users/MoreYoung/AppData/Local/Temp/aisep-d2-build-terra-final3
```

在 `code/kernel`：`node --test --test-concurrency=1 --test-reporter=spec test/understanding-projection.test.mjs`，55/55 通过。以上命令均为定向运行；未运行 `code/` 全量测试。Chrome 159.0.8154.113 使用随机空闲端口，检查 1440×900、1280×800、中英文与深色。

还核对了历史与当前修订、缺失快照、源码定位、完整八元组入口、回放不泄露未来状态、生成审阅和返回、旧包预演、过期升级拒绝及成功切换。部分测试最初因旧导航、审阅请求或生成后的自动检查状态变化而失败，修正断言与实际导航后重跑通过；未把这些自动化结果称为独立验收。

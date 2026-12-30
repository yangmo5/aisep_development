# U2 项目理解回执

用户版按同版契约展示角色、结果、可由状态条件支持的后续动作，以及跨对象结果。版本变化优先合并同一字段的前后结果，补充条件、角色和删除；不能概括的其他变更保留细则提示。试用读回只取选中的已观察记录及其实际引用到的已观察记录。历史不带当前试用数据。

## 截图与来源

- [采购全貌 1440](u2-synthetic-purchase-all-1440.png)、[仓管角色 1440](u2-synthetic-purchase-role-1440.png)、[历史对比 1280](u2-synthetic-purchase-history-1280.png)：独立构造的合成采购契约和试用数据，经真实 Kernel 操作，并非模型生成或真人批准。
- [业务预览 1280](u2-synthetic-change-preview-1280.png)：合成契约中的条件、角色、删除和其他变更；[长流程 1280](u2-synthetic-long-chain-1280.png) 为合成长链布局。
- [英文深色 1280](u2-synthetic-expense-dark-1280.png)：合成报销契约与真实 Kernel 试用。
- [旧 QA 项目 1440](u2-qa-model-generated-1440.png)：历史模型生成项目的隔离副本，使用当前 Studio 界面展示。其项目设想提到批准后入库，但实际契约没有可核验的库存台账；这不是库存功能通过的证据。

## 定向验证

在 `code/studio-prototype` 执行：

```powershell
node --test --test-reporter=spec tests/project-understanding-u2.test.mjs tests/project-understanding-model.test.mjs
$env:AISEP_UNDERSTANDING_EVIDENCE = Join-Path $env:TEMP 'aisep-understanding-u2-final6'
$env:AISEP_UNDERSTANDING_QA_PROJECT = 'E:\AISEP_New\tmp\goal-20261230\qa\studio\projects\p_20261229_71fab3'
node --test --test-concurrency=1 --test-reporter=spec tests/project-understanding.browser.mjs tests/project-understanding-default.browser.mjs
npm run build -- --outDir "$env:TEMP\aisep-understanding-u2-release-final5"
```

纯函数及 Kernel 定向测试 31/31 通过；Chrome 159.0.8154.113 自动化交互 3/3 通过，桌面视口为 1440×900 和 1280×800。构建输出位于独立临时目录。按任务要求未运行全量测试。

合成采购实测审批后库存仍为 20，实收 6 后为 26，超收被拒且仍为 26，随后收 4 为 30。还核对了无选中记录、关联读回、角色与身份分离、草稿和焦点、引用、历史只读、预览采用与放弃、英文深色、长流程和过期回读。历史对比中引用已删除动作时，复测确认使用被查看的历史版本号。待定与暂定规则控件使用模拟服务验证其界面请求及成功、受阻反馈，不代表真实服务已执行或批准该规则。

旧 QA 项目先复制到临时目录，服务使用系统分配的空闲端口，未连接 4761，未执行业务命令。测试前后逐字节核对源 `working.sqlite` 和 `conversation.json` 未改变。本轮浏览器验证的模型调用为 0。

过程中的长流程夹具先后因缺少来源和来源 ID 不符合契约格式被拒，补齐后复测通过。一次焦点断言早于下一动画帧，调整为等待实际焦点返回同一入口后通过；另一次采购审批未观察到状态更新，增加身份确认和失败诊断后复测通过，单次超时的根因尚未证实。

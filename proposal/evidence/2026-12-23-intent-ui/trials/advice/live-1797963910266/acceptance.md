# advice 独立后续验收

## 计划核对

- 保留首次 member-1 提交记录，不重复提交相同正文。
- 通过可见身份菜单切换到主持人，实际回读已存在的准确正文和返回字段。
- 重载主持人页面后再次回读，再切回组员核对同一主体的身份差异。
- 将“前端无请求的无效提交”与上一轮 advice 空正文的“发 command 后 denied”分开记录。

## 已实际执行

- 来源项目：p_20261222_8a1d08 · 意见箱
- 服务：http://127.0.0.1:4385
- 运行目录：live-1797963910266
- 浏览器：隔离 Chrome，1440×900，中文界面
- 结论：passed
- 首次记录：上一轮真实提交 recordId 1，正文为合成文本“试用-mxz0se72-甲：茶水区希望补一把折叠椅。”。本轮没有重复写入。
- 实际步骤：
- visible-identities-and-member-state / member-view-after-existing-submission / 通过
  {"identity":{"active":"切换试用身份 · 林夏 · 组员","options":[{"text":"林 林夏 组员","ariaLabel":null,"pressed":true},{"text":"陈 陈晨 组员","ariaLabel":null,"pressed":false},{"text":"周 周宁 主持人","ariaLabel":null,"pressed":false},{"text":"苏 苏晴 主持人","ariaLabel":null,"pressed":false}]},"expected":"组员页面不提供主持人读取结果，不能看到意见正文","text":"意见箱\n组员\n提交意见\n意见正文\n\n意见不记录提交人；为避免被猜出身份，请不要写入能辨认自己的细节。\n\n提交意见"}
- host-read-after-existing-submission / host-anonymous-read / 通过
  {"identity":{"before":"切换试用身份 · 林夏 · 组员","chosen":"周 周宁 主持人","chosenAriaLabel":null,"after":"切换试用身份 · 周宁 · 主持人"},"reads":[{"method":"query","operation":"readFeedback","startOrder":5,"responseOrder":6,"http":200,"status":"ok","rowCount":1,"observed":[{"id":1,"fields":["_id","body"],"values":{"_id":1,"body":"试用-mxz0se72-甲：茶水区希望补一把折叠椅。"}}]}],"records":[{"entity":"feedback","id":"1","text":"试用-mxz0se72-甲：茶水区希望补一把折叠椅。","fields":[{"name":"body","text":"试用-mxz0se72-甲：茶水区希望补一把折叠椅。"}]}],"bodyVisible":true,"rowBodyVisible":true,"authorLeak":false,"text":"意见箱\n主持人\n查看意见\n共 1 条\n\n试用-mxz0se72-甲：茶水区希望补一把折叠椅。"}
- host-reload-read / host-anonymous-read-after-reload / 通过
  {"identity":{"before":"切换试用身份 · 林夏 · 组员","chosen":"周 周宁 主持人","chosenAriaLabel":null,"after":"切换试用身份 · 周宁 · 主持人"},"reads":[{"method":"query","operation":"readFeedback","startOrder":9,"responseOrder":10,"http":200,"status":"ok","rowCount":1,"observed":[{"id":1,"fields":["_id","body"],"values":{"_id":1,"body":"试用-mxz0se72-甲：茶水区希望补一把折叠椅。"}}]}],"records":[{"entity":"feedback","id":"1","text":"试用-mxz0se72-甲：茶水区希望补一把折叠椅。","fields":[{"name":"body","text":"试用-mxz0se72-甲：茶水区希望补一把折叠椅。"}]}],"bodyVisible":true,"rowBodyVisible":true,"authorLeak":false,"text":"意见箱\n主持人\n查看意见\n共 1 条\n\n试用-mxz0se72-甲：茶水区希望补一把折叠椅。"}
- member-return-contrast / member-return-does-not-show-feedback / 通过
  {"identity":{"before":"切换试用身份 · 周宁 · 主持人","chosen":"林 林夏 组员","chosenAriaLabel":null,"after":"切换试用身份 · 林夏 · 组员"},"text":"意见箱\n组员\n提交意见\n意见正文\n\n意见不记录提交人；为避免被猜出身份，请不要写入能辨认自己的细节。\n\n提交意见","comparison":"主持人可见正文，组员回到输入界面后正文不可见"}
- 请求序列：[{"method":"caps","startOrder":1,"responseOrder":2,"http":200},{"method":"caps","startOrder":3,"responseOrder":4,"http":200},{"method":"query","operation":"readFeedback","startOrder":5,"responseOrder":6,"http":200},{"method":"caps","startOrder":7,"responseOrder":8,"http":200},{"method":"query","operation":"readFeedback","startOrder":9,"responseOrder":10,"http":200},{"method":"caps","startOrder":11,"responseOrder":12,"http":200}]
- 截图：00-member-after-existing-submission.png, 01-host-anonymous-read.png, 02-host-after-reload.png, 03-member-return-contrast.png

## 业务结果与限制

- 本轮浏览器读回若成功，只证明 4385 运行中的可见查询和页面投影。未用离线查询替代读回。
- 上一轮 advice 空正文已经收到 submitFeedback 的 denied 响应，因此它属于业务拒绝并产生了 command 请求。它不被改写为“前端拦截无写请求”。
- 角色选项名称由当前可见菜单决定。若菜单与历史脚本假设不同，记录为脚本假设失效，不把它写成业务失败。

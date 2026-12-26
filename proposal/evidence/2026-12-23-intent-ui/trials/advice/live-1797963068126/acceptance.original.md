# advice 实际右栏验收

- 来源项目：
  - 项目编号：p_20261222_8a1d08
  - 项目标题：意见箱
  - 服务：http://127.0.0.1:4385
  - 运行目录：live-1797963068126
- 结果：blocked
- 浏览器：隔离 Chrome，1440×900，中文界面
- 合成正文：试用-mxz0se72-甲：茶水区希望补一把折叠椅。 / 试用-mxz0se72-乙：会后请把材料收回储物柜。
- 已覆盖：空正文失败、两名组员分别提交、主持人匿名读取实际可见字段、主持人刷新回读、第二主持人对照、可见截图和页面查询回读。
- 证据：00-member-1-initial.png, 01-invalid-empty.png, 02-member-1-submitted.png
- 请求记录：[{"method":"caps","startOrder":1,"responseOrder":2,"http":200},{"method":"command","operation":"submitFeedback","startOrder":3,"responseOrder":4,"http":200},{"method":"command","operation":"submitFeedback","startOrder":5,"responseOrder":6,"http":200},{"method":"caps","startOrder":7,"responseOrder":8,"http":200}]
- 失败或阻断：{"step":"member-2-before","reason":"browser-timeout"}

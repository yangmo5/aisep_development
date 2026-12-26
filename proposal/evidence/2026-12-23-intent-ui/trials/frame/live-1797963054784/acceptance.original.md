# frame 实际右栏验收

- 来源项目：
  - 项目编号：p_20261222_00c4f7
  - 项目标题：画框用料计算
  - 服务：http://127.0.0.1:4385
  - 运行目录：live-1797963054784
- 结果：blocked
- 浏览器：隔离 Chrome，1440×900，中文界面
- 业务手算：23×41 厘米、3 框为 2×(23+41)×3÷100 = 3.84 米。100×25 厘米、2 框为 5 米。
- 已覆盖：空框数失败、键盘 Enter 成功计算、第二笔结果、maker-1 与 maker-2 对照、刷新后回读、可见截图和页面查询回读。
- 证据：00-initial.png
- 请求记录：[{"method":"caps","startOrder":1,"responseOrder":2,"http":200},{"method":"query","operation":"latestResult","startOrder":3,"responseOrder":4,"http":200}]
- 失败或阻断：{"step":"invalid","reason":"missing-page-response"}

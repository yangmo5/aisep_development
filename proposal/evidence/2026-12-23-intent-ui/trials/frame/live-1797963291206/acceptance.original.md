# frame 实际右栏验收

- 来源项目：p_20261222_00c4f7 · 画框用料计算
- 服务：http://127.0.0.1:4385
- 运行目录：live-1797963291206
- 结果：blocked
- 浏览器：隔离 Chrome，1440×900，中文界面
- 业务手算：23×41 厘米、3 框为 3.84 米。100×25 厘米、2 框为 5 米。
- 真实覆盖：initial-controls=true，invalid-missing-count=false，first-success=true，second-success=true
- 截图：00-initial.png, 01-invalid-missing-count.png, 02-first-3-84m.png, 03-second-5m.png
- 请求记录：[{"method":"caps","startOrder":1,"responseOrder":2,"http":200},{"method":"query","operation":"latestResult","startOrder":3,"responseOrder":4,"http":200},{"method":"command","operation":"calculate","startOrder":5,"responseOrder":6,"http":200},{"method":"caps","startOrder":7,"responseOrder":8,"http":200},{"method":"query","operation":"latestResult","startOrder":9,"responseOrder":10,"http":200},{"method":"command","operation":"calculate","startOrder":11,"responseOrder":12,"http":200},{"method":"caps","startOrder":13,"responseOrder":14,"http":200},{"method":"query","operation":"latestResult","startOrder":15,"responseOrder":16,"http":200}]
- 失败或阻断：{"step":"other-identity","reason":"run-error"}

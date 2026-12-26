# frame 独立后续验收

## 计划核对

- 以已有两笔真实记录为基准，重载后回读第二笔 100×25 厘米、2 框、500 厘米、5.00 米。
- 用可见身份菜单切换到另一位画框师傅，核对同一主体的跨身份可见结果，再重载核对。
- 用键盘 Enter 提交空框数，观察前端提示，并用请求序列证明是否发出 command。
- 不重复既有两笔成功计算，也不触碰 points 项目。

## 已实际执行

- 来源项目：p_20261222_00c4f7 · 画框用料计算
- 服务：http://127.0.0.1:4385
- 运行目录：live-1797963901495
- 浏览器：隔离 Chrome，1440×900，中文界面
- 结论：通过
- 实际步骤：
- initial-menu-and-state / visible-identities / 通过
  {"menu":{"active":"切换试用身份 · 林夏 · 画框师傅","options":[{"text":"林 林夏 画框师傅","ariaLabel":null,"pressed":true},{"text":"陈 陈晨 画框师傅","ariaLabel":null,"pressed":false}]},"initialText":"画框用料计算\n\n填入内框宽、内框高和框数，算出四条边一共用多少米。\n\n尺寸与框数\n内框宽（厘米）\n内框高（厘米）\n框数\n计算总用料\n\n总用料（米）＝ 2 ×（内框宽（厘米）＋ 内框高（厘米））× 框数 ÷ 100；只算四条边，不计损耗。\n\n最近一次结果\n四条边总用料\n5.00\n米\n内框宽 100 厘米\n·\n内框高 25 厘米\n·\n框数 2 个\n·\n总用料 500 厘米"}
- reload-current-and-read / reload-current-record / 通过
  {"expectedRecord":{"widthCm":100,"heightCm":25,"frameCount":2,"totalCm":500,"totalMeters":"5.00"},"reads":[{"method":"query","operation":"latestResult","startOrder":7,"responseOrder":8,"http":200,"status":"ok","rowCount":1,"observed":[{"id":2,"fields":["_id","frameCount","heightCm","totalCm","totalMeters","widthCm"],"values":{"_id":2,"widthCm":100,"heightCm":25,"frameCount":2,"totalCm":500,"totalMeters":"5.00"}}]}],"text":"画框用料计算\n\n填入内框宽、内框高和框数，算出四条边一共用多少米。\n\n尺寸与框数\n内框宽（厘米）\n内框高（厘米）\n框数\n计算总用料\n\n总用料（米）＝ 2 ×（内框宽（厘米）＋ 内框高（厘米））× 框数 ÷ 100；只算四条边，不计损耗。\n\n最近一次结果\n四条边总用料\n5.00\n米\n内框宽 100 厘米\n·\n内框高 25 厘米\n·\n框数 2 个\n·\n总用料 500 厘米"}
- invalid-empty-count-no-write / invalid-empty-count-ui / 通过
  {"expected":"请填写框数","text":"画框用料计算\n\n填入内框宽、内框高和框数，算出四条边一共用多少米。\n\n尺寸与框数\n内框宽（厘米）\n内框高（厘米）\n框数\n\n请填写框数\n\n计算总用料\n\n总用料（米）＝ 2 ×（内框宽（厘米）＋ 内框高（厘米））× 框数 ÷ 100；只算四条边，不计损耗。\n\n最近一次结果\n四条边总用料\n5.00\n米\n内框宽 100 厘米\n·\n内框高 25 厘米\n·\n框数 2 个\n·\n总用料 500 厘米","actionStartOrder":8,"actionEndOrder":8,"requestCheckDeferredToReport":true}
- reload-after-invalid-and-read / invalid-preserves-last-record-after-reload / 通过
  {"expectedRecordId":2,"reads":[{"method":"query","operation":"latestResult","startOrder":11,"responseOrder":12,"http":200,"status":"ok","rowCount":1,"observed":[{"id":2,"fields":["_id","frameCount","heightCm","totalCm","totalMeters","widthCm"],"values":{"_id":2,"widthCm":100,"heightCm":25,"frameCount":2,"totalCm":500,"totalMeters":"5.00"}}]}],"text":"画框用料计算\n\n填入内框宽、内框高和框数，算出四条边一共用多少米。\n\n尺寸与框数\n内框宽（厘米）\n内框高（厘米）\n框数\n计算总用料\n\n总用料（米）＝ 2 ×（内框宽（厘米）＋ 内框高（厘米））× 框数 ÷ 100；只算四条边，不计损耗。\n\n最近一次结果\n四条边总用料\n5.00\n米\n内框宽 100 厘米\n·\n内框高 25 厘米\n·\n框数 2 个\n·\n总用料 500 厘米"}
- cross-identity-read / cross-identity-visible-record / 通过
  {"identity":{"before":"切换试用身份 · 林夏 · 画框师傅","chosen":"陈 陈晨 画框师傅","chosenAriaLabel":null,"after":"切换试用身份 · 陈晨 · 画框师傅"},"reads":[],"text":"画框用料计算\n\n填入内框宽、内框高和框数，算出四条边一共用多少米。\n\n尺寸与框数\n内框宽（厘米）\n内框高（厘米）\n框数\n计算总用料\n\n总用料（米）＝ 2 ×（内框宽（厘米）＋ 内框高（厘米））× 框数 ÷ 100；只算四条边，不计损耗。\n\n最近一次结果\n四条边总用料\n5.00\n米\n内框宽 100 厘米\n·\n内框高 25 厘米\n·\n框数 2 个\n·\n总用料 500 厘米","expected":"同一 calc 记录按合同查询可见，记录 ID 2 和 5.00 保持一致"}
- cross-identity-reload / cross-identity-reload-record / 通过
  {"identity":{"before":"切换试用身份 · 林夏 · 画框师傅","chosen":"陈 陈晨 画框师傅","chosenAriaLabel":null,"after":"切换试用身份 · 陈晨 · 画框师傅"},"reads":[{"method":"query","operation":"latestResult","startOrder":19,"responseOrder":20,"http":200,"status":"ok","rowCount":1,"observed":[{"id":2,"fields":["_id","frameCount","heightCm","totalCm","totalMeters","widthCm"],"values":{"_id":2,"widthCm":100,"heightCm":25,"frameCount":2,"totalCm":500,"totalMeters":"5.00"}}]}],"text":"画框用料计算\n\n填入内框宽、内框高和框数，算出四条边一共用多少米。\n\n尺寸与框数\n内框宽（厘米）\n内框高（厘米）\n框数\n计算总用料\n\n总用料（米）＝ 2 ×（内框宽（厘米）＋ 内框高（厘米））× 框数 ÷ 100；只算四条边，不计损耗。\n\n最近一次结果\n四条边总用料\n5.00\n米\n内框宽 100 厘米\n·\n内框高 25 厘米\n·\n框数 2 个\n·\n总用料 500 厘米"}
- 空框数请求核对：{"requestsBetween":[],"noCommand":true}
- 请求序列：[{"method":"caps","startOrder":1,"responseOrder":2,"http":200},{"method":"query","operation":"latestResult","startOrder":3,"responseOrder":4,"http":200},{"method":"caps","startOrder":5,"responseOrder":6,"http":200},{"method":"query","operation":"latestResult","startOrder":7,"responseOrder":8,"http":200},{"method":"caps","startOrder":9,"responseOrder":10,"http":200},{"method":"query","operation":"latestResult","startOrder":11,"responseOrder":12,"http":200},{"method":"caps","startOrder":13,"responseOrder":14,"http":200},{"method":"query","operation":"latestResult","startOrder":15,"responseOrder":16,"http":200},{"method":"caps","startOrder":17,"responseOrder":18,"http":200},{"method":"query","operation":"latestResult","startOrder":19,"responseOrder":20,"http":200}]
- 截图：00-initial.png, 01-reload-current-5m.png, 02-invalid-empty-count.png, 03-after-invalid-reload-5m.png, 04-other-identity-read.png, 05-other-identity-after-reload.png

## 业务结果与限制

- 既有第一笔 23×41 厘米、3 框为 3.84 米，既有第二笔 100×25 厘米、2 框为 5 米。两笔首次浏览器证据保留在上一轮目录，本轮没有重复写入。
- 本轮的重载和跨身份读回只依据浏览器运行时的页面查询与可见结果。离线 contract 仅用于计划核对，没有作为浏览器读回的替代证据。
- 如果实际失败，失败步骤按 browser.json 与截图记录。身份选项缺失或名称不同属于脚本假设失效，业务计算结果另行判断。

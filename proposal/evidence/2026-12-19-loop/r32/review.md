结论：切项目前端有护栏、并发未重调模型；存5项确定问题、3项推测。

确定问题：
1.失败锁死：workspace-visual失败写{ok:false}，scheduleWorkspaceView见文件即返。反例：超时重试永不重算。
2.刷新丢表+文案过期：collection-presentation弃{ok:false}致trialView空，business-prototype不挂listVisual，刷新丢提示与表；conversation-content仅判deferredView，完成/失败仍显“正在绘制”。
3.改图返旧图：checkedWorkspaceView验request，但按draftHash缓存且index用turns.find。反例：同表1轮柱图2轮雷达图，不重算，轮询返旧图，刷新2轮消失。
4.轮询断/饿死：collection-visual的poll遇!current()即退(含!state.busy)。反例：提交被拒未重绘永停；网错catch停轮询留pending=true再点闪回；1.5s连输clearTimeout饿死。
5.切项目：presentation漏传expectedProject(index传pid)。

推测：
1.旧版：presentation加view?.ok，旧collection-view-*无ok:true将失效。
2.空金额：comparisonValues调.toFixed(2)，空/预览非数字在setTimeout前抛错停轮询。
3.重启/超时：active在内存，重启无重调度；轮询无上限。

# P5 · 隔离 Studio 展示与演练

展示和演练均使用 `tmp/goal-20261230/showcase/runtime/code` 的同一份冻结源码及各自项目副本，只监听本机。展示服务保持在 4861，演练为 4862；[源码与来源清单](snapshot-manifest.json)。源码快照之后共享工作区继续变化，包括 P6 守卫；**当前展示不包含这些后续改动**。Q6 的采购变更尚未进入完整 Studio 预览，H 后续更新也未在此展示版验证，因此没有提前替换项目或宣称整合完成。

## 直达与重启

- [采购 V1](http://127.0.0.1:4861/?project=p_20261229_77bed7)
- [留言板 V2](http://127.0.0.1:4861/?project=p_20261229_758d69)
- [设备预约 V1](http://127.0.0.1:4861/?project=p_20261229_8509e5)
- [纸带真实失败档案](http://127.0.0.1:4861/?project=p_20261229_51f530)：真实模型首次生成返回 409，没有工作版。
- [折叠标记真实工作版](http://127.0.0.1:4861/?project=p_20261229_ac3730)：这是另一项需求。两个项目原始标题恰好相同，未手改标题。

在仓库根目录执行：

```powershell
node tmp/goal-20261230/showcase/launch.mjs main
node tmp/goal-20261230/showcase/launch.mjs rehearsal
node tmp/goal-20261230/showcase/stop.mjs rehearsal
node tmp/goal-20261230/showcase/stop.mjs main
```

启动器使用标准 `studio-prototype/local/start.mjs`、隔离数据目录及环境白名单；不复制 `.env`。依赖由本机只读用途 junction 提供，Vite 缓存在隔离目录，因此不是完全独立安装。停止器核验端口、进程命令行、数据目录和本机监听，拒绝停止不匹配的服务。主入口和演练入口各自的数据不同。

## Chrome 实测

[展示入口复查](main-check-p6.json)：五个直达页均打开，四个已有原型可见，纸带失败档案没有原型 iframe；无模型请求或业务命令。截图：[采购](p6-main-procurement.png)、[留言板](p6-main-board.png)、[预约](p6-main-booking.png)、[失败档案](p6-main-paper-failure.png)、[折叠工具](p6-main-folding.png)。

以下操作仅在独立演练副本进行：[采购](rehearsal-result.json)新单→主管批准→仓库到货→刷新；留言板发布后另一成员可见且无删除入口；折叠工具输入 0 被拒、4 产生 12 并在刷新后保留。[预约复测](rehearsal-result-booking-rerun.json)先成功、冲突被 `GUARD` 拒绝、间隔后成功，刷新有两条记录。预约第一次探针在首笔成功后因弹窗未关而匹配两个同名按钮，失败保留在[原记录](rehearsal-result.json)，不能算业务拒绝。

采购、预约、折叠工具的项目理解、选择、开发者模式及刷新完成，选择没有发业务命令。[工作台记录](workbench-check.json)中留言板有 L2 待答卡，选择后未出现可见引用；未代答题卡绕过，保留[截图](board-workbench-failure.png)。留言板待答和 Q 二轮未生效。

## 真实交付与隔离边界

保留 H4 采购真实交付包及 P4 折叠工具真实交付包；采购 H4 源试用库与 Q 源逐表一致，包完整性 `verified`，但 Studio 将其显示为“同业务版·其他页面”的历史导出，不能说和当前页面完全一致。折叠包显示“与审阅一致”。两包在演练副本经 Studio 创建随机本地账号、启动、独立窗口登录及停止均返回成功，见[最终记录](release-check-final.json)；账号名在截图中遮盖且不写入机器回执。原来的失败也保留。P4 的生成审阅、**模拟确认**及 43 步本机检查见[独立回执](../free-ui-final/receipt.md)，不代表真人批准或独立第三方验收。

[原始项目与交付源哈希](p6-source-verification.json)均无变化；[数据库逐表对照](copy-comparison.json)一致，[项目文本与数据库路径扫描](path-reference-scan.json)未发现绝对路径引用。HTTP 合成检查为健康 200、白名单外文件 403、跨来源 403、未列 API 404、错误类型 415，见[边界结果](http-boundaries.json)。这些检查不证明所有路径与所有运行时都安全。

演练服务重启时，新增子进程限制曾拦截 Vite 的 Windows 路径初始化，保留[失败](guard-release-failure.json)；针对 Vite 的 `net use` 查询返回空映射后，重启及两包启动复测通过。额外[子进程](guard-child-green.json)、[文件／SQLite／外网 canary](guard-probe-p6.json)通过。Node 权限、原生插件、子进程和 junction 不是操作系统级完整沙箱；主服务当前进程仍加载重启前的守卫，下一次由启动器载入新守卫。未调用外部 Harness、未新发模型请求，未修改原项目或取得真人批准。

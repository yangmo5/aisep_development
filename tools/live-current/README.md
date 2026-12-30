# 本机隔离演练工具

这是 Windows 上的现场演练辅助工具，依赖 Node.js 24、Python、Google Chrome，以及 `tools/live-studio/` 的 `process.ps1` 和 `credentials.ps1`。它不负责把任意目录自动变成一个可用的运行环境；现场实例、版本与实际测试结果见 `proposal/evidence/2026-12-30-sprint/launch.md`。

`clone-seed.py SOURCE NEW_DESTINATION` 只接受不存在的新目标，复制后复核文件摘要和 SQLite 完整性，拒绝 SQLite sidecar，排除常见凭据文件及依赖目录。**源必须事先确认停止写入**；文件在复制期间未变并不能证明没有空闲写进程。不要把数据库、私钥、浏览器资料或演练账号提交到仓库。

运行目录包含独立代码快照、`data/studio`、`data/native-app`、`seeds/` 冷备、`runtime.json` 和本工具所需文件。`control.mjs` 只管理自身登记并经映像、启动时间和命令行核对的进程，端口冲突或身份无法核实会停止操作。`status` 显示进程与 HTTP 健康，不代表业务验收；启动独立包时会核对包完整性和当前 Studio 的版本、契约及页面身份。

在现场运行目录中双击 `start.cmd`、`stop.cmd`、`restart.cmd`、`status.cmd` 管理本实例，或执行：

```powershell
node tools/control.mjs status
node tools/control.mjs restart
```

若状态提示端口占用或进程身份不符，保留现场并先核对占用者，不要结束未知进程。`accounts.mjs` 在独立包停止时通过包内 CLI 新建演练账号，随机口令由 Windows 当前用户 DPAPI 保护；`open-<角色>.cmd` 在单独 Chrome 配置中预登录。演练账号和模拟确认不是用户批准。不要把受保护凭据或浏览器目录拷给其他用户。

冷备用于恢复全新副本，不能在正在使用的数据库上覆盖。停止该实例后先保留现有数据和凭据，再将冷备复制到新的空目录；独立包冷备为空库，需在新副本中重新建号，不能复用旧数据库的 DPAPI 凭据。恢复前后的 Studio 与独立包必须重新运行 `check-release.mjs` 校验身份。模型配置由项目原有加载器读取，普通查看与演练不应发起模型调用；是否具备真实模型服务需另行核实。

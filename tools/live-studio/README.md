# 现场隔离启动工具

适用 Windows 和 Node.js 24.15 或兼容版本。准备一份已验证且受限访问的冷备目录；其下应有 `snapshot-proof.json` 和 `snapshot/{studio,native-app,harness-app}`。本工具不会修改冷备，生成独立可写运行目录。恢复代码固定为 `8a52dbe688edd1d62ba03784c7d4da19f61449aa`，与共享工作区 HEAD 无关。需要 Git、npm 和安装依赖时的网络；依赖缓存和安装目录均位于新运行目录。

在项目根目录执行，替换占位路径：

```powershell
node tools/live-studio/setup.mjs --repo <项目根目录> --recovery <冷备所在目录>
```

脚本输出新建的 `live-work-*` 路径。进入该目录后执行一次 `node tools/accounts.mjs`，在两份应用副本中各建立教师和两个学生演示账号。账号采用包内原生 CLI；随机口令通过标准输入传递，并使用 Windows 当前用户的 DPAPI 存在受限目录中。脚本不会重置已有账号。保持目录的受限 ACL；不要复制凭据、数据库或浏览器资料到仓库。

双击运行目录中的 `start.cmd`、`stop.cmd`、`restart.cmd`、`status.cmd` 完成服务管理。命令行等价入口为：

```powershell
node tools/control.mjs start
node tools/control.mjs stop
node tools/control.mjs restart
node tools/control.mjs status
```

默认端口依次为 Studio `4328`、原生应用 `4391` 和工程生成应用 `4393`。端口被占用时启动会退出并报告，先查清占用者；不要直接结束其他进程。停止时核验进程映像、启动时间和命令行摘要，优先正常关闭；无法证明身份则保留并报告。意外中断后若提示控制锁仍存在，先确认没有控制命令正在运行并检查现场，再处理该运行目录中的锁。状态仅表示进程与 HTTP 健康，不代表业务验收。

启动后双击 `prelogin.cmd`，选择应用和角色，会打开独立 Chrome 窗口并用本机受保护凭据预登录。准备投影时在该窗口继续操作；不同角色使用独立窗口。服务重启后需重新登录。也可在对应应用副本中按其 README 使用 `node app/cli.mjs add <新账号> <角色>`，在无回显提示中自行输入密码；不要把密码写入命令行或普通日志。

基线不携带 `.env` 或模型密钥，继承环境被清理，模型地址指向不可用的本机地址。此环境适合恢复、查看和试用现有项目，不能执行真实模型生成或临时需求演进。若需要生成，须另行准备并授权配置，不能把本工具的离线检查说成真实模型验收。

自有检查包含端口冲突和进程身份反例；`test-ports.mjs` 必须在本工具服务停止且目标端口空闲时运行。`verify-browser.mjs`、`verify-persistence.mjs` 和 `verify-snapshot.py` 从运行目录中用户自行提供的 `verification-cases.json` 读取项目标识、版本与身份，回执应留在受限运行目录。

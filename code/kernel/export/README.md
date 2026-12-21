# 本地应用 · V{{number}}

需要 Node.js 24.15 或兼容版本。请在本目录运行，无需 npm 安装。契约 SHA-256 为 `{{hash}}`，按内核的键排序规范计算。界面和业务规则随目录一起交付。首次启动创建空库，不包含试用数据或默认账号。

## 账号与启动

本版本支持角色 {{roles}}。将下面示例的账号和角色换成实际值，多角色可追加在命令末尾。账号名也是业务身份编号，须唯一。运行命令后按提示输入密码，回车提交。密码不回显，不要将其写入命令行。自动化可通过标准输入提供一行密码。

```sh
node app/cli.mjs add local1 {{first}}
node app/server.mjs
```

默认用电脑浏览器打开 `http://127.0.0.1:4390/`，可用 `node app/server.mjs --port 4391` 更换端口。每个浏览器会话登录一个账号。换人请先退出，服务重启后重新登录。仅限本机，勿直接暴露到公网。按 Ctrl+C 停服。

## 验收

```sh
node tests/acceptance.mjs
```

在临时库中启动 HTTP 服务，逐场景登录、执行和比对。另查匿名访问、角色能力、退出与身份隔离。失败时进程返回非零，标准错误中的 JSON 标明场景、步骤和错误类型。通用检查没有场景编号。不会读写正式库。

## SQLite 备份与恢复

**先停服并停止建号。** 业务记录与账号在 `data/app.sqlite`。备份到一个不存在的新路径，妥善保管。恢复会整库替换，包括所有账号和密码哈希。先另存当前库，确认恢复点后执行。只接受当前契约的完整备份。

```sh
node app/cli.mjs backup snapshot.sqlite
node app/cli.mjs backup before-restore.sqlite
node app/cli.mjs restore snapshot.sqlite
node app/server.mjs
```

换电脑时将整个应用目录和备份安全传送，保持版本一致。不要把带账号、原始需求、业务数据的目录放到公开站点。结构升级需另行迁移。

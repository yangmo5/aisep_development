# 本地应用 · V{{number}}

需要 Node.js 24.15 或兼容版本。请在本目录运行，无需 npm 安装。契约 SHA-256 为 `{{hash}}`，按内核的键排序规范计算。界面和业务规则随目录一起交付。首次启动创建空库，不包含试用数据或默认账号。

## 账号与启动

本版本支持角色 {{roles}}。将下面示例的账号和角色换成实际值，多角色可追加在命令末尾。账号名也是业务身份编号，须唯一。运行命令后按提示输入密码，回车提交。密码不回显，不要将其写入命令行。自动化可通过标准输入提供一行密码。

```sh
node app/cli.mjs add local1 {{first}}
node app/server.mjs
```

默认用电脑浏览器打开 `http://127.0.0.1:4390/`，可用 `node app/server.mjs --port 4391` 更换端口。本机应用需账号登录，预设角色不代表匿名开放。若需求包含免登录访问，本机应用尚不支持，不能计为已验收。每个浏览器会话登录一个账号。换人请先退出，服务重启后重新登录。仅限本机，勿直接暴露到公网。按 Ctrl+C 停服。

## 验收

```sh
node tests/acceptance.mjs
```

在临时库中启动 HTTP 服务，逐场景登录、执行和比对。契约自测与 `tests/expectations.json` 中通过的独立场景分开计数，后者还会报告 `independentScenarios` 和 `independentSteps`。原版本仍有分歧时，已通过的场景照常执行，最后以 `UNRESOLVED_RULES` 和未对齐场景数 `unresolved` 提醒复核，返回非零。另查未登录请求被拒绝、角色能力、退出与身份隔离。失败时进程返回非零，标准错误中的 JSON 标明场景、步骤和错误类型。通用检查没有场景编号。不会读写正式库。

`release-manifest.json` 记录导出时的源码清单与内容摘要。源码与清单相符时，验收命令和启动命令分别将最近一次结果写入 `checks/`。启动成功记录的是命令当时监听成功。正式部署由实际部署流程确认。

## SQLite 备份与恢复

**先停服并停止建号。** 业务记录与账号在 `data/app.sqlite`。备份到一个不存在的新路径，妥善保管。恢复会整库替换，包括所有账号和密码哈希。先另存当前库，确认恢复点后执行。只接受当前契约的完整备份。

```sh
node app/cli.mjs backup snapshot.sqlite
node app/cli.mjs backup before-restore.sqlite
node app/cli.mjs restore snapshot.sqlite
node app/server.mjs
```

换电脑时将整个应用目录和备份安全传送，保持版本一致。不要把带账号、原始需求、业务数据的目录放到公开站点。

## 从上一版停服升级

把本版解压到**新的独立目录**。保留上一版目录和正式库，停掉旧服务及所有写入者。新目录在切换完成前不要启动、建号或恢复。下面在本版目录执行，`../previous` 换成旧应用目录。

```sh
node app/cli.mjs preview ../previous
node app/cli.mjs upgrade ../previous <proof>
node app/server.mjs
```

`preview` 校验相邻版本，在 `rehearsals/` 内用 `VACUUM INTO` 生成隔离副本。核对输出的行数、序列、账号数和校验结果。审阅 `rehearsals/<proof>.json` 对应的版本、映射和摘要。确认后用实际的 64 位十六进制 `proof` 替换占位符。预演副本和备份都含正式数据，按正式库权限保管。

默认复制同名实体和原列，保留编号、修订号、创建时间、创建人、历史请求和自增高水位。新实体初始为空。新列用契约默认值或允许的空值。若需改实体名或计算新列，用 `node app/cli.mjs preview ../previous mapping.json`。例如旧实体 `stock` 迁到 `inventory`，新增 `total` 取旧行 `qty` 与 `price` 的乘积。

```json
{"inventory":{"from":"stock","set":{"total":["mul",["row","qty"],["row","price"]]}}}
```

省略 `from` 按同名匹配。只接受常量、原行字段和内核确定性运算，不接受 SQL、当前时间、当前身份、聚合、改写旧列或丢弃原表。未知结构、类型、账号、引用、不变量、序列检查失败时停止。只支持本机 SQLite 的 DELETE 日志模式。若有 WAL、共享内存或回滚日志，先由原应用安全完成事务和关闭，切勿直接删除日志。

`upgrade` 独占锁定旧库并复核版本和文件摘要。在本版 `backups/` 留存逐字节校验的旧库，再把复验通过的副本目录原子改名为本版 `data/`。已有目标库会拒绝覆盖。若有新写入或版本变化，重新预演并使用新的 `proof`。预演开始后，新服务拒绝自行创建空库。切换成功只启动新版，旧应用和库留作恢复点，勿并行运行两版。

若需要退回，先停新版并备份当前库。**新版有新增写入时，先核对并处理增量，旧备份不会包含这些写入。** 回到旧应用目录，使用旧版 `node app/cli.mjs restore <升级返回的备份文件绝对路径>` 恢复后启动旧服务。

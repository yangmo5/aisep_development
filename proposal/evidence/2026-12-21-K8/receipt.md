# K8 · V4 正式库升级与 L5 验收

**通过。** [整轮实发](integrated/summary.json)在 99.192 秒内从 K7 的 V4 独立应用完成生成、绑定、迁移、HTTP 与 1440×900 Chrome 验收，冻结检查 **9/9**。另一个真实生成样本修复一次界面后，[归档回放](verified/summary.json)也通过 9/9。两次都核对了 [K7 的 24 个文件](../2026-12-21-K7/verified/files.json)。[L5 话术、意图和验收](../../../code/kernel/ladder/board/L5.json)在分支首个提交 `545fbc2` 单独冻结。主提案仍为 v05，`rdl-k/1` 格式与表达能力不变。

## 正式数据与失败门禁

在仓库外临时目录用真实本地服务和 SQLite 正式库。四个账号用 CLI 创建，随机口令经标准输入传入。1 号由学生甲经 V4 HTTP 发布、老师通过，另 199 行由脚本预置，含现行免审规则之前的老师待审记录。全部为合成验收数据，未使用真实学校数据。命令确认、登录和鼠标键盘操作均由脚本执行，无真人批准或部署。

| 冻结项 | 实测结果 |
| --- | --- |
| L5.1–2 | 旧库 4 个账号、200 行。`VACUUM INTO` 副本迁移，原库字节不变。`integrity_check` 为 `ok`，外键错误 0。逐行校验类型、系统列、账号、请求历史和序列 200。两个 V5 的 `invariants` 均为空，另用失败不变量实测门禁。升级前备份与 V4 原库逐字节相同，用 V4 `restore` 在独立目录恢复后一致。 |
| L5.3 | [六组反例](integrated/summary.json#L103)分别注入自由 SQL 映射、必失败不变量、预演后新写入、版本变动、活跃回滚日志和 WAL。均拒绝发布，未替换原库、未丢新写入。另测账号变化、写锁、候选库与凭据被改动。 |
| L5.4 | 四个账号原密码全部直接登录。[200 组逐行摘要](integrated/summary.json#L393)相同，按原编号核对作者、时间、正文、修订号与状态。乙另走 HTTP 逐条读回已公开正文 180/180，与列表一致。 |
| L5.5–6 | 181–200 号仍待审，作者与老师均可读，乙列表与详情均不可读。老师仅通过 181 号后乙可见 181 条，182–200 号仍不可见。老师新发 201 号立即可见，甲新发 202 号待审，班外人员读两条查询均被拒。 |
| L5.7–8 | 甲将 1 号“图书馆一楼”改为“图书馆三楼”。甲和老师看到待审正文。逐项比对角色接口与 `caps`，乙的 `messages` 和 `pendingEdits` 各走列表及 `?_id=1`，核对[全部响应字段](integrated/summary.json#L301)，均无新正文。乙编辑、甲乙审批均返回 403，业务表逐行哈希不变。老师通过后乙按原编号读到新正文，2 号“操场东门”整行不变。 |
| L5.9 | 同一升级库在写入前复制一份供 Chrome 独立重做。[甲提交](integrated/author.png) → [乙仍见旧文](integrated/reader-before.png) → [老师查看并通过](integrated/review.png) → [乙刷新读到新文](integrated/reader-after.png)。页面异常 0。 |

构想 §9 的历史审核一行按 V4 实际留存核验。V4 无自由文本意见字段，对 1 号发布与审批都使用幂等键，修订通过后仍可从 [`_requests` 的两条记录](integrated/summary.json#L368)追到原编号、原正文、作者和审批人。未补造意见，也未验证无幂等键操作的追溯。

## 生成、修复与成本

模型为 `deepseek-flash`。每轮上限 20 次、400,000 token。两轮均零提问，契约首发通过。未手改模型输出。独立绑定只读接口与单行样本渲染的可见控件。真实账号权限另用 HTTP 和 Chrome 核对。导出、预演、切换、回放及业务操作新增模型调用均为 0。

| 样本 | 产品调用 / token | 评测绑定 / token | 合计 / 思考 token | 模型耗时 | 随包 HTTP 验收 |
| --- | --- | --- | --- | --- | --- |
| [整轮实发](integrated/generation/usage.jsonl) | 2 / 30,918 | 1 / 1,068 | 31,986 / 14,273 | 72.253 秒 | 11 场景、48 步、22 项独立检查 |
| 首轮分步实发，修复后回放 | 3 / 31,591 | 1 / 1,069 | 32,660 / 6,022 | 43.378 秒 | 12 场景、53 步、22 项独立检查 |

整轮实发的[契约](integrated/generation/raw/01.txt)、[页面](integrated/generation/raw/02.txt)、[绑定](integrated/generation/raw/03.txt)均一次通过。[V5 包的 26 份文件摘要](integrated/files.json)对应契约 `3171edb1705b95002d136a7dba7fbc51c1a9146a6ca0adfd7c4750acb008dfc2`。包内包含契约与场景样例，无试用库、正式库、账号或模型配置。

首轮分步保留[原契约](live/raw/01.txt)、[界面首稿](live/raw/02.txt)和[用量](live/usage.jsonl)。首稿初始化通过，但填写后发布按钮仍禁用，误把无目标命令当成需要 `ids` 的行级命令。Chrome 增补检查复现后将[诊断](ui-revision/ui-failure-1.json)交回模型，[修复稿](ui-revision/raw/01.txt)一次通过。另修正 `caps` 对需要输入的行级操作缺少候选编号的问题，提交仍检查完整守卫。[修复用量](ui-revision/usage.jsonl)与[独立绑定用量](binding/usage.jsonl)分段记录，表中累计。该批回放 26.600 秒。测试开发中有 23 项因 Windows 临时库连接清理顺序报错，调整为先关库再清理后复跑通过。

## 复验与边界

在仓库根目录运行下列命令。实测另传 `--base tmp/kernel-k7/V4-verified` 使用现存 K7 原包。省略时由 Git 提交 `073af59` 与 K6 归档重建，经相同文件摘要核验。输出目录须为空。第一条会真实请求模型。

```powershell
node code/kernel/ladder/run.mjs --suite board --to L5 --out tmp/l5-live
node code/kernel/ladder/run.mjs --suite board --to L5 --archive proposal/evidence/2026-12-21-K8 --out tmp/l5-replay
```

在 `code/` 用 Node.js 24.15.0 串行执行[三套回归](regression.json)。`npm run test:kernel` 通过 223/223，`npm run test:browser` 通过 17/17。`npm test` 通过 2,332，失败 0，跳过 1。Windows 拒绝创建测试用文件符号链接，和 K7 相同。整轮实发的 V5 包另在仓库外解压，重跑 `node tests/acceptance.mjs` 也通过，未创建正式库。

[随包命令](../../../code/kernel/export/README.md)采用相邻版本、停服升级。`preview` 只迁移副本，`upgrade` 持旧库独占锁复核版本、摘要和受验备份，再在新版目录原子发布 `data/`。旧目录保留，切换后只启动新版。恢复前须保存并处理新版增量。支持同名兼容列、旧行确定性表达式、默认值和空新表。[迁移单测](../../../code/kernel/test/migration.test.mjs)与[切换反例](../../../code/kernel/test/upgrade.test.mjs)独立于阶梯。未测大库容量、断电恢复和在线迁移。未开展 K9。

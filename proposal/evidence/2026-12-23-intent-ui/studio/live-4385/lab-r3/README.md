# lab-r3 真实界面回执

实测时间为 2026 年 12 月 23 日 07:20 至 07:24（UTC+8）。项目为 `p_20261222_d7091f`，地址为 http://127.0.0.1:4385/?project=p_20261222_d7091f。使用系统 Chrome 159.0.8154.113，4385 实例 PID 为 `214220`，实例指纹为 `e99993000829d1fdd456044364228605c3fcaa60c6c7106fed56f056481a831d`，工作版 revision 为 1，哈希为 `516a59ca2661bf451dd958e1e3b1dbc9fec5620d25578b485cc1c100b17d3240`。

首轮只提交了登记在任务表中的原话。题卡只有一题，实际模拟回答为「不算冲突，前一笔到点结束后，后一笔立即可以开始」。V1 生成回执保持为 6 次逻辑 DeepSeek 调用、145031 个已知 token。底层 usage 记录为 8 次实际调用，其中首轮 2 次、答题轮 6 次，共 161933 token。没有新的模型请求，金额字段未知。

## 真实业务操作

- 林夏登记「离心机 A（合成）」和「显微镜 B（合成）」。页面随后读取两台仪器，实际响应均为 HTTP 200。
- 林夏在离心机 A 提交 2026 年 12 月 24 日 09:00 至 10:00，实际写入预约 #1。随后提交 10:00 至 11:00，实际写入预约 #2。端点相接被接受。
- 林夏提交 09:30 至 10:30。页面真实发出 `bookInstrument`，服务响应为 HTTP 200、业务状态 `denied`、错误码 `GUARD`。页面保留原输入并显示「未新增预约：请调整起止时间后重试」。拒绝前后 SQLite 哈希相同，预约行仍只有 #1 和 #2。
- 切换陈晨后，陈晨读取到离心机 A 的两笔预约及预约人「林夏」。陈晨再次提交同一重叠时段，收到相同的 `GUARD` 拒绝，数据库保持不变。
- 陈晨在显微镜 B 提交同一时段 09:00 至 10:00，实际写入预约 #3。不同仪器的同一时段可以同时预约。
- 刷新后仪器清单、离心机 A 的两笔预约和显微镜 B 的预约 #3 均恢复。刷新没有产生写入。

页面输入显示的是本地时间。Chrome 会将 `2026-12-24T09:00` 和 `2026-12-24T10:00` 发送为 `2026-12-24T01:00:00.000Z` 和 `2026-12-24T02:00:00.000Z`。服务查询和 SQLite 持久化均保留 UTC，页面回读再显示为 UTC+8 的 09:00 和 10:00。所有成功和拒绝判断都同时核对了这三层值。

## 界面核对

窄右栏调整到 501×712，页面级 `scrollWidth` 为 501。独立展开窗口为 1440×900，原型区域为 1440×836，页面级横向溢出为零。两种视图均能直接看到仪器、起止时间、预约人和冲突规则。换到陈晨后仍能清楚看到林夏的预约人字段。

截图和原始记录如下。

- [窄栏全流程报告](02-live-narrow.json)
- [独立展开窗口报告](03-wide-window.json)
- [窄栏空状态](../../../visual/live-trials/lab-r3/02-live-narrow/01-empty-narrow.png)
- [窄栏成功预约](../../../visual/live-trials/lab-r3/02-live-narrow/03-first-booking.png)
- [窄栏相邻时段](../../../visual/live-trials/lab-r3/02-live-narrow/04-adjacent.png)
- [窄栏同仪器拒绝](../../../visual/live-trials/lab-r3/02-live-narrow/05-overlap-denial.png)
- [换人读取](../../../visual/live-trials/lab-r3/02-live-narrow/06-other-member-sees-a.png)
- [另一台仪器同时间](../../../visual/live-trials/lab-r3/02-live-narrow/08-different-instrument.png)
- [刷新恢复离心机 A](../../../visual/live-trials/lab-r3/02-live-narrow/09-reload-instrument-a.png)
- [刷新恢复显微镜 B](../../../visual/live-trials/lab-r3/02-live-narrow/10-reload-instrument-b.png)
- [独立窗林夏](../../../visual/live-trials/lab-r3/03-wide-window/01-wide-member-1-instrument-a.png)
- [独立窗陈晨](../../../visual/live-trials/lab-r3/03-wide-window/02-wide-member-2-instrument-a.png)

## 错误和边界

浏览器没有页面异常，拦截请求为零。两次 Chrome 会话各记录 Vite WebSocket 连接失败提示，属于开发热更新连接提示，不影响 HTTP 页面、试用命令或回读。正式采用、正式生成、部署和 poll-slots 均未执行。

独立预期仍保持原始 1/6。其失败场景使用 `09:00` 字符串直接调用 `time` 命令而得到 `TYPE`。本次真实 UI 走的是浏览器时间输入到 UTC 的正常入口，实际业务成功和拒绝结果单独记录，未改写独立预期或历史现场。

证据目录保留了 [窄栏原始请求与 DOM](02-live-narrow.json)、[宽窗原始请求与 DOM](03-wide-window.json) 和 [启动前题卡截图](../../../visual/live-trials/lab-r3/00-card/01-original-unanswered.png)。poll-slots 只登记未启动，后续运行前需按届时最新版重新核对实例指纹。

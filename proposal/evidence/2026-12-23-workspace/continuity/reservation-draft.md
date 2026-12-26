# 预约右栏表单草稿恢复

2026 年 12 月 23 日。沿用共享仪器预约 r3 归档、三句一次采用的 Chrome 驱动和固定响应。服务监听随机本机端口，数据和浏览器会话均隔离。Chrome 159.0.8154.113 最终回放记录 14 条固定响应、22 次 POST 观察、0 外部模型请求，全部断言通过。[最终回放](reservation-draft-final-recheck.json)

## 验证结果

| 路径 | 结果 |
| --- | --- |
| 同一预览刷新及重启 | 会话更新，三步预览的草稿归属保持。右栏登记、对话草稿和 SQLite 试填均恢复。换甲看不到乙的草稿，切回乙可继续。同一个 Chrome 页打开同契约的另一项目没有串入输入。 |
| 同命令不同仪器 | 第二台的时间和说明草稿不会回到重启后默认的第一台。重新选中第二台后恢复，真实命令写入第二台并读回。 |
| 响应丢失 | 请求被拦在浏览器时，读回执为空、输入恢复。请求已实际入 SQLite 而浏览器未收到响应时，重启读到回执、同一表单为空。用其他身份或项目请求该回执均为空。 |
| 采用或撤回 | 原三句只采用一次，新工作版没有预览草稿和预览写入，旧窗口采用返回 `409 STALE_BASE`。另一次撤回因非空用途无法带回旧结构而返回 `MAPPING`，界面保留不兼容提示。退回到原副本后，在下一稿已提交的登记输入没有恢复。 |
| 预览数据库文件缺失 | 只在隔离服务停机时删掉该试用副本。重启从工作库重建，新副本使用新的草稿归属并显示缺失提示。再重启时新归属保持，旧副本输入仍为空。 |

## 实现和首败

- 服务端在工作台返回 `formDraftScope`。完整预览副本的归属跨重启稳定，工作版采用或重置以及重建预览副本会切换归属。预览动作继续核对原会话。只读 `draftReceipts` 根据当前副本、身份和请求号查询已有的 SQLite 幂等回执。未校对的输入仅存浏览器当前标签页，服务端不会持有表单草稿。[工作台与回执](../../../../code/agent-v1/server/core/kernel-trial.mjs) · [预览副本](../../../../code/agent-v1/server/core/kernel-preview.mjs)
- 草稿按项目、试用副本、身份和表单记录存取。恢复关联记录的其他字段时，以页面实际选中的记录为条件。系统不代选仪器也不触发提交。兼容续改移动原草稿，实际提交只清除该次写入涉及的输入。[草稿](../../../../code/agent-v1/ui/studio/kernel-drafts.js) · [工作台联动](../../../../code/studio-prototype/src/KernelWorkspace.jsx) · [iframe 宿主](../../../../code/agent-v1/ui/studio/kernel-trial.js)
- [修复前](reservation-draft-before.json)复现重启后的空表单，原值仍留在旧会话桶。[原案复验](reservation-draft-recovered.json)覆盖恢复主路径。[首轮附加用例](reservation-draft-isolation-first.json)给日期控件使用合成 `fill` 事件，未经过可信输入捕获。改用实际方向键后，[按仪器恢复和回执复验](reservation-draft-isolation-recheck.json)通过。[后续并行回放](reservation-draft-final.json)首笔登记没有发出 POST，随后用归档页面已有的回车登记操作单独复跑通过。

## 定向测试

从仓库根目录复跑 Chrome。用新的输出路径，保留上次失败和成功记录。

```powershell
node proposal/evidence/2026-12-23-workspace/continuity/run.mjs proposal/evidence/2026-12-23-workspace/continuity/reservation-draft-local.json reservations
```

草稿与报销服务端定向共 10 项。原 React 报销连续预览浏览器用例另通过 1 项。此次没有跑整仓测试。补丁生效前仅按旧会话存储、且旧会话已失效的桶无法核实归属，因此只从有可信归属的桶恢复。[定向日志](reservation-draft-targeted.log) · [React 复验](reservation-draft-react-regression.log)

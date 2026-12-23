# Kernel 预览回放夹具

所有输入来自合成用例。默认测试从本目录读入夹具。原归档路径供复核。

- `expense/contract.json` 和 `expense/index.html` 分别逐字节复制自报销首版归档的 `snapshot/contract.json` 和 `generation/ui/index.html`。Kernel 与 Studio 共用这两个文件。[报销首版归档](../../../../../proposal/evidence/2026-12-23-intent-ui/studio/expense/requests/97b82c3a-bf2c-469c-b4ff-b006c5e6f815/)
- `expense/requests.json` 从两次合成请求各提取 `requestId` 和 `text`，并保留备注请求使用的 `previewRequestId`。[备注请求](../../../../../proposal/evidence/2026-12-23-workspace/live/note.request.json) · [审批门槛请求](../../../../../proposal/evidence/2026-12-23-workspace/live/future.request.json)
- `directed-feedback.mjs` 提取定向意见用例的原话、读权限契约、场景预期和固定独立回复，覆盖原版、授权协阅和越权三种范围。连续回放中的实验室预约、页面和书签用例由原归档保留。[连续回放案例](../../../../../proposal/evidence/2026-12-23-workspace/continuity/cases.mjs)

| 报销夹具 | 原件与夹具的 SHA-256 |
| --- | --- |
| `expense/contract.json` | `eabbcb56070a749c70577224c95e4ab73ae11f4cb28f6e0a7e44c0656aeef966` |
| `expense/index.html` | `5e7fdba52f301c628a85daa20165a00cd362078c25ae7edadb81981b0bd397fe` |

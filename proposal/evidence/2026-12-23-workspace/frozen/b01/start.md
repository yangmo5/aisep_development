# G3 b01 运行记录

- 
2026-12-23T08:51:10.2913393+00:00
  已为唯一批次预留目录。启动前盘点无 b01 和运行中的原阶梯 bench.mjs。预检开始，模型实发 0。

- 2026-12-23T08:54:11.183Z  组 a 已启动，PID 175072。D01、D02、D03、D04 各三轮。命令 `code/kernel/ladder/bench.mjs --authoring rdl --set tmp/g3f/sets/a.json --runs 3 --out proposal/evidence/2026-12-23-workspace/frozen/b01/a`。

- 2026-12-23T08:56:22.166Z  D01 第 1 轮 L0 / contract / CONTRACT_INVALID。

- 2026-12-23T08:59:14.934Z  D01 第 2 轮 L0 / expectation / MODEL_ERROR。

- 2026-12-23T09:03:36.927Z  D01 第 3 轮 L0 / expectation / EXPECTATION_MISMATCH。

- 2026-12-23T09:06:52.407Z  D02 第 1 轮 L0 / contract / MODEL_ERROR。

- 2026-12-23T09:08:57.699Z  D02 第 2 轮 L0 / question / MISSING_QUESTION。

- 2026-12-23T09:18:13.442Z  D02 第 3 轮 L0 / expectation / EXPECTATION_INVALID。

- 2026-12-23T09:31:26.309Z  D03 第 1 轮 L0 / ui / MODEL_ERROR。

- 2026-12-23T09:40:51.3608313+00:00  用户下令中止，已核实监督器、原生 CLI、回执等待进程及本批 Chrome 均无残留。取消 b、c，关闭自动恢复。code/ 解除本批冻结约束。

# Kernel 定向全库复测摘要

运行命令为 `cd E:/AISEP_New/code; npm run test:kernel`。本次结果为 879 项测试，其中 878 项通过、1 项失败、0 项跳过，耗时约 40 秒。

失败项是既有共享树中的 `kernel/test/domain-guard.test.mjs`。它扫描到未跟随本次服务端改动的未跟踪文件 `code/kernel/gen/first-view.mjs` 中 4 处 `message` 字面量，位置为 101、103、191、199 行。该文件不在本次授权写入范围内，本次没有修改它。独立运行 domain guard 得到相同结果，其他 4 项通过。

本次新增服务端回归和预览续改题卡回归仍为 16/16 通过，结果见 [unverified-change-full.log](unverified-change-full.log)。

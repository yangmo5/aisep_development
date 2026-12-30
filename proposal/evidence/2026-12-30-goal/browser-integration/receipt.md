# G11 浏览器集成回执

日期：2026-12-30（本地时间）  
范围：R8 Studio 就绪竞态、selection-feedback 事实回归、冻结快照上的 Kernel + Studio 浏览器回归。未提交、未推送，未读取或输出 `.env`，本轮没有模型出站。

## 本轮修复

- `code/kernel/test/g6-studio-visibility.browser.mjs`
  - 身份切换后等待 `kernel-frame-loading` 消失并等待目标控件可交互。
  - 保留覆盖层尚未揭示时的真实早期命令拒绝：`UI_NOT_READY`。
  - 就绪后先经过一次真实页面交互，再核验无权身份得到 `ROLE`。
  - 保留服务端拒绝伪造身份、caps 不接受前端角色以及写入计数断言。
- `code/kernel/test/selection-feedback.browser.mjs`
  - 按实际消息核验 `type/entity/id` 和 `uiElement.pickToken` 的 UUID 或 32 位十六进制格式。
  - 保留选择动作不触发业务写入的 `businessWrites === 0` 断言。

本轮未修改产品运行时代码；快照中包含此前已完成的 G10 原生焦点刷新修复及其他并发修改，作为冻结输入只读执行。

## 定向复验

```text
node tmp/goal-20261230/browser-integration/run.mjs 04 g6-studio g11-g6-fixed-01
node tmp/goal-20261230/browser-integration/run.mjs 04 selection g11-selection-fixed-01
```

两项均通过：各 1 test、1 pass、0 fail、0 skip。

- [g11-g6-fixed-01.log](./g11-g6-fixed-01.log)
- [g11-selection-fixed-01.log](./g11-selection-fixed-01.log)

## 冻结快照

创建命令：

```text
python tmp/goal-20261230/browser-integration/create-snapshot.py 04
```

快照目录：[snapshot-04](../../../../../tmp/goal-20261230/browser-integration/snapshot-04)  
清单：[snapshot-04-manifest.json](./snapshot-04-manifest.json)

- 1,273 个源输入文件，39 个 Kernel 浏览器测试文件，26 个 Studio 浏览器测试文件。
- `changed_during_copy=[]`，`missing=[]`。
- 源快照 Git HEAD：`50e1bd268aafc73d7be2431ec47246a26f5fe177`。
- Chrome：`159.0.8154.113`。
- Chrome executable SHA-256：`15462c6d9bfd83f047f47944637c605a0493e0dd973007d936a36678d6c001d4`。
- G6 测试 SHA-256：`3E3D20FFC19EDCC951F5FE2D41F8056962D6945B58704A6A415CA860FF3F9161`。
- selection 测试 SHA-256：`CEE558FFAA92CE664AEA453DB48A930AFACD48C84DF1431E03E4BD7F3252803A`。

## 完整回归

命令：

```text
node tmp/goal-20261230/browser-integration/run.mjs 04 full full-browser-01
```

日志：[full-browser-01.log](./full-browser-01.log)。runner 在 Studio 段尚未写出最终 `runner-exit` 和 Node test summary；按负责人要求在 5 分钟内停止继续等待，保留停止前的完整日志。日志中已记录 141 pass、7 fail，未观察到显式 skip 结果；这不是完整套件成功完成的结论。

停止前已完成 Kernel 浏览器段及 Studio 的部分测试，覆盖了：

- 页面自身发起写后回读、可见记录和权限撤销；
- G6 角色可见性、G7 时间输入、G9 写入成功与读回失败分离、旧详情权限失效清除；
- 原生 disclosure、选择 token、导出授权、Studio 右栏真实本地副本和多角色读回；
- Studio 回归已推进到 `desktop Studio uses the real shell...` 及其后若干测试。

停止前失败名称（原样保留，未改断言）：

1. `L4 closes Studio, runs an exported V4 outside the repository and verifies all four accounts and recovery`
2. `Studio config is private in every output file including raw replies and usage (normal)`
3. `Chrome shows an unresolved picked style in the existing preview and adopts it only after review`
4. `Studio HTTP corrects the archived lab entry once and installs the unchanged contract`
5. `desktop Studio uses the real shell, trial bridge, keyboard selection, switching, reload and reset without model calls`
6. `desktop follows chat locations, questions and appearance edits without a business version or extra writes`
7. `desktop shows permission-only preview effects for the selected person in both languages`

这些失败均保留在日志中；G11 没有通过放宽断言、改门槛、改配置或覆盖其他组文件来处理。后 3 项属于 Studio/U 并发范围，前 1、2、3 项分别是既有导出隔离、配置隐私和 P2 样式遗留问题，需由对应责任范围继续定位。

## 可复现与限制

重跑前应使用同一快照和独立 run root；不得直接使用旧项目或 live 目录替代 `snapshot-04`。完整回归因本轮收口被中断，所以需要重新执行上述 `full` 命令才能得到最终退出码和完整统计。快照、定向日志、完整停止前日志和当前回执均已保留。

**结论**：未见“暂停/停止后重复响”的确定缺陷，存在 4 项**已证实**问题与 2 项**推测**风险。

**已证实**
1. **授权遗漏**：[pulse-view.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/pulse-view.js#L114-L138) 将组合列表包在 `commands.save` 内，只读角色无法看/载组合（[project-view.js](file:///E:/AISEP_New/code/agent-v1/ui/shared/project-view.js#L16-L21) 已分权）；后者 L10 限 `role` 模式，拒播 `persona`（[business-prototype.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/business-prototype.js#L1342)）与游客。
2. **误存**：L61–L63 非法速度失焦静默回退不拦提交；L122 与 [pulse-draft.mjs](file:///E:/AISEP_New/code/agent-v1/server/core/pulse-draft.mjs#L27) 放行 `mask=0` 空组合。
3. **状态与回执**：L18 先改 `key` 再 L21 早退，切至无权/旧版报错态后换语言调 `preserve` 会串写旧身份草稿；L106 `void submit` 致 L122 捕不到后端错；L135 `draft.saved` 遇错或中断残留，后续误报“已保存”。
4. **业务与节拍**：`pulse-draft` L13–L18 漏校调速/循环/速度区间与删改禁重名，`num` 仅取首数；`pulse-view` L133 灯光列表硬编码 `BPM`。[pulse-clock.js](file:///E:/AISEP_New/code/agent-v1/ui/studio/pulse-clock.js#L21-L65) 无暂停态，`stop` 清定时/音符并关音频，未见重复响；但 L62 按 `60/bpm` 计时，120 BPM 第 1、3 格间距 `1000ms` 非 `250ms`（需核拍内细分口径）。

**反例**
1. **误存旧速**：120 BPM 已填名，输 `400` 直点保存，失焦回退 `120` 并直接存入旧速。
2. **丢保存**：“不自动保存，需手动起名保存”命中 `pulse-draft` L13 否定正则，`save` 判 `false`。

**推测**
1. 若 host 的 `emit` 经微任务触发，L72 `sync` 早于 `active` 更新，快点误判起停。
2. `business-prototype` L174 静态传 `basis`、L1338 直读 `working.hash` 且未见调 `reset`，跨版复用或重置可能失配/残草稿。

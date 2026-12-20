结论：以下四处存在可复现的误报通过或反判。

**1. 提前离场策略反判与跨轮混判（`outcome-claims.mjs`）**
- 输入：①“预约，间隔15分钟清扫，提前离场不自动释放”；②首轮“预约，间隔15分钟清扫，提前离场保留原时段”+反馈“改为清扫后释放”。
- 证据：`release` 的 `(?<!不|不能|不要|不得)释放` 只查紧邻前字，①隔“自动”命中且 `keep=false`，反判为 `release` 致错释放实现误报通过（“不能提前释放”也同时命中两边成 `unknown`）；②因对 `all` 混判且 `unsupported.test(all)` 不分轮次，改口或先待定后答会锁死 `unknown`/`uncertain`。
- 修法：触发词至“释放/可再约”间排除否定词；改按 `sources` 逐条取最新有效策略，仅对当前决策条判 `unsupported`。

**2. 首日口径后答不更新（`outcome-claims.mjs`）**
- 输入：①`user_stated`“首日算第1天，第5天可领用”+`user_answer`“首日不计”；②首轮“按日期，第5天可领用”+`user_answer`“首日算第1天”。
- 证据：`newStart!==null` 只改 `convention`，非 `feedback` 且无 `dayLimit` 时不更新 `period`。①继续按旧 `offset=4` 核验（错实现误报通过、对实现误杀）；②使 `period` 永久停在 `includeStart:null, uncertain:true`，并连累后续 `calendarHistory`。
- 修法：`newStart!==null && period` 时立即重算 `period.condition` 与 `unclear`（补答清 `convention===null` 歧义，前后口径冲突标 `uncertain`）。

**3. “旧待办不重判”反判为重判（`outcome-claims.mjs`）**
- 输入：首轮“首日算第1天，第5天可放行”+反馈“改为第3天，旧未放行不重判仍按原5天，已放行保持不变”。
- 证据：`pending` 正则误中“旧…未…重（不重判）/按（按原5天）”，输出期望 `pending:'allowed'`，错重判实现反而误报通过；同段“不能手动输入天数”也因未排否定误中手填正则，直接跳过 `manual-clock` 核验。
- 修法：`pending` 限肯定且指向新规则（排除 `不/勿/原/旧`）；`retained` 与手填天数正则均加否定排除，不明确一律置 `uncertain:true`。

**4. `keep` 模式漏测原时段尾端（`outcome-probes.mjs`）**
- 输入：“预约，间隔15分钟清扫，提前离场保留原时段”（`afterEnd:false`），配提前释放但错写闭区间 `start<=actualEnd+gap`（14:47放行）或30分钟清扫后释放的实现。
- 证据：`reservation()` 仅测 `885(14:45)`、`886(14:46)` 和 `945(15:45)`，从未测原时段 `14:00–15:30` 内的 `929(15:29)`，上述错误提前释放实现直接误报通过。
- 修法：`c.policy==='keep'` 时无论 `afterEnd` 都测 `beforeEnd`（`const end=c.afterEnd?held-1:929` 期望 `'denied'`，严格在15:30前、不预设清扫起点），同步更新 `expectedOutcomes`。

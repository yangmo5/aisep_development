**确定功能缺陷**

1. **`normalize` 误杀扩展与澄清导致退回**
   - 证据：`unified-intake.mjs` `normalize` 首行 `if(requestsRedemption(text)&&!((result?.tool??result)?.kind==='handoff'))return {unsupported:true}`；`collection-intake.mjs` 在有 `answer` 或非 `intent` 首调时均走 `normalize`。
   - 触发：`text`（原话或填答后）命中 `requestsRedemption` 时：① `intent` 填答后 `openPrompt` 返回 `{"expand":true}` 会被改写为 `{unsupported:true}`，无法展开选 `handoff` 而退回；② `openDecisions`/默认 `unified` 首轮返回 `{"decisions":...}` 也被覆盖，跳过澄清退回。
   - 最小修复：`normalize` 豁免 `result?.expand===true` 与 `result?.decisions`。

2. **`compile` 审批+可见性正则无条件退回**
   - 证据：`unified-intake.mjs` `compile` 在区分 `result` 类型前（仅 `sharedSummary` 除外）直接检查 `!publicationDecision(text)&&/(?:审核|批准|审批|审查)/...&&/(?:可见|...|只给)/` 并抛错；`collection-intake.mjs` 对 `{rules}` 会进 `rulesCorrection`。
   - 触发：原话含审批词且填答/自由输入含可见词（如“报销审批”+“仅审批人可见”），或原话同含两者但未命中 `publicationDecision`；即使产出完整 `rules`，仍抛错并白耗一次修复调用后退回。
   - 最小修复：仅对无法表达可见性规则的声明（如 `collection`/`workspace`）触发，排除 `rules`。

3. **`releaseQuestion` 破坏隔离首调并引发二次追问**
   - 证据：`unified-intake.mjs` `question` 先返回 `releaseQuestion(text)` 后判断 `if(openDecisions||intentFirst)return null`；`followup` 在 `answer.kind==='decision'` 时仅以 `answer.asked!==question.text` 去重。
   - 触发：填答前命中 `releaseQuestion` 会以 `calls:0` 绕过 `intentPrompt` 漏问其他分歧；填答后新文本命中 `releaseQuestion`，或 `intent` 改写问句/多题使 `answer.asked`（数组）不等于 `question.text`，将追问第二轮，违背“只问一次”。
   - 最小修复：`question` 将 `if(openDecisions||intentFirst)return null` 前置；`intentFirst`/`openDecisions` 下禁用 `followup`。

**材料外未确认项**
- `covered` 跳过非 `workspace`/`collection`，选工具格式时是否靠 `auditCoverage` 兜底业务约束待确认。
- `resolvedRoute` 仅放行 `reviewForm/fields` 未放行 `register/columns`，且 `intentFirst` 禁用 `clarify`；展开选 `register` 时是否在 `compile` 退回待确认。
- `clarify` 按下标取 `decoded.decisions[i].span`，若 `decisionQuestions` 过滤或重排条目则 `span` 错位。
- 展开循环有 `answer` 时仅拼 `answer.asked` 且 `depth=1` 传 `asked:'No open decisions.'`，依赖 `packet.text`/`prompt`/`layoutAnswer` 外部约定；卡片外另有自由输入时 `draft` 校验 `userMessages.length` 可能抛错而非退回。
- `extract` 未重置闭包 `clarification`，若同实例重调 `prepareIntake` 可能误返旧卡片。

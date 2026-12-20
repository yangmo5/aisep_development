3条实证风险（未见处标假设）：

1. 探针满24早退漏检（高·办错事）
rule-boundaries按step.id计次，满24即return。
反例：前8步满24次，第9步divFloor(1,x)漏检。
改法：先按(动作,输入)跑除零。

2. 条件日期被拒（中·拒合理需求）
isCalendarOperand仅认input与get.record，跳过calendarDay（测试2证拒收，余属假设）。
反例：today()<=(f?due:due2)。
改法：递归判两分支皆日期。

3. 守卫除零/反向修法被拒（中·拒修复）
测guard仅查effects标zeroDivisor；sameRepairContract只认id!=0。
反例：checks含divFloor(1,x)>=1或补0!=x均拒。
改法：unavoidable纳required(guard)，兼容0!=id。


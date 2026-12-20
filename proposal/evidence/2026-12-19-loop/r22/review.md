结论：五类场景均有确定反例且两端割裂，建议先修再扩金额语义。

确定问题：
1.同名同额：linked-records.js:237按含group标题和原序算1/N。反例：B、C各提500未批，A见1/2、2/2而审批人无；批B后C序号消失，新增亦漂移。
2.切角色/语言：workspace-application.mjs:190用trRole()、Studio:559用role.name筛本组。反例：成品切英文译名≠中文group或角色名≠组名，本组皆空。
3.单独引用：Studio列表无子bind(664)，详情仅绑f2/flag1(413)。反例：受限行不能单选f1，可见行不能单选group/f1；空f2显空段且丢扩展列。
4.多行/端间：Studio列表限2行(css:311)表单用卡片；成品列表不截断，弹窗拼纯文本未去空(95)。反例：多行f2在成品弹窗坍缩挤走序号，空值出多余·。
5.检索/金额：成品受限行仅检f1(195)，搜“仅总额可见”为0；linked-surface.js:157与成品弹窗直出row.f1，扩金额单位会与标题/检索格式分裂。另Studio已批行隐全部动作(421)且硬编码set0flag1(560)。

推测：
1.Studio未改linkedGroups，受限行或被状态词/键搜出。
2.成品未改duplicates，同额受限行或重露短id且序号不一。
3.成品stateLabel若非“待审批”搜该词落空；20行projection.fields缺可选链或报错。

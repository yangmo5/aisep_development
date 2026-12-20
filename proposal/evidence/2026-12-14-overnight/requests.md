# 12 条可以直接试的需求

已有项目点标题即可打开。想重新生成时，在 Studio 选择「新建项目」，复制引文后点「开始设计原型」。新一轮理解会使用配置的模型，输出可能不同。只在已打开的试用项目内录入、筛选和切换角色不需要模型。

本文件采用冻结的原话和预期。核对清单由实验者事先拟定，个别口径仍需实际业务用户决定。当前多角色样例默认共享记录，模拟数据不会迁入正式工程。

原始输入来自[首批](cases.json)、[补充](additional.json)和[迁移题](transfer.json)。[用量表](experiments.md)保留所有付费试次。

## 1. [公司费用报销](http://127.0.0.1:4336/?lang=zh-CN&project=p_20261214_f808b6)

> 我想做一个公司的费用报销系统。员工可以提交报销申请，填写金额、用途和日期。金额达到1000元需要主管审批，低于1000元直接进入待付款。财务负责付款，驳回时必须填写原因。需要能查看每个月的报销统计。

- 999.99元直接待付款
- 1000元和2800元待主管审批
- 员工不能审批
- 未批准的单不能付款
- 驳回缺少原因不改变单据
- 主管批准后财务可以付款一次
- 同单再次付款不改余额或统计
- 按月分开核对金额与状态
- 审批门槛改为2000元时只改变新区间的分流，旧记录状态保持且清楚标识策略

[所选实跑记录](expense-final.json) · 1 次 · 1,141 tokens · 3.757 秒。
先选 S-004，切换到主管批准，再转财务付款，查看五月已付款。另试「把审批门槛改成 2000 元」，预览相同金额重新申请时的去向。历史单据保留原状态。

## 2. [采购收货与质检](http://127.0.0.1:4336/?lang=zh-CN&project=p_20261214_a03c44)

> 采购员按组织、采购单号、物料和批准数量登记已批准的采购订单行。收货员登记收货回执，按订单行收货。待检数量和已放行数量合计不得超订，待检不增加可用库存。相同组织和回执号重发同一收货，返回第一次的结果，不再增加数量。质检员对一行收货一次性填写放行数量和拒收数量，两者之和必须等于收货量。已拒收部分释放采购占用，只有放行的数量加入可用库存。重复质检不再入库。三种角色都能查订单、收货记录、采购累计和库存。

- 订单批准100件
- 收货60件后采购累计60、可用0
- 重发同回执返回原结果且数量不变
- 放行54并拒收6后累计54、可用54
- 重复质检可用量不增加
- 补送47件超订拒绝，46件可以接受
- 同号不同组织互不干扰

[所选实跑记录](receiving-final.json) · 1 次 · 1,906 tokens · 8.111 秒。
先看模拟收货和库存。要从批准 100 件开始完整复测，请用新的组织、订单和回执号，避免与样例混淆。

## 3. [设备借还](http://127.0.0.1:4336/?lang=zh-CN&project=p_20261214_04e6af)

> 做一个设备借用管理系统。管理员登记设备名称、编号和可用数量，员工选择设备，填写借用人和数量后提交。管理员确认借出时才扣可用数量，库存不足不能借出。管理员确认归还后加回数量，不能重复归还。两种角色都能查借用单和设备余量。

- A设备初始3台，B设备2台
- 申请2台时余量不变
- 管理员借出后A剩1台，B仍为2台
- 另一张借2台失败无写入
- 原单归还时恢复3台，重复归还不再增加
- 员工不能确认借出

[所选实跑记录](loan-final.json) · 1 次 · 794 tokens · 3.504 秒。

## 4. [园区报修](http://127.0.0.1:4336/?lang=zh-CN&project=p_20261214_297105)

> 做个园区报修工具。住户填写房号、报修日期和问题描述提交工单。维修员接单后才能完工，完工时必须填写处理说明。住户可以确认解决，也能填写返修原因退回到已接单状态让维修员再处理。双方能看全部工单。

- 工单初始待接单
- 住户不能代接单，维修员不能跳步完工
- 完工须写处理说明
- 住户退回须写返修原因
- 再次完工后住户能确认解决
- 已解决不能再退回

[所选实跑记录](repair-v1.json) · 1 次 · 1,395 tokens · 4.701 秒。

## 5. [访客接待](http://127.0.0.1:4336/?lang=zh-CN&project=p_20261214_fbbfa3)

> 做一个前台访客接待工具。访客填写姓名、来访日期和来访事由提交预约。接待员可以拒绝并填写理由，也能确认预约。保安只对已确认的预约登记入场，访客离开时保安再登记离场。所有角色可以查看全部预约。

- 预约后不能直接登记入场
- 拒绝需要理由
- 先确认后入场
- 入场后离场且只能执行一次

[所选实跑记录](visitor-second.json) · 1 次 · 1,410 tokens · 4.747 秒。

## 6. [印刷申请](http://127.0.0.1:4336/?lang=zh-CN&project=p_20261214_4a1cd5)

> 给印务中心做一个印刷申请工具。老师填文件名、提交日期和份数。印量达到50份的要教务主任先审核，少于50份直接等印刷。主任可以同意，也能退回并填写退回说明。只有文印员能把待印的申请标为已印好。按月份统计已印份数。

- 49份直达待印，50份等待审核
- 老师不能批准
- 退回未填说明不应通过
- 文印员不能越过审核
- 同一单完成一次计数，统计只含已印好

[所选实跑记录](holdout-first.json) · 1 次 · 1,133 tokens · 3.814 秒。

## 7. [活动室借用审批](http://127.0.0.1:4336/?lang=zh-CN&project=p_20261214_22b082)

> 做个活动室使用申请。老师填活动名称、日期和参加人数。达到30人要年级主任审核，不满30人直接等场务安排。主任可以同意或退回并写退回原因。场务把已安排的申请标记为完成。按月统计参加人数。

- 29人不需要主任审核
- 30人等待审核
- 空退回原因失败且保留原单
- 只计算已完成申请的人数，和总人数分栏展示

[所选实跑记录](leave-first.json) · 1 次 · 1,086 tokens · 3.463 秒。

## 8. [Editorial workflow](http://127.0.0.1:4336/?lang=en&project=p_20261214_4057ba)

> Build a small editorial workflow. Writers submit a headline and a brief. Editors can either decline a submission with a mandatory reason or accept it for layout. Designers must enter a layout reference when marking an accepted story ready. Only Publishers may publish ready stories. All roles can view all submissions.

- All four roles get distinct actions
- Cannot publish from submission
- Declining requires a reason
- Cannot mark ready without layout reference
- One publication only

[所选实跑记录](content-v2.json) · 1 次 · 2,498 tokens · 8.870 秒。

## 9. [Proof approvals · 重放](http://127.0.0.1:4336/?lang=en&project=p_20261214_9eb0ad)

> We need a proofreading tracker. Authors submit a title and a draft link. Reviewers can accept a draft or return it with a mandatory explanation. Authors can submit a revised draft with a new link after a return. Reviewers can accept that revision. Coordinators publish accepted drafts. All roles can see every record.

- Initial drafts require a title and link
- Returned drafts must receive a replacement link before another review
- Publishing requires prior acceptance
- Rejection and publication have different permissions

[所选实跑记录](proof-first.json) · 1 次 · 2,769 tokens · 11.809 秒。
展示项目用[同一回答重放](proof-replay.json)生成。修复后相同链接被拒绝。只检查文字是否重复，未检查链接格式或资源是否可访问。

## 10. [个人读书清单](http://127.0.0.1:4336/?lang=zh-CN&project=p_20261214_ca4373)

> 做一个个人读书清单。每本书要有书名、作者和读书笔记，书名必填，另外两项可以不填。支持搜索、编辑和删除，刷新后保留记录。

- 空书名拒绝且作者保留
- 可仅填书名并添加两本同名书
- 按作者搜索
- 可修改笔记，刷新保留
- 删除其中一本，保留另一本

[所选实跑记录](list-v1.json) · 1 次 · 602 tokens · 2.140 秒。
这是单表试用项目。下载的离线 HTML 是原型副本。

## 11. [活动筹备看板](http://127.0.0.1:4336/?lang=zh-CN&project=p_20261214_3055db)

> 做一个活动筹备看板。每张卡片写事项和负责人，分成待安排、执行中、已完成三列。允许编辑，不允许删除，不用拖动，点选状态即可。

- 三列依次为待安排、执行中、已完成
- 能切换状态和编辑
- 没有删除和拖动入口
- 刷新后保持

[所选实跑记录](board-v2.json) · 1 次 · 697 tokens · 5.863 秒。
这是单表试用项目。下载的离线 HTML 是原型副本。

## 12. [印刷报价](http://127.0.0.1:4336/?lang=zh-CN&project=p_20261214_26b2e5)

> 做个印刷报价计算器，填写品名、单价和数量，合计 = 单价 × 数量。单价是人民币，可以带两位小数，数量是正整数。保存每笔报价并支持查看合计。

- 单价12.34，数量3，合计37.02
- 数量负数拒绝
- 刷新保留报价与合计

[所选实跑记录](calc-v1.json) · 1 次 · 951 tokens · 2.857 秒。
这是单表试用项目。下载的离线 HTML 是原型副本。


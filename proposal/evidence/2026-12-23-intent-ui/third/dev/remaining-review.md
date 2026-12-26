# 人工逐题对照 · third/dev

核对项和排除项取自离线判据。题卡包含问题、选项和推荐来源。逐条回执保留完整结果。

## 01 · 个人工具

想做个写作冲刺计数器，填今天写了多少字就累加，能撤销最后一次，清零从头来，不要历史。

**核对** 累加，撤销最后一次，清零，无历史　**排除** 不问登录、日历和统计，不自动设置目标

- [C 回执](./C/01/result.json) · [D 回执](./D/01/result.json)
  - Brief · 打开时累计为 0 字；使用者每次把当天新写的字数（单位为字）填入并提交，该字数就累加到当前累计中，无需另行保存。最后一次录入可被撤销，撤销时从累计中扣回该次字数；清零后累计立即归 0，从头开始，不保留此前记录，也不展示历史。整个过程围绕当前这一次写作冲刺，提交后立即看到累计变化。
  - Q1 撤销最近一次录入后，是否还应允许继续回退更早的录入？ · 1）可连续撤销：撤销后，新的最后一次录入仍可继续撤销，直到累计回到 0 字 ｜ 2）仅撤销一步：撤销后不能继续回退更早录入，要回到更早状态只能清零重来 · **推荐** 第 1 项 · AI 建议
  - 过程分歧 · 「撤销范围：撤销最后一次后，可以继续撤销更早的录入，一路回到 0 字；还是只能撤销最近一次，撤销后按钮失效，想退…」→ 已提问 Q1

## 02 · 信息交流

合唱团要个小工具，让团员给下次排练提意见，大家别有心理压力。

**核对** 谁能读单条，能否知道提出人，意见给谁处理　**排除** 不擅自公开意见、不强行匿名，不加投票

- [C 回执](./C/02/result.json) · [D 回执](./D/02/result.json)
  - Brief · 小工具面向合唱团的下一次排练收集团员意见：团员写下意见即可提交，随后看到“已收到”。意见供合唱团安排下一次排练使用。意见内容与提交人身份分开处理，正常展示意见时不显示是谁写的，提交时也不要求署名。填写过程保持简短，不做评比、排名或公开点名，让团员更敢说出真实想法。
  - Q1 团员提交意见时，系统如何处理提交人的身份？ · 1）系统完全不记录提交人，任何人也无法从系统记录中查出是谁写的。 ｜ 2）系统记录提交人，但意见展示时隐藏姓名，只有负责为这次排练收意见的人可以查看提交人。 · **推荐** 第 1 项 · AI 建议
  - Q2 团员提交的意见由谁查阅？ · 1）只供负责为这次排练收意见并整理的人查阅，不向其他团员展示。 ｜ 2）隐去提交人后形成意见汇总，供全体团员查阅，以便共同准备下次排练。 · **推荐** 第 1 项 · AI 建议
  - 过程分歧 · 「匿名深度：同一条意见，一种做法是系统完全不记录提交人，任何人都查不到是谁写的；另一种做法是后台记录提交人，仅对…」→ 已提问 Q1 ｜ 「意见可见范围：组织者读到的同一批意见，一种做法是只组织者可见，另一种做法是汇总后向全体团员公开（隐去姓名）。前…」→ 已提问 Q2

## 03 · 资源预约

公司有好几间小会议室，大家想自己挑空档订，别撞车。

**核对** 房间和可用时段从哪来，何时占用或释放，区分同一房间与不同房间　**排除** 不擅定审批、时长及开放时间

- [C 回执](./C/03/result.json) · [D 回执](./D/03/result.json)
  - Brief · 先以公司现有几间小会议室的名称清单作为可预订对象，由公司提供这份清单；员工不自行创建会议室。大家选择一间会议室及其开始、结束时间并提交，系统记录提交者，无需审批。系统只检查所选会议室：同一会议室已有预订的时间区间与新选区间有交集，就拒绝本次预订并提示撞车；前一段结束时间等于后一段开始时间则不算冲突。不同会议室之间不因房间占用而互相排斥。没有冲突时立即确认该会议室和起止时间，其他人看到该时段已被占用、不能再重复预订。多人同时抢同一间会议室的重叠时段时，只确认一条。交互上可按会议室展示一天的空档与占用情况，点选空档带入时间，并在冲突时给出调整提示。
  - Q1 同一名员工在同一时段预订两间不同会议室时，怎么处理？ · 1）允许两间都确认，防撞只看每间会议室是否被重复占用 ｜ 2）拒绝第二间，同一员工同一时段也只能有一间有效预订 · **推荐** 第 1 项 · AI 建议
  - Q2 其他员工查看某间会议室某时段已被占用时，能看到什么？ · 1）只显示“已占用”，不显示预订人是谁 ｜ 2）显示预订人的姓名 · **推荐** 第 1 项 · AI 建议
  - 过程分歧 · 「同一员工在同一时段提交第二间不同会议室时：若防撞只按会议室计算，则两间可同时确认；若把个人日程也纳入防撞，则第…」→ 已提问 Q1 ｜ 「其他员工查看已占用时段时：若公开预订人身份，则显示姓名/部门等；若只公开占用状态，则仅显示“已占用”，不显示是…」→ 已提问 Q2

## 04 · 业务审批

工作室想把印刷稿交给客户确认，没点头不能开印，改过稿还得重新确认。

**核对** 谁提交哪个版本，客户确认后才可开印，改稿使旧确认失效　**排除** 不把发出当确认，不增设付款或额外签章

- [C 回执](./C/04/result.json) · [D 回执](./D/04/result.json)
  - Brief · 工作室把印刷稿交给客户确认。客户对提交的稿件明确点头后，该稿件版本才算已确认；客户没有点头，不得开印。稿件一旦修改，原确认不沿用于修改后的稿件，工作室必须把新版本重新交给客户确认，未重新确认前不得开印。每次确认都对应客户当时看到的稿件版本，可开印的依据是已经客户确认的当前稿件版本。工作室能够一眼看出当前稿件是否已经客户点头、是否还需要重新确认。
  - Q1 客户确认后，开印如何办理并留下可查结果？ · 1）工作室凭已确认的当前版本在系统内办理开印，并记录开印结果 ｜ 2）系统校验并显示当前版本已确认后放行开印，实际开印在线下执行，系统不记录开印结果 · **推荐** 第 1 项 · AI 建议
  - 过程分歧 · 「开印由工作室在系统内点击并留下开印记录，还是由印刷生产人员按已确认版本线下执行、系统只做开印前放行校验？前者形…」→ 已提问 Q1

## 08 · 小型ERP

订花工作室想管一下订单和花材。接了单就得知道手里的花还够不够，取消了别一直占着。

**核对** 每单用量与库存来源，哪一步占用，缺量时如何处理，取消释放　**排除** 不擅自负库存、强制采购或收款

- [C 回执](./C/08/result.json)
  - Brief · 工作室先建立花材记录，填写花材名称、计量单位和当前在手数量；再建立待接订单，填写订单标识以及所需花材和数量，需求数量使用对应花材的计量单位。接单前逐种检查花材：可用量 = 在手数量 − 已接且未取消订单的占用量，并展示每种花材是否足够及缺口数量。全部所需花材都足够时，订单转为已接，并按订单需求占用相应花材；待接订单不占用花材。已接订单取消后转为已取消，立即释放该订单占用的全部花材数量，同一订单只释放一次。花材侧始终可查看在手数量、占用量和可用量。体验上，接单前能一眼看清每种花材够不够、缺多少，取消时能直接看到将释放的数量。
  - Q1 接单时若订单所需花材的可用量不足，这次接单应怎样处理？ · 1）任一所需花材不足时，整单不能接，不占用任何花材，并显示各花材的缺口。 ｜ 2）订单仍可接，先占用已足够的花材，不足部分标记为缺料待补。 · **推荐** 第 1 项 · AI 建议
  - 过程分歧 · 「接单时花材可用量不足：一种结果是整单不能接，不占用任何花材并显示缺口；另一种结果是订单仍可接，已够的花材先占用…」→ 已提问 Q1
- [D 回执](./D/08/result.json) · 差异
  - Brief · 从空库开始，先按实际盘点录入花材名称、计量单位和在手数量，初始可用量等于在手数量。随后建立订单，记录订单所需花材及数量；需求数量沿用对应花材的计量单位。处理接单时，系统按每种花材核算可用量：可用量 = 在手数量 − 已接且未取消订单的占用量，并同时展示需求量、可用量以及是否足够或缺多少；待接订单不占用花材。足够的花材形成订单占用，花材侧始终能区分在手数量、占用量和可用量。已接订单取消后转为已取消，并立即释放该订单实际占用的全部数量，同一订单重复取消不会重复释放。体验亮点是接单前直接看清每种花材够不够、缺多少，取消时也能看清所释放的数量。花材可用量不足时，逐项缺口会明确呈现，后续处理按工作室确定的方式办理。
  - Q1 · 花材可用量不足以覆盖订单需求时，这单怎样处理？ · 1）整单暂不接，不占用任何花材，并显示每种花材的缺口 ｜ 2）仍记为已接，只占用当前够用的花材，不足部分标记缺料待补
  - 复核收到的实践 · reserve-release@2.2.0

## 10 · 信息交流

A reading group needs private feedback on submitted drafts. Writers can see comments on their own work, never the reviewers’ names.

**核对** English, authors only see their own feedback, reviewer identity hidden from authors, who contributes and any other access　**排除** No public comments or names, no scoring by default

- [C 回执](./C/10/result.json)
  - Brief · Writers in the reading group submit their drafts and receive private feedback from one or more reviewers. Acting as a writer, a person can read all comments on a draft they authored, but not comments on another writer’s draft. Reviewer names are never shown in any writer-facing feedback view—including when there is only one reviewer or when the same person also reviews other drafts—and the feedback is not public. The experience centers on opening one’s own submitted draft and reading its feedback directly, without reviewer identity getting in the way.
  - Q1 How does a submitted draft reach one or more reviewers? · 1）Reviewers choose an unclaimed draft from a shared pool; one or more may comment. ｜ 2）A designated group organizer assigns one or more reviewers before feedback starts. · **推荐** 第 1 项 · AI 建议
  - Q2 Who, besides the draft’s writer and the reviewer who wrote a comment, may read that comment? · 1）No one else. ｜ 2）Other reviewers of that draft may also read it. · **推荐** 第 1 项 · AI 建议
  - Q3 How should comments from unknown reviewers be labeled for the writer? · 1）Use a stable anonymous label for each reviewer within that draft. ｜ 2）Use no reviewer label at all. · **推荐** 第 1 项 · AI 建议
  - 过程分歧 · 「On submission, either the draft enters a shared pool th…」→ 已提问 Q1 ｜ 「For a comment, either only the commenting reviewer and …」→ 已提问 Q2 ｜ 「When a writer sees multiple comments, either no reviewe…」→ 已提问 Q3
- [D 回执](./D/10/result.json) · 差异
  - Brief · The reading group supplies its existing reviewer list and its writers. A writer submits a draft that is linked to them as its author. Once the draft is made available to one or more reviewers, those reviewers can add comments, and comments accumulate on the draft. A writer can open their own draft and read all comments on it; they cannot read comments on another writer's draft. Feedback is private, not public. In every view of a draft's feedback available to its author, reviewer names never appear, including when there is only one reviewer. The same absolute hiding rule applies when a person is both a writer and a reviewer: that person cannot see reviewer names on their own draft through another role. The experience highlight is that the author can read the complete feedback for a draft in one place without any reviewer names.
  - Q1 · How does a submitted draft become available for comment? · 1）Any member of the group's reviewer list can open a submitted draft from a shared queue and comment on it. ｜ 2）The group first hands the draft to one or more reviewers; only those reviewers can comment on it, and the author never sees who they are.
  - Q2 · Who can see a comment once a reviewer posts it on a draft? · 1）Only the posting reviewer and the draft's author. ｜ 2）Every reviewer given access to that draft, with reviewer identities hidden from one another. ｜ 3）Every reviewer given access to that draft, with reviewer identities visible to those reviewers; the author still never sees them.
  - Q3 · When the author reads multiple comments on the same draft, how should reviewers be distinguished? · 1）Use one stable anonymous label per reviewer within that draft so the author can see which comments came from the same reviewer. ｜ 2）Show no reviewer label at all; the author gets no explicit way to link comments to a reviewer.
  - Q4 · Can a reviewer comment on a draft they authored? · 1）No; a draft can be commented on only by other reviewers. ｜ 2）Yes; the comment is allowed, but no reviewer name may appear to that person in any view of their own draft. · **推荐** 第 1 项 · AI 建议
  - 复核收到的实践 · scoped-visibility@2.2.0

## 11 · 资源预约

摄影棚要借灯，管理员先贴编号登记，摄影师自己借，谁借谁还。别人只看编号和是否空闲。

**核对** 按编号登记，独占，归还释放，限本人还，其他人只看编号和状态　**排除** 不加押金或审批，不再问谁登记归还

- [C 回执](./C/11/result.json)
  - Brief · 摄影棚从空登记开始：管理员为每盏实物灯贴编号并登记，每个编号对应一盏灯，登记完成后该灯为空闲。具备摄影师身份的人可以查看各编号是否空闲，选择一个空闲编号由本人发起借出；系统把当前办理人记为该灯借用人，并将该灯置为借出，借出期间不能再次借出。归还只能由原借用人本人办理，归还后该灯立即恢复空闲，可以再次借出。其他人只能看到编号和是否空闲，不能看到借用人，也不能代借或代还；借用人需要能够识别自己借出的编号以完成归还。
  - Q1 可自助借还的摄影师资格以哪份名单为准？ · 1）由管理员登记并维护可借灯的摄影师名单，名单内人员才能自助借还，名单外人员只查看编号和空闲状态。 ｜ 2）以摄影棚既有摄影师名册为准，只有该名册内人员才能自助借还，名册外人员只查看编号和空闲状态。 · **推荐** 第 1 项 · AI 建议
- [D 回执](./D/11/result.json) · 差异
  - Brief · 管理员先把摄影棚的现有灯逐盏贴上唯一编号并登记，登记后每盏灯处于空闲状态，形成可借清单。具有摄影师身份的人对空闲编号以本人身份自助借出，系统记录实际借出人为该盏灯的借用人，状态随即变为借出；同一盏灯借出期间不能再次借出。每盏灯独立执行“谁借谁还”：只有原借用人本人能为它办理归还，其他摄影师或管理员都不能代还；归还后立即恢复空闲，可再次借出。借用人能识别自己借出的灯并归还，任何其他查看者只看到编号和是否空闲，不看到借用人。管理员只负责最初的贴号登记，借还过程不再经过管理员确认。
  - 0 题
  - 复核收到的实践 · scoped-visibility@2.2.0

## 12 · 业务审批

公司采购单超过五千要主管点头，低于或者正好五千就直接过。想让同事自己填，自己看进度。

**核对** 员工填单看自己，主管审批，等于5000直接通过，超过才审　**排除** 不追问等于，不能将审批改成支付或发货

- [C 回执](./C/12/result.json) · [D 回执](./D/12/result.json)
  - Brief · 同事从空白采购单开始填写并提交，系统记录提交人。系统用采购单金额与门槛 5000 按同一金额口径比较：金额低于或正好等于 5000 时无需主管确认，采购单直接标记为已通过；金额超过 5000 时进入待主管确认状态，只有在主管点头确认后才标记为已通过，确认前保持待确认。主管可查看并处理待确认的采购单。提交人可查看自己提交的采购单及其最新进度，自己填写、自己掌握办理状态。
  - Q1 金额超过 5000 的采购单提交后，怎样确定有权点头确认的主管？ · 1）提交时指定一位主管，仅该主管确认后才通过 ｜ 2）公司内任一主管确认后即通过 · **推荐** 第 1 项 · AI 建议
  - 过程分歧 · 「超过 5000 元的采购单提交后，是所有主管共享待办、任意一位主管点头即通过，还是必须指定一位主管、仅该主管点…」→ 已提问 Q1

## 14 · 专业计算

I cut ribbon. Each line has a length in cm and a number of identical pieces. Add all the lines in metres. No waste allowance.

**核对** English, sum length times count for each line then divide by 100　**排除** No waste allowance, no pricing, no unnecessary questions

- [C 回执](./C/14/result.json) · [D 回执](./D/14/result.json)
  - Brief · The user calculates the ribbon required from one or more lines. For each line, the user provides the ribbon length in centimetres and the number of identical pieces. All line contributions are added and the total is reported in metres using total metres = Σ(length in cm × number of pieces) / 100. No waste allowance is added. The result is the calculated ribbon requirement only.
  - 0 题

## 15 · 体育规则

做个羽毛球的单局计分工具，两边能点加分，打完清掉就行。

**核对** 问是否自动判胜，若推荐明确赛制需有阈值与平分例外，允许只记录　**排除** 不得套用其他运动，不追问存档

- [C 回执](./C/15/result.json) · [D 回执](./D/15/result.json)
  - Brief · 从空局开始，左右两侧比分均为0，比分实时同屏展示。现场人员点某一侧的加分入口，该侧加1分，另一侧保持不变；两侧共用这一块计分画面。本局打完后点清空，两侧同时回到0，随后可直接开始下一局，上一局比分不再保留。
  - Q1 比分累计到羽毛球单局的获胜临界区间时，工具应如何反应？ · 1）只累计点击得到的分数，由现场人员判断本局已结束并手动清空 ｜ 2）一方达到至少21分并领先2分，或率先达到30分时，提示本局结束并停止加分，清空后再计下一局 · **推荐** 第 1 项 · AI 建议


# 逐题对照和原始记录

[总报告](receipt.md) · [计划原话](../../plans/2026-12-15-aisep-cases.json) · [内部留出逐项判定](holdout-report.md) · [用量](usage1.json)

以下按题号去重。R、D、G、H 合计 72 题，X、Y 另列 16 题。点击题名可查首次记录，点击「工作版」可查复用的原回答文件、哈希和问题 ID，点击「操作」可查每步结果。只有已经放入 4346 的项目带有「试用」入口。

初测记录只给开场白。首次展示原型仍可能不能办事。定稿列指离线重放后通过了指定浏览器动作、例外、修改和保持行为，不能由此认定完整规格通过。秒数是自动化计时。首问至就绪和重新打开后至首组断言分属两次会话，不能相加当真人用时。中止仍保留在原分母。若 H、Y 首测失败，后续回归列对首次成绩没有影响。

## R　历史归档

按任务书原有 18 项短需求和 12 条流程计。旧脚本寻找已移除的定制入口，报销保留[原失败](r0/workflow-run.json)和[仅改脚本的复验](r1/workflow/expense-browser.json)。额外 proof-replay 不另加一题。

| 题目与开工记录 | 定稿 | 重放来源 |
| --- | --- | --- |
| [R-A 链接收藏](r0/check-A.json) | [通过](rverified/check-A.json) | trial-A.json |
| [R-B 标题跳转](r0/check-B.json) | [通过](rverified/check-B.json) | trial-B.json |
| [R-C 编织日合计](r0/check-C.json) | [通过](rverified/check-C.json) | trial-C.json |
| [R-D 鱼缸水温](r0/check-D.json) | [通过](rverified/check-D.json) | trial-D.json |
| [R-E 即时配色](r0/check-E.json) | [通过](rverified/check-E.json) | fixed-E.json |
| [R-F 采风地图](r0/check-F.json) | [通过](rverified/check-F.json) | trial-F.json |
| [R-G 摄影棚冲突](r0/check-G.json) | [通过](rverified/check-G.json) | first-G.json |
| [R-H 舞蹈班点名](r0/check-H.json) | [通过](rverified/check-H.json) | first-H.json |
| [R-I 翻卡](r0/check-I.json) | [通过](rverified/check-I.json) | trial-I.json |
| [R-J 音效试听](r0/check-J.json) | [通过](rverified/check-J.json) | next-J.json |
| [R-K 写作预览](r0/check-K.json) | [通过](rverified/check-K.json) | trial-K.json |
| [R-L 家谱](r0/check-L.json) | [通过](rverified/check-L.json) | next-L.json |
| [R-M 候补递补](r0/check-M.json) | [通过](rverified/check-M.json) | fast-M.json |
| [R-N 字幕文件](r0/check-N.json) | [通过](rverified/check-N.json) | trial-N.json |
| [R-O 电表差值](r0/check-O.json) | [通过](rverified/check-O.json) | trial-O.json |
| [R-P 价目表](r0/check-P.json) | [通过](rverified/check-P.json) | trial-P.json |
| [R-Q 价目表导出](r0/check-Q.json) | [通过](rverified/check-Q.json) | trial-Q.json |
| [R-R 跑步距离](r0/check-R.json) | [通过](rverified/check-R.json) | trial-R.json |
| [R-board 活动筹备看板](r0/workflow/board-browser.json) | [通过](rverified/workflow/board-browser.json) | board-v2 |
| [R-calc 印刷报价](r0/workflow/calc-browser.json) | [通过](rverified/workflow/calc-browser.json) | calc-v1 |
| [R-content Editorial desk](r0/workflow/content-browser.json) | [通过](rverified/workflow/content-browser.json) | content-v2 |
| [R-expense 公司费用报销](r1/workflow/expense-browser.json) | [通过](rverified/workflow/expense-browser.json) | expense-final |
| [R-holdout 印刷审批](r0/workflow/holdout-browser.json) | [通过](rverified/workflow/holdout-browser.json) | holdout-first |
| [R-leave 活动室借用审批](r0/workflow/leave-browser.json) | [通过](rverified/workflow/leave-browser.json) | leave-first |
| [R-list 个人读书清单](r0/workflow/list-browser.json) | [通过](rverified/workflow/list-browser.json) | list-v1 |
| [R-loan 设备借还](r0/workflow/loan-browser.json) | [通过](rverified/workflow/loan-browser.json) | loan-final |
| [R-proof Proof approvals](r0/workflow/proof-browser.json) | [通过](rverified/workflow/proof-browser.json) | proof-first |
| [R-receiving 采购收货与质检](r0/workflow/receiving-browser.json) | [通过](rverified/workflow/receiving-browser.json) | receiving-final |
| [R-repair 园区报修](r0/workflow/repair-browser.json) | [通过](rverified/workflow/repair-browser.json) | repair-v1 |
| [R-visitor 访客接待](r0/workflow/visitor-browser.json) | [通过](rverified/workflow/visitor-browser.json) | visitor-second |

## D　公开诊断

| 题目与首问 | 首次可见结果 | 定稿工作版与操作 | 本轮实测重点或未完成项 | 工作版就绪 / 首组断言（秒） | 现场 |
| --- | --- | --- | --- | ---: | --- |
| [D01 舞台座位图](initial/D01-0.json) | 中止 | [工作版](seedverify/D01-answer.json) · [操作](trialsverified/D01.json) | 两场同座隔离，重复占用和定向释放 | 14.28 / 1.57 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_7ad0d8) |
| [D02 样张批注](initial/D02-0.json) | 已出现原型 | [工作版](seedverify/D02-0.json) · [操作](trialsverified/D02.json) | 按比例缩放，换版隔离，隐藏及恢复批注 | 10.30 / 1.82 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_1dea21) |
| [D03 修图前后对照](initial/D03-0.json) | 中止 | [工作版](seedverify/D03-0.json) · [操作](trialsverified/D03.json) | 实测两侧像素，换源后配对，交换保留 | 6.71 / 1.53 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_bef846) |
| [D04 夜班工时](initial/D04-0.json) | 已出现原型 | [工作版](seedverify/D04-0.json) · [操作](trialsverified/D04.json) | 跨午夜按日切分，在实际日期扣休息 | 8.36 / 1.74 | — |
| [D05 播客选段](initial/D05-0.json) | 中止 | [工作版](seedverify/D05-0.json) · [操作](trialsverified/D05.json) | 重叠允许，实播两段，去重 7 秒 | 7.34 / 1.13 | — |
| [D06 攀岩私教排期](initial/D06-0.json) | 已出现原型 | [工作版](seedverify/D06-0.json) · [操作](trialsverified/D06.json) | 同教练或场地冲突，释放后复用 | 7.59 / 1.53 | — |
| [D07 面包配方](initial/D07-0.json) | 已出现原型 | [工作版](seedverify/D07-0.json) · [操作](trialsverified/D07.json) | 从 8 份按原基数换算 6 与 12 份 | 7.06 / 1.87 | — |
| [D08 拼箱运费](initial/D08-0.json) | 已出现原型 | [工作版](seedverify/D08-answer.json) · [操作](trialsverified/D08.json) | 改余分顺序，取消后采用，结清不变 | 7.41 / 2.11 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_7d84fc) |
| [D09 联赛积分](initial/D09-0.json) | 已出现原型 | [工作版](seedverify/D09-answer.json) · [操作](trialsverified/D09.json) | 积分及净胜，定向改分保留两场 | 8.44 / 1.86 | — |
| [D10 乐队歌单](initial/D10-0.json) | 已出现原型 | [工作版](seedverify/D10-0.json) · [操作](trialsverified/D10.json) | 同曲不同次，复制歌单再单独删 | 6.27 / 2.03 | — |
| [D11 茶叶分装](initial/D11-0.json) | 已出现原型 | [工作版](seedverify/D11-0.json) · [操作](trialsverified/D11.json) | 三包各 200 g，第二包只退回一次 | 5.30 / 2.17 | — |
| [D12 展览图录](initial/D12-0.json) | 中止 | [工作版](seedverify/D12-0.json) · [操作](trialsverified/D12.json) | 仅查看已发布版本，旧版恢复为新草稿 | 4.90 / 1.30 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_140436) |
| [D13 展会对账](initial/D13-0.json) | 需澄清 [答后中止](initial/D13-answer.json) | [工作版](seedverify/D13-continued.json) · [操作](trialsverified/D13.json) | 两边回查，保留 01 和 1，差异 CSV | 3.92 / 1.93 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_ee5bdf) |
| [D14 翻译词表](initial/D14-0.json) | 已出现原型 | [工作版](seedverify/D14-0.json) · [操作](trialsverified/D14.json) | 冲突取消无写入，保留原词再合并 | 3.57 / 1.91 | — |
| [D15 桌签排版](initial/D15-0.json) | 中止 | [工作版](seedverify/D15-continued.json) · [操作](trialsverified/D15.json) | 姓名缺失定位，同名只补打第二张 | 3.56 / 1.02 | — |
| [D16 双人评片](initial/D16-0.json) | 已出现原型 | [工作版](seedverify/D16-0.json) · [操作](trialsverified/D16.json) | 独立评委互盲，仅差值超过 10 标记 | 5.35 / 1.67 | — |
| [D17 礼盒组装](initial/D17-0.json) | 中止 | [工作版](seedverify/D17-answer.json) · [操作](trialsverified/D17.json) | 两种物料计量，按比例拆回并拒绝超拆 | 5.24 / 1.82 | — |
| [D18 宠物善后服务](initial/D18-0.json) | 中止 | [工作版](seedverify/D18-answer.json) · [操作](trialsverified/D18.json) | 五单八项，按尾号搜索，取消再采用 | 24.47 / 15.91 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_b0e43f) |

## G　随机开发

| 题目与首问 | 首次可见结果 | 定稿工作版与操作 | 本轮实测重点或未完成项 | 工作版就绪 / 首组断言（秒） | 现场 |
| --- | --- | --- | --- | ---: | --- |
| [G01 种植箱土量配比与补料](initial/G01-0.json) | 已出现原型 | [工作版](seedverify/G01-answer.json) · [操作](trialsverified/G01.json) | 算用量，确认才消耗余料 | 4.29 / 1.02 | — |
| [G02 木工板材开料图编辑器](initial/G02-0.json) | 已出现原型 | [工作版](seedverify/G02-answer.json) · [操作](trialsverified/G02.json) | 拖放预览，锁定和解锁后旋转 | 3.91 / 1.82 | — |
| [G03 独立游戏试玩缺陷协作板](initial/G03-0.json) | 已出现原型 | [工作版](seedverify/G03-answer.json) · [操作](trialsverified/G03.json) | 两人认领冲突，未结分值随复测变化 | 4.67 / 3.11 | — |
| [G04 社区修鞋铺维修工单与收款](initial/G04-0.json) | 中止 | [工作版](seedverify/G04-answer.json) · [操作](trialsverified/G04.json) | 定金与余款，插单附加费与按日结账 | 26.27 / 2.12 | — |
| [G05 墙地砖采购用量估算器](initial/G05-0.json) | 已出现原型 | [工作版](seedverify/G05-answer.json) · [操作](trialsverified/G05.json) | 排除一项仅改总计，零损耗重算 | 3.97 / 1.04 | — |
| [G06 钣金矩形件排样台](initial/G06-0.json) | 已出现原型 | [工作版](seedverify/G06-answer.json) · [操作](trialsverified/G06.json) | 零件拖放，启用吸附后双轴核对 | 4.79 / 1.89 | — |
| [G07 陶艺窑位协作台](initial/G07-0.json) | 中止 | [工作版](seedverify/G07-answer.json) · [操作](trialsverified/G07.json) | 位置与品类，封窑后拒移，重开保留 | 6.40 / 4.04 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_c270e9) |
| [G08 干洗店收衣取衣小ERP](initial/G08-0.json) | 已出现原型 | [工作版](seedverify/G08-answer.json) · [操作](trialsverified/G08.json) | 按件返工，定金只扣一次，禁止重复收款 | 10.45 / 2.00 | — |
| [G09 窗帘用料估算器](initial/G09-0.json) | 已出现原型 | [工作版](seedverify/G09-answer.json) · [操作](trialsverified/G09.json) | 逐项取整与精确合计分别核对 | 3.71 / 0.96 | — |
| [G10 样张批注台](initial/G10-0.json) | 中止 | [工作版](seedverify/G10-0.json) · [操作](trialsverified/G10.json) | 版本隔离，颜色筛选，归档仍可查 | 4.70 / 1.91 | — |
| [G11 观鸟样线记录协作板](initial/G11-0.json) | 已出现原型 | [工作版](seedverify/G11-answer.json) · [操作](trialsverified/G11.json) | 已审计数，关闭后拒收，待审保留 | 5.15 / 1.68 | — |
| [G12 小型民宿房态与结账台](initial/G12-0.json) | 中止 | [工作版](seedverify/G12-answer.json) · [操作](trialsverified/G12.json) | 两晚、定金、冲突和维护期 | 5.73 / 3.91 | — |

## H　内部留出，表中首次结果使用锁定版

| 题目与首问 | 首次可见结果 | 定稿工作版与操作 | 本轮实测重点或未完成项 | 工作版就绪 / 首组断言（秒） | 现场 |
| --- | --- | --- | --- | ---: | --- |
| [H01 纸箱体积重试算器](locked/H01-0.json) | 拒绝零长度，复制和排序变成追问 [答后记录](locked/H01-answer.json) | [工作版](afterverifiedseed/H01-answer.json) · [操作](afterverified/H01.json) | 复制后独立改价，双向排序保留原单 | 3.81 / 1.32 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_4b1eb4) |
| [H02 步道坡度剖面编辑器](locked/H02-0.json) | 本轮预算中止 [答后中止](locked/H02-answer.json) | [工作版](afterverifiedseed/H02-answer.json) · [操作](afterverified/H02.json) | 剖面拖动和约束，游标插值，刷新 | 3.15 / 1.75 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_c114ff) |
| [H03 口述史转写协作台](locked/H03-0.json) | 本轮预算中止 [答后中止](locked/H03-answer.json) | 未完成 | 缺分段转写协作与版本 | — | — |
| [H04 气球布置订单与用量结算台](locked/H04-0.json) | 已说配比和预占，仍是手填价格 [答后记录](locked/H04-answer.json) | 未完成 | 配比、预占与结算未串联 | — | — |
| [H05 调料开封效期盘点](locked/H05-0.json) | 仍只提供名称和手填到期日 | [工作版](afterverifiedseed/H05-answer.json) · [操作](afterverified/H05.json) | 开封推算、筛选、完成和恢复 | 3.05 / 1.95 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_c7453c) |
| [H06 发光字排布总宽核算器](locked/H06-0.json) | 本轮预算中止 | [工作版](afterverifiedseed/H06-answer.json) · [操作](afterverified/H06.json) | 拖动改间隔，吸附不改旧间距 | 2.94 / 1.88 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_b44b6a) |
| [H07 社区剧社排练出勤协作台](locked/H07-0.json) | 仍无必到名单和版本 | 未完成 | 缺必到名单和排练版本 | — | — |
| [H08 搬家订单调度结算小ERP](locked/H08-0.json) | 已说冲突条件，仍无人员和车辆排班 [答后记录](locked/H08-answer.json) | [工作版](afterverifiedseed/H08-answer.json) · [操作](afterverified/H08.json) | 共享人员与车辆，定金和分次收款 | 6.12 / 3.58 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_42d295) |
| [H09 换季衣物装箱标签小工具](locked/H09-0.json) | 能建两个 A-03，缺标签 | [工作版](afterverifiedseed/H09-answer.json) · [操作](afterverified/H09.json) | 组合标签，搜索和修改只更新原箱 | 2.12 / 1.92 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_2d486b) |
| [H10 车床切削参数核算台](locked/H10-0.json) | 拒绝零值与 21 次，复制参数变成追问 [答后记录](locked/H10-answer.json) | [工作版](afterverifiedseed/H10-answer.json) · [操作](afterverified/H10.json) | 边界拒绝，剪贴板替身成功和拒绝 | 2.03 / 1.01 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_6ca496) |
| [H11 桌游店跑团开团排期板](locked/H11-0.json) | 本轮预算中止 [答后中止](locked/H11-answer.json) | [工作版](afterverifiedseed/H11-answer.json) · [操作](afterverified/H11.json) | 冲突和限额，同名定向退出与补位 | 2.68 / 1.48 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_e0532c) |
| [H12 家电清洗服务派工与收款小ERP](locked/H12-0.json) | 已答身份与收款仍重问 [答后记录](locked/H12-answer.json) | [工作版](afterverifiedseed/H12-answer.json) · [操作](afterverified/H12.json) | 按人领料收款，完工旧单算毛利 | 4.60 / 4.64 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_7e0829) |

## X　补充开发，不计入原计划

| 题目与首问 | 首次可见结果 | 定稿工作版与操作 | 本轮实测重点或未完成项 | 工作版就绪 / 首组断言（秒） | 现场 |
| --- | --- | --- | --- | ---: | --- |
| [X01 家庭常备药效期看板](xfirst/X01-0.json) | 已出现原型 | [工作版](seedverify/X01-answer.json) · [操作](trialsverified/X01.json) | 分房筛选不改数量及日期基准 | 5.67 / 1.27 | — |
| [X02 手冲咖啡萃取参数对比台](xfirst/X02-0.json) | 已出现原型 | [工作版](seedverify/X02-answer.json) · [操作](trialsverified/X02.json) | 滑杆与输入同步，两套参数对比 | 2.31 / 1.18 | — |
| [X03 录音棚曲目制作协作板](xfirst/X03-0.json) | 已出现原型 | [工作版](seedverify/X03-answer.json) · [操作](trialsverified/X03.json) | 按人筛选与工作量，超量可提示 | 4.07 / 1.95 | — |
| [X04 手工皂小作坊订单生产收款台](xfirst/X04-0.json) | 中止 | [工作版](seedverify/X04-answer.json) · [操作](trialsverified/X04.json) | 预留和收款，余款优先，已付不变 | 6.42 / 2.39 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_ee0df3) |
| [X05 家用车保养加油台账](xfirst/X05-0.json) | 中止 | [工作版](seedverify/X05-answer.json) · [操作](trialsverified/X05.json) | 同日里程，保养重置，删除首条重定基准 | 6.59 / 1.58 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_3927ab) |
| [X06 刺绣针迹路径编辑器](xfirst/X06-0.json) | 已出现原型 | [工作版](seedverify/X06-answer.json) · [操作](trialsverified/X06.json) | 点线与分色计量，撤销重画 | 4.45 / 1.43 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_cdae88) |
| [X07 植物标本标签数字化协作台](xfirst/X07-0.json) | 需澄清 | [工作版](seedverify/X07-answer.json) · [操作](trialsverified/X07.json) | 认领后锁定，定向退回，原记录保留 | 5.16 / 5.07 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_fa15bc) |
| [X08 小花店订单备料收款小ERP](xfirst/X08-0.json) | 需澄清 [答后记录](xfirst/X08-answer.json) | [工作版](seedverify/X08-answer.json) · [操作](trialsverified/X08.json) | 缺料整单拒绝，预留、结清、双下限 | 7.72 / 6.89 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_c3ad39) |
| [X09 腌菜盐度配比记事](xthird/X09-0.json) | 需澄清 [答后记录](xthird/X09-answer.json) | [工作版](seedverify/X09-answer.json) · [操作](trialsverified/X09.json) | 盐度上下限，同批追加保留原投料 | 5.92 / 1.13 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_f81803) |
| [X10 簇绒地毯配色点位台](xthird/X10-0.json) | 已出现原型 | [工作版](seedverify/X10-answer.json) · [操作](trialsverified/X10.json) | 点色、整笔撤销、重做、裁切恢复 | 2.95 / 2.08 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_e8043b) |
| [X11 天文观测夜协作板](xthird/X11-0.json) | 需澄清 | [工作版](seedverify/X11-answer.json) · [操作](trialsverified/X11.json) | 岗位限额，交换需批准，锁定后保留 | 4.94 / 1.92 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_ba0b42) |
| [X12 单车维修工单与配件账台](xthird/X12-0.json) | 需澄清 | [工作版](seedverify/X12-answer.json) · [操作](trialsverified/X12.json) | 库存和工时，未确认前只收检测费 | 4.72 / 2.86 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_6d4f05) |

## Y　二次取样，首测 0/4

| 题目与首问 | 首次可见结果 | 定稿工作版与操作 | 本轮实测重点或未完成项 | 工作版就绪 / 首组断言（秒） | 现场 |
| --- | --- | --- | --- | ---: | --- |
| [Y01 同行花销清分小工具](postrun/Y01-0.json) | 答后超额 [答后中止](postrun/Y01-answer.json) | [工作版](afterverifiedseed/Y01-answer.json) · [操作](afterverified/Y01.json) | 分摊建议，作废需理由，保留历史 | 3.70 / 2.19 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_e5a2e3) |
| [Y02 小型活动室疏散路线标注器](postrun/Y02-0.json) | 能画线，缺端点和限长 [答后记录](postrun/Y02-answer.json) | [工作版](afterverifiedseed/Y02-answer.json) · [操作](afterverified/Y02.json) | 半米坐标、端点、总长预警与筛选 | 3.43 / 2.41 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_9985ab) |
| [Y03 社区菜园轮值养护协作板](postrun/Y03-0.json) | 岗位表缺日期时段 [答后记录](postrun/Y03-answer.json) | [工作版](afterverifiedseed/Y03-answer.json) · [操作](afterverified/Y03.json) | 按时段认领、冲突、转交、缺席 | 4.38 / 2.81 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_7f7092) |
| [Y04 旧衣回收分拣结算小ERP](postrun/Y04-0.json) | 答后超额 [答后中止](postrun/Y04-answer.json) | [工作版](afterverifiedseed/Y04-answer.json) · [操作](afterverified/Y04.json) | 称重、分级、出库和分次收款 | 4.25 / 2.62 | [试用](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_04035e) |

X01、X02 和 H05 各取归档首份声明，未复用当时退回长流程的后续 10、9、10 次回答。这些尝试仍计入用量。回放通过只能证明目前能处理该声明。H03、H04、H07 保持未完成。

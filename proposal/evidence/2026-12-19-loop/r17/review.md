结论：4项确定问题（含错选与升级阻塞），2项推测。
【确定问题】
1. 筛选/审核与详情失步
依据：filter只重绘items，draw未核selected在matches。
反例：开A详情→搜仅B或待审核批A，左剩B/0条，右留A详情及写钮，同名易误改。
修改：matches不含selected时静默关详情不抢焦点。
2. 下轮升级哈希失效
依据：workspaceSource把date?.id拼在workspaceBrowser(后，sameStarterScript对后段哈希查固定集。
反例：日期列名不同哈希各异，下轮误判手改拒升级。
修改：运行时由view推surface或校验前剥末行参数。
3. 跨项目硬编码与空引用
依据：approval/stateLabel写死'已通过'；create未判空取fields；mine未验actorId。
反例：英文/已审核无待审核；无create抛TypeError。
修改：由非删除布尔flag识别走t()；?.fields??[]；mine验actorId。
4. 筛选空态误导与动作丢焦
依据：筛选空态显「这里还没有记录」无重置；提交后refresh(focusDetails=false)重建DOM。
反例：详情键盘回复丢焦body；待审核无项困0条。
修改：加「显示全部」；重绘按触发源回焦。
【推测】
- 缺linked-surface.js且未测日期列：dateBadge若调私有函数报错；英文month+' /'歧义且日期重复。
- 缺基础CSS：1280px分栏长卡.buttons居中偏离顶，write-record无悬停态。

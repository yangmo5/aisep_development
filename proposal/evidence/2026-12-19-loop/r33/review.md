结论：5个影响任务的确定问题与2项推测，测试未覆盖。

【确定问题】
1. 自动双选删项锁空选（compareVisible）：自动双选置choseComparison，删项误调rememberComparison存[]。反例：未手选删默认两项再新增/刷新，误认主动空选不再对比（删一项钉死单条）。
2. 筛选清空留幽灵项与错焦（clear）：未像check.onchange移!inView项即focus首项。反例：选A/B后搜C隐藏再清空，A/B仍可勾且焦点跳A；0可用项失焦。
3. 数值/空选被trialView错卡（show/draw）：numbers与空选在轮询和trialView.ok后，draw不隐藏按钮且showNumbers未存。反例：数值态遇轮询停滞且按钮藏1.5s；切图异常退回表仍显「查看数值」；空选异常报错；刷新回图。
4. 无关重绘毁建图表（compareVisible/show）：redraw重建picker（按钮初态hidden），show恒clear毁建iframe。反例：改未选项、新增或搜索未变已选，每步致图表重载闪烁与按钮抖动。
5. 首屏假柱图与窄栏割裂（art/css）：hasRows&&!compare让假柱图常驻；窄栏换行因margin-left:0致「清空选择」贴左。反例：空选仍见柱图挤首屏；上限2且≥3条首屏禁用其余项，键盘换选须先取消。

【推测】
1. 跨身份串选：若formKey不含身份，切身份会串选或串空选。
2. 空态与横滚：若rows初为[]会误清缓存；若wrap无tabindex="0"，多列难键盘横滚。

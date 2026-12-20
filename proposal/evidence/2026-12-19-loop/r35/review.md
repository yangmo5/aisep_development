结论：支持allocation旧版回看与事件回复，但有历史误导、漏采、遮蔽和缓存隐患。
确定问题：
1.历史误导与错配(conversation-content.js)：adjustmentReply用现时语气且硬编码业务词。反例：V2设perUnit箱/12、V3改盒/6，V2仍称“每箱按12换算”；排班union说“选两段音频”；group:'华东区'说“选位置/场次”。
2.漏采与缺校验(workbench-sources.mjs)：限rule单键且===true，未拦空串/size=0。反例：{reverseView:true,group:'晚场'}、含inTransit或{sum:false}均漏；group:''/size:0出“加好了「」/按0换算”。
3.分支遮蔽(conversation.js:1033)：if(adjustment)先于else if(publication)，吞掉p.answer及后续分支。
4.缓存隐患(conversation.js:8)：?v=20261216work增导adjustmentReply未升版，命中旧缓存报错。
5.测试缺口(check-grid.mjs)：仅测单步reverseView与旧前缀，漏测V3覆盖、刷新、英文和切视角后看历史。
推测/待核对：
1.business-versions.mjs仅放行interaction/allocation，他类surface规格将漏调describe。
2.studio.js仅改1358行，他处/英文是否露rN待查；3、4触发面取决于前文并存字段与缓存策略。

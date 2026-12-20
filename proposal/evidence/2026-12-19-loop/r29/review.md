结论：核心隔离成立，有四类确定问题与三项推测。
确定问题：
1.错误状态：handoff-view.js对所有error硬拼提示（登记加「换码」，领取按实时draft.code判重），反例：0099遇网络错误导换码；错码改填已领0037未提交，重渲染误报「已领」。登记用crypto.randomUUID()经process-editors.mjs交付，非localhost HTTP提交抛TypeError无提示。前端.trim()但keyed-handoff.mjs原串判重：接口写' 0037'与'0037'并存，前者不可领。
2.跨身份：UI未显claimant，登记员不知谁领走；handoff-readback.mjs与单测未测越权（owner调redeem、receiver调issue被拒）。
3.交接：handoffGuide含recipient label但redeem不验人（登「收件人=张三」，李四照领）；未提大小写（A007输a007拒）；surface.mjs限2动作，错登无法作废。
4.误套：unified-intake.mjs将handoffGuide置flowGuide前，易误套①本人核验②免登录核销（未说须登录）③同角色/前台核销（禁owner调redeem）④自动发码或借还。

推测：
1.error未绑身份键（drafts/last有），宿主切身份不清会串错。
2.未领用claimant:''，actorId为空会泄待领码。
3.redeem用when({hasKey:target},...)，若为蕴含，缺码靠update兜底。

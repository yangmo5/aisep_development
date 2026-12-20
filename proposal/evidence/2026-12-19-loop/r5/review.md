【确定问题】
1. 首轮与二次实践混写（丢依据、版本不一致）
依据：collection-intake.mjs:118,183-187首轮按初选提示记meta.practices，编译无重调即重选（仅记id）；conversation.mjs:466-471覆写冻入sourceBundle（测试91-94）。
反例："随手记"首轮无money-boundaries，编出money冻为pin，未重验且与meta冲突；"价格清单"首轮注入，编非money即移出，丢首轮hash。
2. 并列否定反转且漏滤（决定失真）
依据：template-aliases.mjs:93-110先吞首个否定+能力词致后项失前缀；非白名单修饰词漏excluded使rag.mjs:169失效。
反例："不要登录和回复的帖子板"得" 和回复的帖子板"、仅排login，回复成正向且不滤posts-and-replies；"帖子，不要评论和回复"漏replies；"无需管理员审核的留言板"清空。
3. 未明确启用仍重选（边界失守）
依据：index.mjs:4646,4650仅拦useTemplateDefaults===false，conversation.mjs:1002,811仍置true。
反例：省略该项交"随手记"仍重选改来源包。
【推测】
- practices.mjs:41含"只看/仅看"（"默认只看未完成"），若selection()无过滤会混筛选与权限。
- 上述1002行未判首轮，零命中未安装时后续轮或误重选。
- conversation-drafts.js仅open()重建时并发或乱序。

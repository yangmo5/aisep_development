结论：6处确定缺陷可致不公或误记分，修前勿跑（A=Studio、D=Direct）。

确定问题
1. 截断双标（studio/direct）：??30000违背“已知token”；D第10条即abort，A第11次前才截，流式丢用量、超时未置cut。反例：D第10轮写文件即掐断实得9轮；A流式/在途各虚扣3万早停。
2. 缺用量失真（direct/score）：input+output使null+null=0、500+null=500；score单值tokens漏部分缺失且不计missing。反例：全null记0；3次缺1次藏缺或丢已知。
3. 匹配丢问题（run）：pair仅比answers丢questions，无视超时与>4题。反例：分问删单与负库存，同答“不允许”判same跳过匹配；否则拼裸答案失指代。
4. 问答双标（run/direct/studio）：人答360s，D外层仅+300s；A仅if处首轮卡且计启浏览器。反例：D跑160s等答355s被SDK掐断；A二轮追问退出，D拿fallback续跑。
5. r与脏写（run/studio）：r喂faults改产物违背“仅修驱动”且缺预算对称约束；open离线直连原目录。反例：main试用经cpSync污染c与复验，D无污染。
6. 计分与并发（score/run）：未禁空condition混算，首笔反例未过仍计revision；4并发隔400ms违背交替先启。

推测（缺源码）
未见change/base及UI/适配器，A的check/textarea/传questions、D的selected:[]与试用是否拷目录，可能单侧报错或脏写。

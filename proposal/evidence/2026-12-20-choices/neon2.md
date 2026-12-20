结论：单全量表下核心逻辑无误禁，但视图绑定、隐藏键、互斥余量与同步有实锤缺陷。

P0 视图覆盖（误禁+失效）
反例：inputPickers的bySource后覆前且未排scoped/hierarchy/过滤表；同源有后置子表时表外合法项被误禁，前两类又被linkedChoices滤出views致提示全失效。
修正：两处均排上述表，优先allRows+unpaged。

P1 绑定键割裂（漏提示）
反例：行动作from!=to因键入bound致addPair漏判，仍可选自身；关联新建link.inputId移出fields，满额父项被issue跳过，提交才拒。
修正：按target[source.key]前置查blocked并禁选互斥项。

P1 互斥死胡同与空表
反例：distinct仅1可用项不触full，选后卡死；0行提交才报。
修正：0行或互斥并集<2前置禁提交。

P2 漏覆盖与文案/同步
guard漏+1<=、gt/gte、input==key，sharedLimit漏lt，selectedColumn缺?.；full/报错/脚注仍写“已达上限”，改文案须同步并标“可见”；checkChoices应入editor回调。

缺上下文：缺controls.editor/exampleInput/recordColumns，需核：①草稿为已禁/删值且仅1可用项时select与shown是否脱节锁死；②后者是否改计数列。

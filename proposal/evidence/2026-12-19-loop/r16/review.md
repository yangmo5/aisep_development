确定问题：
1. 发布缺服务端/交错/父子（publication-checks:94）：只查按钮，未对同行/审者直调POST，未测待审删/删后审与回复；indexOf未判-1误删末项。例：服务端漏author校验仍过。
2. 同父子与等式（compiler:422、target:80、workspace-app:65）：等式限左右序，未绑!p.flag1于同p；不查q1/add1却称藏关联。例：q1两some分查父键与未删，存他父仍泄回复。
3. 历史账号与扩列（backup:125）：未核V2角色兼容V3，检查只用新号；仅允bool扩列，与extensions:51的author:''冲突。例：V1→V3同增两列必拒；改角色名旧号失权。
4. 预演源分裂（delivery:329、deployment:524）：构建取listRuns前驱，部署取已装前版；非确认源静默返空且bundle.hash缺空判。例：V3a已验未装再发V3b，仅迁V3a→V3b败。
5. 停写未核活库（deployment:546、backup:133）：stopped传finalCopy，变更检测自比恒假，漏活库误写；workspace空则跳账号与写变更检。

推测：V3入listRuns重跑或致前驱失配；space.id严等或漏后缀；删展开项不清selected留add1。

改动与回归：
- 检查补同行/审者POST拒写、待审删/删后审、同题两父+回复及V2真号升级；
- 双向等式，绑q1同p的!p.flag1并让add1拒已删父；
- 统一前驱，严检确认包与旧角色，停写比活库与finalCopy。

结论：核心逻辑（打包短路保首败、静默截断、≤8不变、查询actorId放宽）合法场景正确，但有3项缺陷与风险：

1.[确定] compileDraft会抛错：违背只返diagnostics约定；含denialMessages且guard为null、非数组、全null或失配时，firstDenial直接throw。修复：失配返null并记diagnostics。

2.[确定] >8条与schema失配：含message:""时，≤8由!msg跳过，>8因??null留""致校验失败；guardEntries>33超max:33。修复：改g.message||null，显式处理>33。

3.[确定/风险/缺资料] 读回漏角色与待核项：[确定]仅取allowed单角色，交接方未发言、仅denied或多角色仍漏读回。[风险/缺资料]缺role-audience/求值器/下游代码，未证：(a)readers空传null遇actorFields阻塞；(b)33层if超深度；(c)下游仍用ID_PATTERN验查询actorId。修复：纳入denied主体并补测(a)-(c)。

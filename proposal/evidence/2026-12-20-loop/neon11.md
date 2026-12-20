高影响缺陷
1.展开断链：expanded走目录，clarify仍拦ask/grid/旧问；再返decisions丢参考且跳校验。复现：缺行列grid。修：禁旧问或放行，补验并传参考。
2.答后绕目录：decision走openPrompt，丢schema/style/peerReview且参考空。复现：审批可见问后答。修：走目录或补传。
3.normalize误拒：requestsRedemption非handoff即拒，首调无法返。复现：交接返ready。修：放行首调结果。
4.releaseQuestion抢跑：先于首调漏他问；followup判asked!==text易复问。复现：发布与他歧义。修：禁抢跑，按ID判重。
5.解析过脆：缺unsupported；ready:false/空白差致source返null，单字反过审。复现：差换行。修：补退出，归一化限长并检options。
不确定（缺collection-intake等）：1)展开二跳、normalize/intent先后及null回退；2)重启恢复多题及无asked展开态；3)实践跨语匹配、多跳计量与版本。

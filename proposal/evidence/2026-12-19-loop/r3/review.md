结论：以下3个确定反例均须后端校验。
1.旧版误认(project-lifecycle.mjs:476)：deployment未绑published的runId/attempt/planHash与产物哈希，去businessReadback仅核预览buildHash。反例：旧r1在跑，同输入r2发布仍返true误开旧版。修法：回执存上述项、产物摘要与source，后端同检。
2.证据靠UI(direct-release-compiler.mjs:714)：仅Studio用revision>body.workingRevision刷新。反例：漏传(2>undefined)、回退或直调actReleaseReview跳过。修法：移入该函数，服务端旧修订!==即刷，门禁复核。
3.范围错译(requirements-release.js:18-55)：literal未分谓词/值位；group未短路且仅括直子any/all，命中藏DSL。反例：open==true译「公开=全部记录」；all([any([A,B])])合C成「A或B且C」；any([A,true])未短路。修法：值位布尔译是/否，短路吸收元，展平单元素组加括号。
确定(publication-record.mjs:127)：undefined键(development-task-graph.mjs:24)经JSON丢键误拒，单测仅structuredClone；剔键测JSON。
推测(business-release.mjs:53)：serviceHash未核磁盘可脱节；无补零时>误判rev_10>rev_9。

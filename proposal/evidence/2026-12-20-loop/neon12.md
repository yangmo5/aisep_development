结论：3个高影响问题，暂不宜合入。
1. 宽条件误放行（新）：flagOf未查source及if单键条件，prefix对照行已是false；unpin改id==target||pinned==true全清同before而误过。
2. 逆禁令挂来源（新）：namedInverse仅查来源含label，无视否定/改口且直赋sourceRefs；“置顶后不可取消置顶”且留unpin仍补allowed例。
3. 旧项目先落盘（新触发已有机制）：prepareProcessReview预检开补例，projection.added>0旧项目即调projectOperationCapabilities写工作版；弃稿留变更，compileDirectReleaseContract仍拒。
未提供材料：planLinkedRecords、actReleaseReview、preflight。
最小修复：flagOf验单键等值并测另行true不变；namedInverse拦否定/改口且区分系统来源；依赖补例延后落盘。
测试：宽条件unpin拒、禁令原话拒、旧项目不改working.hash且直出仍拒。

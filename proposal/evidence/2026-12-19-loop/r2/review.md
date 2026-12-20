1. 竞态错停且最终备份未验（确定）
依据：project-generated-application-deployment.mjs L555停旧版后L454才备份复检；application-upgrade-backup.mjs L91只验临时快照，最终backup未验恢复与integrity_check。
反例：预演后停前新写入→已停：①坏数据L458裸抛无报告；②L459败不回起、覆写报告，lifecycle-labels.js L73仍报“已保留运行版”；③backup坏不可恢复。
修复：切库前对backup验restoreUpgradeCopy；复检入preflight（读backup、独立报告）；停后败回起，否则换错码。

2. 缺author漏检归属（确定）
依据：workspace-draft.mjs L60/66(ownerOnly)需author，observeWorkspace L68仅Object.hasOwn才验。
反例：upgrade-decision.test.mjs L16删records[0].author仍过，漏报DEPLOYMENT_OWNER_UNRESOLVED。
修复：传requireAuthor；启用或同表含author缺键拒（兼容无track）。

3. 窄哈希漏检静默改写（确定；凭据列推测）
依据：L54/62只哈希aisep_auth_users 4列和entity_work_rN 2列。
反例：若有密码哈希列（推测）或他表，新版篡改过L99，旧版改漏L100。
修复：按expected全表及table_info全列排序哈希。

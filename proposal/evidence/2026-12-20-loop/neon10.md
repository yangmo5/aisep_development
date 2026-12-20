结论：需修正。同名按内部键区分、不猜普通文本成立；3处反例，快捷动作与选择元素证据不足。

1. 跨角色外键泄内码（新）：recordColumns先按可见表过滤再求源，无参与者单表跳过。例：仅见checks不见units，缺references直显UUID。改：全量单键查源、仅写可见表（无命中显不可见），单表也执行。
2. 人名列漏译/泄内码（新+旧）：仅含非actorColumn才设peopleColumns与owners；旧author缺键返原值。例：仅creator时caption返空致搜/显漏译，缺键露内码。改：actor非空补owners、caption含该列，author缺键返不可见。
3. 删目标阻塞失效（旧）：blocker仅行存在才校验。例：可见目标被删返null仍标actionable。改：table&&!row判阻塞。

证据不足：未附go/eligible/actionButton/feedbackContext及筛选/编辑/visibleChildren/lookupFor，快捷动作（未传inputId、刷新/删目标）、选择元素、明细元数据与多引用待核。

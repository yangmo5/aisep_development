结论：选中绑真实主键且无越权，但有4处确定问题，无法一致（lr=linked-records.js，app=workspace-application.mjs）。

确定问题与反例：
1. 成品口径分裂（lr:250 vs app:315-320）：lr按主标题分组；app按非布尔列JSON分组，review强覆写#i（lr需f1）。反例：同标题不同正文/状态，Studio标“同名记录 1 / 2”，成品不标。
2. 顺序倒挂（app:311,315-320；lr:239,250）：app倒序展示却正序编号；lr按original.rows非展示序，check-surface.mjs:107用.sort()掩盖。反例：成品依次建同项A、B，顶B标2/2、下A标1/2。
3. 整数主列露键失标（lr:237,247）：integer主列baseTitle拼主键，致247行隐藏失效。反例：无文本列、“数量 5”UUID表，露UUID且不标同名。
4. 详情与跨身份（lr:421-426,250）：仅!child挂.lr-same（有date脱离标题）；按当前身份编号。反例：①child=true失标；②管理员见[甲1,乙1,甲2]、甲见[甲1,甲2]，甲2分标2/2与3/3，跨人指错且删前项漂移。

选中与推测：
- 确定：lr:202与app:308均绑真实key，操作不错绑。
- 推测（缺上下文）：①lr:200用recordName未传matches，选区或难辨同名；②lr:258的title若复用与拆行割裂；③筛选剩1条仍显2/2易误导。

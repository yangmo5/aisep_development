# frame 独立试用记录勘误

**本次运行中断（blocked）。** 原始停点为 `other-identity`，原因为 `run-error`。项目 `p_20261222_00c4f7`，隔离 Chrome 桌面 1440×900，端口 4385。

## 计划核对

复核空框数、两组四边用料、另一身份及重载。

## 已实际执行

界面显示“请填写框数”。首笔用 Enter 得 3.84 米，第二笔用鼠标得 5.00 米。两次 calculate 均成功，页面随后查询到 1、2 号记录。

## 脚本限制和未测项

提示匹配规则漏掉“请填写框数”，原始 false 是误判。身份脚本找“画框师傅乙”，可见菜单使用姓名和角色。脚本停在 other-identity，本次没有完成切换或重载。

[原始浏览器记录](browser.json) · [原稿存档，覆盖说明已由本页勘误](acceptance.original.md) · [后续独立验收](../acceptance.md)

[00-initial.png](00-initial.png) · [01-invalid-missing-count.png](01-invalid-missing-count.png) · [02-first-3-84m.png](02-first-3-84m.png) · [03-second-5m.png](03-second-5m.png)

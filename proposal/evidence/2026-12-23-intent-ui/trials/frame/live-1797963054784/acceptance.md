# frame 独立试用记录勘误

**本次运行中断（blocked）。** 原始停点为 `invalid`，原因为 `missing-page-response`。项目 `p_20261222_00c4f7`，隔离 Chrome 桌面 1440×900，端口 4385。

## 计划核对

用空框数检查拒绝，再验证两笔计算、切人及重载。

## 已实际执行

初始页和一次空框数操作。脚本等不到写响应，停在 invalid。整次运行只有 caps 和 latestResult 各一次，未发 command。只有初始图，未留到拒绝图。

## 脚本限制和未测项

脚本误以为无效输入也有服务响应。当时没有完成计算、切人和重载。

[原始浏览器记录](browser.json) · [原稿存档，覆盖说明已由本页勘误](acceptance.original.md) · [后续独立验收](../acceptance.md)

[00-initial.png](00-initial.png)

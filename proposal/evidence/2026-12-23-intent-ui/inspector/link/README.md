# React 项目链接定位验收

本目录记录 `?project=<remoteId>` 的隔离 React 回放。页面使用源码实时 `esbuild` 打包到内存，浏览器离线运行，接口只允许项目列表、工作台和对话的 GET。脚本没有启动 Studio、访问 4383/4385、调用模型或发送业务写请求。

重放命令如下。

```powershell
node proposal/evidence/2026-12-23-intent-ui/inspector/link/link-replay.mjs
```

报告位于 [report.json](./report.json)。

## 截图

- [1440 × 900 精确 remoteId 打开](./screenshots/link-open-1440x900.png)
- [1440 × 900 切换后晚到列表](./screenshots/manual-switch-1440x900.png)
- [1280 × 800 精确 remoteId 打开](./screenshots/link-open-1280x800.png)
- [1280 × 800 切换后晚到列表](./screenshots/manual-switch-1280x800.png)
- [1280 × 800 未知链接提示](./screenshots/unknown-link-1280x800.png)

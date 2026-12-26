# React 工作台真实启动链诊断

本记录只做本机启动链核对和 GET 读取。没有启动服务，没有运行 Chrome，没有向 4383 或 4385 发送 POST、PUT、命令、批准或模型请求，也没有修改生产代码、本地配置或用户数据。

## 结论

当前无需启动 4386 代理。直接打开 `http://127.0.0.1:4385/` 就能同时看到新版 React 工作台和 4385 自己的 Kernel 工作台 API。React 使用相对路径访问 `/api/projects`、`/api/projects/:id/requirement-space/workbench` 和 `/conversation`，所以同源打开 4385 会读取 4385 的合成项目。

从 4383 打开 React 时，页面会读取 4383 绑定的数据根。它不会读取 4385 的项目。将 4383 的页面与 4385 的 API 跨源拼接也不成立，因为 Kernel 服务会校验本机 Host、Origin 和跨站请求标记。

## 当前监听实例

### 4383

- 进程为 Vite `vite.js --host 127.0.0.1 --port 4383 --strictPort`，PID `211868`。
- 根目录是 `code/studio-prototype`，使用现行 `vite.config.mjs`。
- `vite.config.mjs` 的 `local-studio` 插件挂载 `local/kernel-service.mjs` 和本地构建服务。Kernel 服务强制使用 `AISEP_STUDIO_TRIAL_BACKEND=kernel`。
- 当前进程的启动父命令显式设置了 `AISEP_STUDIO_DATA_DIR=E:\AISEP_New\tmp\design-review\studio`，再运行 `npm run dev -- --host 127.0.0.1 --port 4383 --strictPort`。
- GET `/` 返回 `AISEP · Studio`，带 React 入口。
- GET `/api/projects` 返回 4 个 Kernel 项目，当前首项为 `p_20261222_c9abd7`「留言墙」。
- GET `p_20261222_c9abd7/requirement-space/workbench` 和 `/conversation` 都返回 200，分别有 Kernel 工作版和 2 个轮次。

### 4385

- 进程为 `proposal/evidence/2026-12-23-intent-ui/studio-launch.mjs serve ee1d3fd6-7444-45a4-a1af-f8f5060f7851`，实际 PID `210504`。
- 启动记录中的精确命令参数是 `serve ee1d3fd6-7444-45a4-a1af-f8f5060f7851`，实例 ID 以 [studio-process.json](../studio-process.json) 为准。
- 启动器将 Vite 根设为 `code/studio-prototype`，移除普通 `local-studio` 插件，改挂 `intent-ui-isolated-studio`。该插件挂载 `studioKernel({ dataRoot })` 和本地发布服务。
- 数据根固定为 `E:\AISEP_New\tmp\intent-ui\studio`，后端固定为 Kernel，Vite 关闭 HMR 和文件监听，端口固定为 4385。
- GET `/` 返回同一个 `AISEP · Studio` React 页面，GET `/api/projects` 返回 8 个合成 Kernel 项目。
- 当前首项为 `p_20261222_688b56`「实验室仪器预约」。GET 该项目的 `workbench` 和 `conversation` 都返回 200，工作版为 V1，轮次状态为 `clarification`、`prototype`。
- GET `/__intent-ui-instance` 返回实例标识和数据根对应的隔离启动记录。诊断时返回的 `writesInFlight` 为 3，这来自当时已有实例活动，本次诊断没有产生写请求。
- `/api/health` 在该隔离 Vite 实例上返回 404。它不是 `node code/studio.mjs` 暴露的标准 Studio health 路径，不能用该路径判断 4385 是否在线。

## React 到 API 的实际路径

1. [index.html](../../../../code/studio-prototype/index.html) 加载 `src/main.jsx`。
2. [App.jsx](../../../../code/studio-prototype/src/App.jsx) 启动后调用 `GET /api/projects`。
3. [kernel-client.mjs](../../../../code/studio-prototype/src/kernel-client.mjs) 只使用相对 API 路径，并把返回的 `trialBackend=kernel` 项目合并到左侧项目列表。
4. [useKernelProject.js](../../../../code/studio-prototype/src/useKernelProject.js) 对选中的远程项目调用 `GET /requirement-space/workbench` 和 `GET /requirement-space/conversation`。
5. 试用页面随后对同一项目的 Kernel 路径发起查询或命令。页面所在 Origin 必须与服务保持同源。

4385 的 `/api` 路径最终进入 [local/kernel-service.mjs](../../../../code/studio-prototype/local/kernel-service.mjs)，它嵌入 [agent-v1/server/index.mjs](../../../../code/agent-v1/server/index.mjs) 的现有 `createApp` 和 Kernel 试用服务。这里没有单独的 API 翻译层。

## 默认项目和打开方式

- [model.mjs](../../../../code/studio-prototype/src/model.mjs) 的初始状态包含 3 个浏览器本地样例，类型是琴房、留言板和折扣计算器。这些项目没有 `remoteId`，左侧会标成「样例」。
- [App.jsx](../../../../code/studio-prototype/src/App.jsx) 在 HTTP 页面首次没有 `aisep.studio.design.4` 本地状态时，先加入一个空白 Kernel 欢迎项目。
- API 返回后，[mergeProjects](../../../../code/studio-prototype/src/kernel-client.mjs) 会加入远程 Kernel 项目。如果这个空白欢迎项目仍未编辑且 API 有项目，页面会自动选中 API 返回的第一项并移除空白欢迎项。
- 因此，干净的 4385 Origin 最终会打开当前 API 首项「实验室仪器预约」，干净的 4383 Origin 最终会打开当前 API 首项「留言墙」。已有浏览器本地状态会保留此前的当前项目，之后可从左侧「最近项目」或搜索中选择远程项目。
- 当前 React 没有按项目 ID 解析的 pathname 或 query 路由。`http://127.0.0.1:4385/` 是可操作入口，具体项目通过 API 列表和左侧选择打开。`/api/projects/<id>/requirement-space/workbench` 是只读 JSON 接口，不是项目页面 URL。

## 可操作路径

当前 4385 已在运行时，内置浏览器直接打开下面的 URL 即可进入真实新版 React 和同源 4385 API。

```text
http://127.0.0.1:4385/
```

后续若 4385 停止，已有隔离启动命令是下面这条。本次没有执行。

```powershell
node proposal/evidence/2026-12-23-intent-ui/studio-launch.mjs start
```

单独在 4386 运行 `npm --prefix code/studio-prototype run dev -- --port 4386` 只会得到一个新的 React + 本地 Kernel 实例，数据不会指向 4385。单独运行 `node code/studio.mjs --port 4386` 会得到传统 Studio HTTP 入口，也不会把新版 React 工作台接到 4385 合成数据。

如果以后确实需要 4386，必须使用临时同源反向代理，把 React 静态模块和页面转发到 4383 或直接提供同一套 `code/studio-prototype`，并把 `/api` 转发到 4385，同时重写 Host、Origin 和跨站请求头。仓库当前没有现成的 4386 代理命令。本次没有创建或启动代理。

## 只读核验摘要

| 地址 | 页面 | API 项目数 | 选取的项目 | workbench | conversation |
| --- | --- | ---: | --- | --- | --- |
| `127.0.0.1:4383` | React Vite | 4 | `p_20261222_c9abd7`「留言墙」 | 200 | 200 |
| `127.0.0.1:4385` | React 隔离 Vite + Kernel | 8 | `p_20261222_688b56`「实验室仪器预约」 | 200 | 200 |

本记录没有触碰 4383、4385 的业务状态，也没有启动 4386。

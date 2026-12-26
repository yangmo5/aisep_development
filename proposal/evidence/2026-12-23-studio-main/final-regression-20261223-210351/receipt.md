# Studio 当前根候选最终回归

2026 年 12 月 23 日 21:03–21:07（UTC+08:00），在 `E:/AISEP_New` 当前根树按默认配置运行。六个命令均退出 0，共一项跳过。工具版本为 Node 24.15.0、npm 11.14.0、Vite 6.4.6、Playwright 1.65.1、Chrome 159.0.8154.113。 [命令脚本、版本与入口文件清单](inputs.json) · [运行记录与日志校验值](results.json)

| 目录 | 命令 | 结果 | 原始日志 |
| --- | --- | --- | --- |
| `code/` | `npm.cmd run test:kernel` | 954/954 通过，零跳过 | [输出](10-kernel.stdout.log) · [错误流](10-kernel.stderr.log) |
| `code/` | `npm.cmd test` | 3136/3137 通过，1 跳过，0 失败 | [输出](20-code.stdout.log) · [错误流](20-code.stderr.log) |
| `code/studio-prototype/` | `npm.cmd run build` | 通过，产生客户端、Sites 和离线 HTML | [输出](30-studio-build.stdout.log) · [告警](30-studio-build.stderr.log) |
| `code/studio-prototype/` | `npm.cmd test` | 129/129 通过，零跳过 | [输出](40-studio-test.stdout.log) · [错误流](40-studio-test.stderr.log) |
| `code/studio-prototype/` | `npm.cmd run test:sites` | 4/4 通过，零跳过 | [输出](50-sites.stdout.log) · [错误流](50-sites.stderr.log) |
| `code/` | `node --test --test-concurrency=1 --test-reporter=spec kernel/test/record-composition.browser.mjs` | 本机 Chrome 2/2 通过，零跳过 | [输出及尺寸实测](60-composition-chrome.stdout.log) · [错误流](60-composition-chrome.stderr.log) |

唯一跳过是 `phone-inspection-generated-runtime.test.mjs` 的 `rejects symlink artifacts even when their bytes have the expected hash`。Windows 拒绝创建合成文件符号链接，见全量日志第 756 行。Studio 主 JS 块最小化后、gzip 前为 837.70 kB，触发 Vite 的 500 kB 告警。 [全量日志](20-code.stdout.log) · [构建输出](30-studio-build.stdout.log) · [Vite 告警](30-studio-build.stderr.log)

开跑、各阶段前后和收尾的源码指纹均为 `2bedb7e074a1d2263c6605b59f8c9afa083b9d1274a84a72562b1e3792a83979`。清单覆盖 1,922 个源码、夹具和入口文件，含两个 npm 锁文件。范围排除了本机配置、安装目录、运行数据、旧实验副本和构建产物。Studio 构建产物另存 44 个文件的指纹 `15e65047abe17f97a0083f13654f87cfe1a302416f570d4069ca3bc4606adb04`，构建后两组 Studio 测试前后均一致。无需因工作树变化补测。 [源码清单](source-2bedb7e074a1d2263c6605b59f8c9afa083b9d1274a84a72562b1e3792a83979.json) · [构建产物清单](dist-15e65047abe17f97a0083f13654f87cfe1a302416f570d4069ca3bc4606adb04.json)

Chrome 使用原测试中的合成页面，覆盖 480、661、748 和 1440 px，实测控件 34 px、表格行 40 px，并核对列对齐、局部滚动和键盘焦点。Studio 的 31 项浏览器用例由 Plato 单独负责。本轮保留回归证据与正常构建产物。产品源文件、本机配置、Git 和已有服务均未改动。测试零模型请求，旧版 G3 未重启。 [Chrome 原始输出](60-composition-chrome.stdout.log)

# AISEP 模型能力与思考档位清单

> 本文件由 [model-capabilities.json](../agent-v1/server/model-capabilities.json) 与模型适配器 [model-registry.mjs](../agent-v1/server/model-registry.mjs) 联动维护，可通过设置页「同步官方能力」或 `POST /api/providers/sync` 直接向官方 `/models` 接口拉取最新能力字段并自动刷新。
>
> **最后同步时间**：`2026-12-26T04:05:07.643Z` · **AISEP 通用工作预算**：`256K`

## 已接入模型与思考档位

| 模型 ID | 展示名称 | 版本名 | 工作预算 / 原生上限 | 最大输出 | 输入模态 | 支持的思考档位 | 默认档位 | 协议映射 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `deepseek-flash` *(默认)* | DeepSeek Flash | DeepSeek-V4.1-Flash | 256K / 原生 1M | 384K | text, image | `off`, `low`, `high`, `max` | `high` | `reasoning_effort`（`off` → `thinking.type=disabled`） |
| `deepseek-v4-pro` | DeepSeek V4 Pro | DeepSeek-V4-Pro | 256K / 原生 1M | 384K | text | `off`, `low`, `high`, `max` | `high` | `reasoning_effort`（`off` → `thinking.type=disabled`） |

## 档位语义与别名归一化

模型适配器（`resolveModelEffort`）在构造请求体前，会按清单中的规则把逻辑思考档位统一映射到目标模型的官方参数，业务管线无需硬编码模型名称：

- **`off`**：关闭思考模式（如标题总结、纯轻量任务），下发 `thinking: { type: "disabled" }`；别名 `none` / `disabled`。
- **`low`**：轻度思考（如简单页面样式微调、轻度结构修改）；别名 `minimal`。
- **`high`**：深度思考（官方默认档位，用于常规需求理解、契约生成与验证）；别名 `medium` / `xhigh`。
- **`max`**：极限推理（用于复杂多模块架构、反例排查与疑难修复）；别名 `ultra`。

## 与适配器融合方式

1. **单一事实源**：[model-registry.mjs](../agent-v1/server/model-registry.mjs) 启动时加载 [model-capabilities.json](../agent-v1/server/model-capabilities.json)，[model.mjs](../agent-v1/server/model.mjs) 构造请求体时调用 `resolveModelEffort()` 决定 `reasoning_effort` / `thinking` 字段。
2. **官方接口动态同步**：调用 `syncModelCapabilitiesFromApi()`（或 HTTP `POST /api/providers/sync`）向已配置 Provider 的 `/models` 端点请求最新元数据，自动合并 `context_window`、`max_output_tokens`、`input_modalities`、`effort.supported_levels` 与 `effort.default_level`，同时保留本地 `workingContextBudget`（256K）与安全边界（绝不暴露 API Key）。

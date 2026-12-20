# 全部真实试次与用量

原生路径按工作台记录的模型调用计数。外部 Harness 按可观察到的助手回复计数。每行时间来自本次运行记录，部分运行并行。总时间不能由该列相加得到。供应商内部重试、未暴露的请求和最终费用未知。

| 组别 | 运行 | 调用或回复 | 已报告 tokens |
| --- | ---: | ---: | ---: |
| 原有报销路径 | 1 | 18 | 199,621 |
| 12 份选用回答 | 12 | 12 | 16,382 |
| 其余原型试次 | 6 | 7 | 10,858 |
| 工程尝试 | 5 | 19 | 366,980 |
| 直接 Harness | 3 | 12 | 307,234 |
| 合计 | 27 | 68 | 901,075 |

## 按收到首条回复的顺序列举

每个试次链接到当次元数据。选择的成功版本之外，保留较早的版本、失败、改提示后的重试和中断。报销旧路径与全部新路径均使用 high。

| 运行 | 模型 | 次数 | tokens | 秒 | 结果 |
| --- | --- | ---: | ---: | ---: | --- |
| [baseline](baseline.json) | deepseek-flash | 18 | 199,621 | 300.883 | 旧报销路径触及阶段次数上限，未产出原型 |
| [expense-v1](expense-v1.json) | deepseek-flash | 1 | 937 | 2.300 | 较早的生成版本，保留供核对 |
| [loan-v1](loan-v1.json) | deepseek-flash | 1 | 1,128 | 3.800 | 较早的生成版本，保留供核对 |
| [receiving-v1](receiving-v1.json) | deepseek-flash | 1 | 1,637 | 6.268 | 较早的生成版本，保留供核对 |
| [repair-v1](repair-v1.json) | deepseek-flash | 1 | 1,395 | 4.701 | 真实模型生成原型 |
| [content-v1](content-v1.json) | deepseek-flash | 2 | 5,816 | 6.935 | 过长的示例被当成短标签，两次用尽后中止 |
| [content-v2](content-v2.json) | deepseek-flash | 1 | 2,498 | 8.870 | 真实模型生成原型 |
| [holdout-first](holdout-first.json) | deepseek-flash | 1 | 1,133 | 3.814 | 首次行为通过，数量单位误作件，展示已按原文修正 |
| [list-v1](list-v1.json) | deepseek-flash | 1 | 602 | 2.140 | 真实模型生成原型 |
| [board-v1](board-v1.json) | deepseek-flash | 1 | 766 | 2.568 | 有原型，漏掉「不用拖动」 |
| [calc-v1](calc-v1.json) | deepseek-flash | 1 | 951 | 2.857 | 真实模型生成原型 |
| [build-expense](build-expense.json) | deepseek-v4-flash | 11 | 340,948 | 842.117 | 分段截停，未确认终止，未发布 |
| [board-v2](board-v2.json) | deepseek-flash | 1 | 697 | 5.863 | 真实模型生成原型 |
| [expense-final](expense-final.json) | deepseek-flash | 1 | 1,141 | 3.757 | 真实模型生成原型 |
| [loan-final](loan-final.json) | deepseek-flash | 1 | 794 | 3.504 | 真实模型生成原型 |
| [receiving-final](receiving-final.json) | deepseek-flash | 1 | 1,906 | 8.111 | 真实模型生成原型 |
| [direct-list](direct-list.json) | deepseek-v4-flash | 3 | 113,208 | 168.094 | 分段截停，终止未确认，未见 HTML |
| [build-expense-final](build-expense-final.json) | deepseek-v4-flash | 2 | 6,639 | 40.806 | 检查通过后轮询连接中断，关闭时运行停止，未计发布成功 |
| [build-expense-clean](build-expense-clean.json) | deepseek-v4-flash | 2 | 6,528 | 36.737 | 报销原版发布并实测 |
| [direct-list-compact](direct-list-compact.json) | deepseek-v4-flash | 7 | 97,002 | 74.710 | 分段截停，终止未确认，留下可测的 HTML，5 项通过 |
| [build-receiving](build-receiving.json) | deepseek-v4-flash | 2 | 6,416 | 45.127 | 采购发布并实测 |
| [leave-first](leave-first.json) | deepseek-flash | 1 | 1,086 | 3.463 | 真实模型生成原型 |
| [visitor-first](visitor-first.json) | deepseek-flash | 1 | 574 | 1.175 | 路由至单表，模型返回不支持后按预算截停 |
| [proof-first](proof-first.json) | deepseek-flash | 1 | 2,769 | 11.809 | 首次能修回，未拒绝相同链接。修后用原回答本地重编译 |
| [visitor-second](visitor-second.json) | deepseek-flash | 1 | 1,410 | 4.747 | 真实模型生成原型 |
| [build-edited](build-edited.json) | deepseek-v4-flash | 2 | 6,449 | 36.441 | 报销修改版从空库发布并实测 |
| [direct-list-single](direct-list-single.json) | deepseek-v4-flash | 2 | 97,024 | 150.330 | 分段截停，终止未确认，未见 HTML |

## 复算说明

[逐条账本](usage.jsonl)与[汇总数据](usage-summary.json)相互校验。计量使用每条返回的 total，已报告的缓存部分不重复相加。首个报销工程试次的工具事件名有误，按[复核结果](build-expense-correction.json)列入 11 次工具事件，工具次数不另计模型回复。分段阈值按收到回复后检查，一条长回复可能超出该段。四次中止未确认，保留原现场，未按正常结束计。

在本目录运行 `python summarize.py` 可按账本和预先冻结的输入重新生成两份统计与需求集合。脚本不启动 Studio，不调用模型。

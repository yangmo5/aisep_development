# 任务清单（RIL-C P0 演示）需求

## 用户明确要求
- REQ-001 顶部显示任务总数、已完成、进行中与点击次数四项指标
- REQ-002 用表格展示任务清单，点击某一行可选中该任务
- REQ-003 详情区显示当前所选任务的全部字段
- REQ-004 表单可填写新任务，提交时给出内存演示反馈
- REQ-005 计数器模块可点击累加，并可通过按钮重置
- REQ-006 支持把任务导出为 CSV 文件 [暂缓]

## AI 暂定
- 数据使用 data.json 静态演示数据，运行时只读写内存，刷新即恢复初始值
- 页面分为「任务清单」和「统计」两页，用按钮导航

## 待定
- 是否需要真实持久化与后端接口（P1 之后按需讨论）

## 当前原型
- spec.ril：12 个组件全部覆盖（view、ui.page、ui.appbar、ui.text、ui.metrics、ui.alert、ui.table、ui.detail、ui.form、ui.buttons、ui.button、ui.custom）
- modules/counter.js：自定义交互模块示例

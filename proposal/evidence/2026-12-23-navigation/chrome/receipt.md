# 导航与同一记录核对回执

## 范围

- 真实 Chrome 版本 159.0.8154.113
- 隔离 Kernel 夹具，未调用模型
- 记录 `message #1` 从原型选择、记录绑定、读回，到理解页再返回原型

## 结果

- 选中记录后显示稳定记录号 `#1`
- 点击「记录对照起点」后读回矩阵保留林夏、周宁、苏晴的「已读回」，陈晨为「未读回」，外部身份为「查询拒绝」
- 切到「理解与规则」后返回「原型」，记录号、矩阵状态和 iframe 连接仍保留
- 返回后再次展开同一记录核对面板可以继续使用
- 页面写请求仅包含 `select`，读请求共 8 次，模型调用 0 次

## 截图

- [选择前](./01-prototype-before-select.png)
- [记录已绑定](./02-prototype-record-bound.png)
- [完成首次读回](./03-prototype-readback.png)
- [切到理解页](./04-understanding-return-target.png)
- [返回原型](./05-prototype-after-return.png)

详细数据见 [receipt.json](./receipt.json)。

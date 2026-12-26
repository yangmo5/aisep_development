# 第二批真实三栏试用 · 4385

工具柜、分批发货、私人练琴、报销按本轮任务完成。实验室卡在首笔仪器登记。两名登记同事都能取得登记能力，填写名称后按钮仍禁用，因而相交、相接和不同仪器的预约场景均未走到。

## 实例与证据

- 本轮连接 `127.0.0.1:4385`，Node PID `210504`，实例 `ee1d3fd6-7444-45a4-a1af-f8f5060f7851`，合成数据根目录 `E:/AISEP_New/tmp/intent-ui/studio`。五题的初始业务读取为空。lab 与 expense 既有答复均生成 V1，沿用了原请求。[监听核对](listener-4385-210504.json) · [冻结题目](../studio-tasks.md) · [lab 生成回执](../studio/lab/receipt.json) · [expense 生成回执](../studio/expense/receipt.json)
- 隔离 Chrome 用真实三栏中的鼠标、键盘及试用身份切换完成操作。保留 61 张 1440×900 或 1280×800 的整窗 PNG，工具柜中间脚本另留 11 张 iframe 原图。浏览器日志含 21 次试用命令，其中 20 次成功、1 次真实拒绝。读取证据取自页面自己发出的查询。全部业务操作仅涉及这五个合成项目，本轮试用触发模型 0 次。报销的「点头」属于合成业务，验收记录只证明试用，不构成产品用户批准、采用或正式交付。

## 工具柜

首轮原话已说清管理员编号、独占借用、谁借谁还及旁观者可见范围。本轮沿用直接生成的 V1。[原话](../studio/tools/requests/55382544-ee04-42ae-b36b-ad9fc19a448a/intent.json)

- 管理员登记 A-01 和 A-02。甲借 A-01，乙借 A-02。甲归还后 A-01 空闲、A-02 仍借出，乙归还后两件均空闲，刷新结果一致。共享查询所见为编号、状态及定位行所用的 ID。甲借出时，以乙读到的同件状态和乙自己的借用列表作对照。[1440 接续日志](tools/continue-1440/browser.json) · [归还首件](tools/continue-1440/a01-free-a02-still-borrowed.png)
- 1280 复验先让乙保留 A-01 仍空闲的标签页，由甲借走，再由乙点旧页中的 A-01。服务真实返回 `denied / GUARD`。乙页后续查询确认 A-01 仍借出、A-02 仍空闲、乙的借用为空。甲此前读到了自己借的 A-01，随后用键盘归还，乙刷新读到两件空闲。处于最新状态的乙没有代还入口，未另发代还命令。[1280 复验日志](tools/retest-1280/browser.json) · [拒绝现场](tools/retest-1280/04-repeat-borrow-refused-other-tool-unchanged.png)
- 第一轮脚本停在基线阶段，后续脚本曾因重复定位、等待读响应而中断。1440 重测已有两件登记和 A-01 借出，接续轮从同一状态继续。中断原件保留，单列为取证失败。[首次中断](tools/first-1440/browser.json) · [定位中断](tools/diagnose-1440/browser.json) · [1440 重测中断](tools/retest-1440/browser.json)

## 分批发货

答复确定接单成员建单、发货成员逐次登记，单次件数最多为当前欠数。[原话](../studio/shipment/requests/c5e0f30f-d81d-4b67-adc3-201de0450a45/intent.json) · [答复](../studio/shipment/requests/cca7f8a6-3a45-4e05-82be-c083abea5a3d/intent.json)

- 两单分别为 17 和 13 件。首单发 5、再发 4，页面真实回读总数 17、已发 9、尚欠 8。输入超发 9，登记按钮置灰并提示最多 8 件，两种尺寸均无新增试用命令。刷新后首单仍为 17/9/8、第二单仍为 13/0/13。本次证实界面拦截和试用结果不变，未取得超发的服务拒绝码。[1440 日志](shipment/first-1440/browser.json) · [刷新后](shipment/first-1440/07-reload-eight-remain.png) · [1280 日志](shipment/retest-1280/browser.json) · [窄窗超发提示](shipment/retest-1280/overship-narrow.png)
- 建单与发货的数字输入可通过键盘到达，但没有关联标签。发货数量控件的 `data-aisep-input` 写成了 `order_id`，实际提交仍使用正确的订单 ID 和件数。

## 私人练琴

英文原话要求私人列表、曲名和分钟数。答复确认勾完持续保持完成。[原话](../studio/practice/requests/7db31da5-ada8-4c30-b0c6-3fc8e4a2cb06/intent.json) · [答复](../studio/practice/requests/29346148-5f38-4ba5-bbc9-4a3e5de720f1/intent.json)

- 第一位使用者用键盘录入 `Evening Etude`、18 分钟，再用 Space 勾选；刷新后状态为 `Ticked off`。第二位最初读空，录入 `Morning Scales`、7 分钟后只读自己的记录。普通中英文切换保留英文业务值和已测录入草稿。[1440 日志](practice/first-1440/browser.json) · [刷新仍勾选](practice/first-1440/06-reload-stays-ticked.png) · [第二人读自己的记录](practice/first-1440/08-other-user-has-own-only.png) · [1280 日志](practice/retest-1280/browser.json) · [窄窗](practice/retest-1280/user-1-three-column.png)

## 实验室预约

答复确定指定同事统一登记、成员自助选择时间、预约直接生效且端点相接不冲突。[原话](../studio/lab/requests/9402c7f8-1aa6-43b9-9931-bd6db33e5e04/intent.json) · [答复](../studio/lab/requests/dc724071-1afe-46ef-8255-6f29aa9f531b/intent.json)

- 1440 首败停在「登记仪器」。1280 中两个登记身份的真实 `caps` 均含 `registerInstrument`，实际填入「试用显微镜 M1」，鼠标点按、输入框回车和 Tab 复验后按钮仍禁用。没有登记命令，成员切换及刷新后仪器和预约仍为空。相交拒绝、端点相接、不同仪器对照均无真实预约结果。[1440 首败日志](lab/first-1440/browser.json) · [首败原图](lab/first-1440/stopped.png) · [1280 复验日志](lab/retest-1280/browser.json) · [登记同事二复验](lab/retest-1280/registrar-2-disabled-after-input.png) · [成员刷新](lab/retest-1280/member-reload-still-empty.png)
- 原件的 `boot()` 先调用 `setBusy(false)`，后加载 `caps`；能力返回后未同步登记按钮。独立核对的 9/10 单列：预约不存在的仪器 99 时预期 `denied / TARGET`，实际 `denied / GUARD`。该差异记录的是拒绝码，页面的首笔登记在发命令之前即被挡住。[生成页原件](../studio/lab/requests/dc724071-1afe-46ef-8255-6f29aa9f531b/generation/ui/index.html#L350) · [独立核对原始结果](../studio/lab/requests/dc724071-1afe-46ef-8255-6f29aa9f531b/snapshot/verification.json)

## 报销

答复确定任一负责人可点头、先点头者生效、负责人只看待点头记录且不提交。同事只看自己的报销。[原话](../studio/expense/requests/2ff8f1c8-e473-4167-ae26-920b97c27c4c/intent.json) · [答复](../studio/expense/requests/97b82c3a-bf2c-469c-b4ff-b006c5e6f815/intent.json)

- 同事甲的 200 元自动通过、201 元待点头。乙起初为空，提交 241 元后只看到自己的记录。提交者无审批能力或自审按钮，负责人无提交入口，试用未发送这两类未授权命令。[1440 日志](expense/first-1440/browser.json) · [200 自动通过](expense/first-1440/02-200-auto-approved.png) · [201 待点头](expense/first-1440/03-201-pending-no-self-approval.png) · [乙的对照](expense/first-1440/05-second-colleague-own-only.png)
- 两位负责人最初都看得见 201 和 241 两笔待办。负责人一用鼠标点头后，两位的列表均只余 241，负责人二刷新后用 Space 点头，待办清空。提交者甲刷新见 201 已通过。没有另做针对同一笔的并发点头试验。流程靠行消失示意成功，未见状态播报，首次点头后焦点落到 `BODY`。[两笔待办](expense/first-1440/06-manager-2-sees-both-pending.png) · [负责人二刷新](expense/first-1440/08-manager-two-reload-only-other-pending.png) · [本人刷新](expense/first-1440/10-owner-reloads-approved.png) · [1280 日志](expense/retest-1280/browser.json) · [窄窗](expense/retest-1280/manager-2-three-column.png)

## 如何判定无写入

工具柜重复借有真实拒绝和同件、对照件的页面回读。发货超量及实验室登记均在界面阻挡，日志未见命令，刷新后的相关业务读数不变。工具柜代还、报销自审和负责人提交只核对了可见入口、身份及可得的能力和读取范围。这些试用证据不覆盖未发出的服务端命令。

后续的通用首笔入口检查和冰箱缺标记复测使用另外的离线合成库。[诊断与回放](entry/README.md)

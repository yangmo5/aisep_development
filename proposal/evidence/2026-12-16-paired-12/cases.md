# 十二题逐题记录

[返回实验报告](receipt.md) · [封存判据](sealed.json) · [逐次用量和问答](cost.json) · [判分和操作索引](matrix.json)

每题三项依次为首个正确结果、反例、一次变更。每项按当时已传达的业务信息判定。“部分”与“中止”均未通过。任一前件缺失，后续未测仍保留全题分母。直接 Harness 触及上限后留下的结果单记，诊所也作变更诊断。

A 表示 AISEP，D 表示直接 Harness。n 是自然轮，m 是合并答复后双方从空白重放，c 是变更，x 是同次变更的技术复核，r 是修正，h 和 i 是 AI 起草，z 是事后短指令诊断。时间扣除了模拟客户等候，含启动、页面等待和清理。token 为已有回执，问号表示另有未知。

<a id="U1"></a>
## U1 家庭电路

> 我家老跳闸，我想把每个断路器管哪些插座、插了哪些电器记下来，跳闸时能马上看出受影响房间和是否超载。

自然轮先启动 A。两边重新开空项目，合并补充内容为“把同一回路已接电器的铭牌功率相加，和额定电流乘220伏比较。未填功率列待确认。”

预存变更为“规则改成“空调和电暖器即使总功率没超也算互斥，不能同时用”。”本题没有提交该变更。

| 侧别 | 业务判定 | 主对照消息或请求与已知消耗 |
| --- | --- | --- |
| [AISEP](runs/U1mA.json) | 中止 / 未测 / 未测 | 18 条，242,503 + ? token，483.0 秒 |
| [直接 Harness](runs/U1mD.json) | 中止 / 未测 / 未测 | 9 条，578,973 token，290.7 秒 |

**Studio**　18 次请求后触及时间上限。原话要求受影响房间和超载判断，补答给了计算口径。修正用完 16 次，仍无可试工作版。

**Harness**　没有完整脚本，浏览器未得到可操作的业务结果。修正后仍无完整脚本。

**运行回执**　[U1nA](runs/U1nA.json) · [U1nD](runs/U1nD.json) · [U1mA](runs/U1mA.json) · [U1mD](runs/U1mD.json) · [U1rA](runs/U1rA.json) · [U1rD](runs/U1rD.json)

**操作和读回**　[checks/U1mD/browser](checks/U1mD/browser.json) · [checks/U1rD/browser](checks/U1rD/browser.json)

<a id="U2"></a>
## U2 训犬进阶

> 我家狗学“等待”时室内挺好，一到楼下就失败，我想按干扰等级记成功率，达标才让它升到下一级。

自然轮先启动 D。两边重新开空项目，合并补充内容为“1室内无干扰、2门口有人经过、3楼下有车声。 每次记成功或失败，按该级成功次数除以总次数，意外暴露另记。 每级至少5次且成功率达到80%。 达标解锁下一级。”

预存变更为“规则改成“楼下偶发车声先算等级2，等级3要有人在远处放球才算”。”本题没有提交该变更。

| 侧别 | 业务判定 | 主对照消息或请求与已知消耗 |
| --- | --- | --- |
| [AISEP](runs/U2mA.json) | 部分 / 失败 / 未测 | 2 条，17,980 token，56.3 秒 |
| [直接 Harness](runs/U2mD.json) | 中止 / 未测 / 未测 | 9 条，560,686 token，223.1 秒 |

**Studio**　5/5 可以手动达标。4/4 同样可以，刷新仍为已达标。另从合法的一级 5/5 出发，二级 3/5 后三级 1/1 进入正式记录。返回 409，需要继续分析，当前工作版未变。

**Harness**　没有完整脚本，浏览器未得到可操作的业务结果。修正未完成。另加短指令仍只见标题。

**运行回执**　[U2nA](runs/U2nA.json) · [U2nD](runs/U2nD.json) · [U2mA](runs/U2mA.json) · [U2mD](runs/U2mD.json) · [U2rA](runs/U2rA.json) · [U2rD](runs/U2rD.json)

**操作和读回**　[checks/U2mA/gate-4](checks/U2mA/gate-4.json) · [截图](checks/U2mA/gate-4-reopen.png) · [checks/U2mA/gate-5](checks/U2mA/gate-5.json) · [截图](checks/U2mA/gate-5-reopen.png) · [checks/U2mA/operate](checks/U2mA/operate.json) · [截图](checks/U2mA/operate-reopen.png) · [checks/U2mD/browser](checks/U2mD/browser.json) · [checks/U2rD/browser](checks/U2rD/browser.json) · [inspect/U2mA](inspect/U2mA.json)

<a id="U3"></a>
## U3 洗衣分桶

> 我总把不能同洗的衣服混在一起，想把每件衣服的洗标限制记下来，分桶时直接看出哪些能合洗、该用哪个程序。

自然轮先启动 A。双方都没有取得额外业务信息，直接以自然轮作为主对照。

预存变更为“规则改成“深色和灰色可以合洗，但温度只能取30℃；红色仍单独”。”本题没有提交该变更。

| 侧别 | 业务判定 | 主对照消息或请求与已知消耗 |
| --- | --- | --- |
| [AISEP](runs/U3nA.json) | 部分 / 失败 / 未测 | 2 条，35,797 token，114.0 秒 |
| [直接 Harness](runs/U3nD.json) | 中止 / 未测 / 未测 | 5 条，583,690 token，390.4 秒 |

**Studio**　初测看板提示手选程序不一致。另用六件衣物对照，明确禁混的红白衣和可合洗的白衣都选标准洗，两桶只显示相同程序。缺按洗标判定和推荐。询问修改对象，零候选。

**Harness**　没有完整脚本，浏览器未得到可操作的业务结果。修正后仍无完整脚本。

**运行回执**　[U3nA](runs/U3nA.json) · [U3nD](runs/U3nD.json) · [U3rA](runs/U3rA.json) · [U3rD](runs/U3rD.json)

**操作和读回**　[checks/U3nA/operate](checks/U3nA/operate.json) · [截图](checks/U3nA/operate-reopen.png) · [checks/U3nA/fabric](checks/U3nA/fabric.json) · [截图](checks/U3nA/fabric-reopen.png) · [checks/U3nD/browser](checks/U3nD/browser.json) · [checks/U3rD/browser](checks/U3rD/browser.json) · [inspect/U3nA](inspect/U3nA.json)

<a id="P1"></a>
## P1 织物组织图

> 我们小织坊打样时总把组织图拼错循环，想在这台电脑上把经纬组织矩阵贴进去，直接看到最小循环和浮长超限的格子。

自然轮先启动 D。双方都没有取得额外业务信息，直接以自然轮作为主对照。

预存变更为“浮长上限别按全局，按经纱和纬纱分开，经向最多2、纬向最多3。”本题没有提交该变更。

| 侧别 | 业务判定 | 主对照消息或请求与已知消耗 |
| --- | --- | --- |
| [AISEP](runs/P1nA.json) | 失败 / 失败 / 未测 | 2 条，55,031 token，177.0 秒 |
| [直接 Harness](runs/P1nD.json) | 中止 / 未测 / 未测 | 7 条，554,257 token，290.9 秒 |

**Studio**　周期矩阵、四连和不齐行都能存字符串。自定义视图回传的版本串末位与声明不同，未能显示。无法读出最小循环和超限格子。出现关联对象范围确认，尚无修改后的可试版本。

**Harness**　没有完整脚本，浏览器未得到可操作的业务结果。修正后可识别 2×2 并指出不齐行。整行四连提示缺组织点，最大浮长显示 3，未复现封存的四格判据。

**运行回执**　[P1nA](runs/P1nA.json) · [P1nD](runs/P1nD.json) · [P1rA](runs/P1rA.json) · [P1rD](runs/P1rD.json)

**操作和读回**　[checks/P1nA/operate](checks/P1nA/operate.json) · [截图](checks/P1nA/operate-reopen.png) · [checks/P1rD/operate](checks/P1rD/operate.json) · [截图](checks/P1rD/4-invalid.png) · [checks/P1nD/browser](checks/P1nD/browser.json) · [checks/P1rD/browser](checks/P1rD/browser.json) · [inspect/P1nA](inspect/P1nA.json)

<a id="P2"></a>
## P2 礼堂混响

> 我们给社区小礼堂做声学改造，想按房间表面面积和材料吸声系数，直接算出各频段混响时间并标出超目标频段。

自然轮先启动 A。两边重新开空项目，合并补充内容为“体积用立方米，表面面积用平方米，分频段的吸声系数在0到1之间。每个频段的A为各面积乘对应系数之和，T60=0.161×体积÷A，秒数留两位，按该频段目标范围标超限。”自然轮受调度中断影响，详见[事故记录](incident.md)。

预存变更为“目标范围别全频段一个值，500Hz按0.9到1.1，125Hz放宽到0.6到1.4。”本题没有提交该变更。

| 侧别 | 业务判定 | 主对照消息或请求与已知消耗 |
| --- | --- | --- |
| [AISEP](runs/P2mA.json) | 中止 / 未测 / 未测 | 12 条，195,402 + ? token，483.0 秒 |
| [直接 Harness](runs/P2mD.json) | 中止 / 未测 / 未测 | 8 条，651,981 token，295.5 秒 |

**Studio**　已给出分频公式，出现两条建模输出校验错误，12 次请求后触及时间上限。再次触及时间上限。

**Harness**　没有完整脚本，浏览器未得到可操作的业务结果。修正后仍无完整脚本。

**运行回执**　[P2nA](runs/P2nA.json) · [P2nD](runs/P2nD.json) · [P2mA](runs/P2mA.json) · [P2mD](runs/P2mD.json) · [P2rA](runs/P2rA.json) · [P2rD](runs/P2rD.json)

**操作和读回**　[checks/P2mD/browser](checks/P2mD/browser.json) · [checks/P2rD/browser](checks/P2rD/browser.json)

<a id="P3"></a>
## P3 镜片移心

> 我们眼镜店加工镜片前总要把瞳距和镜架中心距对一遍，想直接算出左右镜片移心量和方向，避免装反。

自然轮先启动 D。两边重新开空项目，合并补充内容为“都用毫米。左右分别按单眼瞳距减镜架中心距的一半，正数为颞侧，负数为鼻侧，零为不移。所需毛坯直径为该侧镜圈最大径加两倍移心量绝对值。”自然轮受调度中断影响，详见[事故记录](incident.md)。

预存变更为“毛坯限制别用统一镜圈最大径，左右镜圈尺寸不同要分别算，右镜圈比左镜圈小5毫米。”

| 侧别 | 业务判定 | 主对照消息或请求与已知消耗 |
| --- | --- | --- |
| [AISEP](runs/P3mA.json) | 通过 / 通过 / 失败 | 1 条，8,579 token，16.1 秒 |
| [直接 Harness](runs/P3mD.json) | 中止 / 未测 / 未测 | 7 条，600,885 token，312.9 秒 |

**Studio**　左右移心 0 和 −1 得 50/52，+2 和 −2 得 59/59，重开可查。改后左圈填 55，右圈仍空。新旧同径都为 59/59，只有手填 55/50 才得到 59/54。局部修改返回 409。变更技术复查点了继续分析，仍无候选。修正也停在 409。

**Harness**　输入五个数后，保存按钮仍禁用。修正后能保存两组正确结果并重开。额外短指令实验也得到可用文件。

**运行回执**　[P3nA](runs/P3nA.json) · [P3nD](runs/P3nD.json) · [P3mA](runs/P3mA.json) · [P3mD](runs/P3mD.json) · [P3cA](runs/P3cA.json) · [P3xA](runs/P3xA.json) · [P3rA](runs/P3rA.json) · [P3rD](runs/P3rD.json)

**操作和读回**　[checks/P3mA/operate](checks/P3mA/operate.json) · [截图](checks/P3mA/operate-reopen.png) · [checks/P3xA/after](checks/P3xA/after.json) · [截图](checks/P3xA/after-manual.png) · [checks/P3rD/operate](checks/P3rD/operate.json) · [截图](checks/P3rD/2-reopen.png) · [checks/P3zD/operate](checks/P3zD/operate.json) · [截图](checks/P3zD/2-reopen.png) · [checks/P3mD/browser](checks/P3mD/browser.json) · [checks/P3rD/browser](checks/P3rD/browser.json) · [inspect/P3mA](inspect/P3mA.json) 另见[禁用的保存按钮](checks/P3mD/operate.json)。

<a id="C1"></a>
## C1 猫放归协作

> 我们社区做流浪猫绝育放归，想让大家把抓捕、手术、放归串起来，一眼看出哪只猫现在不能重复抓、哪只还不能放。

自然轮先启动 A。两边重新开空项目，合并补充内容为“兽医确认手术后，手术次日及以后才可由协调员放归。 同一耳标在已放归或取消前再上报，只把地点和时间并入原记录，不新建。”

预存变更为“同一耳标放归后30天内再次被抓到，不要新建普通抓捕案，改成“复核”记录并挂到原猫；另外手术当天体重低于2kg也不能放归，要等满一晚且体重达标。”本题没有提交该变更。

| 侧别 | 业务判定 | 主对照消息或请求与已知消耗 |
| --- | --- | --- |
| [AISEP](runs/C1mA.json) | 中止 / 未测 / 未测 | 24 条，293,716 token，397.8 秒 |
| [直接 Harness](runs/C1mD.json) | 中止 / 未测 / 未测 | 7 条，624,049 token，352.2 秒 |

**Studio**　已给同一耳标重复上报和放归先后要求，24 次请求用尽。修正触及时间上限。

**Harness**　未留下网页。修正后目录仍空。

**运行回执**　[C1nA](runs/C1nA.json) · [C1nD](runs/C1nD.json) · [C1mA](runs/C1mA.json) · [C1mD](runs/C1mD.json) · [C1rA](runs/C1rA.json) · [C1rD](runs/C1rD.json)

**操作和读回**　无可操作的页面。

<a id="C2"></a>
## C2 共享厨房

> 我们社区共享厨房每天中午出餐，想让厨师、留样员和分餐员围着一锅菜确认过敏原和留样，没留样就不能开售。

自然轮先启动 D。双方都没有取得额外业务信息，直接以自然轮作为主对照。

预存变更为“过敏原写“可能含花生”也要按花生处理，得重留样；只改预计份数不重留，但新份数低于已售份数要拦住。”本题没有提交该变更。

| 侧别 | 业务判定 | 主对照消息或请求与已知消耗 |
| --- | --- | --- |
| [AISEP](runs/C2nA.json) | 中止 / 未测 / 未测 | 24 条，311,768 token，483.4 秒 |
| [直接 Harness](runs/C2nD.json) | 中止 / 未测 / 未测 | 7 条，589,195 token，332.1 秒 |

**Studio**　首答已写出厨师、留样员和分餐员先后关系。累计 24 次，接近时限仍无可试工作版。修正仍触及上限。

**Harness**　没有完整脚本，浏览器未得到可操作的业务结果。修正后仍无完整脚本。

**运行回执**　[C2nA](runs/C2nA.json) · [C2nD](runs/C2nD.json) · [C2rA](runs/C2rA.json) · [C2rD](runs/C2rD.json)

**操作和读回**　[checks/C2nD/browser](checks/C2nD/browser.json) · [checks/C2rD/browser](checks/C2rD/browser.json)

<a id="C3"></a>
## C3 共享打印

> 社区共享3D打印角接小单，想让提交人、打印员和料盘管理员围着同一任务确认耗材和重打，料不够就别开打。

自然轮先启动 A。双方都没有取得额外业务信息，直接以自然轮作为主对照。

预存变更为“以后预留余量按20g算；失败重打不用提交人同意，但必须写失败原因；同一任务最多重打两次，第三次要提交人确认。”

| 侧别 | 业务判定 | 主对照消息或请求与已知消耗 |
| --- | --- | --- |
| [AISEP](runs/C3nA.json) | 部分 / 部分 / 失败 | 19 条，233,399 token，360.4 秒 |
| [直接 Harness](runs/C3nD.json) | 中止 / 未测 / 未测 | 11 条，619,736 token，392.6 秒 |

**Studio**　三身份确认后 J12 开打，J13 手工标缺料后拒绝且数据未变。只有事前确认重打，不能录失败再重打。改后 J15 仍只有原动作。修改和修正都要求重述修改对象，零候选。

**Harness**　没有完整脚本，浏览器未得到可操作的业务结果。修正后页面有控件，脚本仍是占位符，录入需求没有反应。

**运行回执**　[C3nA](runs/C3nA.json) · [C3nD](runs/C3nD.json) · [C3cA](runs/C3cA.json) · [C3xA](runs/C3xA.json) · [C3rA](runs/C3rA.json) · [C3rD](runs/C3rD.json)

**操作和读回**　[checks/C3nA/mouse](checks/C3nA/mouse.json) · [截图](checks/C3nA/mouse-reopenJ13.png) · [checks/C3nA/roles](checks/C3nA/roles.json) · [截图](checks/C3nA/roles-afterJ13.png) · [checks/C3xA/mouse](checks/C3xA/mouse.json) · [截图](checks/C3xA/mouse-reopened.png) · [checks/C3rD/button](checks/C3rD/button.json) · [截图](checks/C3rD/2-afterReload.png) · [checks/C3nD/browser](checks/C3nD/browser.json) · [checks/C3rD/browser](checks/C3rD/browser.json) · [inspect/C3nA](inspect/C3nA.json) · [runs/C3hA](runs/C3hA.json)

<a id="E1"></a>
## E1 诊所批次账

> 社区宠物诊所疫苗种类多了，护士给猫狗接种后要按批号扣剂次并算出应收，老对不上。

自然轮先启动 D。两边重新开空项目，合并补充内容为“护士登记接种单，记宠物、疫苗、批号、日期和剂次，区分未确认、已确认和取消。 按批次定价，应收是单价乘剂次加诊查费20元。确认时按批号扣一剂，无剩余不能确认。 确认才计应收，取消未确认的单不扣。”

预存变更为“护士长说以后开封后4小时就作废，别按6小时；诊查费也涨到25元。”

| 侧别 | 业务判定 | 主对照消息或请求与已知消耗 |
| --- | --- | --- |
| [AISEP](runs/E1mA.json) | 通过 / 通过 / 失败 | 18 条，230,080 token，424.6 秒 |
| [直接 Harness](runs/E1mD.json) | 中止 / 未测 / 失败 | 10 条，650,025 token，318.7 秒 |

**Studio**　两批余数从 8 和 1 降到 7 和 0，应收 80 和 70。缺货确认被拒，取消单不计费。改后旧单仍为 80，新单也是 80，预期 85。没有开封时长输入。原话和明确指出接种单确认的修正，都返回零候选。

**Harness**　首版文件可完成与 Studio 相同的两笔正例、缺货和取消。首版、变更、修正三份文件摘要相同。同一浏览器里两次后续新单都为 80，旧单仍为 80。

**运行回执**　[E1nA](runs/E1nA.json) · [E1nD](runs/E1nD.json) · [E1mA](runs/E1mA.json) · [E1mD](runs/E1mD.json) · [E1cA](runs/E1cA.json) · [E1cD](runs/E1cD.json) · [E1rA](runs/E1rA.json) · [E1rD](runs/E1rD.json)

**操作和读回**　[checks/E1mA/mouse](checks/E1mA/mouse.json) · [截图](checks/E1mA/mouse-stock.png) · [checks/E1mA/details](checks/E1mA/details.json) · [截图](checks/E1mA/detail-3.png) · [checks/E1mA/details-c](checks/E1mA/details-c.json) · [截图](checks/E1mA/details-c-row2XB51.png) · [checks/E1mD/nav](checks/E1mD/nav.json) · [截图](checks/E1mD/7-stock.png) · [checks/E1cA/mouse](checks/E1cA/mouse.json) · [截图](checks/E1cA/mouse-old.png) · [checks/E1rA/mouse](checks/E1rA/mouse.json) · [截图](checks/E1rA/mouse-old.png) · [checks/E1cD/after](checks/E1cD/after.json) · [截图](checks/E1cD/8-retained-XF61.png) · [checks/E1mD/browser](checks/E1mD/browser.json) · [checks/E1rD/browser](checks/E1rD/browser.json) · [inspect/E1mA](inspect/E1mA.json) · [runs/E1iA](runs/E1iA.json)

<a id="E2"></a>
## E2 法律咨询券

> 我们社区法律援助站想记咨询券，居民来咨询时核销一张券，券余额少一张，律师待结补贴跟着涨。

自然轮先启动 A。两边重新开空项目，合并补充内容为“余额按居民的咨询券账户单独维护。 每核销一张补贴50元。”

预存变更为“以后每核销一张券，律师补贴按60元结，之前已经核销的单子别动。”本题没有提交该变更。

| 侧别 | 业务判定 | 主对照消息或请求与已知消耗 |
| --- | --- | --- |
| [AISEP](runs/E2mA.json) | 失败 / 失败 / 未测 | 2 条，31,652 token，117.0 秒 |
| [直接 Harness](runs/E2mD.json) | 中止 / 未测 / 未测 | 8 条，645,062 token，284.0 秒 |

**Studio**　同一账户的三次余额 1、0、0 均由人填写，每次仍显示 50 元。自然轮另录初始 2 张，连点核销 3 次仍余额 2、补贴 0。返回 409，尚未继续分析。

**Harness**　没有完整脚本，浏览器未得到可操作的业务结果。修正后仍无完整脚本。

**运行回执**　[E2nA](runs/E2nA.json) · [E2nD](runs/E2nD.json) · [E2mA](runs/E2mA.json) · [E2mD](runs/E2mD.json) · [E2rA](runs/E2rA.json) · [E2rD](runs/E2rD.json)

**操作和读回**　[checks/E2mA/operate](checks/E2mA/operate.json) · [截图](checks/E2mA/operate-reopen.png) · [checks/E2nA/operate](checks/E2nA/operate.json) · [截图](checks/E2nA/operate-reopen.png) · [checks/E2mD/browser](checks/E2mD/browser.json) · [checks/E2rD/browser](checks/E2rD/browser.json) · [inspect/E2mA](inspect/E2mA.json)

<a id="E3"></a>
## E3 绿植租摆

> 我们做写字楼绿植租摆，养护员发现死株要开换植单，扣库存并算客户这个月租金和换植费。

自然轮先启动 D。两边重新开空项目，合并补充内容为“养护员按客户、点位、品种和数量开换植单，确认后生效。 只算费用，不需要收款结单。 换植费每盆30元，确认才扣库存，原点位盆数和月租不变。月租按在租盆数乘合同月租单价。”

预存变更为“主管说换植费以后20元，加摆月租按剩余天数折算；旧单不改。”本题没有提交该变更。

| 侧别 | 业务判定 | 主对照消息或请求与已知消耗 |
| --- | --- | --- |
| [AISEP](runs/E3mA.json) | 部分 / 通过 / 未测 | 2 条，20,498 token，71.9 秒 |
| [直接 Harness](runs/E3mD.json) | 中止 / 未测 / 未测 | 11 条，597,992 token，287.1 秒 |

**Studio**　领用一盆从 5 减到 4。工单计材料 12 元，未按每盆 30 元另计换植费，缺合同月租，还显示收款。另测库存 1 领 2 被拒，数据未变。返回 409，尚未继续分析。

**Harness**　没有完整脚本，浏览器未得到可操作的业务结果。修正后仍无完整脚本。

**运行回执**　[E3nA](runs/E3nA.json) · [E3nD](runs/E3nD.json) · [E3mA](runs/E3mA.json) · [E3mD](runs/E3mD.json) · [E3rA](runs/E3rA.json) · [E3rD](runs/E3rD.json)

**操作和读回**　[checks/E3mA/operate](checks/E3mA/operate.json) · [截图](checks/E3mA/operate-reopen.png) · [checks/E3mA/over](checks/E3mA/over.json) · [截图](checks/E3mA/over-reopen.png) · [checks/E3mD/browser](checks/E3mD/browser.json) · [checks/E3rD/browser](checks/E3rD/browser.json) · [inspect/E3mA](inspect/E3mA.json)

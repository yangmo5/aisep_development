from pathlib import Path
import json
j=lambda s:json.loads(Path(s+'.json').read_text(encoding='utf-8-sig'));live={k:v for f in ['showcase','additional','editors'] for k,v in j(f)['projects'].items()};rows={r['key']:r for r in j('showcase-studio-final')['rows']}
guide='''# 在电脑上试用本轮 AISEP

先打开[簇绒地毯点色图](http://127.0.0.1:4346/?lang=zh-CN&project=p_20261215_e8043b)。若服务已关闭，双击根目录的 [start-aisep-cross.bat](../../../start-aisep-cross.bat)。启动器会校验并复用已启动的实例，保留试用记录。原有 4345 独立保留。换了电脑需要重新准备数据和 Node.js 运行环境，单独复制脚本无法带走数据库。

这里全部是合成数据。进入 Studio 直接操作原型不会请求模型或启动工程。点左上角「新建项目」可以自己出新题，提交需求或自然语言修改时可能实际调用模型。试用区的写入会保存在该项目，切换语言不会替你清除。右侧「核对业务流程」可以查看范围并返回，交付确认留给业务用户。

## 从这几处开始

1. **点色**　在「暮色松湖」选一种颜色拖过几格白色。右侧数字立即变化，点「撤销」整笔恢复。下拉还可以选原来的 4×3 小图。现场操作后[逐格核过](onsite1.json)。
2. **看坡度**　在「登山步道剖面」选「松湖环线 · 北坡」，点「游标」，输入 2400，点「读取」。海拔为 139 米，平均坡度为 +5.8%。点「调整」试着移动节点。图上红线标出超过阈值的区段。
3. **改字距**　在「发光字排布」看「山茶铺」。总宽 363 mm，余量 37 mm。拖动字块或间距看新总宽。5 mm 吸附从新操作开始生效，原先 18 mm 的间隙不会自动取整。
4. **对账**　「双表核对」里点 02，看 20 与 18 两处原值，再点「下载差异 CSV」。差额是到账减报名，下载[应有三条差异](trialsverified/D13.csv)。01 和 1 是两个编号。
5. **比较变更影响**　在「拼箱运费」左上选择「试算 1」，与「已结算 3」比较。10 元分三份，原来甲多 1 分，规则改后未结算试算改给丙。[采用前](trialsverified/D08-apply-preview.png)与[采用后](trialsverified/D08-reallocated.png)。
6. **看连续业务**　「宠物善后管理」从前台进入「全部 5」，按编号区分同名服务单。选尾号 004 看待交接，再换接运身份看能查到什么。下方独立应用采用了第二版规则，另有新增的第六单。

图片仅在原浏览器本地保存。首次换浏览器打开「设计稿圈注」，选 V1 再关联 [v1.png](v1.png)。对比项目用 [before.png](before.png) 和 [after.png](after.png)。关联原图与添加新版本是两种操作。

## 四个独立运行的应用

打开[本机试用账号文件](../../../code/data/cross-showcase-apps/本机试用账号.txt)，按应用和岗位选择账号。账号只供本机隔离试用，请勿转发。岗位切换先退出。数据不会写回 Studio。选择不同的 127 回环地址让四个应用能在同一浏览器里同时保持登录。

| 应用 | 岗位与建议操作 |
| --- | --- |
| [价目表](http://127.0.0.11:4351/) | 经营者下载 CSV。青釉杯和杯垫的原价分别为 36.50、1.05，九折后分别为 32.85、0.95 |
| [报销](http://127.0.0.12:4352/) | 申请人查看 E1–E5，换审批人和财务核对待办。第二版只对新申请执行 2,000 元审批门槛 |
| [剧场选座](http://127.0.0.13:4353/) | 前台切换两场看 B2。第一场林同学，另一场沈先生。用独立浏览器窗口或不同浏览器配置分别登录，避免同账号旧标签失效 |
| [善后交接](http://127.0.0.14:4354/) | 前台点「全部」查六单，按单号末三位查 001 和 004。切换为接运、操作员或店长对照。模拟时间边界见[回执](app-chain-next-restart.json)，现场使用当前时间 |

## 全部 30 个项目

每项均已在重启后用桌面浏览器打开。时间是本机一次读取到原型就绪，包含服务等待，未含生成和人工操作。点击「截图」查看原始画面。业务断言另见[逐题表](cases.md)。

| 试用项目 | 主要操作 | 重新打开 | 画面 |
| --- | --- | ---: | --- |
'''
order='X10 H02 H06 D13 D08 D01 D18 H08 Y01 Y04 Y03 Y02 D02 D03 X06 G07 X04 X08 X12 X05 X09 X07 X11 D12 H01 H10 H05 H09 H11 H12'.split();assert set(order)==set(live)==set(rows)and len(order)==30
cases={v['key']:v for v in j('case-index')}
for k in order:
 v=live[k];r=rows[k];assert r['id']==v['id']and r['pass'];guide+=f"| [{k} {v['name']}]({v['url']}) | {cases[k]['focus']} | {r['ms']/1000:.2f} 秒 | [截图](showcase-final-{k}.png) |\n"
Path('guide.md').write_text(guide+'\n[完整结果](receipt.md) · [原型检查](showcase-studio-final.json) · [应用和角色检查](showcase-app-check-final.json) · [恢复演练](restore-chain1.json)\n',encoding='utf8')

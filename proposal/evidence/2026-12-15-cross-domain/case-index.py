import json,statistics,hashlib,re,collections
from pathlib import Path
get=lambda n:json.loads(Path(n).read_text(encoding='utf-8-sig'));sha=lambda n:hashlib.sha256(Path(n).read_bytes()).hexdigest()
ref=lambda n:get(n+'.json');book=ref('../../plans/2026-12-15-aisep-cases');allcases={r['id']:r for k in ['historical','public'] for r in book[k]};
for src in ['random/G1','random/G2','random/G3','random/X1','random/X2','random/X3','random/Y1','sealed/H1','sealed/H2','sealed/H3','supplement/H04']:
 for r in ref(src):allcases[r['id']]=r
assert len(allcases)==88
projects={k:v for f in ['showcase','additional','editors']for k,v in ref(f)['projects'].items()};assert len(projects)==30
phase={'prototype':'已出现原型','blocked':'中止','intake-clarification':'需澄清'}
first=ref('first-checkpoint');h=ref('holdout-report');held={x['key']:x for x in h['rows']};assert len(held)==12;assert h['totals']['initial']['complete']==h['totals']['locked']['complete']==0
batches={x['key']:x for f in ['trialsverified-report','afterverified-report'] for x in ref(f)['rows']};assert len(batches)==55
out=['# 逐题对照和原始记录','','[总报告](receipt.md) · [计划原话](../../plans/2026-12-15-aisep-cases.json) · [内部留出逐项判定](holdout-report.md) · [用量](usage1.json)','','以下按题号去重。R、D、G、H 合计 72 题，X、Y 另列 16 题。点击题名可查首次记录，点击「工作版」可查复用的原回答文件、哈希和问题 ID，点击「操作」可查每步结果。只有已经放入 4346 的项目带有「试用」入口。','', '初测记录只给开场白。首次展示原型仍可能不能办事。定稿列指离线重放后通过了指定浏览器动作、例外、修改和保持行为，不能由此认定完整规格通过。秒数是自动化计时。首问至就绪和重新打开后至首组断言分属两次会话，不能相加当真人用时。中止仍保留在原分母。若 H、Y 首测失败，后续回归列对首次成绩没有影响。',''];rows=[]
def clean(s):return str(s).replace('|','／').replace('\n',' ')
def link(s,u):return '['+clean(s)+']('+u+')'
def add(r):out.append('| '+' | '.join(str(x) for x in r)+' |')
def name(k,n):return link(k+' '+allcases[k]['title'],n)
def live(k):return link('试用',projects[k]['url'])if k in projects else '—'
rr=ref('rverified/workflow-run');assert len(rr)==6 and all(v['status']==0 for v in rr)
out+=['## R　历史归档','','按任务书原有 18 项短需求和 12 条流程计。旧脚本寻找已移除的定制入口，报销保留[原失败](r0/workflow-run.json)和[仅改脚本的复验](r1/workflow/expense-browser.json)。额外 proof-replay 不另加一题。','', '| 题目与开工记录 | 定稿 | 重放来源 |','| --- | --- | --- |']
for r in first['R']:
 k=r['id'];n=r['file'];v=re.sub('^r[01]/','rverified/',n);d=get(v);assert d['ok']and d['calls']==0 and not d.get('errors')and not d.get('builds');assert r['passed'];add([name(k,n),link('通过',v),clean(d.get('origin',d.get('run','')))]);rows.append(dict(key=k,title=allcases[k]['title'],baseline=n,final=v,verified=sha(v),offline=True))
notes={}
for group,lines in {
'D':['两场同座隔离，重复占用和定向释放','按比例缩放，换版隔离，隐藏及恢复批注','实测两侧像素，换源后配对，交换保留','跨午夜按日切分，在实际日期扣休息','重叠允许，实播两段，去重 7 秒','同教练或场地冲突，释放后复用','从 8 份按原基数换算 6 与 12 份','改余分顺序，取消后采用，结清不变','积分及净胜，定向改分保留两场','同曲不同次，复制歌单再单独删','三包各 200 g，第二包只退回一次','仅查看已发布版本，旧版恢复为新草稿','两边回查，保留 01 和 1，差异 CSV','冲突取消无写入，保留原词再合并','姓名缺失定位，同名只补打第二张','独立评委互盲，仅差值超过 10 标记','两种物料计量，按比例拆回并拒绝超拆','五单八项，按尾号搜索，取消再采用'],
'G':['算用量，确认才消耗余料','拖放预览，锁定和解锁后旋转','两人认领冲突，未结分值随复测变化','定金与余款，插单附加费与按日结账','排除一项仅改总计，零损耗重算','零件拖放，启用吸附后双轴核对','位置与品类，封窑后拒移，重开保留','按件返工，定金只扣一次，禁止重复收款','逐项取整与精确合计分别核对','版本隔离，颜色筛选，归档仍可查','已审计数，关闭后拒收，待审保留','两晚、定金、冲突和维护期'],
'X':['分房筛选不改数量及日期基准','滑杆与输入同步，两套参数对比','按人筛选与工作量，超量可提示','预留和收款，余款优先，已付不变','同日里程，保养重置，删除首条重定基准','点线与分色计量，撤销重画','认领后锁定，定向退回，原记录保留','缺料整单拒绝，预留、结清、双下限','盐度上下限，同批追加保留原投料','点色、整笔撤销、重做、裁切恢复','岗位限额，交换需批准，锁定后保留','库存和工时，未确认前只收检测费'],
'H':['复制后独立改价，双向排序保留原单','剖面拖动和约束，游标插值，刷新','缺分段转写协作与版本','配比、预占与结算未串联','开封推算、筛选、完成和恢复','拖动改间隔，吸附不改旧间距','缺必到名单和排练版本','共享人员与车辆，定金和分次收款','组合标签，搜索和修改只更新原箱','边界拒绝，剪贴板替身成功和拒绝','冲突和限额，同名定向退出与补位','按人领料收款，完工旧单算毛利'],
'Y':['分摊建议，作废需理由，保留历史','半米坐标、端点、总长预警与筛选','按时段认领、冲突、转交、缺席','称重、分级、出库和分次收款']}.items():
 for i,n in enumerate(lines):notes[group+f'{i+1:02}']=n
for group,title in [('D','公开诊断'),('G','随机开发'),('H','内部留出，表中首次结果使用锁定版'),('X','补充开发，不计入原计划'),('Y','二次取样，首测 0/4')]:
 out+=['',f'## {group}　{title}','','| 题目与首问 | 首次可见结果 | 定稿工作版与操作 | 本轮实测重点或未完成项 | 工作版就绪 / 首组断言（秒） | 现场 |','| --- | --- | --- | --- | ---: | --- |']
 for k in sorted(k for k in allcases if k.startswith(group)):
  n=({'D':'initial','G':'initial','H':'locked','X':'xfirst' if int(k[1:])<=8 else 'xthird','Y':'postrun'}[group])+'/'+k+'-0.json';a=get(n);assert a['text']==allcases[k]['firstMessage'],k
  orig=phase[a['status']];more=n.replace('-0.json','-answer.json');v=dict(key=k,title=allcases[k]['title'],firstMessage=a['text'],firstReceipt=n,status=a['status'],initialTokens=a['total'],initialReadyMs=a.get('readyMs'),questions=len(a.get('questions',[])),focus=notes[k]);
  if group=='H':orig=clean(held[k]['locked']['note']);v['pair']=held[k];assert not held[k]['locked']['complete']
  elif group=='Y':orig={'Y01':'答后超额','Y02':'能画线，缺端点和限长','Y03':'岗位表缺日期时段','Y04':'答后超额'}[k];v['taskPass']=False
  if a['status']=='intake-clarification' and Path(more).exists():
   v['answerReceipt']=more;v['answerStatus']=get(more)['status'];orig+=' '+link('答后'+('中止' if v['answerStatus']=='blocked'else '记录'),more)
  if k in projects:v['studio']=projects[k]['url']
  if k in batches:
   item=batches[k];u=item.get('path',item.get('step'));b=get(u);assert item['pass']and b['pass']and b['calls']==b['builds']==0 and b['replays']and not b['errors'] and b['sourceRoot']=='tmp/cross-final02/code';t=b['arm']+'/'+k+'-'+b['source']+'.json';d=get(t);assert d['pass']and d['modelCalls']==d['builds']==0 and d['replay'];
   for e in d['events']:assert sha(e['fn'])==e['h']
   for e in b['replays']:assert sha(e['fn'])==e['hash']
   v.update(replay=t,trial=u,trialSha=sha(u),changes=b['replays'],assertions=[e['name']for e in b['steps']],readyMs=d['readyMs'],firstCheckMs=b['steps'][0]['ms'],initialResponseSource=d['initial'],skippedLaterModelResponses=d.get('excludedLaterFallbacks',0),liveModelCalls=0,builds=0)
   links=link('工作版',t)+' · '+link('操作',u);times=f"{v['readyMs']/1000:.2f} / {v['firstCheckMs']/1000:.2f}"
  else:assert k in ('H03','H04','H07');links='未完成';times='—'
  add([name(k,n),orig,links,notes[k],times,live(k)]);rows.append(v)
assert len(rows)==len({r['key']for r in rows})==88;out+=['','X01、X02 和 H05 各取归档首份声明，未复用当时退回长流程的后续 10、9、10 次回答。这些尝试仍计入用量。回放通过只能证明目前能处理该声明。H03、H04、H07 保持未完成。','']
Path('case-index.json').write_text(json.dumps(rows,indent=2,ensure_ascii=False)+'\n',encoding='utf8');Path('cases.md').write_text('\n'.join(out),encoding='utf8');print('cases',len(rows));
for group in 'DGXYH':
 rr=[d for d in rows if d['key'].startswith(group) and d.get('replay')];print(group,len(rr),statistics.median([v['readyMs'] for v in rr]),statistics.median([v['firstCheckMs']for v in rr]),sum(len(v['changes'])for v in rr))

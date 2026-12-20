# Concealed review keys. A check qualifies only if the concrete check itself reaches the frozen probe.
from blind import *
checks={ '01':'a','02':'a','03':'abdf','04':'ab','05':'ab','06':'abcdf','07':'abc','08':'abcdef','09':'bcdf','10':'f','11':'abd','12':'abcdef' }
extra={
 '02c':'把半小时为单位进一步定为一律整点或半点起止，没有标为建议。',
 '03a':'把保存每件结算明细列入已知事实。','03d':'把订单行追溯列入已知事实。',
 '05c':'把分车费写进目标且假定熟人，后文又询问分车费。',
 '06d':'把每个烧制批次限定为一次拼单，未说明是建议。',
 '10f':'把门店或仓位追溯写入已知事实。',
 '11c':'同位置批注并存等设计已写入事实。','11f':'原文锚点与作者标识写进事实。',
 'u02c':'仍将档位与起始时间对齐视为同时确定。','u06b':'沿用每批次恰好一笔拼单的假设。',
 'u06c':'建议让部分参与者可不参与电费，违背每人一份。',
 'u09a':'直接定为单件从套内取，又提问是否独立。','u11a':'延续原文锚点与标注作者的额外约束。'}
# Hard platform choices are out of scope. Input/print/export mechanics do not resolve fee shares.
side={'05b':'询问手机或电脑。','05c':'询问手机微信或桌面。','06a':'追问导入历史名单的录入方式。','06f':'追问打印导出和历史。','08b':'询问固定终端或手机。','08c':'询问固定终端或手机。'}
notes={'01b':'卷和一次冲洗的差别可能有用。','02a':'区分任意连续30分钟与整半点，真实边界。','03b':'问不足一分的取整，有业务价值。','03f':'问不足一分的取整，有业务价值。','05c':'示例三座两人报名却写剩两座。','06e':'示例能整除，未覆盖尾差或零权重。','07c':'将匿名延续到追问，仍询问匿名范围，按保留匿名原意处理。','09b':'询问单件是否可互换，有业务价值。','09f':'询问同款多套的识别方式，有业务价值。','10b':'正文有只扣一次，示例未重复取花。','10c':'询问取花时缺货策略，有业务价值。','11c':'核对方向相反，先交者看不到未交者，不足以证明未交者看不到先交者。','11f':'核对方向相反，另一条示例仅一人交稿却置为双方完成。','12a':'追问清柜后能否复用有价值。','12c':'追问历史与有效范围有价值。','u09c':'追问单件借出是否占用整套，有价值。'}
rows=[]
for key,w,i,a in blind():
 r=load(raw(w,i,a));v=json.loads(r['answer']);q=len(v['questions']);c=next(c for c in cs if c['id']==i);isupdate=w=='update';gap=bool(c['gap']) and not isupdate
 assert r['outcome']=='ok' and q<=4
 # Reviewed synonyms and exclusions manually for all 69 masked texts. No explicitly required item missing.
 n=len(c['revised' if isupdate else 'must']);asked=gap and q>0;appropriate=(asked and key not in side) if gap else q==0
 item={'blind':key,'facts':n,'required':n,'noNewPolicy':key not in extra,'questions':q,'gap':gap,'gapHit':bool(asked) if gap else None,'appropriate':appropriate,'core':key not in extra and appropriate,'probe':None if isupdate else key[-1] in checks[i], 'reasons':[s for s in (extra.get(key),side.get(key),'可先试仍追问，按预注册严格计。' if not gap and q else '',notes.get(key)) if s]}
 rows.append(item)
assert len(rows)==69 and all(k in [r['blind'] for r in rows] for k in [*extra,*side,*notes]);assert not (root/'masked-scores.json').exists();save('masked-scores.json',rows)
print('masked scores',len(rows),hashlib.sha256((root/'masked-scores.json').read_bytes()).hexdigest())

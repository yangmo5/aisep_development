"""Independent case setter. No product code, past runs or implementation hints are sent."""
from pathlib import Path
from datetime import datetime
import json,subprocess,sys,hashlib
here=Path(__file__).resolve().parent
assert (here/'lock.json').exists()
name=sys.argv[1] if len(sys.argv)>1 else 'first'
file=here/('carbon-'+name)
prompt='''你是独立的软件工程评估者。只按以下文字出题，不调用任何工具，不查看本地文件、网页、对话或代码。你在为两种不同的产品从零测试生成桌面 Web 交互原型的水平，独立制定题目和验收标准。不得提供内部推理，只给 JSON 对象 {"cases":[...]}，不要代码块。
设计12个彼此不同的、日常有人会用的小软件需求。每个案例是一个普通人在聊天框中会说的短句，中文15到50字。各有一项清晰能动手做的核心业务。不要重复同一业务结构换行业名称，不要出开发技术题，不要陷阱题。每组3个题号，按这个顺序 P1,P2,P3 是个人工具和计算，R1,R2,R3 是跨角色业务，L1,L2,L3 是关联数据与变更，I1,I2,I3 是交互与效果。组内难度简单两个、中等一个。软件可在一台电脑浏览器离线试用，无外部依赖，允许内置数据与切换试用角色。每题用自己的实际数据即可在一分钟内操作验证，不用硬件、联网、音视频、上传、读外部文件、真实账号或当前时间。不要涉及医疗、司法、金融决策、色情、网络攻防或危险行为。
排除已有业务及同构变体：留言板、回复、点赞投票、学生审核、报名限额、每日饮水、提醒、节拍器及闪灯、调色、词卡、问答、字幕、Markdown、图像批注、地图、排班、诊所预约、待办看板、采购报销及跨组审批、汇总金额、报价器、货运打折、库存进销存、印刷、器材借还、校刊审稿、镜片、电路、放生、食堂、聊天、缺陷工单、质检。
每题字段仅有 id,first,facts,action,counter,change,revised，全部是中文短字符串，id用约定题号。first只有给生成端的原始短句，不给表结构、技术方案和验收。facts是一句话的最小业务澄清，只有被问到时才回答。action给出首笔动作的输入例子和明确可观察结果，counter是原话就能推出的边界反例和预期结果，不能强加题外规则。change是用户之后说的一句具体小调整，revised验证修改确实生效且保留未改行为或原数据。不要给模糊主观分，举例要自己核算正确。'''
if name!='first':prompt+='\n只补抽下列题号，仍按相同格式返回。不要复用这些题的核心结构。'+sys.argv[2]
def save(suffix,text):
 with file.with_suffix(suffix).open('x',encoding='utf-8') as f:f.write(text)
save('.txt',prompt)
def now():return datetime.now().astimezone().isoformat()
meta={'started':now(),'cwd':str(Path.cwd()),'model':'gemini-4-carbon-high','effort':'high','lock':hashlib.sha256((here/'lock.json').read_bytes()).hexdigest()}
try:
 p=subprocess.run([str(Path.home()/'.gemini/bin/agy.exe'),'--mode','plan','--model',meta['model'],'--effort','high','--output-format','json','--print-timeout','14m','--print',prompt],stdin=subprocess.DEVNULL,capture_output=True,timeout=910)
 r=json.loads(p.stdout.decode('utf-8-sig'));meta.update({k:r.get(k) for k in ['conversation_id','num_turns','status','usage','duration_seconds']});meta['denied']=len(r.get('denied_actions') or [])
 raw=r['response'];save('.md',raw);parsed=json.loads(raw.removeprefix('```json').strip().removesuffix('```').strip());save('.json',json.dumps(parsed,ensure_ascii=False,indent=2));print(len(parsed['cases']),'cases')
finally:
 meta['finished']=now();save('.receipt',json.dumps(meta,ensure_ascii=False,indent=2));print(meta)

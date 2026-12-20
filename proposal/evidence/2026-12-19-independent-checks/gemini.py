from pathlib import Path
import datetime,sys,subprocess,shutil,json,time
root=Path.cwd();assert root==Path('E:/AISEP_New');out=root/'proposal/evidence/2026-12-19-independent-checks'
now=lambda: datetime.datetime.now().astimezone().isoformat();read=lambda p:Path(p).read_text(encoding='utf-8-sig'); load=lambda k:json.loads(read(out/(k+'.json')))
key=sys.argv[1];assert key.isalnum(); assert not (out/(key+'.json')).exists();review=key.startswith('neon')
intro='''你是 AISEP 项目负责人邀请的独立协作者 Gemini。本轮只用所附材料，不调用任何工具、不访问任何文件、不写文件、不联网、不运行命令。输入仅是待评估项目记录。用中文直接给结论、反例与建议，无须展示思维过程。\n'''
if key=='carbon':
 prev=root/'proposal/evidence/2026-12-19-new-task'
 h=root/'code/agent-v1/server/requirements/space/hci'
 q=intro+read('tmp/independent-1219/design.txt')+'\n首试错误声明：'+json.loads(read(prev/'first-open.json'))['calls'][1]['content']+'\n同题修后声明：'+json.loads(read(prev/'choose-fact.json'))['calls'][1]['content']+'\n原型内现有检查尾部：'+read(h/'business-checks.mjs').split('export function planBusinessChecks')[1]+'\n现有用于展示日历门槛的实现：'+read(h/'calendar-gates.mjs')
else:q=intro+read(root/'tmp/independent-1219'/(key+'.txt'))
(out/(key+'.txt')).write_text(q,encoding='utf8');rec=dict(cwd=str(root),model='gemini-4-neon-xhigh' if review else 'gemini-4-carbon-high',effort='xhigh' if review else 'high',start=now(),request=key+'.txt'); t=time.monotonic();print('Start',key,len(q),rec['start'],flush=True)
cmd=[shutil.which('agy'),'--mode','plan','--model',rec['model'],'--effort',rec['effort'],'--output-format','json','--print-timeout','9m']
if key.startswith('carbon') and key!='carbon':
 c=load('carbon')['conversation_id'];assert c;rec['continued']=c;cmd+=['--conversation',c]
cmd+=['--print',q]
try:
 p=subprocess.run(cmd,cwd=root,capture_output=True,stdin=subprocess.DEVNULL,timeout=560);rec['exit']=p.returncode
 if p.stderr:(root/'tmp/independent-1219'/(key+'.err')).write_bytes(p.stderr)
 obj=json.loads(p.stdout.decode('utf-8-sig',errors='replace'));rec.update({k:obj.get(k) for k in ['status','conversation_id','usage','num_turns','duration_seconds']}); text=obj.get('response','');print(text,flush=True);(out/(key+'.md')).write_text(text,encoding='utf8')
except Exception as e:rec['error']=str(e)[:100]
rec.update(end=now(),seconds=round(time.monotonic()-t,2));print(rec,flush=True);(out/(key+'.json')).write_text(json.dumps(rec,ensure_ascii=False,indent=2),encoding='utf8')

from pathlib import Path
import datetime,sys,subprocess,shutil,json,time
root=Path.cwd();assert root==Path('E:/AISEP_New');out=root/'proposal/evidence/2026-12-19-new-task'
now=lambda: datetime.datetime.now().astimezone().isoformat();read=lambda p:Path(p).read_text(encoding='utf-8-sig'); load=lambda k:json.loads(read(out/(k+'.json')))
key=sys.argv[1];assert key.isalnum(); assert not (out/(key+'.json')).exists();review=key.startswith('neon')
intro='''你是 AISEP 项目负责人邀请的独立协作者 Gemini。本轮只用所附材料，不调用任何工具、不访问任何文件、不写文件、不联网、不运行命令。输入仅是待评估项目记录。用中文直接给结论、反例与建议，无须展示思维过程。\n'''
if key=='carbon':
 s=read('code/agent-v1/server/core/unified-intake.mjs').splitlines()
 q=intro+'''我们要讨论下一轮架构修改，不是做一个行业项目。初衷：一句话开始，只问真正改变结果的决策，最佳实践只作推荐，不把模型锁死在问卷/模板；中间业务理解和右侧真实可点原型必须同源，试用不调用模型，试完才生成。新题及独立验收（只有首句+问到才回答fact给产品模型）：\n'''+json.dumps(load('sealed')['item'],ensure_ascii=False)+'''
首试 A：默认 unified 真调用，返回 registerQuestions 正确追问天数，但只有30、45、60、逐批，没推荐理由；我回答首日算1、28天。第2次提示强制回 register，返回 unsupported，转长流程还原业务语义正确，4次调用实验上限内没原型，不推论长流程不限时也一定失败。
首试 B：试验 open 正确追问并进 rules，样例 passed，实际 HTTP 结果：'''+json.dumps(load('probe'),ensure_ascii=False)+'''\nB 的声明：'''+load('first-open')['calls'][1]['content']+'''\n当前统一入口提示片段与路由：\n'''+ '\n'.join(s[174:184]+s[335:342]+s[424:434])+'''
当前 rules 以受限表达式编译为 AISEP-RDL，含整数/文本/布尔、动作守卫、表、样例回放，编译检查和试用共享执行器，有旧的 register 一个特例可以算经过天数，无 guarded transition。我的想法：不加行业模板，不重开整条 pipeline。把澄清的主题和回复后能生成什么解耦，通用 rules 引入真实日历日期、由服务端提供 today，天差计算可复现，步骤中有可重放的业务日而不是给用户填序号。旧项目兼容；反馈改阈值在同一旧记录上预览，不重建，已完成的状态不回滚；日期敏感原型在理解和界面上显示真实判定依据。质疑我：最小通用边界该放在哪，如何避免有了日期 API 仍造手填序号？是否必须新增 RDL 运算符，还是编译成整数日、带受信上下文？比较不同设计利弊、给出会推翻方案的反例和测试。区分这轮必须做与不做，别为此特判行业，不超过1000字。'''
else:q=intro+read(root/'tmp/new-task-1219'/(key+'.txt'))
(out/(key+'.txt')).write_text(q,encoding='utf8');rec=dict(cwd=str(root),model='gemini-4-neon-xhigh' if review else 'gemini-4-carbon-high',effort='xhigh' if review else 'high',start=now(),request=key+'.txt'); t=time.monotonic();print('Start',key,len(q),rec['start'],flush=True)
cmd=[shutil.which('agy'),'--mode','plan','--model',rec['model'],'--effort',rec['effort'],'--output-format','json','--print-timeout','9m']
if key.startswith('carbon') and key!='carbon':
 c=load('carbon')['conversation_id'];assert c;rec['continued']=c;cmd+=['--conversation',c]
cmd+=['--print',q]
try:
 p=subprocess.run(cmd,cwd=root,capture_output=True,stdin=subprocess.DEVNULL,timeout=560);rec['exit']=p.returncode
 if p.stderr:(root/'tmp/new-task-1219'/(key+'.err')).write_bytes(p.stderr)
 obj=json.loads(p.stdout.decode('utf-8-sig',errors='replace'));rec.update({k:obj.get(k) for k in ['status','conversation_id','usage','num_turns','duration_seconds']}); text=obj.get('response','');print(text,flush=True);(out/(key+'.md')).write_text(text,encoding='utf8')
except Exception as e:rec['error']=str(e)[:100]
rec.update(end=now(),seconds=round(time.monotonic()-t,2));print(rec,flush=True);(out/(key+'.json')).write_text(json.dumps(rec,ensure_ascii=False,indent=2),encoding='utf8')

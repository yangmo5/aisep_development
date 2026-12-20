from pathlib import Path
import json,sys,subprocess,shutil,datetime
folder=Path('proposal/evidence/2026-12-19-decisions');name=sys.argv[1]; is_review=name.startswith('neon'); effort='xhigh' if is_review else 'high'; model='gemini-4-neon-xhigh' if is_review else 'gemini-4-carbon-high'
request=(folder/(name+'.txt')).read_text(encoding='utf-8'); assert len(request)<29500
assert Path.cwd().name=='AISEP_New'; rec={'start':datetime.datetime.now().astimezone().isoformat(),'model':model,'effort':effort,'cwd':str(Path.cwd())}
cmd=[shutil.which('agy'),'--mode','plan','--model',model,'--effort',effort,'--output-format','json','--print-timeout','100s','--print',request]
try:
 r=subprocess.run(cmd,stdin=subprocess.DEVNULL,capture_output=True,timeout=118);rec['exit']=r.returncode
 if r.returncode!=0:print(r.stderr.decode('utf8',errors='replace')[-380:])
 obj=json.loads(r.stdout.decode('utf-8-sig'));rec.update({k:obj.get(k) for k in ['status','usage','num_turns','duration_seconds','conversation_id']}); answer=obj.get('response','');print(answer[:1000]);(folder/(name+'.md')).open('x',encoding='utf-8').write(answer)
except Exception as e: rec['error']=type(e).__name__;print(rec)
rec['end']=datetime.datetime.now().astimezone().isoformat();(folder/(name+'.json')).open('x',encoding='utf-8').write(json.dumps(rec,ensure_ascii=False,indent=2))

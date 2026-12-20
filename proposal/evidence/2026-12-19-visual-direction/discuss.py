from pathlib import Path
import sys, shutil, json, datetime, subprocess
base=Path('proposal/evidence/2026-12-19-visual-direction');name=sys.argv[1];q=(base/(name+'.txt')).read_text(encoding='utf-8-sig');assert Path.cwd().resolve()==Path('E:/AISEP_New').resolve()
model='gemini-4-carbon-high'; meta=dict(model=model,effort='high',cwd=str(Path.cwd()),started=datetime.datetime.now().astimezone().isoformat());cmd=[shutil.which('agy'),'--mode','plan','--model',model,'--effort','high','--output-format','json','--print-timeout','4m']
if len(sys.argv)>2:cmd+=['--conversation',json.loads((base/(sys.argv[2]+'.json')).read_text(encoding='utf-8'))['conversation_id']]
cmd+=['--print',q];
try:
 p=subprocess.run(cmd,stdin=subprocess.DEVNULL,capture_output=True,timeout=255);meta['returncode']=p.returncode
 if p.returncode:print(p.stderr.decode('utf-8',errors='replace')[-380:]);
 obj=json.loads(p.stdout.decode('utf-8-sig'));meta.update({k:obj.get(k) for k in ['status','usage','num_turns','duration_seconds','conversation_id']});answer=obj.get('response','');(base/(name+'.md')).open('x',encoding='utf-8').write(answer);print(answer[:3950])
except Exception as ex:meta['error']=type(ex).__name__;print(meta['error'])
meta['ended']=datetime.datetime.now().astimezone().isoformat();(base/(name+'.json')).open('x',encoding='utf-8').write(json.dumps(meta,ensure_ascii=False,indent=2));print(meta.get('status'),meta.get('usage',{}))

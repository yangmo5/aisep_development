"""Freeze the final runtime by overlaying recorded code files on the public baseline. No project directories or local configuration."""
import sys,json,zipfile,hashlib
from pathlib import Path
here=Path(__file__).resolve().parent
root=here.parents[2]
read=lambda name:json.loads((here/name).read_bytes())
sha=lambda b:hashlib.sha256(b).hexdigest()
original=read('baseline.json'); final=read('state-final.json'); changed=final['changed']
assert sha((here/'baseline.zip').read_bytes())==original['baseline']==final['baseline']
assert all(k.startswith(('code/agent-v1/server/','code/agent-v1/ui/')) and '..' not in Path(k).parts for k in changed)
expected={**original['files'],**changed}
if sys.argv[1:]==['--create']:
 with zipfile.ZipFile(here/'baseline.zip') as old,zipfile.ZipFile(here/'final-runtime.zip','x',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as version:
  for k,v in sorted(expected.items()):
   assert '.env' not in Path(k).name and 'data' not in Path(k).parts and not (root/k).is_symlink()
   b=(root/k).read_bytes() if k in changed else old.read(k)
   assert sha(b)==v and (root/k).read_bytes()==b,k
   version.writestr(k,b)
else:assert sys.argv[1:]==['--verify']
for k,registry in [('baseline',original['files']),('final-runtime',expected)]:
 with zipfile.ZipFile(here/(k+'.zip')) as archive:
  assert sorted(archive.namelist())==sorted(registry)
  for p,v in registry.items():assert sha(archive.read(p))==v,p
 print(k,len(registry),sha((here/(k+'.zip')).read_bytes()))

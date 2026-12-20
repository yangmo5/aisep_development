from pathlib import Path
import sys,hashlib,json,zipfile,tempfile,datetime,subprocess
here=Path(__file__).resolve().parent
root=here.parents[2]
paths=['code/agent-v1/'+x for x in ['server','ui','prompts','demo','rilc','runtime-dependencies','skills']]+['code/'+x for x in ['software_engineering_templates','public','skills','lib','studio.mjs','studio-config.mjs','package.json','docs/ui/generated-app.md']]
sha=lambda b:hashlib.sha256(b).hexdigest()
files={}
label=sys.argv[1]
assert label.replace('-','').isalnum()
with zipfile.ZipFile(here/(label+'.zip'),'x',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
 for name in paths:
  p=root/name
  for f in sorted(p.rglob('*') if p.is_dir() else [p]):
   if not f.is_file() or f.is_symlink() or any(x in f.parts for x in ['node_modules','__pycache__','.git']) or f.name.startswith('.env'):continue
   rel=f.relative_to(root).as_posix();data=f.read_bytes();files[rel]=sha(data);z.writestr(rel,data)
(H:=here/(label+'.json')).write_text(json.dumps(dict(node=subprocess.check_output(['node','-v'],text=True).strip(),created=datetime.datetime.now().astimezone().isoformat(),baseline=sha((here/(label+'.zip')).read_bytes()),files=files),indent=1),encoding='utf-8')
tmp=root/'tmp'/('cross-'+label)
tmp.mkdir(parents=True,exist_ok=False)
with zipfile.ZipFile(here/(label+'.zip')) as z:z.extractall(tmp)
assert all(sha((tmp/k).read_bytes())==v for k,v in files.items())
print(len(files),tmp,sha((here/(label+'.zip')).read_bytes()))


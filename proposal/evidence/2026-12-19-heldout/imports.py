from pathlib import Path
import json,hashlib,shutil,datetime
here=Path(__file__).resolve().parent
root=here.parents[2];product=root/'tmp/loop19/heldout-product'
reg=here/'imports.json'
if not reg.exists():
 digest={}
 for f in (root/'code/agent-v1/demo').rglob('*'):
  if not f.is_file() or f.name.startswith('.env'):continue
  assert not f.is_symlink() and f.resolve().is_relative_to(root/'code/agent-v1/demo')
  rel=f.relative_to(root);d=product/rel;assert not d.exists();d.parent.mkdir(exist_ok=True,parents=True);shutil.copyfile(f,d)
  digest[rel.as_posix()]=hashlib.sha256(d.read_bytes()).hexdigest()
 reg.write_text(json.dumps(dict(at=datetime.datetime.now().astimezone().isoformat(),reason='Startup before case disclosure failed on static import agent-v1/demo/rdl-library/template.mjs. Add unchanged demo folder only.',entries=digest),indent=2),encoding='utf8')
for rel,sha in json.loads(reg.read_text())['entries'].items():assert hashlib.sha256((product/rel).read_bytes()).hexdigest()==sha
print('Static imports verified')

from pathlib import Path
from hashlib import sha256
import shutil,sys,json
base=Path('code');target=Path('tmp/20261219-decisions-'+sys.argv[1]+'/code');root=Path(__file__).parent
assert not target.exists(); files={};orig=json.loads((root/'base.json').read_text())
for path in sorted(set(orig)|{str(p.relative_to(base).as_posix()) for p in (base/'agent-v1/server/core').glob('*.mjs')}|{'agent-v1/tests/interaction-exercise.mjs','agent-v1/tests/open-decisions.test.mjs','agent-v1/tests/transaction-draft.test.mjs'}):
 assert '.env' not in path and not path.startswith('data/') and not path.startswith('/')
 src=base/path;dest=target/path;dest.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(src,dest);files[path]=sha256(dest.read_bytes()).hexdigest()
(root/(sys.argv[1]+'.json')).open('x',encoding='utf-8').write(json.dumps(files,indent=2));print(len(files),len([p for p in files if files[p]!=orig.get(p)]))

from pathlib import Path
import shutil
root=Path(__file__).resolve().parents[3]
copy=root/'tmp/loop19/heldout-product'
copy.mkdir(exist_ok=False)
folders=['agent-v1/server','agent-v1/ui','agent-v1/prompts','agent-v1/skills','agent-v1/runtime-dependencies','agent-v1/rilc','lib','skills','project_knowledge','software_engineering_templates','public']
entries=[root/'code'/name for name in ['studio-config.mjs','studio.mjs','server.mjs','package.json']]
for d in folders:
 src=root/'code'/d
 assert src.is_dir(),str(src)
 entries.extend(p for p in src.rglob('*') if p.is_file() and not p.name.startswith('.env'))
for src in entries:
 assert src.resolve().is_relative_to(root/'code') and not src.is_symlink()
 target=copy/src.relative_to(root)
 target.parent.mkdir(exist_ok=True,parents=True)
 shutil.copyfile(src,target)
print(len(entries),'files copied. No environment, projects or workspace data copied.')

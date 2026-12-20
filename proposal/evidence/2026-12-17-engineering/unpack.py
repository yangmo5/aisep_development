from pathlib import Path
import hashlib, json, sys, zipfile, re
base=Path(__file__).resolve().parent
source,tag=sys.argv[1:]
assert all(re.fullmatch('[a-z0-9-]+',s) for s in (source,tag))
r=json.loads((base/source/'result.json').read_text(encoding='utf8'));assert r['ok']
folder=base.parents[2]/'code'/'data'/('studio-engineering-1217'+r['suffix'])/'downloads'/source
archive=folder/r['download'];assert r['sha256']==hashlib.sha256(archive.read_bytes()).hexdigest()
dest=folder/(tag+' 独立使用');dest.mkdir()
with zipfile.ZipFile(archive) as z:
 assert z.testzip() is None
 names=z.namelist();assert len(names)==len(set(names))
 for n in names:
  assert n.startswith(('application/','rdl/generated/')) or n in ('README.txt','01-setup.cmd','02-start.cmd')
  assert not n.endswith(('.sqlite','.env','.db')) and (dest/n).resolve().is_relative_to(dest.resolve())
 assert {'01-setup.cmd','02-start.cmd','application/package.json','application/server.mjs','rdl/generated/business-service.mjs'}<=set(names)
 z.extractall(dest)
assert not (dest/'data').exists()
summary=dict(source=source,tag=tag,id=r['id'],sha256=r['sha256'],suffix=r['suffix'],members=len(names),crc=True,empty=True,directory=dest.name)
(base/(tag+'-unpack.json')).write_text(json.dumps(summary,indent=2,ensure_ascii=False)+'\n',encoding='utf8')
print(len(names), 'CRC OK', dest.name)

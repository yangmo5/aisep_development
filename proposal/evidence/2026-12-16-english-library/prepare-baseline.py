# Verify that the previous service archive contains the exact pre-edit library, then copy the runtime into an isolated directory.
from pathlib import Path
from zipfile import ZipFile
from hashlib import sha256
import json, sys
here = Path(__file__).resolve().parent
archive=here.parent/'2026-12-15-cross-domain/final02.zip'
dest=Path(sys.argv[1]).resolve()
dest.mkdir(parents=True,exist_ok=True)
with ZipFile(here/'before.zip') as before, ZipFile(archive) as prior:
    assert all(prior.read(p)==before.read(p) for p in before.namelist())
    hashes={}
    for p in prior.namelist():
        if not p.startswith('code/') or p.endswith('/'): continue
        out=(dest/p).resolve()
        assert out.is_relative_to(dest)
        data=prior.read(p)
        if out.exists():
            if data!=out.read_bytes(): raise ValueError(f'Unexpected file already exists at {out}')
        else:
            out.parent.mkdir(parents=True,exist_ok=True)
            out.write_bytes(data)
        hashes[p]=sha256(data).hexdigest()
    results={'runtime':'final02.zip','archiveSHA256':sha256(archive.read_bytes()).hexdigest(),'matchedBeforeFiles':len(before.namelist()),'extractedRuntimeFiles':len(hashes),'shared':{p:hashes[p] for p in before.namelist()}}
    (here/'baseline.json').write_text(json.dumps(results,indent=2),encoding='utf8')
    print({k:v for k,v in results.items() if k!='shared'})

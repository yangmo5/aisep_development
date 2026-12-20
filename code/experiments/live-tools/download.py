"""Download through Studio's own button. Give each download its own directory."""
from pathlib import Path
import argparse,tempfile,time,json,hashlib,sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'quick-prototype'))
from browser import browser

args=argparse.ArgumentParser()
args.add_argument('directory',type=Path)
args.add_argument('port',type=int)
args.add_argument('projects',nargs=3,metavar='PROJECT')
opt=args.parse_args()
opt.directory.mkdir(exist_ok=True,parents=True)
with browser() as b:
    for name,project in zip(['print','board','boxes'],opt.projects):
        with tempfile.TemporaryDirectory(prefix='aisep-dl-',ignore_cleanup_errors=True) as temp:
            b.call('Page.setDownloadBehavior',behavior='allow',downloadPath=temp)
            lang='en' if name=='boxes' else 'zh-CN'
            b.go(f'http://127.0.0.1:{opt.port}/?lang={lang}&project={project}');b.ready()
            if b.count('[data-testid=collection-export-menu]'):b.click('[data-testid=collection-export-menu]')
            b.click('[data-testid=collection-download]')
            for _ in range(100):
                files=list(Path(temp).glob('*.html'))
                if len(files)==1 and files[0].read_bytes().rstrip().endswith(b'</html>'):break
                time.sleep(.1)
            else:raise AssertionError(b.ev('document.body.innerText.slice(-200)'))
            data=files[0].read_bytes()
            assert b.text('.cp-head h2') in data.decode('utf-8')
            target=opt.directory/(name+'.html');target.write_bytes(data)
            print(json.dumps(dict(id=name,project=project,file=files[0].name,bytes=len(data),sha256=hashlib.sha256(data).hexdigest()),ensure_ascii=False))

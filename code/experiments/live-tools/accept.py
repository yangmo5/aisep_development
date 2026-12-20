"""Browser checks. Studio targets must be empty, isolated experiment projects."""
from pathlib import Path
import sys, argparse, json, time, os
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'quick-prototype'))
from browser import browser
cases=json.loads((Path(__file__).resolve().parents[3]/'proposal/evidence/2026-12-14-live-tools/cases.json').read_text(encoding='utf-8'))[:3]
args=argparse.ArgumentParser()
mode=args.add_mutually_exclusive_group(required=True)
mode.add_argument('--studio',nargs=4,metavar=('PORT','PRINT','BOARD','BOXES'))
mode.add_argument('--offline',type=Path)
args.add_argument('--only',choices=['print','board','boxes'])
args.add_argument('--inspect',action='store_true')
opt=args.parse_args()

def drag(b,card,lane):
    # Real browser mouse events, starting inside the card and ending on the column.
    def position(selector):return b.ev('''(e=>{let r=e.getBoundingClientRect();return [r.left+r.width*.5,r.top+22]})(%s)'''%b.item(selector))
    x,y=position(card);a,z=position(lane)
    def mouse(t,x,y,n):b.call('Input.dispatchMouseEvent',type=t,x=x,y=y,buttons=n,button='left' if n or t=='mouseReleased' else 'none',clickCount=int(t!='mouseMoved'))
    mouse('mouseMoved',x,y,0);mouse('mousePressed',x,y,1)
    for i in range(1,21):mouse('mouseMoved',x+(a-x)*i/20,y+(z-y)*i/20,1);time.sleep(.018)
    mouse('mouseReleased',a,z,0);time.sleep(.25);b.ready()

def run(c,b,order):
    which=c['id'];lang='en' if which=='boxes' else 'zh-CN'
    url=(opt.offline.resolve()/(which+'.html')).as_uri() if opt.offline else f'http://127.0.0.1:{int(opt.studio[0])}/?project={opt.studio[order+1]}&lang={lang}'
    b.go(url);b.ready();time.sleep(.2)
    def check(n,ok):
        print(json.dumps({'system':'offline' if opt.offline else 'studio','id':which,'check':n,'label':c['checks'][n-1],'pass':bool(ok)},ensure_ascii=False),flush=True)
        assert ok,(which,n,b.text('.cp-app'))
    def fill(*args):
        for i,v in enumerate(args):b.fill(f'.cp-form [name="f{i+1}"]',v)
    def rows():return b.count('.cp-row')
    def reload():b.reload();b.ready()
    def shot(name):b.shot(('offline-' if opt.offline else 'studio-')+which+'-'+name)
    def selector(n):return f'.cp-lane[data-lane="{n}"]'
    if opt.inspect:
        if which=='board':assert b.count('.cp-lane')==3
        else:assert b.count('.cp-outcome')==1
        if not opt.offline:assert b.count('[data-testid="collection-focus"]')==1
        return
    assert rows()==0 and ('共 0 条记录' in b.text('.cp-head') or 'Records · 0' in b.text('.cp-head')),'Run on empty projects only'
    if which=='print':
        fill('春季画册','12.35','3','2.05')
        check(1,rows()==0 and '39.10' in b.text('.cp-outcome') and '单价 × 份数 + 装订费' in b.text('.cp-calculator'))
        b.click('.cp-pin');b.fill('[name=f3]','4')
        check(2,'51.45' in b.text('.cp-outcome') and '+¥12.35' in b.text('.cp-delta') and not rows());shot('compare')
        if not opt.offline:
            b.click('[data-testid=collection-focus]');b.wait('document.querySelector("dialog[open] .cp-outcome")');assert '51.45' in b.text('.cp-outcome');shot('focus')
            b.call('Input.dispatchKeyEvent',type='keyDown',key='Escape',code='Escape',windowsVirtualKeyCode=27)
            b.wait('!document.querySelector("dialog[open]") && document.querySelector(".cp-outcome")?.innerText.includes("51.45")')
        b.submit('零份','12.35','0','2.05');zero=b.count('.cp-field [aria-invalid=true]') and not rows()
        b.submit('小数','12.351','3','2.05');check(3,zero and b.count('.cp-field [aria-invalid=true]') and not rows())
        b.submit('春季画册','12.35','3','2.05');b.submit('名片','0.10','2','0');total='39.30' in b.text('.cp-stat')
        b.fill('.cp-search input','画册');check(4,total and rows()==1 and '39.10' in b.text('.cp-stat'))
        b.click('.cp-actions .cp-icon');b.fill('[name=f3]','4');b.op('.cp-primary');reload()
        check(5,rows()==2 and '51.45' in b.text('.cp-rows') and '51.65' in b.text('.cp-stat'))
        b.click('[data-key="2"] .cp-actions .cp-icon',1);b.op('.cp-danger');check(6,rows()==1 and '春季画册' in b.text('.cp-rows'))
        b.click('.cp-reuse');b.fill('[name=f3]','3')
        assert '39.10' in b.text('.cp-outcome') and '−¥12.35' in b.text('.cp-delta') and rows()==1
        assert '51.45' in b.text('.cp-amount') and b.ev('document.querySelector(".cp-form").dataset.mode')=='add'
        shot('reuse')
    elif which=='board':
        b.submit('街角的声音','播客','2026-12-23');b.submit('一间小店的四季','视频','');first=selector(0);mid=selector(1);last=selector(2)
        check(1,b.count('.cp-lane')==3 and all(v in b.text(selector(i)) for i,v in enumerate(['灵感','制作中','已发布'])) and b.count(first+' .cp-row')==2)
        drag(b,'[data-key="1"]',mid);check(2,'街角的声音' in b.text(mid) and '小店' in b.text(first));shot('moved')
        b.fill(mid+' .cp-stage','已发布');b.ready();reload();check(3,'街角的声音' in b.text(last) and '小店' in b.text(first))
        b.fill('.cp-search input','街角');b.click('[data-layout=list]');found=rows()==1 and '街角' in b.text('.cp-rows');b.click('[data-layout=board]');b.fill('.cp-search input','')
        check(4,found and rows()==2 and '街角' in b.text(last))
        b.click(last+' .cp-actions .cp-icon');b.fill('[name=f1]','街角的声音 · 第一期');b.op('.cp-primary');b.click(first+' .cp-actions .cp-icon',1);b.op('.cp-danger')
        check(5,rows()==1 and '第一期' in b.text(last) and '2026-12-23' in b.text(last))
    else:
        fill('7','12','5');check(1,b.text('.cp-outcome')=='79' and not rows());b.op('.cp-primary');b.click('.cp-actions .cp-icon');b.fill('[name=f1]','9');b.op('.cp-primary');reload()
        check(2,rows()==1 and '103' in b.text('.cp-row'));shot('saved')
    for width in [1280,1440]:
        b.resize(width);time.sleep(.2)
        assert b.ev('document.body.scrollWidth<=innerWidth && [...document.querySelectorAll(".cp-app,.cp-form,.cp-rows")].every(e=>e.scrollWidth<=e.clientWidth+2)'),(which,width,'overflow')
        if width==1280:shot('laptop')
    b.resize(1500)

with browser() as b:
    if opt.offline:
        b.call('Network.enable')
        b.call('Network.emulateNetworkConditions',offline=True,latency=0,downloadThroughput=0,uploadThroughput=0)
    for i,c in enumerate(cases):
        if not opt.only or opt.only==c['id']:run(c,b,i)

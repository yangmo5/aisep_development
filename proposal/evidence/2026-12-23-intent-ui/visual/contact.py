"""Assemble the original Chrome pixels. No network calls or browser actions."""
from pathlib import Path
from html import escape
from PIL import Image, ImageDraw, ImageFont
import json, sys

source = Path(sys.argv[1]).resolve()
run = source.parent
assert run.parent == Path(__file__).resolve().parent and run.name.startswith('live-second-')
read = lambda p: json.loads(p.read_text(encoding='utf-8-sig'))
audit = read(source)
reject = sys.argv[2] if len(sys.argv)>2 else None
if reject:
    assert (run/reject).resolve().parent==run and reject.startswith('check-')
    denial=read(run/reject/'summary.json')
    assert denial['generation']==run.name and denial['supplemental']=='frameCount' and all(c['passed'] for c in denial['cells'])
assert run.name == audit['generation']
new = [v for v in audit['cells'] if v['mode']=='candidate']
assert len(new)==6
names={'food':'共享冰箱','score':'乒乓球记分','board':'成员留言墙','frame':'画框用料'}
choices={'food':('04-claimed.png','同名两件，认领第一件'), 'score':('05-finished.png','10 平后左方以 12 比 10 胜出'),
         'board':('04-two-messages.png','两位成员分别发言'), 'frame':('02-computed.png','内框 37 × 58 厘米，4 框共 7.60 米')}
labels={'studio':'旧壳右栏','standalone':'独立窗口'}
fonts='C:/Windows/Fonts/'
def font(size,bold=False):return ImageFont.truetype(fonts+('msyhbd.ttc' if bold else 'msyh.ttc'),size)
ink='#14273c'; muted='#41536a'; teal='#0b685e'; rule='#c6d0da';paper='#edf1f5'
columns=[('studio',0,655),('studio',1,655),('standalone',0,1440),('standalone',1,1440)]
margin,gap,breakgap=44,22,54
width=2*margin+sum(w for _,_,w in columns)+2*gap+breakgap
header,row=172,1012
canvas=Image.new('RGB',(width,header+len(new)*row+16),paper)
draw=ImageDraw.Draw(canvas)
draw.text((margin,22),'第二次视觉对照    /    六个新页面的首屏与操作结果',font=font(42,True),fill=ink)
draw.text((margin,89),'原始像素拼接    ·    左侧两列按实际 iframe 边界裁取 1280 × 800 旧版 Studio 右栏    ·    右侧两列保留 1440 × 900 独立窗口全图    ·    点击、按键、回读和刷新见原图索引',font=font(26),fill=muted)
draw.line((margin,147,width-margin,147),fill=rule,width=2)
def receipt(cell,mode):return next((x for x in cell['latest'] if x['surface']==mode),None)
def sample(cell,mode,after):
    report=receipt(cell,mode)
    if not report:return None,None,None
    folder=run/report['path']
    detail=read(folder/'result.json')
    file=choices[cell['case']][0] if after else '01-empty.png'
    step=next((s for s in detail['steps'] if s.get('screenshot')==file),None)
    if not step:return None,None,None
    path=folder/file
    with Image.open(path) as raw:
        assert raw.size == ((1280,800) if mode=='studio' else (1440,900))
        if mode=='studio':
            b=step['frameBounds']; x,y,w,h=[round(b[k]) for k in ['x','y','width','height']]
            assert x>=0 and y>=0 and x+w<=raw.width and y+h<=raw.height
            img=raw.crop((x,y,x+w,y+h)).convert('RGB')
        else:img=raw.convert('RGB')
    return img,path.relative_to(run).as_posix(),step

def heading(cell):return f"{names[cell['case']]}  {cell['variant']}"
for i,cell in enumerate(new):
    y=header+i*row
    x=margin
    draw.text((x,y),f'{i+1:02}    {heading(cell)}',font=font(29,True),fill=teal)
    draw.text((x+366,y+2),choices[cell['case']][1],font=font(25),fill=ink)
    if any(r['protocolGaps'] for r in cell['latest']):
        draw.text((x+985,y+6),'\u7f3a\u547d\u4ee4\u6807\u8bb0  /  \u6309\u884c\u70b9\u51fb\u8865\u6d4b',font=font(20,True),fill='#96431d')
    for j,(mode,after,w) in enumerate(columns):
        top=y+78
        token=labels[mode]+('   /   操作后' if after else '   /   首屏')
        draw.text((x,y+43),token,font=font(20,True),fill=muted)
        image,path,step=sample(cell,mode,after)
        if image:
            assert image.width<=w and image.height<=900
            draw.rectangle((x-1,top-1,x+image.width,top+image.height),fill=rule)
            canvas.paste(image,(x,top))
        else:
            draw.rectangle((x,top,x+w-1,top+400),fill='#f8fafc')
            draw.text((x+25,top+25),'未取得该状态，见检查记录' if cell['status']=='generated' else '生成未通过，无可用页面',font=font(24),fill=muted)
            if after and cell['status']=='generated':
                rowdata=receipt(cell,mode)
                if rowdata and 'failed.png' in rowdata['files']:
                    with Image.open(run/rowdata['path']/'failed.png') as failed:
                        failed=failed.convert('RGB');failed.thumbnail((w,775));canvas.paste(failed,(x,top+90))
        x+=w+(breakgap if j==1 else gap)
    draw.line((margin,y+row-17,width-margin,y+row-17),fill=rule,width=2)
with (run/'new-pages.png').open('xb') as output:canvas.save(output,format='PNG')

# A local index uses only archived screenshots. Click a crop to inspect the uncut window.
styles='''*{box-sizing:border-box}body{font:15px/1.6 "Microsoft YaHei",sans-serif;color:#182e3e;margin:0;background:#f4f6f8}main,header{max-width:1720px;margin:auto;padding:20px 4vw}h1{font-size:29px;letter-spacing:.02em;margin:12px 0}h2{font-size:23px;margin:0 0 6px}h3{font-size:16px;margin:8px 0}p{margin:4px 0 12px}a{color:#075f62;text-underline-offset:4px}a:hover{color:#963716}a:focus-visible,button:focus-visible,summary:focus-visible{outline:3px solid #ce741d;outline-offset:3px}nav{position:sticky;top:0;background:#153549;color:white;padding:12px 4vw;z-index:1;display:flex;gap:10px;align-items:center;flex-wrap:wrap}nav button{font:inherit;border:1px solid #7192a1;border-radius:4px;padding:4px 13px;color:inherit;background:transparent;cursor:pointer}nav button[aria-pressed=true]{background:#e1f2ee;color:#163e45;border-color:transparent}nav a{color:white;margin-left:auto}section{padding:22px 0 32px;border-top:1px solid #b6c5cf;scroll-margin-top:90px}article{margin-top:18px}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}.pair a{display:block;text-decoration:none;min-width:0}.pair img{width:100%;max-width:1440px;display:block;margin-top:6px;border:1px solid #c9d1d8}.pair .narrow{max-width:655px}small{color:#526578;font-size:14px}summary{cursor:pointer;color:#075f62}details{margin:12px 0;background:white;padding:10px 14px}details a{display:inline-block;margin:3px 14px 3px 0}strong{color:#96431d}.total{color:#304f61}body[data-mode=studio] .standalone,body[data-mode=standalone] .studio,body[data-group=new] .archive{display:none}'''
content=['<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>六页视觉对照 · 原图与操作记录</title><style>'+styles+'</style><body data-mode="studio" data-group="all"><header><h1>第二次视觉对照</h1><p>每行左侧是首屏，右侧是同一页面操作后的结果。点图可看未裁切原图，展开页面下方的记录可逐步检查。</p><p class="total">A 沿用冻结指引，B 加简短指导，C 和 C′ 采用同一版新指引。C′ 表示历史契约重画。旧壳指 agent-v1 的右栏。</p></header>',
    '<nav><button data-mode="studio" aria-pressed="true">旧壳右栏</button><button data-mode="standalone" aria-pressed="false">独立窗口</button><button data-mode="both" aria-pressed="false">两种窗口</button><button data-group="all" aria-pressed="true">含旧对照</button><button data-group="new" aria-pressed="false">只看六个新页</button><a href="new-pages.png">横向大图</a></nav><main>']
thumbs=run/'right-pane';thumbs.mkdir()
for cell in audit['cells']:
    key=cell['case']+'-'+cell['arm']
    old=cell['mode']!='candidate'
    content.append(f'<section id="{key}" class="{"archive" if old else "fresh"}"><h2>{heading(cell)}　<small>{"首轮归档复查" if old else "第二轮生成"}</small></h2>')
    if cell['status']!='generated':
        content.append('<p><strong>原首稿与修复都达到输出上限，无可用页面。</strong> 这次未重发。</p><a href="../live-X02Z7O/food/B/usage.jsonl">原始用量</a></section>');continue
    for mode in labels:
        rec=receipt(cell,mode)
        if not rec:continue
        status='通过' if rec['passed'] else '未通过'
        if rec.get('protocolGaps'):status='命令标记缺失，按行点击补测通过' if rec['passed'] else '命令标记缺失，补测未通过'
        content.append(f'<article class="{mode}"><h3>{labels[mode]}　<small>{status}　键盘提交 {rec["enter"]} 次，点击 {rec["clicks"]} 次</small></h3><div class="pair">')
        for after in (0,1):
            image,path,_=sample(cell,mode,after)
            if not path:content.append('<p>未取得该状态</p>');continue
            small=path
            if mode=='studio':
                small='right-pane/'+key+'-'+str(after)+'.png'
                with (run/small).open('xb') as f:image.save(f,format='PNG')
            caption=choices[cell['case']][1] if after else '首屏'
            content.append(f'<a href="{path}" target="_blank" rel="noopener">{caption}<img class="{"narrow" if mode=="studio" else "wide"}" src="{small}" alt="{heading(cell)} · {labels[mode]} · {caption}"></a>')
        content.append('</div></article>')
    content.append('<details><summary>查看全部步骤、失败现场和调用记录</summary>')
    for r in cell['latest']:
        path=r['path']
        content.append(f'<p>{labels[r["surface"]]}　<a href="{path}/result.json">提交与回读</a>'+''.join(f'<a href="{path}/{f}">{escape(f[:-4])}</a>' for f in r['files'])+'</p>')
    if cell['case']=='frame' and reject:
        for surface in labels:
            d=f"{reject}/frame/{cell['arm']}/{surface}"
            content.append(f'<p>{labels[surface]}　<a href="{d}/06-denied.png">框数为 0</a><a href="{d}/07-unchanged.png">拒绝后刷新</a><a href="{d}/result.json">拒绝与输入保留</a></p>')
    for record in cell['history']:
        if record['passed']:continue
        path=record['path']
        content.append(f'<p><strong>{labels[record["surface"]]}首次或复查未通过</strong>　<a href="{path}/result.json">检查记录</a>'+ (f'<a href="{path}/failed.png">失败截图</a>' if 'failed.png' in record['files'] else '')+'</p>')
    index=(('../live-X02Z7O/' if old else '')+cell['case']+'/'+cell['arm'])
    for file,label in [('request-1.json','首稿请求'),('raw/01.txt','首稿'),('ui-failure-1.json','首稿失败'),('request-2.json','修复请求'),('raw/02.txt','修复稿'),('usage.jsonl','原始计量')]:
        if (run/index/file).exists():content.append(f'<a href="{index}/{file}">{label}</a>')
    content.append('</details></section>')
content.append('''</main><script>for(const b of document.querySelectorAll('button'))b.addEventListener('click',()=>{let key=b.hasAttribute('data-mode')?'mode':'group';document.body.dataset[key]=b.dataset[key];for(const other of document.querySelectorAll('button[data-'+key+']'))other.setAttribute('aria-pressed',String(b===other))})</script></body></html>''')
with (run/'index.html').open('x',encoding='utf8') as dest:dest.write('\n'.join(content))
print(canvas.size,run/'new-pages.png')

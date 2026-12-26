"""Rearrange all 24 screen regions into a landscape sheet, keeping each pixel."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageChops
import sys,json,hashlib

root=Path(sys.argv[1]).resolve()
assert root.parent==Path(__file__).resolve().parent and root.name.startswith('live-second-')
read=lambda file:json.loads(file.read_text(encoding='utf-8-sig'))
proof=read(root/'evidence-check.json')
assert proof['contactSheetHash']==hashlib.sha256((root/'new-pages.png').read_bytes()).hexdigest()
info=read(root/'audit-check-XGZgI5.json')
rows=[v for v in info['cells'] if v['mode']=='candidate']
assert [(v['case'],v['arm']) for v in rows]==[('food','C'),('score','C'),('board','C'),('frame','A'),('frame','B'),('frame','C')]
examples=[('共享冰箱  C′','04-claimed.png','两份同名食品，认领第一件'),('乒乓球记分  C′','05-finished.png','10 平后，左方以 12 比 10 胜出'),('成员留言墙  C′','04-two-messages.png','两位成员分别发言')]
examples += [('画框用料  '+letter,'02-computed.png','内框 37 × 58 厘米，4 框共 7.60 米') for letter in 'ABC']
font=lambda size,b=False: ImageFont.truetype('C:/Windows/Fonts/msyh'+('bd' if b else '')+'.ttc',size)
ink='#172d42'; teal='#086459'; muted='#496075';line='#b4c2ce'
margin,gap,section=54,50,2121
w=2*margin+3*section+2*gap
image=Image.new('RGB',(w,4270),'#ecf1f5')
draw=ImageDraw.Draw(image)
draw.text((margin,25),'首屏与操作结果     /     第二次视觉对照',font=font(50,True),fill=ink)
draw.text((margin+1160,43),'上排为三份历史契约的新页面，下排为同一份画框契约的三种生成方式。每组左侧为旧壳右栏，右侧为独立窗口。',font=font(30),fill=muted)
draw.line((margin,118,w-margin,118),fill=line,width=2)
boxes=[]
for i,((subject,after,action),cell) in enumerate(zip(examples,rows)):
    x=margin+(i%3)*(section+gap);y=146+(i//3)*2054
    if i%3:draw.line((x-gap//2,y,x-gap//2,y+1996),fill=line,width=2)
    draw.text((x,y),subject,font=font(40,True),fill=teal)
    draw.text((x+425,y+10),action,font=font(28),fill=ink)
    if any(r['protocolGaps'] for r in cell['latest']):draw.text((x+1200,y+10),'认领缺少命令标记，按记录 ID 补测',font=font(26,True),fill='#96431d')
    for j,shot in enumerate(['01-empty.png',after]):
        top=y+111+966*j
        for k,mode in enumerate(['studio','standalone']):
            rec=next(r for r in cell['latest'] if r['surface']==mode)
            f=root/rec['path']/shot
            origin=Image.open(f).convert('RGB')
            box=None
            if not k:
                s=next(s for s in read(f.parent/'result.json')['steps'] if s.get('screenshot')==shot)
                b=s['frameBounds'];l,t,iw,ih=[round(b[u]) for u in ('x','y','width','height')]
                box=(l,t,l+iw,t+ih);origin=origin.crop(box)
            left=x+(681 if k else 0)
            draw.text((left,top-40),('操作后' if j else '首屏')+('    /    独立窗口  1440 × 900' if k else '    /    旧壳右栏  653 × 677'),font=font(24,True),fill=muted)
            draw.rectangle((left-1,top-1,left+origin.width,top+origin.height),fill=line)
            image.paste(origin,(left,top))
            boxes.append({'source':f.relative_to(root).as_posix(),'bounds':box,'sheet':(left,top,left+origin.width,top+origin.height)})
    if i<3:draw.line((x,y+2011,x+section,y+2011),fill=line,width=2)
out=root/'comparison-wide.png'
with out.open('xb') as fd:image.save(fd,format='PNG')
del draw,image
final=Image.open(out)
for item in boxes:
    original=Image.open(root/item['source']).convert('RGB')
    if item['bounds']:original=original.crop(item['bounds'])
    assert not ImageChops.difference(final.crop(item['sheet']),original).getbbox()
with (root/'comparison-wide.json').open('x',encoding='utf8') as fd:
    json.dump({'sha256':hashlib.sha256(out.read_bytes()).hexdigest(),'size':final.size,'pixelMatches':len(boxes),'regions':boxes},fd,indent=2)
print(final.size,len(boxes))

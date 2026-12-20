"""Static discussion diagrams. Reuse the three-column clinic drawing, never edit a Studio project."""
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
import json
out=Path(__file__).resolve().parent
archive=out.parent/'2026-12-16-paired-12'
base=Image.open(archive/'ui/conversation-plan.png').convert('RGB')
assert base.size==(1440,944)
initial=json.loads((archive/'checks/E1mA/mouse.json').read_text(encoding='utf8'))['final']
changed=json.loads((archive/'checks/E1cA/mouse.json').read_text(encoding='utf8'))['final']
assert initial[0][0]['unitPrice']==60 and changed[2][-1]['amount']==80
white='#ffffff'; mint='#e7f5f0'; ink='#192e2d'; muted='#556967'; green='#0d6659'; rule='#dfeae7'; grey='#f3f6f5'; warm='#8d500d'; light='#fff0db'
fonts={}
def text(im,x,y,s,z=15,color=ink,b=False,anchor='lm',end=None):
    key=(z,b)
    if key not in fonts:fonts[key]=ImageFont.truetype('C:/Windows/Fonts/msyh'+('bd' if b else '')+'.ttc',z)
    d=ImageDraw.Draw(im); f=fonts[key]; bounds=d.textbbox((x,y),s,font=f,anchor=anchor)
    if end is not None:assert bounds[2]<=end,(bounds,s)
    d.text((x,y),s,font=f,fill=color,anchor=anchor)
def box(im,p,fill,border=None,r=0): ImageDraw.Draw(im).rounded_rectangle(p,r,fill=fill,outline=border,width=1)
def render(follow):
    im=base.copy();box(im,(217,59,654,760),white)
    box(im,(459,0,654,57),white)
    box(im,(1274,11,1381,47),green,r=8);text(im,1328,28,'生成应用',14,white,True,'mm')
    def user(top,lines):
        pad=15; height=len(lines)*25+21
        box(im,(269,top,635,top+height),grey,r=13)
        for i,t in enumerate(lines):text(im,269+pad,top+22+i*25,t,15,end=625)
    def ai(top,lines):
        im.paste(base.crop((17,15,44,44)).resize((18,19),Image.Resampling.LANCZOS),(238,top-9));text(im,264,top,'AISEP',14,green,True)
        for i,t in enumerate(lines):text(im,239,top+33+i*24,t,15,end=636)
    user(83,['给宠物诊所做个接种登记。护士确认时按批号','扣一剂，缺货不能确认。费用按单价乘剂次，','每单再加 20 元诊查费。'])
    ai(210,['右边有两个批次可以试。XA61 接种一剂应收 80 元。','XB51 已经用完，确认时会提示缺货。'])
    if follow:
        user(301,['新单的诊查费改成 25 元，旧单不动。疫苗','开封满 4 小时就作废。'])
        ai(401,['按新规则，XA61 一剂应收 85 元。原型还在算 80 元，','也没法记录开封时间。'])
    y=489 if follow else 303
    rows=[('流程','护士登记接种 → 确认 → 扣库存、记应收'),
          ('库存','按批号扣 1 剂，缺货不能确认'),
          ('应收','单价 × 剂次 ＋ 25 元（旧单不变）' if follow else '单价 × 剂次 ＋ 20 元')]
    if follow:rows.append(('有效期','开封满 4 小时作废'))
    rows.append(('技术建议','本机 Web · Node.js · SQLite'))
    box(im,(240,y,242,y+39*len(rows)+39),'#b6d7ce',r=1);text(im,258,y+12,'项目理解',15,ink,True)
    if follow:
        box(im,(339,y+1,435,y+24),light,r=6);text(im,387,y+12,'原型待更新',12,warm,True,'mm')
    text(im,630,y+12,'展开',13,green,False,'rm')
    for i,(label,value) in enumerate(rows):
        yy=y+53+i*39;hot=follow and i in (2,3)
        text(im,258,yy,label,14,muted)
        if follow and label=='应收':
            head,tail=value.split('25');text(im,342,yy,head,14)
            dx=round(fonts[14,False].getlength(head));text(im,342+dx,yy,'25'+tail,14,warm,True,end=636)
        else:text(im,342,yy,value,14,warm if hot else ink,hot,end=636)
        if i<len(rows)-1:ImageDraw.Draw(im).line((258,yy+20,631,yy+20),fill='#edf1ef',width=1)
    box(im,(239,776,613,805),white);text(im,250,791,'说说你的想法…',14,muted)
    box(im,(0,900,1439,943),'#163c36');text(im,18,921,'第 2 轮    /    只强调刚刚提出的变化' if follow else '第 1 轮    /    项目理解跟在回复下方',15,white,True);text(im,1420,921,'对话示意   ·   尚未上线',14,'#D9F5ED',False,'rm')
    return im
first,next_round=render(False),render(True)
first.save(out/'first.png');next_round.save(out/'change.png')
# Compare the same conversation before and after the second reply.
board=Image.new('RGB',(942,841),'#eaf1ef')
for i,(picture,caption) in enumerate([(first,'首轮回复'),(next_round,'第二轮回复')]):
    x=20+i*462;text(board,x+2,35,caption,18,green,True);text(board,x+437,35,'示意',13,muted,False,'rm')
    crop=picture.crop((217,59,655,733));board.paste(crop,(x,62));board.paste(picture.crop((217,774,655,859)),(x,736))
    box(board,(x,729,x+437,820),white);box(board,(x+18,748,x+420,804),white,rule,12);text(board,x+34,775,'说说你的想法…',14,muted)
    board.paste(picture.crop((590,834,636,878)),(x+367,754))
board.save(out/'two-turns.png')
# A legible detail for the discussion, showing only the new exchange.
detail=Image.new('RGB',(478,525),'#eaf1ef')
text(detail,21,25,'第二轮对话',16,green,True);text(detail,456,25,'中栏示意',13,muted,False,'rm')
detail.paste(next_round.crop((217,285,655,731)),(20,48))
box(detail,(20,494,457,504),white)
detail.save(out/'inline.png')

"""Render annotated discussion pictures from the accepted screenshots and test ledger. No Studio writes."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import json
base = Path(__file__).resolve().parent
src=Image.open(base/'01-clinic.jpg').convert('RGB')
review=Image.open(base/'02-review.jpg').convert('RGB')
needs=Image.open(base/'04-needs.jpg').convert('RGB')
assert src.size==(1440,900) and needs.size==(780,900)
batches,orders,receipts=json.loads((base.parent/'checks/E1mA/mouse.json').read_text('utf-8'))['final']
assert [r['amount'] for r in receipts]==[80,70]
ink='#1c3131'; sub='#566965'; green='#106658'; lite='#e6f3ee'; bg='#f5f8f7'; rule='#dfe7e4'; white='#ffffff'
fonts={}
def font(z,b):
    if (z,b) not in fonts: fonts[z,b]=ImageFont.truetype('C:/Windows/Fonts/msyh'+('bd' if b else '')+'.ttc',z)
    return fonts[z,b]
def txt(im,x,y,s,z=15,c=ink,b=False,a='lm'):
    ImageDraw.Draw(im).text((x,y),s,fill=c,font=font(z,b),anchor=a)
def box(im,p,fill,stroke=None,r=0): ImageDraw.Draw(im).rounded_rectangle(p,r,fill=fill,outline=stroke,width=1)
def line(im,x,y,x1,c=rule): ImageDraw.Draw(im).line((x,y,x1,y),c,1)
def head(im,req=False):
    im.paste(src.crop((660,0,1440,60)),(0,0));box(im,(0,0,779,57),white);line(im,0,58,779)
    for x,label,on in [(24,'原型',not req),(86,'需求',req)]:
        txt(im,x,28,label,15,green if on else sub,on)
        if on:box(im,(x,56,x+30,58),green)
    im.paste(src.crop((807,16,836,43)),(729,16))
    if not req:
        im.paste(src.crop((680,86,697,104)),(640,20)); txt(im,659,28,'试用数据',13,sub)

def left(im):
    im.paste(src.crop((0,0,660,900)),(0,0));box(im,(227,6,637,53),white);txt(im,236,28,'宠物诊所接种管理',15,ink,True)
    box(im,(37,205,194,232),src.getpixel((111,207)));txt(im,39,218,'宠物诊所接种管理',14,green,True)
    box(im,(35,348,197,375),src.getpixel((154,349)));txt(im,39,361,'3D 打印材料与重打',14)
    box(im,(229,371,638,460),white)
    txt(im,239,385,'两批疫苗可以分开记账了。你可以试着确认一张接种单，',14)
    txt(im,239,412,'看看库存和应收有没有一起更新。',14)

def frame(im,tag):
    final=Image.new('RGB',(1440,944),white);left(final);final.paste(im,(660,0));box(final,(0,900,1439,943),'#163c36');txt(final,19,921,tag,15,white,True);txt(final,1420,921,'界面讨论稿  /  尚未上线',14,'#d9f5ed',False,'rm');return final
proto=Image.new('RGB',(780,900),src.getpixel((950,613)));head(proto)
box(proto,(20,80,759,399),white,rule,16)
for x,s,on in ((45,'疫苗库存',True),(151,'接种单',False),(241,'应收明细',False)):
    txt(proto,x,114,s,16,green if on else sub,on)
line(proto,21,148,758);box(proto,(45,146,109,148),green)
box(proto,(624,96,735,132),green,None,8);txt(proto,680,113,'登记入库',15,white,True,'mm')
box(proto,(45,168,735,208),white,rule,8);txt(proto,59,187,'搜索疫苗名称或批号',14,sub)
for x,s,a in [(58,'疫苗','lm'),(285,'批号','lm'),(538,'单价 / 剂','rm'),(712,'剩余库存','rm')]:txt(proto,x,239,s,14,sub,False,a)
line(proto,46,259,734)
for i,item in enumerate(batches):
    y=291+62*i; out=item['remainingDoses']==0
    txt(proto,58,y,item['vaccine'],16,ink,True);txt(proto,285,y,item['batchNo'],16);txt(proto,538,y,str(item['unitPrice'])+' 元',16,ink,False,'rm')
    txt(proto,712,y,'已用完' if out else str(item['remainingDoses'])+' 剂',16,'#9e5120' if out else green,True,'rm')
    if not i:line(proto,46,322,734)
frame(proto,'01    原型   /   直接试用').save(base/'proposal-prototype.png')
req=Image.new('RGB',(780,900),white);head(req,True);txt(req,38,113,'宠物诊所接种管理',23,ink,True)
txt(req,38,161,'护士登记接种单，确认后按批号扣库存，同时生成应收。',16)
line(req,38,202,738);txt(req,38,242,'怎么使用',18,ink,True)
for i,(k,desc) in enumerate([('登记入库','按批号记录疫苗、每剂单价和库存。'),('登记接种','选择宠物和疫苗批号，填写日期、剂次。'),('确认接种','扣除一剂库存。应收为每剂单价乘以剂次，再加 20 元诊查费。')]):
    y=290+i*55;txt(req,39,y,k,15,green,True);txt(req,157,y,desc,15)
line(req,38,440,738);txt(req,38,480,'哪些情况不能记账',18,ink,True)
txt(req,38,524,'余量不足时不能确认。取消未确认的接种单，库存和应收都不变。',15)
txt(req,38,557,'只有护士可以登记接种单。',15)
line(req,38,603,738)
for i,label in enumerate(['需求来源和版本','验收条件与生成范围']):
    y=637+i*54;req.paste(review.crop((702,495,721,520)),(35,y-12));txt(req,62,y,label,15,ink,True);line(req,38,y+26,738)
frame(req,'02    需求   /   规则、例外与验收').save(base/'proposal-needs.png')
# Reuse the language selector in the existing lower-left corner. The menu is a proposal.
menu=frame(proto,'03    语言   /   翻译已有项目').crop((0,525,630,900))
shade=Image.new('RGBA',menu.size);box(shade,(14,127,316,310),(0,35,28,33),None,12);menu.paste(shade.filter(ImageFilter.GaussianBlur(10)),(0,0),shade.filter(ImageFilter.GaussianBlur(10)).getchannel('A'))
box(menu,(12,119,315,308),white,rule,12);box(menu,(21,128,306,166),lite,None,7);txt(menu,34,146,'中文',15,green,True);txt(menu,290,146,'当前语言',13,green,False,'rm');txt(menu,34,188,'English',15);line(menu,22,213,305);txt(menu,34,241,'翻译此项目为中文',15,green,True);txt(menu,34,275,'仅补译缺失或更新的内容，会使用 AI',13,sub)
menu.crop((0,95,360,375)).save(base/'proposal-language.png')
for name,orig,prop,y,label in [('prototype',src.crop((660,0,1440,900)),proto,548,'原型'),('needs',needs,req,835,'需求')]:
    board=Image.new('RGB',(1620,y+99),'#e9efec')
    for x,tag,img in [(20,'现状   /   '+label,orig),(820,'讨论稿   /   '+label+'     ·     尚未上线',prop)]:
        txt(board,x+5,39,tag,23,green if x>20 else ink,True);board.paste(img.crop((0,0,780,y)),(x,77))
    board.save(base/('compare-'+name+'.png'))

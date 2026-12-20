"""Two design studies of the center and right Studio panes. No live project input or writes."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from functools import lru_cache
root=Path(__file__).resolve().parent
s=2
white='#ffffff'; ink='#182d2b'; sub='#516663'; green='#0b695b'; dark='#094b42'; line='#dce7e4'; tint='#edf6f3'; pale='#f5f8f7'; bg='#e6efec'; gray='#637673'
@lru_cache(None)
def font(z,b): return ImageFont.truetype('C:/Windows/Fonts/msyh'+('bd' if b else '')+'.ttc',s*z)
def t(x,y,v,z=15,c=ink,b=False,right=False,limit=None):
    anchor='rm' if right else 'lm'; f=font(z,b); bb=d.textbbox((s*x,s*y),v,font=f,anchor=anchor)
    assert bb[0]>=0 and bb[2]<=s*(limit or 991), (v,bb,limit)
    d.text((s*x,s*y),v,font=f,fill=c,anchor=anchor)
def rect(x,y,w,h,col=white,r=0,stroke=None):
    d.rounded_rectangle((s*x,s*y,s*(x+w),s*(y+h)),r*s,fill=col,outline=stroke,width=s)
def h(x,y,x2):d.line((s*x,s*y,s*x2,s*y),fill=line,width=s)
def chip(x,y,v,w,col=tint,fg=dark):
    rect(x,y,w,26,col,6);t(x+10,y+12,v,13,fg,True,limit=x+w-5)
def init(project,role,prompt,reply):
    global im,d
    im=Image.new('RGB',(1000*s,548*s),bg);d=ImageDraw.Draw(im)
    rect(14,14,972,485,white,12);rect(449,15,1,483,line)
    t(36,43,project,16,ink,True);t(474,43,'试用原型',16,ink,True);chip(866,30,'身份 · '+role,97)
    h(14,72,986);rect(71,91,356,72,pale,12)
    for n,v in enumerate(prompt):t(86,113+25*n,v,15,ink,limit=419)
    t(36,192,'AISEP',14,green,True)
    for n,v in enumerate(reply):t(36,220+24*n,v,15,limit=432)
    rect(36,276,3,193,'#92c5b7',1);t(52,286,'项目理解',16,ink,True);t(424,286,'展开',13,green,right=True)
    h(52,435,427);t(52,459,'技术建议',13,sub);t(138,459,'单机 Web · Node.js · SQLite',14,ink)
    t(21,523,'AISEP Studio    /    中栏与右栏',13,sub,True);t(978,523,'设计示意 · 尚未上线',13,sub,right=True)
def block(y,label,value,hot=False):
    t(52,y,label,14,dark,True,limit=149);t(146,y,value,14,green if hot else ink,hot,limit=436)
def finish(name):
    im.save(root/(name+'.png'),optimize=True)
    im.resize((1000,548),Image.Resampling.LANCZOS).save(root/(name+'-compact.png'),optimize=True)
init('社区留言板','游客', ['游客可以搜索主题、看完整讨论。等他想','回复时再让他登录。'], ['右边是游客看到的主题页。可以直接读完讨论，','想参与时再点「登录后回复」。'])
block(325,'游客','搜索主题 → 阅读讨论 → 登录后回复',True)
block(367,'注册用户','发主题、回复，只能改删自己的留言')
block(409,'管理员','删除任意主题 → 回复也一起隐藏')
# An example topic shown to the guest, with a reply entry that leads to login.
t(474,110,'留言板',18,ink,True);rect(686,92,276,37,pale,8,line)
t(700,110,'周末',14);t(945,110,'搜索',14,green,True,True)
t(474,161,'周末的读书会在哪里集合？',20,ink,True);t(474,193,'阿林   ·   今天 09:12',13,gray)
t(474,228,'第一次参加，想问一下在哪个入口等大家。',15)
h(474,257,962);t(474,285,'1 条回复',14,ink,True)
rect(474,311,34,34,tint,17);t(484,327,'乔',14,dark,True);t(519,326,'小乔',14,ink,True);t(566,326,'09:25',13,sub)
t(519,359,'上午十点在图书馆南门见，我会带路。',15)
rect(474,401,488,71,pale,10);t(491,436,'想加入讨论？',15,sub);rect(818,417,127,39,green,8);t(844,436,'登录后回复',15,white,True)
finish('forum')
# The agreed behavior is illustrated with hypothetical trial data. Independent of archived Studio output.
price,fee,oldfee,hours=60,25,20,4
init('宠物诊所接种登记','护士', [f'新单诊查费改成 {fee} 元，旧单不动。疫苗',f'开封满 {hours} 小时就不能再用。'], [f'XA61 一剂现在收 {price+fee} 元，旧单仍是 {price+oldfee} 元。', f'开封满 {hours} 小时就不能确认，库存和应收都不变。'])
block(325,'护士 · 确认','按批号扣 1 剂，同时记入应收')
block(367,'新单计费',f'批次单价 × 剂次 + {fee} 元，旧单不变',True)
block(409,'不能确认',f'缺货或开封满 {hours} 小时，库存和应收不变',True)
t(474,112,'接种单',19,ink,True);t(961,112,'猫三联疫苗   /   每剂 60 元',14,sub,right=True)
rect(474,145,488,130,pale,10);t(491,172,'新单   ·   XA61   ·   12:00',15,ink,True);t(945,172,'已确认',14,green,True,True)
t(491,209,'09:00 开封，确认后库存从 7 剂减至 6 剂。',15)
t(491,246,f'{price} 元 × 1 剂 + {fee} 元诊查费',15,sub);t(945,246,f'应收 {price+fee} 元',18,dark,True,True)
h(474,335,962);t(476,305,'旧单   ·   XA61',15,ink,True);t(945,305,f'应收 {price+oldfee} 元',16,ink,True,True)
t(474,368,'再次登记   ·   13:00',16,ink,True);t(961,368,'批号 XA61',14,sub,right=True)
rect(474,394,488,79,'#fdf5eb',10);t(490,418,f'已开封 {hours} 小时，不能确认接种',15,'#84460f',True)
t(490,448,'库存仍为 6 剂，未新增应收。',14,'#814910');rect(835,414,109,38,white,8,'#e8d3bc');t(858,432,'更换疫苗',15,'#804305',True)
finish('clinic')

# Compose two unretouched screenshot regions. Labels outside the regions are editorial.
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
out = Path(__file__).resolve().parent
sources = [(out.parent/'2026-12-15-probes'/'trial-D-after.png', (594,107,1274,793)), (out/'direct-D-reload.png', (207,44,1073,885))]
images = [Image.open(p).convert('RGB').crop(rect) for p,rect in sources]
page=Image.new('RGB',(1460,954),'#f1f4f5');draw=ImageDraw.Draw(page)
def text(x,y,s,size,bold=False,color='#102a36'):
    font=ImageFont.truetype('C:/Windows/Fonts/msyh'+('bd' if bold else '')+'.ttc',size)
    assert draw.textlength(s,font=font) < (1420 if y<95 or y>890 else 681)
    draw.text((x,y),s,font=font,fill=color)
text(32,20,'鱼缸水温   /   昨天 21°C，今天先后记录 20°C 和 22°C',34,True)
text(32,75,'同一条用户原话，同为 DeepSeek Flash high。下方截取两份原型刷新后的实际界面。',22,False,'#425968')
for idx,(x,title,subtitle,color) in enumerate([(32,'AISEP Studio','保留了两笔记录，图表却显示 42°C，缺测日显示 0°C。','#a04127'),(748,'模型直接生成 HTML','每天只留末值 22°C，五天缺测。当天的 20°C 被覆盖。','#006858')]):
    text(x,130,title,27,True,color)
    text(x,174,subtitle,21,False,'#243744')
    im=images[idx]; im=im.resize((680,round(680*im.height/im.width)),Image.Resampling.LANCZOS)
    page.paste(im,(x,222))
text(32,918,'2026-12-15    原始截图只做裁剪与等比缩放。右侧用浏览器时钟模拟两天，图中温度建议未经验证。',17,False,'#425968')
page.save(out/'water-comparison.png')

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
root=Path(__file__).resolve().parent
c=Image.new('RGB',(1432,620),'#f4f6f8');d=ImageDraw.Draw(c)
def label(x,y,s,sz=18,color='#536479',bold=False):
 font=ImageFont.truetype('C:/Windows/Fonts/'+('msyhbd.ttc' if bold else 'msyh.ttc'),sz)
 d.text((x,y),s,font=font,fill=color)
label(34,21,'同一条需求，两份真实生成的时间轴',30,'#172e43',True)
label(35,73,'两段录音各长 2 秒，标记在 0.50 秒和 1.25 秒。两次都省略了 max_tokens，使用同一组测试数据。',18)
for idx,(title,img,observation,caption,colour) in enumerate([
 ('只去掉单次输出上限','r1-default','刻度到 3.3 秒。点按能播放，时间轴却画长了。','把整段录音的时长加到了标记位置上。','#a15019'),
 ('同时去掉字符数提示，说明时长的含义','semantics-s1','刻度到 2 秒。标记落在 25% 和 62.5%。','点击甲、回车选择乙，均从对应录音的指定时间起播。','#086656')]):
 x=30+idx*698
 d.rounded_rectangle((x,124,x+674,565),16,fill='white',outline='#d9e0e7')
 label(x+16,137,title,21,'#21394d',True)
 with Image.open(root/'desktop'/(img+'-1280-initial.png')) as image:
  assert image.size==(1280,800);c.paste(image.crop((310,146,970,446)),(x+7,183))
 label(x+16,490,observation,19,colour,True)
 label(x+16,526,caption,17)
label(34,579,'Chrome 1280 × 800 实测截图局部。每列各选一份原始结果，所有失败和重复试验见回执。',16)
c.save(root/'comparison.png')

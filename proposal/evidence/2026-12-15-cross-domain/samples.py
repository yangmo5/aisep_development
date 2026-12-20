from PIL import Image,ImageDraw,ImageFont
for name,fill in [('before.png',(206,54,44)),('after.png',(49,110,197))]:Image.new('RGB',(800,400),fill).save(name)
for index,name in enumerate(['v1.png','v2.jpg']):
 im=Image.new('RGB',(1600,800));d=ImageDraw.Draw(im);ink=('#173e34','#153549')[index]
 for x in range(1600):
  t=x/1600
  d.line((x,0,x,800),(int(240-30*t),int(236-14*t),int(217+21*t)))
 d.ellipse((920,-5,1680,755),('#f8d277','#ffbb82')[index]);d.polygon([(500,800),(1600,550),(1600,800)],('#93b79a','#84b6b0')[index]);d.ellipse((850,655,1520,735),'#455d4960'[:7]);
 d.rounded_rectangle((907,266,1220,585),130,outline=ink,width=61);d.rounded_rectangle((790,204,1080,690),50,fill=ink);d.rectangle((790,232,1080,293),ink);d.ellipse((790,182,1080,247),'#d2c8bb',ink,width=21);d.ellipse((808,203,1063,231),'#b06434');d.arc((800,221,1097,297),0,180,fill='#8bad8d',width=4)
 font=lambda size:ImageFont.truetype('C:/Windows/Fonts/georgia.ttf',size)
 d.text((92,77),'S T U D I O    /    0'+str(index+1),font=font(23),fill=ink);d.text((83,250),'Morning',font=font(132),fill=ink);d.text((83,390),'rituals.',font=font(132),fill=ink);d.text((93,644),'S T O N E W A R E    C O L L E C T I O N',font=font(22),fill=ink);im.resize((800,400),Image.Resampling.LANCZOS).save(name)

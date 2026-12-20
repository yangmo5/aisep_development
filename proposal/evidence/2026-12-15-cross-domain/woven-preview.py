import json
from PIL import Image,ImageDraw
s=json.load(open('woven-plan.json',encoding='utf-8'));a=18
im=Image.new('RGB',(s['cols']*a,s['rows']*a),'#e6eeef');d=ImageDraw.Draw(im)
for y,r in enumerate(s['pattern']):
 for x,c in enumerate(r):d.rectangle((x*a,y*a,(x+1)*a-2,(y+1)*a-2),fill=s['inks'].get(c,('','white'))[1]);
im.save('woven-preview.png')

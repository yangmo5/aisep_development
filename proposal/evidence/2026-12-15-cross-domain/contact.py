from PIL import Image,ImageOps
from pathlib import Path
import sys
src=sys.argv[1] if len(sys.argv)>1 else 'editorfirst'
canvas=Image.new('RGB',(3*720+4*13,2*728+3*13),'#d9e5e4')
for i,key in enumerate(['H02','H06','Y02','Y03','Y01','Y04']):
 shot=Image.open(src+'-'+key+'.png');assert shot.size==(1440,900)
 area=shot.crop((688,125,1408,853));canvas.paste(area,(13+i%3*733,13+i//3*741))
canvas.save('six-workspaces.png');canvas.resize((1106,748),Image.Resampling.LANCZOS).save('six-small.png')

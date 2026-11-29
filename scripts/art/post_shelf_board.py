# Exploratory: keeps only the board of out/shelf-b-cut.png and writes final2/shelf-b*.png.
# Not used for the shipped layers (layers.py reads out/shelf-b-cut.png itself); kept for the record.
# Usage: python3 scripts/art/post_shelf_board.py <work dir>
import sys,os
from PIL import Image,ImageFilter,ImageDraw,ImageChops
import numpy as np
os.chdir(sys.argv[1])  # the work directory (see README.md)
for _d in ('final','final2','final2/icons'): os.makedirs(_d,exist_ok=True)
# shelf B: keep board only
s=Image.open('out/shelf-b-cut.png').convert('RGBA')
a=np.array(s.getchannel('A'))
print('alpha rows>200:',np.where((a>200).any(1))[0][[0,-1]],'rows>10:',np.where((a>10).any(1))[0][[0,-1]])
core=(a>200)
rows=np.where(core.sum(1)>core.shape[1]*0.3)[0]
y0,y1=rows[0],rows[-1]
print('board rows',y0,y1)
m=np.zeros_like(a); m[max(0,y0-6):y1+3,:]=a[max(0,y0-6):y1+3,:]
# kill low alpha glow pixels not belonging to board colour: keep a>40 only
m=np.where(m>40,m,0).astype('uint8')
s.putalpha(Image.fromarray(m))
s=s.crop(s.getchannel('A').getbbox())
# defringe
al=s.getchannel('A').filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(0.7)); s.putalpha(al)
s.resize((1200,round(s.height*1200/s.width)),Image.LANCZOS).save('final2/shelf-b.png',optimize=True)
s.resize((600,round(s.height*600/s.width)),Image.LANCZOS).save('final2/shelf-b-600.png',optimize=True)
print(s.size)

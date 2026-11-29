# Splits the cut-out shelf B into the two layers (back: top surface, front: front face) at 1200 px,
# writes the bag shadow (340x70) and the bags with a soft contact darkening at the foot.
# Needs out/shelf-b-cut.png and final/bag-<kraft
# black
# cream>-a.png (from post.py). Writes final2/.
# Usage: python3 scripts/art/layers.py <work dir>
import sys,os
from PIL import Image,ImageFilter,ImageDraw,ImageChops
import numpy as np
os.chdir(sys.argv[1])  # the work directory (see README.md)
for _d in ('final','final2','final2/icons'): os.makedirs(_d,exist_ok=True)
s=Image.open('out/shelf-b-cut.png').convert('RGBA')
a=np.array(s.getchannel('A'))
cols=np.where((a[313:411]>40).sum(0)>20)[0];x0,x1=cols[0],cols[-1]+1
W=1200;f=W/(x1-x0)
def part(y0,y1):
    c=s.crop((x0,y0,x1,y1)); 
    al=c.getchannel('A').point(lambda v:v if v>40 else 0).filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(0.6)); c.putalpha(al); return c
back=part(313,356); front=part(356,412)
BH=60
back=back.resize((W,BH),Image.LANCZOS)
FH=round(front.height*f); front=front.resize((W,FH),Image.LANCZOS)
# back: darken slightly toward rear edge for depth
b=np.array(back).astype(float); g=np.linspace(0.88,1.0,BH)[:,None,None]; b[...,:3]*=g; back=Image.fromarray(b.clip(0,255).astype('uint8'))
back.save('final2/shelf-back.png',optimize=True); front.save('final2/shelf-front.png',optimize=True)
OVER=10
print('back',back.size,'front',front.size,'front y offset in scene',BH-OVER,'scene h',BH-OVER+FH)
# bag base baseline
BASE=BH-4
# shadow asset 340x70
sh=Image.new('RGBA',(340,70),(0,0,0,0));d=ImageDraw.Draw(sh);d.ellipse((8,14,332,56),fill=(10,4,0,225))
sh=sh.filter(ImageFilter.GaussianBlur(7));sh.save('final2/bag-shadow.png',optimize=True)
# bags with AO
for n in ('kraft','black','cream'):
    im=Image.open(f'final/bag-{n}-a.png').convert('RGBA');arr=np.array(im).astype(float);H=arr.shape[0]
    ys=np.arange(H)[:,None];ao=np.clip((ys-(H-45))/45,0,1)**1.5*0.28
    arr[...,:3]*=(1-ao[...,None]); im=Image.fromarray(arr.clip(0,255).astype('uint8'))
    im.save(f'final2/bag-{n}.png',optimize=True)
print('bag',im.size)

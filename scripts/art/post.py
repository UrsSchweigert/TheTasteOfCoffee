# Step 1 after the model calls. Reads out/ (marble-a
# b.jpg, shelf-a
# b-cut.png, bags-a
# b-cut.png, tex-dark
# amber-1
# 2.jpg)
# and writes final/: marbles scaled to 1290x2796 (JPEG q80), shelves at 1200 px with a glow, the bags split
# at the gaps and scaled by 0.8, and the first-round capsule pills.
# Usage: python3 scripts/art/post.py <work dir>
import sys,os
from PIL import Image,ImageFilter,ImageDraw,ImageChops
import numpy as np
os.chdir(sys.argv[1])  # the work directory (see README.md)
for _d in ('final','final2','final2/icons'): os.makedirs(_d,exist_ok=True)
def defringe(im,erode=2):
    im=im.convert('RGBA'); a=im.getchannel('A')
    a2=a.filter(ImageFilter.MinFilter(2*erode+1)).filter(ImageFilter.GaussianBlur(0.7))
    im.putalpha(a2); return im
# marble
for k in 'ab':
    m=Image.open(f'out/marble-{k}.jpg').convert('RGB').resize((1290,2796),Image.LANCZOS)
    m.save(f'final/marble-{k}.jpg',quality=80,optimize=True,progressive=True)
# shelves
for k in 'ab':
    s=defringe(Image.open(f'out/shelf-{k}-cut.png'),1)
    s=s.crop(s.getchannel('A').getbbox()); 
    w=1200; s=s.resize((w,round(s.height*w/s.width)),Image.LANCZOS)
    # warm glow below
    pad=60; g=Image.new('RGBA',(s.width,s.height+pad*2),(0,0,0,0))
    glow=Image.new('RGBA',g.size,(0,0,0,0)); d=ImageDraw.Draw(glow)
    for cx in (s.width*0.28,s.width*0.72):
        d.ellipse((cx-170,s.height-12,cx+170,s.height+pad+30),fill=(255,176,80,150))
    glow=glow.filter(ImageFilter.GaussianBlur(22))
    g.alpha_composite(glow); g.alpha_composite(s,(0,0)); 
    g.save(f'final/shelf-{k}.png',optimize=True)
# bags
for k in 'ab':
    im=defringe(Image.open(f'out/bags-{k}-cut.png'),2)
    a=np.array(im.getchannel('A'))>40
    cols=a.any(0); xs=np.where(cols)[0]
    # split by gaps >20px
    groups=[];st=xs[0];prev=xs[0]
    for x in xs[1:]:
        if x-prev>20: groups.append((st,prev));st=x
        prev=x
    groups.append((st,prev)); groups=[g for g in groups if g[1]-g[0]>80]
    print(k,groups)
    H=max(np.where(a[:,g0:g1+1].any(1))[0].max()-np.where(a[:,g0:g1+1].any(1))[0].min() for g0,g1 in groups)+1
    W=max(g1-g0 for g0,g1 in groups)+12
    for n,(g0,g1) in zip(['kraft','black','cream'],groups):
        rows=np.where(a[:,g0:g1+1].any(1))[0]
        crop=im.crop((g0-6,rows.min(),g1+7,rows.max()+1))
        c=Image.new('RGBA',(W,H),(0,0,0,0)); c.alpha_composite(crop,((W-crop.width)//2,H-crop.height))
        c=c.resize((round(W*0.8),round(H*0.8)),Image.LANCZOS)
        c.save(f'final/bag-{n}-{k}.png',optimize=True)
# pills
def pill(tex,out,W=1400,Hh=360):
    t=Image.open(tex).convert('RGB').resize((W,Hh),Image.LANCZOS)
    arr=np.array(t).astype(float)
    y=np.linspace(0,1,Hh)[:,None,None]
    shade=1+0.18*(0.5-y)*2*0.0 + 0.0
    top=np.clip(1-y/0.45,0,1)*0.22   # highlight band
    bot=np.clip((y-0.7)/0.3,0,1)*0.30
    arr=arr*(1-bot)+255*top*0.55
    t=Image.fromarray(np.clip(arr,0,255).astype('uint8')).convert('RGBA')
    m=Image.new('L',(W*2,Hh*2),0); ImageDraw.Draw(m).rounded_rectangle((0,0,W*2-1,Hh*2-1),radius=Hh,fill=255)
    m=m.resize((W,Hh),Image.LANCZOS); t.putalpha(m)
    # hairline
    ring=Image.new('L',(W*2,Hh*2),0); d=ImageDraw.Draw(ring); d.rounded_rectangle((0,0,W*2-1,Hh*2-1),radius=Hh,outline=255,width=6)
    ring=ring.resize((W,Hh),Image.LANCZOS)
    line=Image.new('RGBA',(W,Hh),(255,214,160,110)); line.putalpha(ImageChops.multiply(ring,line.getchannel('A')))
    t.alpha_composite(line); t.save(out,optimize=True)
for n in 'dark','amber':
    for i in '12': pill(f'out/tex-{n}-{i}.jpg',f'final/pill-{n}-{i}.png')
# The shipped marble: marble B at 860x1864, JPEG q78 (the app scales it to the screen).
Image.open('final/marble-b.jpg').resize((860,1864),Image.LANCZOS).save('final2/marble-b.jpg',quality=78,optimize=True,progressive=True)

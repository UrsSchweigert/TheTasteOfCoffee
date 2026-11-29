# Draws the icon set (gear, statistics, scan, bean, gallery) as 4x vector shapes and cuts the two model-drawn
# cups (out/icon-cupshot-1.jpg, out/icon-addbrew-1.jpg) out of their flat background; 256x256 RGBA.
# Writes final2/icons/.
# Usage: python3 scripts/art/icons.py <work dir>
import sys,os,math
from PIL import Image,ImageDraw,ImageFilter,ImageChops
import numpy as np
os.chdir(sys.argv[1])  # the work directory (see README.md)
for _d in ('final','final2','final2/icons'): os.makedirs(_d,exist_ok=True)
CREAM=(0xF3,0xE3,0xC8);AMBER=(0xE8,0x94,0x2A);DARK=(0x3A,0x22,0x16)
S=1024;SW=34
def new(): return Image.new('L',(S,S),0)
def line(d,pts,w=SW):
    for a,b in zip(pts,pts[1:]): d.line([a,b],fill=255,width=w)
    for p in pts: d.ellipse((p[0]-w/2,p[1]-w/2,p[0]+w/2,p[1]+w/2),fill=255)
def outline(mask,w=SW):
    k=int(w)|1
    return ImageChops.subtract(mask,mask.filter(ImageFilter.MinFilter(k)))
def colour(mask,rgb,name,size=256):
    m=mask.filter(ImageFilter.GaussianBlur(1.2)).resize((size,size),Image.LANCZOS)
    im=Image.new('RGBA',(size,size),rgb+(0,));im.putalpha(m);im.save(f'final2/icons/{name}.png',optimize=True)
def fit(mask,margin=60):
    bb=mask.getbbox(); c=mask.crop(bb); sc=(S-2*margin)/max(c.size); c=c.resize((round(c.width*sc),round(c.height*sc)),Image.LANCZOS)
    o=new(); o.paste(c,((S-c.width)//2,(S-c.height)//2)); return o
# gear
def gear():
    m=new();d=ImageDraw.Draw(m);c=S/2
    d.ellipse((c-300,c-300,c+300,c+300),fill=255)
    for i in range(8):
        t=Image.new('L',(S,S),0);dd=ImageDraw.Draw(t)
        dd.rounded_rectangle((c-85,c-400,c+85,c-250),radius=45,fill=255)
        m=ImageChops.lighter(m,t.rotate(i*45,center=(c,c),resample=Image.BICUBIC))
    m=m.filter(ImageFilter.GaussianBlur(14)).point(lambda v:255 if v>128 else 0)
    o=outline(m,SW)
    hole=new();ImageDraw.Draw(hole).ellipse((c-125,c-125,c+125,c+125),fill=255)
    o=ImageChops.lighter(o,outline(hole,SW))
    return fit(o)
# bars
def bars():
    m=new();d=ImageDraw.Draw(m)
    for x,h in ((140,320),(410,520),(680,720)):
        d.rounded_rectangle((x,900-h,x+200,900),radius=40,fill=255)
    return fit(outline(m,SW),50)
# scan bracket frame + cube
def scan():
    m=new();d=ImageDraw.Draw(m);a,b,L=130,894,230
    for (cx,cy,sx,sy) in ((a,a,1,1),(b,a,-1,1),(a,b,1,-1),(b,b,-1,-1)):
        line(d,[(cx+sx*L,cy),(cx,cy),(cx,cy+sy*L)],SW)
    c=512;r=190
    hexp=[(c+r*math.cos(math.radians(30+60*i)),c+r*math.sin(math.radians(30+60*i))) for i in range(6)]
    line(d,hexp+[hexp[0]],SW-4)
    line(d,[hexp[1],(c,c),hexp[3]],SW-8); line(d,[(c,c),hexp[5]],SW-8)
    return m
# bean
def bean(fill=True):
    m=new();d=ImageDraw.Draw(m)
    e=Image.new('L',(S,S),0);ImageDraw.Draw(e).ellipse((512-250,512-360,512+250,512+360),fill=255)
    e=e.rotate(40,resample=Image.BICUBIC)
    cut=new();dc=ImageDraw.Draw(cut)
    pts=[]
    for i in range(41):
        t=i/40;y=-330+660*t;x=70*math.sin(t*2*math.pi)*1.0
        pts.append((512+x,512+y))
    line(dc,pts,46)
    cut=cut.rotate(40,resample=Image.BICUBIC)
    return ImageChops.subtract(e,cut)
def gallery():
    m=new();d=ImageDraw.Draw(m)
    back=new();ImageDraw.Draw(back).rounded_rectangle((250,150,880,650),radius=60,fill=255)
    front=new();ImageDraw.Draw(front).rounded_rectangle((140,300,770,830),radius=60,fill=255)
    ob=outline(back,SW); 
    # hide part of back behind front
    ob=ImageChops.subtract(ob,front.filter(ImageFilter.MaxFilter(SW*2+1)))
    of=outline(front,SW)
    inner=new();di=ImageDraw.Draw(inner)
    di.ellipse((560-52,430-52,560+52,430+52),outline=255,width=SW-4)
    line(di,[(190,780),(370,570),(480,680),(560,610),(720,780)],SW-4)
    o=ImageChops.lighter(ImageChops.lighter(ob,of),inner)
    return fit(o,50)
colour(gear(),CREAM,'gear'); colour(bars(),AMBER,'statistics'); colour(bars(),CREAM,'statistics-cream')
sc=fit(scan(),50); colour(sc,CREAM,'scan'); colour(sc,DARK,'scan-dark')
b=fit(bean(),70); colour(b,AMBER,'bean-amber'); colour(b,CREAM,'bean-cream')
colour(gallery(),CREAM,'gallery')
# generated cups
for name,src in (('cup-shot','out/icon-cupshot-1.jpg'),('add-brew','out/icon-addbrew-1.jpg')):
    im=Image.open(src).convert('RGB');a=np.array(im).astype(float)
    corners=np.concatenate([a[:40,:40].reshape(-1,3),a[:40,-40:].reshape(-1,3),a[-40:,:40].reshape(-1,3),a[-40:,-40:].reshape(-1,3)]);bg=np.median(corners,0)
    cr=np.array(CREAM,float)
    d=np.linalg.norm(a-bg,axis=2)/np.linalg.norm(cr-bg)
    al=np.clip((d-0.15)/0.7,0,1)
    m=Image.fromarray((al*255).astype('uint8'))
    m=fit(m.resize((S,S),Image.LANCZOS),50)
    colour(m,CREAM,name)

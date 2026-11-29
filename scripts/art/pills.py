# The calm dark pills (three tones; the shipped one is 'mid') drawn from a flat colour with a soft gradient,
# sheen and noise, masked to a capsule, 700x180; also scales the amber pill final/pill-amber-1.png.
# Prints the worst-pixel contrast of cream text on each pill. Writes final2/pill-*.png.
# Usage: python3 scripts/art/pills.py <work dir>
import sys,os
from PIL import Image,ImageFilter,ImageDraw,ImageChops
import numpy as np
os.chdir(sys.argv[1])  # the work directory (see README.md)
for _d in ('final','final2','final2/icons'): os.makedirs(_d,exist_ok=True)
W,H=1400,360
rng=np.random.default_rng(7)
def lum(c):
    c=np.asarray(c,float)/255; c=np.where(c<=0.03928,c/12.92,((c+0.055)/1.055)**2.4)
    return 0.2126*c[...,0]+0.7152*c[...,1]+0.0722*c[...,2]
def cr(a,b): 
    a,b=max(a,b),min(a,b);return (a+0.05)/(b+0.05)
def capsule(rgb,out):
    t=Image.fromarray(np.clip(rgb,0,255).astype('uint8')).convert('RGBA')
    m=Image.new('L',(W*2,H*2),0); ImageDraw.Draw(m).rounded_rectangle((0,0,W*2-1,H*2-1),radius=H,fill=255)
    m=m.resize((W,H),Image.LANCZOS); t.putalpha(m)
    ring=Image.new('L',(W*2,H*2),0); ImageDraw.Draw(ring).rounded_rectangle((0,0,W*2-1,H*2-1),radius=H,outline=255,width=6)
    ring=ring.resize((W,H),Image.LANCZOS)
    line=Image.new('RGBA',(W,H),(255,214,160,90)); line.putalpha(ImageChops.multiply(ring,line.getchannel('A')))
    t.alpha_composite(line); return t
def make(name,base):
    y=np.linspace(0,1,H)[:,None]; x=np.linspace(0,1,W)[None,:]
    g=1+0.06*(0.5-y)*2          # top +6%, bottom -6%
    band=0.025*np.exp(-((y-0.22)/0.12)**2)*(0.6+0.4*np.sin(x*3.1+0.6))  # soft sheen
    n=rng.normal(0,1,(H//12,W//12)); n=np.array(Image.fromarray(n.astype('float32')).resize((W,H),Image.BICUBIC))
    n=n/np.abs(n).max()*0.015
    f=(g+band+n)[...,None]
    rgb=np.array(base,float)[None,None,:]*f
    rgb=rgb+ band[...,None]*255*0.5
    t=capsule(np.broadcast_to(rgb,(H,W,3)).copy(),name)
    big=t; t=t.resize((700,180),Image.LANCZOS); t.save(f'final2/pill-dark-{name}.png',optimize=True)
    a=np.array(t)
    cream=lum((0xF3,0xE3,0xC8))
    for lab,reg in (('text zone',a[20:160,60:640,:3]),('whole inside hairline',a[6:174,90:610,:3])):
        L=lum(reg.reshape(-1,3))
        print(name,base,lab,'lum %.4f..%.4f'%(L.min(),L.max()),'cream worst %.2f best %.2f | white worst %.2f'%(cr(cream,L.max()),cr(cream,L.min()),cr(1.0,L.max())),'| spread %.1f%% of max lum'%(100*(L.max()-L.min())/L.max()))
make('mid',(0x3A,0x22,0x16)); make('light',(0x4A,0x2D,0x1D)); make('dark',(0x2A,0x18,0x10))
# amber to 700x180 for same final2
Image.open('final/pill-amber-1.png').resize((700,180),Image.LANCZOS).save('final2/pill-amber.png',optimize=True)

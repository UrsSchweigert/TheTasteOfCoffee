# Builds the contact sheet (contact-sheet-2.png): a phone-sized preview of the scene with every layer, the pills
# and the icons. The placeholder words in the preview are drawn by this script for the preview only; no shipped image has text.
# Usage: python3 scripts/art/sheet.py <work dir>
import sys,os
from PIL import Image,ImageDraw,ImageFont,ImageFilter
os.chdir(sys.argv[1])  # the work directory (see README.md)
for _d in ('final','final2','final2/icons'): os.makedirs(_d,exist_ok=True)
def font(sz,bold=True):
    for p in ('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf' if bold else '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf','/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf'):
        if os.path.exists(p): return ImageFont.truetype(p,sz)
    return ImageFont.load_default(sz)
CREAM=(0xF3,0xE3,0xC8)
SW,SH=1179,2556
scr=Image.open('final2/marble-b.jpg').resize((SW,SH),Image.LANCZOS).convert('RGBA')
I=lambda n:Image.open(f'final2/icons/{n}.png').convert('RGBA')
def paste(img,pos): scr.alpha_composite(img,(int(pos[0]),int(pos[1])))
def ctext(text,cx,cy,sz,fill=CREAM,bold=True):
    d=ImageDraw.Draw(scr);f=font(sz,bold);w=d.textlength(text,font=f);d.text((cx-w/2,cy-sz/2),text,font=f,fill=fill)
# gear top right, 44pt target = 132px
g=I('gear').resize((84,84),Image.LANCZOS);paste(g,(SW-60-132+24,170+24))
ctext('Cupmark',420,210,96)
# shelf scene
SY=560   # top of shelf-back
back=Image.open('final2/shelf-back.png').convert('RGBA');front=Image.open('final2/shelf-front.png').convert('RGBA')
sx=-10
# glow line under shelf (preview only; app draws it)
glow=Image.new('RGBA',(SW,200),(0,0,0,0));ImageDraw.Draw(glow).ellipse((150,SY+88-SY+10+0,SW-150,SY+88-SY+40),fill=(255,170,70,0))
BASE=SY+56
paste(back,(sx,SY))
shadow=Image.open('final2/bag-shadow.png').convert('RGBA')
xs={'kraft':370,'black':640,'cream':910}
# scan tile
tile=Image.new('RGBA',(300,300),(0,0,0,0));ImageDraw.Draw(tile).rounded_rectangle((0,0,299,299),radius=44,fill=CREAM+(255,))
sc=I('scan-dark').resize((190,190),Image.LANCZOS);tile.alpha_composite(sc,(55,28))
ImageDraw.Draw(tile).text((150-ImageDraw.Draw(tile).textlength('Packung scannen',font=font(30))/2,236),'Packung scannen',font=font(30),fill=(0x3A,0x22,0x16))
# tile stands on board too
paste(tile,(60,BASE-300))
for n,x in xs.items():
    paste(shadow,(x+(250-340)//2,BASE-2-35))
for n,x in xs.items():
    b=Image.open(f'final2/bag-{n}.png').convert('RGBA');paste(b,(x,BASE-b.height))
paste(front,(sx,SY+50))
# bag labels preview-only
lab={'kraft':'Coffee Crema','black':'Single Origin'}
d=ImageDraw.Draw(scr)
for n,t in lab.items():
    ctext(t,xs[n]+125,BASE-135,17,(0x3A,0x22,0x16))
# pills
PW,PH=540,139
dk=Image.open('final2/pill-dark-mid.png').convert('RGBA').resize((PW,PH),Image.LANCZOS)
am=Image.open('final2/pill-amber.png').convert('RGBA').resize((PW,PH),Image.LANCZOS)
py=900;paste(dk,(40,py));paste(am,(SW-40-PW,py))
cs=I('cup-shot').resize((96,96),Image.LANCZOS);ab=I('add-brew').resize((96,96),Image.LANCZOS)
paste(cs,(80,py+21));ctext('Cup Shot',310,py+70,44)
paste(ab,(SW-40-PW+40,py+21));ctext('Brew',SW-40-PW+360,py+52,40);ctext('hinzufuegen',SW-40-PW+390,py+92,40)
# header
ctext('Dein Regal',200,1160,64)
ImageDraw.Draw(scr).line((380,1160,SW-130,1160),fill=CREAM+(160,),width=3)
bn=I('bean-amber').resize((84,84),Image.LANCZOS);paste(bn,(SW-60-84,1118))
# card placeholder
c=Image.new('RGBA',(SW-80,300),(0,0,0,0));ImageDraw.Draw(c).rounded_rectangle((0,0,SW-81,299),radius=44,fill=(0x4A,0x2A,0x1A,235),outline=(0xE8,0x94,0x2A,90),width=3);paste(c,(40,1260))
ctext('Coffee Crema Intenso',500,1340,52);
# scene metrics
print('scene top(bag top)',BASE-340,'shelf bottom',SY+100,'scene h',SY+100-(BASE-340),'frac',(SY+100-(BASE-340))/SH)
OUT=Image.new('RGB',(1200,1150),(20,12,8))
OUT.paste(scr.convert('RGB').resize((530,1150),Image.LANCZOS),(0,0))
# right: zoom of shelf scene
z=scr.crop((0,BASE-340-30,SW,SY+120)).convert('RGB');z=z.resize((650,round(z.height*650/SW)),Image.LANCZOS);OUT.paste(z,(545,0))
y=z.height+12
mb=Image.open('final2/marble-b.jpg').resize((650,1409)).crop((0,500,650,500+1150-y)).convert('RGBA')
# pill variants + icons on marble
def pm(n,x,yy):
    p=Image.open(n).convert('RGBA').resize((310,80),Image.LANCZOS);mb.alpha_composite(p,(x,yy))
pm('final2/pill-dark-light.png',10,10);pm('final2/pill-dark-mid.png',330,10);pm('final2/pill-dark-dark.png',10,100);pm('final2/pill-amber.png',330,100)
names=['gear','statistics','statistics-cream','scan','scan-dark','bean-amber','bean-cream','gallery','cup-shot','add-brew']
for i,n in enumerate(names):
    ic=I(n).resize((110,110),Image.LANCZOS);mb.alpha_composite(ic,(10+(i%5)*125,205+(i//5)*125))
dd=ImageDraw.Draw(mb)
OUT.paste(mb.convert('RGB'),(545,y))
OUT.save('contact-sheet-2.png',optimize=True)
scr.convert('RGB').resize((590,1278),Image.LANCZOS).save('screen-preview.png')
scr.crop((300,430,1179,700)).convert('RGB').save('scene-crop.png')

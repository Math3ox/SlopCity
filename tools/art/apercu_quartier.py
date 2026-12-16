"""Aperçu : pose la planche des bâtiments dans un petit quartier à routes pour juger le style.

Usage : python3 tools/art/apercu_quartier.py src/assets/batiments.png apercu.png [zoom]
"""
import sys
from PIL import Image, ImageDraw
atlas=Image.open(sys.argv[1]); out=sys.argv[2]
NX,NY=14,11
ROADX={4,9}; ROADY={3,7}
cols={('R',1):0,('R',2):1,('R',3):2,('C',1):3,('C',2):4,('C',3):5,('I',1):6,('I',2):7,('I',3):8}
W=(NX+NY)*56+120; H=(NX+NY)*28+300
OX=NY*56+60; OY=240
img=Image.new('RGBA',(W,H),(0,0,0,0))
d=ImageDraw.Draw(img)
def corner(x,y): return (OX+(x-y)*56, OY+(x+y)*28)
def diamond(x,y,x1,y1):
    return [corner(x,y),corner(x1,y),corner(x1,y1),corner(x,y1)]
# ground
d.polygon(diamond(0,0,NX,NY),fill=(74,106,41))
import random
rnd=random.Random(3)
for x in range(NX):
    for y in range(NY):
        if x in ROADX or y in ROADY:
            d.polygon(diamond(x,y,x+1,y+1),fill=(58,59,62))
for x in ROADX:
    for y in range(NY):
        if y in ROADY: continue
        for k in range(3):
            a=corner(x+0.5,y+k/3+0.05); b=corner(x+0.5,y+k/3+0.18); d.line([a,b],fill=(216,210,184))
for y in ROADY:
    for x in range(NX):
        if x in ROADX: continue
        for k in range(3):
            a=corner(x+k/3+0.05,y+0.5); b=corner(x+k/3+0.18,y+0.5); d.line([a,b],fill=(216,210,184))
plan={}
def put(x,y,z,l,v): plan[(x,y)]=(z,l,v)
# quartier pavillonnaire (haut gauche)
for x in range(0,4):
    for y in range(0,3): put(x,y,'R',1,(x*2+y*3)%6)
# centre ancien : haussmanniens et commerces autour du carrefour
for x in range(5,9):
    for y in range(0,3): put(x,y,'R',3 if y<2 else 3,[0,1,5,0,4,5][(x+y)%6] if y<2 else 0)
for x in range(5,9): put(x,2,'C',3,[0,2,3,0][x-5])
for x in range(5,9): put(x,4,'C',2,[0,1,3,4][x-5])
for x in range(5,9):
    for y in (5,6): put(x,y,'R',2,(x*3+y)%6)
for x in range(0,4):
    put(x,4,'C',1,x); put(x,5,'R',2,(x+2)%6); put(x,6,'C',1,(x+4)%6 if x<2 else x+1 if x+1<6 else 5)
for x in range(10,14):
    for y in range(0,3): put(x,y,'R',3 if (x+y)%3 else 2,[2,3,4,2][x-10] if (x+y)%3 else (x+y)%6)
put(10,4,'C',3,1); put(11,4,'C',3,4); put(12,4,'C',3,5); put(13,4,'C',2,2)
put(10,5,'C',2,5); put(11,5,'R',3,3); put(12,5,'R',3,2); put(13,5,'C',1,5)
put(10,6,'C',3,4); put(11,6,'R',2,4); put(12,6,'R',2,3); put(13,6,'R',1,2)
for x in range(0,4):
    for y in range(8,11): put(x,y,'R',1,(x+y*2)%6)
for x in range(5,9):
    for y in range(8,11): put(x,y,'I',1+(x+y)%2,(x*2+y)%6)
for x in range(10,14):
    for y in range(8,11): put(x,y,'I',3 if y>8 else 2,(x+y)%6)
for s in range(NX+NY):
    for x in range(NX):
        y=s-x
        if not(0<=y<NY) or (x,y) not in plan: continue
        z,l,v=plan[(x,y)]
        c=cols[(z,l)]
        cell=atlas.crop((c*160,v*280,c*160+160,v*280+280))
        cx,cy=corner(x,y)
        img.alpha_composite(cell,(cx-80,cy-212))
bg=Image.new('RGBA',img.size,(34,40,46,255)); bg.alpha_composite(img)
bb=img.getbbox(); bg=bg.crop(bb)
sc=int(sys.argv[3]) if len(sys.argv)>3 else 1
bg=bg.resize((bg.width*sc,bg.height*sc),Image.NEAREST)
bg.convert('RGB').save(out); print(bg.size)

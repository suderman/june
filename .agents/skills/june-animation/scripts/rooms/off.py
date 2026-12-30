"""off.py: the reading nook's lamp going out in the dark: its own shade unlit (from the painted run), the wall without its glow. edit/nook-lamp-dark-3/."""
import json; from pathlib import Path; import numpy as np,cv2; from PIL import Image
l="nook-lamp-dark-3"; f=sorted(Path("run",l).glob("node-17-*.png"),key=lambda p:int(p.stem.split("-")[-1])); A=lambda p:np.asarray(Image.open(p).convert("RGB")).astype(np.float32); a,z=A(f[0]),A(f[-1]); h,w=a.shape[:2]
# The lamp itself: shade, neck, pole, cord.
m=np.zeros((h,w),np.uint8); sx=w/720; P=lambda *q:np.array(q,np.float32)*sx
cv2.fillPoly(m,[P((206,146),(230,138),(340,133),(440,138),(470,150),(503,286),(470,298),(340,302),(200,297),(173,290)).astype(np.int32)],255)
for x0,y0,x1,y1 in ((320,268,365,290),(329,288,358,304),(333,300,354,400),(331,432,351,560),(334,420,350,434),(313,290,317,474)): cv2.rectangle(m,(round(x0*sx),round(y0*sx)),(round(x1*sx),round(y1*sx)),255,-1)
for x,y,rx,ry in ((343.5,408,16,10),(343,314,12,8),(313,485,9.5,10)): cv2.ellipse(m,(round(x*sx),round(y*sx)),(round(rx*sx),round(ry*sx)),0,0,360,255,-1)
m=cv2.GaussianBlur(m,(0,0),.8).astype(np.float32)[...,None]/255
# The wall: each column as it is at the foot of the picture's far corner, where the glow does not reach.
wall=a.copy(); far=np.median(a[:10],0); y,x=np.mgrid[:h,:w].astype(np.float32); d=np.hypot((x-338*sx)/1.1,(y-250*sx)); g=np.clip(1-(d-215*sx)/(150*sx),0,1)[...,None]
near=(x>134*sx)&(x<606*sx); k=(g*near[...,None]); k=cv2.GaussianBlur(k,(0,0),5)[...,None]; wall=a*(1-k)+(far[None]*k)
off=(z*.82*m+wall*np.array([.86,.88,.94])*(1-m)).clip(0,255)
out=Path("edit",l); out.mkdir(parents=True,exist_ok=True); n=len(f)
# On, a flicker, out.
S=[0]*2+[1]*2+[.25]*2+[1]*(n-6)
for i,s in enumerate(S): Image.fromarray(np.uint8(a*(1-s)+off*s+.5)).save(out/f"node-17-{i}.png")
Image.fromarray(np.uint8(np.hstack([a,off,m.repeat(3,2)*255]))).save("look/off.png")

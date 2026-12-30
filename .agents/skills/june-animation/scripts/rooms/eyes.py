"""eyes.py LABEL X Y SIZE FROM TO [DARK [x0 y0 x1 y1 of the opening]]: somebody looks out of the dark that opens in LABEL's frames: a clanker at (X, Y) of the picture, SIZE of its height, in frames FROM to TO, seen only through what is open. Writes edit/LABEL/."""
import sys; from pathlib import Path; import numpy as np,cv2; from PIL import Image
from pack import frames; from draw import first; from pack import ident
def go(l,X,Y,Z,a,b,dark=.3,hole=None):
    i,v,s=ident(l); base=np.asarray(first(i,v)).astype(np.float32); fs=frames(l); h,w=base.shape[:2]; D=Path("edit",l); D.mkdir(parents=True,exist_ok=True); peak=fs[(a+b)//2]
    k=Image.open("clanker/frames/inside-00.png"); n=round(h*Z*1.84); k=np.asarray(k.resize((n,n),Image.LANCZOS)).astype(np.float32); L=np.zeros((h,w,4),np.float32); x0,y0=round(X*w-n/2),round(Y*h-n/2)
    ys,xs=slice(max(0,y0),min(h,y0+n)),slice(max(0,x0),min(w,x0+n)); L[ys,xs]=k[ys.start-y0:ys.stop-y0,xs.start-x0:xs.stop-x0]
    # Where it is open: as dark as the inside is when it stands open, and not as the closed door is.
    for q,f in enumerate(fs):
        o=f.copy(); shine=np.zeros((h,w),np.float32)
        if a<=q<=b:
            lum=f.mean(2); inner=peak.mean(2); opened=(np.abs(peak-base).max(2)>10)&(inner<np.percentile(inner,60)); same=np.abs(cv2.GaussianBlur(f,(0,0),2)-cv2.GaussianBlur(peak,(0,0),2)).max(2)<14
            m=(opened&same).astype(np.uint8); m=cv2.morphologyEx(m,cv2.MORPH_CLOSE,np.ones((15,15),np.uint8)); m=cv2.morphologyEx(m,cv2.MORPH_OPEN,np.ones((9,9),np.uint8)); n_,lab,st,_=cv2.connectedComponentsWithStats(m)
            if n_>1: m=(lab==1+st[1:,4].argmax()).astype(np.uint8)
            if hole: m=np.zeros((h,w),np.uint8); m[round(hole[1]*h):round(hole[3]*h),round(hole[0]*w):round(hole[2]*w)]=1; m&=cv2.morphologyEx(same.astype(np.uint8),cv2.MORPH_OPEN,np.ones((9,9),np.uint8))
            m=cv2.GaussianBlur(cv2.erode(m,np.ones((3,3),np.uint8)).astype(np.float32),(0,0),1.4)
            up=min(1,(q-a)/3,(b-q)/3+.34); blink=q in(a+9,a+10)
            rgb,al=L[...,:3],L[...,3]/255*m; glow=np.clip((rgb.max(2)-205)/45,0,1)*(np.hypot(np.arange(w)[None]-X*w-n*.0,np.arange(h)[:,None]-Y*h+n*.06)<n*.13); lit=dark+(1-dark)*glow*(0.12 if blink else 1); c=rgb*lit[...,None]
            o=f*(1-(al*up)[...,None])+c*(al*up)[...,None]; halo=cv2.GaussianBlur((glow*al).astype(np.float32),(0,0),n*.05)*(0 if blink else .55)*up*m; o=o+halo[...,None]*np.array([255,170,90])*.8; shine=np.clip(glow*al*up*(0 if blink else 1)+halo,0,1)
        Image.fromarray(np.uint8(shine*255+.5)).save(D/f"glow-{q}.png"); Image.fromarray(np.uint8(o.clip(0,255)+.5)).save(D/f"node-17-{q}.png")
if __name__=="__main__": go(sys.argv[1],*[float(z) for z in sys.argv[2:5]],*[int(z) for z in sys.argv[5:7]],*[float(z) for z in sys.argv[7:8]],*([[float(z) for z in sys.argv[8:12]]] if len(sys.argv)>8 else []))

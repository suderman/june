"""Two poses in one frame, faces on the same spot at the same size: the first and last drawings of a movement. The frame is as wide and tall as both need,
and at least REACH face heights to each side of her face (1.6 unless set): 2.8 for arms that lift or spread, which are cut off at the side otherwise."""
import json,math,os
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage
from functools import lru_cache
A=Path.home()/"org/june/avatar"; P=json.loads((A/"manifest.json").read_text())["poses"]; BG=(150,160,168); AREA=720*944; MOST=176; DEEP=4.0; REACH=float(os.environ.get('REACH','1.6'))
def extent(n):
    """left, up, right, down of the drawing from the middle of her face, in face heights."""
    s=P[n]; W,H=s["size"]; f=s["face"]; g=s["figure"]; u=f[3]*H; cx,cy=(f[0]+f[2]/2)*W,(f[1]+f[3]/2)*H
    return (cx-g[0]*W)/u,(cy-g[1]*H)/u,((g[0]+g[2])*W-cx)/u,((g[1]+g[3])*H-cy)/u
def frame(a,b):
    A_,B_=extent(a),extent(b); l=max(A_[0],B_[0],REACH)+.3; r=max(A_[2],B_[2],REACH)+.3; t=max(A_[1],B_[1])+.3; d=min(A_[3],B_[3],DEEP)-.06
    u=min(MOST,math.sqrt(AREA/((l+r)*(t+d)))); q=lambda v:max(16,int(round(v/16))*16); w=q((l+r)*u); h=q((t+d)*u)
    return dict(w=w,h=h,u=u,cx=l*u,cy=h-d*u,down=d)
@lru_cache(8)
def clean(n):
    """The drawing, premultiplied. A pale rim its cut-out left takes the colour just inside; the rest keeps its own, thin strands of hair above all: they are
    see-through all along, and coloured from the nearest solid spot they came out in blocks (every movement drawn before 2026-12-30 04:00)."""
    import cv2
    im=np.asarray(Image.open(A/P[n]["file"]).convert("RGBA")).astype(np.float32); al=im[...,3]; c=im[...,:3]; blur=lambda x,s: cv2.GaussianBlur(x,(0,0),s); solid=cv2.erode((al>250).astype(np.uint8),np.array([[0,1,0],[1,1,1],[0,1,0]],np.uint8))
    d,i=ndimage.distance_transform_edt(solid==0,return_indices=True); at=np.nonzero((al>0)&(solid==0)&(d<=14)); own=c[at]; to=(i[0][at],i[1][at]); s=solid.astype(np.float32); near=blur(c*s[...,None],4)[to]/np.maximum(blur(s,4)[to],1e-4)[:,None]
    hi,lo=own.max(-1),own.min(-1); m=np.zeros_like(al); m[at]=((lo-near.min(-1)-30)/40).clip(0,1)*((.5-(hi-lo)/np.maximum(hi,1))/.2).clip(0,1); m=(blur(m,1)[at]*1.4).clip(0,1)[:,None]; c[at]=own*(1-m)+np.minimum(own,near)*m
    c*=al[...,None]/255; return im
def draw(n,f,scale=1,bg=BG):
    im=clean(n); s=P[n]["face"]; H,W=im.shape[:2]; k=f["u"]*scale/(s[3]*H); w,h=round(f["w"]*scale),round(f["h"]*scale); x=f["cx"]*scale-(s[0]+s[2]/2)*W*k; y=f["cy"]*scale-(s[1]+s[3]/2)*H*k
    r=np.stack([np.asarray(Image.fromarray(im[...,q]).resize((round(W*k),round(H*k)),Image.Resampling.LANCZOS)) for q in range(4)],-1).clip(0,255); r[...,:3]=np.minimum(r[...,:3],r[...,3:])
    a=np.zeros((h,w,4),np.float32); x,y=round(x),round(y); u,v=max(0,x),max(0,y); r=r[v-y:v-y+h-v,u-x:u-x+w-u]; a[v:v+r.shape[0],u:u+r.shape[1]]=r
    return a if bg is None else Image.fromarray(np.round(a[...,:3]+np.array(bg)*(1-a[...,3:]/255)).clip(0,255).astype(np.uint8),"RGB")

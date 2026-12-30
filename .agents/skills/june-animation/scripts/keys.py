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
    """The drawing, premultiplied, with the pale rim its cut-out left on it taken from the colour just inside."""
    im=np.asarray(Image.open(A/P[n]["file"]).convert("RGBA")).astype(np.float32); al=im[...,3]; i=ndimage.distance_transform_edt(~ndimage.binary_erosion(al>250),return_distances=False,return_indices=True)
    rgb=np.where(((al>0)&(al<=250))[...,None],im[...,:3][i[0],i[1]],im[...,:3]); return Image.fromarray(np.round(np.concatenate([rgb*al[...,None]/255,al[...,None]],-1)).astype(np.uint8),"RGBA")
def draw(n,f,scale=1,bg=BG):
    im=clean(n); s=P[n]["face"]; k=f["u"]*scale/(s[3]*im.height); w,h=round(f["w"]*scale),round(f["h"]*scale); x=f["cx"]*scale-(s[0]+s[2]/2)*im.width*k; y=f["cy"]*scale-(s[1]+s[3]/2)*im.height*k
    r=im.resize((round(im.width*k),round(im.height*k)),Image.Resampling.LANCZOS); o=Image.new("RGBA",(w,h)); o.paste(r,(round(x),round(y))); a=np.asarray(o).astype(np.float32)
    return a if bg is None else Image.fromarray(np.round(a[...,:3]+np.array(bg)*(1-a[...,3:]/255)).clip(0,255).astype(np.uint8),"RGB")

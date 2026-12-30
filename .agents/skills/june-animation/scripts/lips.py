"""lips.py POSE[:SEED]...: four mouths for each pose out of the close-up in which she talks, laid over the still; lips/POSE/."""
import json,sys,os
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage
from keys import P
from talk import MOUTH,crop,SIDE,FACE,close
ART=Path(os.path.expanduser("~/org/june/avatar")); LEVELS=("small","teeth","mid","wide")
def one(name,seed=1,pick=None):
    e=P[name]; W,H=e["size"]; x,y,s=crop(name); run=Path("run2")/f"talk-{name}-{seed}"; base=np.asarray(close(name)).astype(np.float32)
    F=[np.asarray(Image.open(run/f"node-17-{i}.png").convert("RGB")).astype(np.float32) for i in range(33)]
    m=((e["mouth"][0]*W-x)*SIDE/s,(e["mouth"][1]*H-y)*SIDE/s); m=MOUTH.get(name,m); yy,xx=np.mgrid[0:SIDE,0:SIDE]
    # Round her mouth only: her eyes, hands and hair stay as they are in the still.
    near=((xx-m[0])/(FACE*.24))**2+((yy-m[1]-FACE*.03)/(FACE*.17))**2; zone=near<1; ring=(near<1.7)&(near>.9)
    out=[]; k0=np.hypot(xx-m[0],yy-m[1])<FACE*.3; near0=base[k0]; skin=np.median(near0[near0.sum(1)>440],0); flat=ring&(np.abs(base-skin).max(-1)<16)
    for a in F:
        # The light may drift over her face: her skin is brought back to the still's.
        a=a*(np.median(base[flat],0)/np.maximum(np.median(a[flat],0),1))
        # The colours of the still, measured on the skin around it.
        ok=ring&(np.abs(a-base).max(-1)<26); a=a+(np.median((base-a)[ok],0) if ok.sum()>200 else 0); d=np.abs(ndimage.gaussian_filter(a,(1,1,0))-ndimage.gaussian_filter(base,(1,1,0))).max(-1); out.append((a,(d>26)&zone))
    # How open it is: what is neither her skin nor what the still has there.
    moving=ndimage.binary_opening(np.mean([b for _,b in out],0)>.08,iterations=1); area=[]; sharp=[]; odd=[]
    for i,(a,b) in enumerate(out):
        r,g,bl=a[...,0],a[...,1],a[...,2]; far=np.abs(a-skin).max(-1); area.append((moving&((far>70)|((r-g>70)&(far>45))|((g>215)&(bl>200)))).sum())
        gy,gx=np.gradient(a.mean(-1)); e2=np.hypot(gx,gy)[moving]; sharp.append(np.percentile(e2,97) if moving.sum()>60 else 0)
        # A flash of light or colour over her face: the skin around her mouth is not the still's.
        odd.append(np.mean(np.abs(a-base).max(-1)[flat]>26)>.18)
    area=np.array(area,float); area-=area.min(); sharp=np.array(sharp); odd=np.array(odd); fair=~odd; fair[:1]=fair[32:]=False
    top=np.percentile(area[fair],96); good=np.percentile(sharp[fair],70); want=pick
    if not want:
        want=[]
        for q in (.25,.5,.75,1):
            cost=np.abs(area/top-q)*1.5+np.clip(1-sharp/good,0,1)+np.array([.4 if i in want else 0 for i in range(33)]); cost[~fair]=99; want.append(int(np.argmin(cost)))
        want.sort(key=lambda i:area[i])
    d=Path("lips")/name; d.mkdir(parents=True,exist_ok=True); masks=[]
    for i in want:
        a,b=out[i]; b=ndimage.binary_opening(b,iterations=1); bits,n=ndimage.label(ndimage.binary_dilation(b,iterations=6)); keep=np.zeros_like(b)
        for k in range(1,n+1):
            g=bits==k; gy,gx=np.nonzero(g)
            if np.hypot((gx-m[0])/(FACE*.2),(gy-m[1])/(FACE*.15)).min()<.35: keep|=g
        masks.append(ndimage.binary_fill_holes(ndimage.binary_closing(np.pad(keep,20),iterations=10)[20:-20,20:-20]))
    u=np.any(masks,0); ys,xs=np.nonzero(u); pad=10; k=s/SIDE
    X0,X1,Y0,Y1=[int(round(v)) for v in (x+(xs.min()-pad)*k,x+(xs.max()+pad)*k,y+(ys.min()-pad)*k,y+(ys.max()+pad)*k)]
    rgba=Image.open(ART/e["file"]).convert("RGBA"); rgba=rgba if rgba.size==(W,H) else rgba.resize((W,H),Image.LANCZOS); still=np.asarray(rgba.crop((X0,Y0,X1,Y1))); frames={}; size=(X1-X0,Y1-Y0); box=((X0-x)/k,(Y0-y)/k,(X1-x)/k,(Y1-y)/k)
    for q,i,mk in zip(LEVELS,want,masks):
        soft=np.clip(ndimage.gaussian_filter(ndimage.binary_dilation(mk,iterations=3).astype(np.float32),2.5),0,1)
        im=Image.fromarray(np.dstack([out[i][0].clip(0,255),soft*255]).round().astype(np.uint8),"RGBA")
        rgb=np.asarray(im.convert("RGB").resize(size,Image.LANCZOS,box=box)); al=np.asarray(im.getchannel("A").resize(size,Image.BICUBIC,box=box)).astype(np.float32)*(still[...,3]/255); t=np.dstack([rgb,al.round().astype(np.uint8)]); t[t[...,3]==0]=0
        Image.fromarray(t,"RGBA").save(d/f"mouth-{q}.png",optimize=True); frames[q]=f"mouth-{q}.png"
    (d/"cel.json").write_text(json.dumps({"mouth":{"box":[X0,Y0,*size],"frames":frames},"from":[seed,want]}))
    c=(int(m[0]*k+x),int(m[1]*k+y)); r=int(FACE*k*.42); strip=Image.new("RGB",(1500,300))
    for j,q in enumerate((None,*LEVELS)):
        a=Image.new("RGBA",rgba.size,(205,200,195,255)); a.alpha_composite(rgba)
        if q: a.alpha_composite(Image.open(d/f"mouth-{q}.png"),(X0,Y0))
        strip.paste(a.crop((c[0]-r,c[1]-int(r*1.2),c[0]+r,c[1]+int(r*.8))).convert("RGB").resize((300,300)),(j*300,0))
    strip.save(d/"look.png"); return name,want,[int(area[i]) for i in want]
if __name__=="__main__":
    for a in sys.argv[1:]:
        n,_,sd=a.partition(":")
        try: print(*one(n,int(sd or 1)),flush=True)
        except Exception as e: print(n,"FAILED",str(e)[:60],flush=True)

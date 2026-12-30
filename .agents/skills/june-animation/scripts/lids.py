"""lids.py POSE...: half shut and shut, for each pose out of the close-up in which she blinks (seed 50), laid over the still; lids/POSE/."""
import json,sys
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage
from keys import P
from talk import MOUTH,crop,SIDE,FACE,close
from lips import ART
UP=.072
def one(name,pick=None,seed=50):
    e=P[name]; W,H=e["size"]; x,y,s=crop(name); k=s/SIDE; run=Path("run2")/f"talk-{name}-{seed}"; base=np.asarray(close(name)).astype(np.float32); f=e["face"]; fx,fy,fw,fh=(f[0]*W-x)/k,(f[1]*H-y)/k,f[2]*W/k,f[3]*H/k; my=(e["mouth"][1]*H-y)/k; my=MOUTH[name][1] if name in MOUTH else my
    yy,xx=np.mgrid[0:SIDE,0:SIDE]; zone=(xx>fx-fw*(.3 if name in MOUTH else .08))&(xx<fx+fw*1.08)&(yy>fy+fh*.12)&(yy<my-fh*.12); near=base[(np.hypot(xx-(fx+fw/2),yy-(my-fh*.12))<fw*.3)]; skin=np.median(near[near.sum(1)>440],0); flat=(np.abs(base-skin).max(-1)<16)&(yy>fy)&(yy<my+fh*.2)
    green=lambda a:((a[...,1]-a[...,0]>-8)&(a[...,1]-a[...,2]>25)&zone).sum(); out=[]
    for i in range(17):
        a=np.asarray(Image.open(run/f"node-17-{i}.png").convert("RGB")).astype(np.float32); out.append(a*(np.median(base[flat],0)/np.maximum(np.median(a[flat],0),1)))
    g=np.array([green(a) for a in out],float)/max(green(base),1); shut,half=pick or (None,None)
    if shut is None: low=np.nonzero(g<=g[1:16].min()+.03)[0]; shut=int(low[len(low)//2])
    if half is None: to=(out[shut]-base)*zone[...,None]; way=[float(((a-base)*to).sum()/(to**2).sum()) for a in out]; half=int(min([i for i in range(1,16) if i!=shut],key=lambda i:abs(way[i]-.62))); g=np.array(way)
    # What is green in the still is her eyes; the change has to touch them or lie beside them.
    raw=ndimage.binary_opening((base[...,1]-base[...,0]>-8)&(base[...,1]-base[...,2]>25)&zone,iterations=1); bits,n=ndimage.label(ndimage.binary_dilation(raw,iterations=6)); below=np.zeros_like(raw)
    # Her brows stay the still's: nothing far above an eye is taken.
    for j,b in enumerate(ndimage.find_objects(bits),1):
        if (raw&(bits==j)).sum()<60: continue
        below[max(0,int(b[0].start+6-fh*UP)):int(b[0].stop+fh*.1),max(0,int(b[1].start-fw*.2)):int(b[1].stop+fw*.2)]=True
    d=lambda a:np.abs(ndimage.gaussian_filter(a,(1,1,0))-ndimage.gaussian_filter(base,(1,1,0))).max(-1); irises=ndimage.binary_dilation(ndimage.binary_opening((base[...,1]-base[...,0]>-8)&(base[...,1]-base[...,2]>25)&zone,iterations=1),iterations=int(fw*.09)); masks=[]
    for i in(half,shut):
        bits,n=ndimage.label(ndimage.binary_dilation(ndimage.binary_opening((d(out[i])>30)&zone,iterations=1),iterations=4)); hit=np.unique(bits[irises]); m=np.isin(bits,hit[hit>0])&ndimage.binary_dilation(irises,iterations=int(fw*.07))&below; masks.append(ndimage.binary_fill_holes(ndimage.binary_closing(np.pad(m,20),iterations=8)[20:-20,20:-20]))
    ys,xs=np.nonzero(masks[0]|masks[1]); pad=10; X0,X1,Y0,Y1=[int(round(v)) for v in (x+(xs.min()-pad)*k,x+(xs.max()+pad)*k,y+(ys.min()-pad)*k,y+(ys.max()+pad)*k)]
    rgba=Image.open(ART/e["file"]).convert("RGBA"); rgba=rgba if rgba.size==(W,H) else rgba.resize((W,H),Image.LANCZOS); still=np.asarray(rgba.crop((X0,Y0,X1,Y1))); size=(X1-X0,Y1-Y0); box=((X0-x)/k,(Y0-y)/k,(X1-x)/k,(Y1-y)/k); dst=Path("lids")/name; dst.mkdir(parents=True,exist_ok=True); fr={}
    for q,i,mk in zip(("half","shut"),(half,shut),masks):
        soft=np.clip(ndimage.gaussian_filter(ndimage.binary_dilation(mk,iterations=2).astype(np.float32),2),0,1); im=Image.fromarray(np.dstack([out[i].clip(0,255),soft*255]).round().astype(np.uint8),"RGBA")
        t=np.dstack([np.asarray(im.convert("RGB").resize(size,Image.LANCZOS,box=box)),(np.asarray(im.getchannel("A").resize(size,Image.BICUBIC,box=box))*(still[...,3]/255)).round().astype(np.uint8)]); t[t[...,3]==0]=0; Image.fromarray(t,"RGBA").save(dst/f"eyes-{q}.png",optimize=True); fr[q]=f"eyes-{q}.png"
    (dst/"cel.json").write_text(json.dumps({"eyes":{"box":[X0,Y0,*size],"frames":fr}})); r=fh*k*.55; c=((f[0]+f[2]/2)*W,(f[1]+f[3]*.5)*H); S=Image.new("RGB",(1200,400))
    for j,q in enumerate((None,"half","shut")):
        a=Image.new("RGBA",(W,H),(205,200,195,255)); a.alpha_composite(rgba)
        if q: a.alpha_composite(Image.open(dst/f"eyes-{q}.png"),(X0,Y0))
        S.paste(a.crop((int(c[0]-r),int(c[1]-r),int(c[0]+r),int(c[1]+r))).convert("RGB").resize((400,400)),(j*400,0))
    S.save(dst/"look.png"); return name,half,shut,[round(float(v),2) for v in g]
if __name__=="__main__":
    for n in sys.argv[1:]:
        try: print(*one(n),flush=True)
        except Exception as e: print(n,"FAILED",type(e).__name__,str(e)[:80],flush=True)

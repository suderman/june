"""pack.py LABEL...: the drawings that carry the movement, cut out, in the colours of the two drawings it joins; out/LABEL.webp (a sheet) and out/LABEL.json."""
import json,sys
from pathlib import Path
import numpy as np
from PIL import Image,ImageFilter
from scipy import ndimage
from keys import draw
K=10; UP=1.25
def load(l):
    r=Path("run2")/l; n=len(list(r.glob("node-17-*.png"))); return [np.asarray(Image.open(r/f"node-17-{i}.png").convert("RGBA")).astype(np.float32) for i in range(n)]
def lab(x): x=np.clip(x,0,255)/255; return np.log(x*255+8)
def feat(x): x=np.clip(x,0,255)/255; g=x.mean(-1,keepdims=True); return np.concatenate([x,x*x,g*x,np.ones_like(g)],-1)
def fit(x,y):
    """The colours of Y from those of X, where both are the same drawing: near the identity but for what the pixels say, and deaf to lines that moved."""
    I=np.zeros((10,3),np.float64); I[:3]=np.eye(3); r=np.random.default_rng(0).permutation(len(x))[:60000]; F=feat(x[r]).astype(np.float64); Y=y[r]/255-F@I; D=np.zeros((10,3)); q=(y[r]//32).astype(int); q=q[:,0]*64+q[:,1]*8+q[:,2]; even=1/np.sqrt(np.bincount(q,minlength=512)[q]); even/=even.mean(); w=even
    for _ in range(6):
        A=F*w[:,None]; D=np.linalg.solve(F.T@A+np.eye(10)*len(r)*2e-5,A.T@Y); e=np.abs(Y-F@D).max(-1); w=even/(1+(e/.12)**2)
    return (I+D).astype(np.float32)
def pack(l,seed_sep="-"):
    a,rest=l.split("--"); b=rest.rsplit("-",1)[0]; f=json.loads(Path(f"keys/{l}.json").read_text()); fr=load(l); N=len(fr); ends=draw(a,f,1,None),draw(b,f,1,None)
    # colour: what the model did to each end, undone in between
    off=[]
    for i,e in ((0,ends[0]),(N-1,ends[1])):
        m=(e[...,3]>250)&(fr[i][...,3]>250); m=ndimage.binary_erosion(m,iterations=3); off.append(fit(fr[i][...,:3][m],e[...,:3][m]))
    small=[ndimage.gaussian_filter(x[...,:3].mean(-1)*(x[...,3]/255),2)[::4,::4] for x in fr]; step=np.array([np.abs(small[i+1]-small[i]).mean() for i in range(N-1)]); arc=np.concatenate([[0],np.cumsum(step)]); arc/=arc[-1]; t=np.arange(N)/(N-1); s=.75*arc+.25*t
    want=np.linspace(0,1,K+2)[1:-1]; pick=[]
    for w in want:
        i=int(np.argmin(np.abs(s-w))); i=min(max(i,1),N-2)
        if i not in pick: pick.append(i)
    pick=sorted(pick); w,h=round(f["w"]*UP/2)*2,round(f["h"]*UP/2)*2; cols=4 if w*4<=4096 else 3; rows=-(-len(pick)//cols); sheet=Image.new("RGBA",(cols*w,rows*h))
    for q,i in enumerate(pick):
        x=fr[i]; h0=x.shape[0]; al=x[...,3]; c=np.clip(feat(x[...,:3])@(off[0]*(1-arc[i])+off[1]*arc[i]),0,1)*255
        big=lambda v,mode: np.asarray(Image.fromarray(np.clip(v,0,255).astype(np.uint8),mode).resize((w,h),Image.Resampling.LANCZOS))
        x0=x; edge=np.concatenate([c[:6].reshape(-1,3),c[:h0//2,:6].reshape(-1,3),c[:h0//2,-6:].reshape(-1,3)]); wall=np.median(edge,0); rgb=np.asarray(Image.fromarray(big(c,"RGB")).filter(ImageFilter.UnsharpMask(1.2,60,2))).astype(np.float32); al=big(al,"L").astype(np.float32)
        # one whole figure; what of the flat grey behind her is mixed into its rim, taken out again
        lb,n=ndimage.label(al>90)
        if n>1: sz=ndimage.sum(al>90,lb,range(1,n+1)); keep=np.isin(lb,1+np.nonzero(sz>max(400,.004*sz.max()))[0]); al=np.where(ndimage.binary_dilation(keep,iterations=3),al,0)
        away=ndimage.gaussian_filter(np.abs(rgb-wall).max(-1),.5); al=np.clip((np.minimum(al,away*9)-60)*255/160,0,255)
        m=np.clip(al/255,.02,1)[...,None]; rgb=np.clip((rgb-(1-m)*wall)/m,0,255); firm=al>190; j=ndimage.distance_transform_edt(~firm,return_distances=False,return_indices=True); soft=ndimage.gaussian_filter(rgb,(1,1,0)); rgb=np.where(firm[...,None],rgb,np.minimum(rgb,soft[j[0],j[1]]+12))
        # the light of that grey on her outermost few pixels, back to what is just inside them
        deep=ndimage.distance_transform_edt(np.pad(al>150,((0,1),(0,0)),mode="edge"))[:-1]; j=ndimage.distance_transform_edt(deep<7,return_distances=False,return_indices=True); inner=np.stack([ndimage.gaussian_filter(rgb[...,c],1.2) for c in range(3)],-1)[j[0],j[1]]
        over=np.clip((rgb.mean(-1)-inner.mean(-1)-4)/14,0,1)*np.clip((7-deep)/2.5,0,1); rgb=rgb+(inner-rgb)*over[...,None]; al=np.minimum(al,np.clip((ndimage.gaussian_filter(al,.8)-95)*255/125,0,255))
        sheet.paste(Image.fromarray(np.round(np.concatenate([rgb,al[...,None]],-1)).clip(0,255).astype(np.uint8),"RGBA"),((q%cols)*w,(q//cols)*h))
    Path("out").mkdir(exist_ok=True); sheet.save(f"out/{l}.webp",quality=82,method=4,alpha_quality=90)
    k=UP*f["u"]; Path(f"out/{l}.json").write_text(json.dumps(dict(size=[w,h],columns=cols,frames=len(pick),face=[round(f["cx"]*UP,1),round(f["cy"]*UP,1),round(k,1)],down=round(f["down"],3),picked=pick))); return len(pick),Path(f"out/{l}.webp").stat().st_size//1024
if __name__=="__main__":
    for l in sys.argv[1:]: print(l,*pack(l))

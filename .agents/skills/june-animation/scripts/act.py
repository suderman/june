"""act.py LABEL [DRAWINGS] : something she does within a pose, as a sheet in the still's own detail; acts/LABEL.{webp,json}.

omit.json, {"LABEL": [6, 14]}, leaves out the model's frames of those numbers (`picked` in the sheet's json), for one smeared blink in a good movement.
plain.txt, a label a line, packs those without steady(): with both arms in front of her blouse it turns her skin to the blouse's pink."""
import json,math,os,re,sys
from pathlib import Path
import cv2,numpy as np
from PIL import Image
from scipy import ndimage
from keys import draw
from pack import load,fit,feat
from carry import carried,flow,hair
from tidy import tidy
def known(c,seen):
    """How well each colour of C is among those SEEN in the fit, 0 to 1: a white mug no still has where the frame has it would otherwise get a colour made up from her blouse and hair."""
    q=lambda x: tuple((x/12).clip(0,21).astype(np.int32).reshape(-1,3).T); n=np.zeros((22,)*3,np.float32); s=np.concatenate(seen); np.add.at(n,q(s),1); n=ndimage.gaussian_filter(n,1.2)/max(len(s),1)*1e5
    # Cream china lies so near her skin that it would turn peach. Nothing of hers is as pale as paper but her teeth and the whites of her eyes.
    pale=((c.min(-1)-185)/20).clip(0,1); return cv2.GaussianBlur(((n[q(c)]/8).clip(0,1).reshape(c.shape[:2])*(1-pale)).astype(np.float32),(0,0),1.5)
def steady(c,al,ends,wall,t):
    """Frame C with the light the model let creep in taken out again: its colours fitted to each still, bent to where she is now. A notebook
    in front of her skirt is not her skirt: where the two differ by more than any light would, they do not count."""
    on=lambda x,a: x*(a[...,None]/255)+wall*(1-a[...,None]/255); y,x=np.mgrid[0:al.shape[0],0:al.shape[1]].astype(np.float32); bent=[]; soft=lambda v: cv2.GaussianBlur(v,(0,0),3)
    for e in ends:
        e=e.astype(np.float32); f=flow(on(c,al.astype(np.float32)),e[...,:3]+wall*(1-e[...,3:]/255)); w=cv2.remap(e,x+f[...,0],y+f[...,1],cv2.INTER_LINEAR); bent.append((w[...,:3],soft(w[...,:3]),ndimage.binary_erosion((w[...,3]>250)&(al>250),iterations=3)))
    for _ in range(2):
        ms,seen,far=[],[],soft(c)
        for w,s,m in bent: same=m&(np.abs(far-s).max(-1)<45); m=same if same.sum()>4000 else m; ms.append(fit(c[m],w[m])); seen.append(c[m])
        c=(c+(np.clip(feat(c)@(ms[0]*(1-t)+ms[-1]*t),0,1)*255-c)*known(c,seen)[...,None]).astype(np.float32)
    return c
def peel(c,al,deep=4.5):
    """AL without the pale glow the model paints around a moving hand: where the edge is pale and what lies further in is not, up to DEEP pixels are
    trimmed off, evenly along the edge so that it stays smooth."""
    pale=((c.min(-1)>95)&(c.max(-1)-c.min(-1)<.42*c.max(-1))).astype(np.float32); far=ndimage.distance_transform_edt(al>40); rim=((far>0)&(far<=5)).astype(np.float32); core=((far>7)&(far<=14)).astype(np.float32)
    part=lambda m,s: cv2.GaussianBlur(pale*m,(0,0),s)/np.maximum(cv2.GaussianBlur(m,(0,0),s),1e-3); cut=cv2.GaussianBlur((np.clip(part(rim,4)-part(core,8),0,1)*3.5).clip(0,1).astype(np.float32),(0,0),4)*deep
    return np.where(cut>.4,np.minimum(al,np.clip(far-cut+.3,0,1)*255),al).astype(np.float32)
def gaps(al,far):
    """AL with the ground taken out where ToonOut left it in, such as between an arm and her hip; FAR is how unlike the ground each spot is. Inside her only a patch some
    ten pixels across counts: the shadow on a white page or the rim of a mug is as grey as the ground, but thin."""
    disk=lambda n: cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(n,n)); inside=ndimage.distance_transform_edt(al>250)>3; wide=cv2.dilate(cv2.morphologyEx((far<70).astype(np.uint8),cv2.MORPH_OPEN,disk(11)),disk(7))>0
    return np.where(inside&~wide,al,np.minimum(al,far))
# Poses with something pale in her hands: its rim, and her lit fingers on it, look too much like speckle.
PALE=re.compile("mug|paper|novel|clipboard|notes|tea|noodle|files|plane|burrito|cookie|handheld|magnify|duck|bubblegum|broom|party")
ROUGH=8
def specks(c,al):
    """Where the model filled the gaps between strands of hair with pale speckle, which ToonOut keeps as solid: near her outline, colourless, rough inside, hair around it, and clear of anything smooth and light such as skin or paper."""
    disk=lambda n: cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(n,n)); blur=lambda x,s: cv2.GaussianBlur(x.astype(np.float32),(0,0),s); on=al>120; r,b=c[...,0],c[...,2]; grey=c.mean(-1)
    s=blur(c*on[...,None],1.6)/np.maximum(blur(on,1.6),1e-3)[...,None]; pale=(on&(s.min(-1)>105)&(s[...,0]-s[...,2]<48)&(s.max(-1)-s.min(-1)<.34*s.max(-1))).astype(np.uint8)
    pale=cv2.morphologyEx(pale,cv2.MORPH_OPEN,disk(3)); light=on&(s.min(-1)>95)&(s.max(-1)-s.min(-1)<.5*s.max(-1))&(blur(np.abs(grey-blur(grey,1.2)),1.5)<6)
    big=cv2.dilate(cv2.morphologyEx(light.astype(np.uint8),cv2.MORPH_OPEN,disk(9)),disk(11)); far=ndimage.distance_transform_edt(on)
    beside=lambda m: blur(m&on&(pale==0),6)/np.maximum(blur(on&(pale==0),6),.12); brown,black=beside(hair(c)),beside((r-b<8)&(c.max(-1)<120)); mine=lambda x,q: blur(x*pale,q)/np.maximum(blur(pale,q),1e-3); rough=mine(np.abs(grey-mine(grey,1.2)),2.5)
    m=(pale>0)&(big==0)&(far<30)&(rough>ROUGH)&(brown+black>.33)&(black<.42); m=cv2.morphologyEx(m.astype(np.uint8),cv2.MORPH_OPEN,disk(3))
    for _ in range(2): m=cv2.dilate(m,disk(9))*pale*(big==0)*(far<30)*(black<.42)*(rough>ROUGH*.6)  # the heart of a patch has no hair beside it
    n,lab=cv2.connectedComponents(m.astype(np.uint8))
    ok=np.concatenate([[False],ndimage.minimum(far,lab,np.arange(1,n))<8]) if n>1 else np.zeros(1,bool); return cv2.dilate(ok[lab].astype(np.uint8),disk(5)).astype(np.float32)
def act(l,K=16,Z=1.5,into="acts"):
    a,r=l.split("--"); b=r.rsplit("-",1)[0]; f=json.loads(Path(f"keys/{l}.json").read_text()); Z=min(Z,math.sqrt(64e6/(f['w']*f['h']*4*4*-(-K//4)))); fr=load(l); N=len(fr); ends=[draw(n,f,Z,None) for n in (a,b)]; lo=[draw(n,f,1,None) for n in (a,b)]; off=[]
    for i,e in ((0,lo[0]),(N-1,lo[1])): m=ndimage.binary_erosion((e[...,3]>250)&(fr[i][...,3]>250),iterations=3); off.append(fit(fr[i][...,:3][m],e[...,:3][m]))
    arc=np.linspace(0,1,N); plain=Path('plain.txt').read_text().split() if Path('plain.txt').exists() else []
    if a!=b:
        # a movement's drawings are picked by how much changes from one to the next
        sm=[ndimage.gaussian_filter(x[...,:3].mean(-1)*(x[...,3]/255),2)[::4,::4] for x in fr]; arc=np.concatenate([[0],np.cumsum([np.abs(sm[i+1]-sm[i]).mean() for i in range(N-1)])]); arc=.75*arc/arc[-1]+.25*np.linspace(0,1,N)
    pick=sorted({min(max(int(np.argmin(np.abs(arc-q))),1),N-2) for q in np.linspace(0,1,K+2)[1:-1]}-set(json.loads(Path('omit.json').read_text()).get(l,[]) if Path('omit.json').exists() else [])); wall=np.array([150,160,168],np.float32); small,own=[],[]; h,w=ends[0].shape[:2]
    for i in pick:
        t=arc[i]; c=(np.clip(feat(fr[i][...,:3])@(off[0]*(1-t)+off[1]*t),0,1)*255).astype(np.float32); c=steady(c,fr[i][...,3],lo[:1] if a==b else lo,wall,t) if l not in plain else c; rim=lambda q: np.median(np.concatenate([q[:6].reshape(-1,3),q[:80,:6].reshape(-1,3),q[:80,-6:].reshape(-1,3)]),0); g=rim(c); raw=fr[i][...,:3].astype(np.float32); al=np.clip((gaps(fr[i][...,3].astype(np.float32),np.abs(raw-rim(raw)).max(-1)*9)-60)*255/160,0,255).astype(np.float32)
        al*=1 if PALE.search(l) else 1-cv2.GaussianBlur(specks(raw,fr[i][...,3]),(0,0),.8); al=peel(c,al); q=np.clip(al/255,.02,1)[...,None]; c=np.clip((c-(1-q)*g)/q,0,255); p=np.concatenate([c*al[...,None]/255,al[...,None]],-1).astype(np.float32); small.append(p[...,:3]+wall*(1-p[...,3:]/255)); own.append(np.clip(cv2.resize(p,(w,h),interpolation=cv2.INTER_CUBIC),0,255))
    got=carried(small,own,[e.astype(np.float32) for e in ends],Z,wall); cols=4; w2,h2=w//2*2,h//2*2; sheet=Image.new("RGBA",(cols*w2,-(-len(got)//cols)*h2)); dbg=[]
    for n,(p,u,kept) in enumerate(got):
        al=p[...,3:]; rgb=np.where(al>0,p[...,:3]*255/np.maximum(al,1),0); r2,a2=tidy(rgb,al[...,0]); kept=kept[...,None]; rgb,al=rgb*kept+r2*(1-kept),al*kept+a2[...,None]*(1-kept); im=Image.fromarray(np.concatenate([rgb,al],-1).clip(0,255).astype(np.uint8)[:h2,:w2],"RGBA"); sheet.paste(im,(n%cols*w2,n//cols*h2)); dbg.append(round(u,2))
    Path(into).mkdir(exist_ok=True); sheet.save(f"{into}/{l}.webp",quality=82,method=4,alpha_quality=70); k=Z*f["u"]; Path(f"{into}/{l}.json").write_text(json.dumps(dict(size=[w2,h2],columns=cols,frames=len(got),face=[round(f["cx"]*Z,1),round(f["cy"]*Z,1),round(k,1)],down=round(f["down"],3),picked=pick))); return sheet.size,Path(f"{into}/{l}.webp").stat().st_size//1024,dbg
def every(ls):
    """A movement from one pose to another in ten drawings, something done within a pose in sixteen larger ones."""
    for l in ls: a,r=l.split("--"); print(l,*(act(l) if a==r.rsplit("-",1)[0] else act(l,10,1.25,"out")),flush=True)
if __name__=="__main__": every(sys.argv[1:])

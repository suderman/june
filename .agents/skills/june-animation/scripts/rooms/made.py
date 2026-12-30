"""made.py: the things that need no model: pictures that swing on their nail, and a clanker behind the sofa. Straight to out/, as pack.py leaves them."""
import sys,json; from pathlib import Path; import numpy as np,cv2; from PIL import Image
sys.path.insert(0,str(Path(__file__).parent)); from draw import A,ROOM
C=Path("clanker/frames")
def room(r,v): return np.asarray(Image.open(A/f"{ROOM.get(r,r)}-{v}-retrofit.webp").convert("RGBA")).astype(np.float32)[...,:3]
def sheet(l,box,fs,scale,shine=(),**more):
    """FS: RGBA drawings (straight alpha, 0-255) of the room's pixels in BOX (x0,y0,x1,y1)."""
    x0,y0,x1,y1=box; cw,ch=round((x1-x0)*scale),round((y1-y0)*scale); n=len(fs); fs=[*fs,*shine]; a_=len(fs); cols=min(a_,max(1,4096//cw),int(np.ceil((a_*ch/cw)**.5))); rows=-(-a_//cols); S=np.zeros((rows*ch,cols*cw,4),np.float32)
    for q,f in enumerate(fs):
        a=f[...,3:]/255; p=cv2.resize(np.dstack([f[...,:3]*a,a]).astype(np.float32),(cw,ch),interpolation=cv2.INTER_AREA); S[q//cols*ch:q//cols*ch+ch,q%cols*cw:q%cols*cw+cw]=np.dstack([np.where(p[...,3:]>.004,p[...,:3]/np.maximum(p[...,3:],.004),0),p[...,3]*255])
    Image.fromarray(np.uint8(S.clip(0,255)+.5),"RGBA").save(f"out/{l}.webp",quality=88,alpha_quality=85,method=6)
    j=dict(id=l.split("-")[-3],at=[round(x0/3200,5),round(y0/2000,5),round((x1-x0)/3200,5),round((y1-y0)/2000,5)],size=[cw,ch],columns=cols,frames=n,stays=False); j.update(more); Path(f"out/{l}.json").write_text(json.dumps(j)); print(l,j["size"],n,Path(f"out/{l}.webp").stat().st_size>>10,"KB")
def fill(im,m):
    """The wall behind: smooth from what is round the hole."""
    h,w=m.shape; k=8; s=cv2.resize(im,(w//k,h//k),interpolation=cv2.INTER_AREA); q=cv2.resize(m.astype(np.uint8)*255,(w//k,h//k),interpolation=cv2.INTER_AREA)>0; s=s.copy(); s[q]=s[~q].mean(0)
    for _ in range(4000): b=cv2.blur(s,(3,3)); s[q]=b[q]
    o=cv2.resize(s,(w,h),interpolation=cv2.INTER_CUBIC); r=np.random.default_rng(1).normal(0,1.1,(h,w,1)); return np.where(m[...,None],o+r,im)
def swing(l,r,v,frame,nail,angles,pad):
    """The picture whose outline is FRAME (a polygon in the room's pixels) turned about NAIL by each of ANGLES in turn; it stays at the last."""
    im=room(r,v); xs=[p[0] for p in frame]; ys=[p[1] for p in frame]; x0,x1,y0,y1=min(xs)-pad,max(xs)+pad,min(ys)-pad//2,max(ys)+pad; c=im[y0:y1,x0:x1]; h,w=c.shape[:2]; P=np.array([[x-x0,y-y0] for x,y in frame],np.float32)
    m=np.zeros((h*2,w*2),np.uint8); cv2.fillPoly(m,[np.int32(P*2)],255); m=cv2.resize(m,(w,h),interpolation=cv2.INTER_AREA).astype(np.float32)/255
    hole=cv2.dilate((m>0).astype(np.uint8),np.ones((3,3)),iterations=9)>0; wall=fill(c,hole); fs=[]; soft=np.clip(cv2.GaussianBlur(cv2.dilate(hole.astype(np.uint8),np.ones((3,3)),iterations=3).astype(np.float32),(0,0),3),0,1)
    for a in angles:
        M=cv2.getRotationMatrix2D((nail[0]-x0,nail[1]-y0),a,1); pm=cv2.warpAffine(np.dstack([c*m[...,None],m]),M,(w,h),flags=cv2.INTER_CUBIC); al=pm[...,3:].clip(0,1); sh=cv2.GaussianBlur(np.roll(al[...,0],(10,8),(0,1)),(0,0),7)*.32
        under=wall*(1-sh[...,None]); rgb=pm[...,:3].clip(0,255)+under*(1-al); fs.append(np.dstack([rgb,np.maximum(np.maximum(soft,al[...,0]),np.clip(sh*4,0,1))*255]))
    sheet(l,(x0,y0,x1,y1),fs,.5,stays=True,each=.075)
SW=lambda e:[e*k for k in (.25,.7,1.25,1.6,1.5,1.05,.6,.55,.85,1.15,1.2,1.05,.93,.95,1.0)]
def sofa(v):
    """A clanker comes up behind the sofa's back, looks, waves and goes down again."""
    r="living-room"; im=room(r,v); top=round((.5655 if v=="dark" else .5675)*2000); cx,W=round(.80*3200),900; fs=[]; eyes=[]; x0,x1,y0,y1=cx-330,cx+330,top-470,top+2
    # Height of its cell's middle over the sofa's back, and which drawing.
    run=[(0,0),(90,0),(150,0),(150,0),(150,0),(141,0),(150,0),(230,1),(330,2),(345,3),(335,4),(335,5),(335,6),(335,7),(335,8),(335,9),(335,10),(335,11),(300,12),(170,0),(20,0)]
    for up,n in run:
        k=Image.open(C/f"sofa-{n:02d}.png").resize((820,820),Image.LANCZOS); p=np.zeros((y1-y0,x1-x0,4),np.float32); q=Image.new("RGBA",(x1-x0,y1-y0)); q.alpha_composite(Image.new("RGBA",(1,1))); tx,ty=cx-410-x0,top-up-250-y0
        layer=Image.new("RGBA",(x1-x0,y1-y0)); layer.paste(k,(tx,ty)); a=np.asarray(layer).astype(np.float32); Y,X=np.mgrid[0:y1-y0,0:x1-x0]; e=a.copy(); e[...,3]*=np.clip((a[...,:3].max(2)-222)/25,0,1)*(np.hypot(X-tx-410,Y-ty-385)<105); e[-2:,:,3]=0; eyes.append(e); f=(.62,.66,.78) if v=="dark" else (.93,.9,.84); a[...,:3]*=f; a[-2:,:,3]=0; fs.append(a)
    sheet(f"living-room-sofa-{v}-m",(x0,y0,x1,y1),fs,.6,shine=eyes,each=.11,lit=True,touch=[.72,.49,.15,.09])
if __name__=="__main__":
    Path("out").mkdir(exist_ok=True)
    for v in ("dark","light"):
        x0,x1,y0,y1=[(2384,2760,258,742),(2384,2758,256,746)][v=="light"]; swing(f"living-room-picture-{v}-m","living-room",v,[(x0,y0),(x1,y0),(x1,y1),(x0,y1)],((x0+x1)//2,y0+6),SW(-7.5),110)
        swing(f"nook-sketch-{v}-m","nook",v,[(1174,614),(1366,602),(1388,848),(1192,862)],(1280,585),SW(-4.6),70); sofa(v)

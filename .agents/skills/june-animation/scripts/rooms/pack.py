"""pack.py LABEL...: lays only what changed over the room's own picture: out/LABEL.webp (a sheet) and out/LABEL.json. fix.json may say {LABEL: {lo, hi, skip, every, feather, eye}}."""
import sys,json,hashlib; from pathlib import Path; import numpy as np,cv2; from PIL import Image
sys.path.insert(0,str(Path(__file__).parent)); from tricks import T; from draw import first,size,A,ROOM
FIX=json.loads(Path("fix.json").read_text()) if Path("fix.json").exists() else {}
SCALE=.6
def ident(l): r,n,v,s=(l.split("-") if not l.startswith("living") else ["living-room",*l.split("-")[2:]]); return f"{r}/{n}",v,s
def frames(l,own=False):
    f=sorted((Path("edit",l) if own and Path("edit",l).exists() else Path("run",l)).glob("node-17-*.png"),key=lambda p:int(p.stem.split("-")[-1])); return [np.asarray(Image.open(p).convert("RGB")).astype(np.float32) for p in f]
def fitted(f,b):
    """The model's drift of light taken out: a gain and an offset a channel, from what has not moved."""
    o=f
    for _ in range(3):
        d=np.abs(o-b).max(2); k=d<=max(4,np.percentile(d,45)); g=np.empty_like(f)
        for c in range(3):
            x,y=f[...,c][k],b[...,c][k]; s=np.clip(((x-x.mean())*(y-y.mean())).mean()/(x.var()+4),.94,1.06); g[...,c]=(f[...,c]-x.mean())*s+x.mean()+np.clip(y.mean()-x.mean(),-5,5)
        o=np.clip(g,0,255)
    return o
def masks(fs,b,lo,hi,feather,edge):
    h,w=b.shape[:2]; out=[]; rim=np.minimum.reduce([np.arange(w)[None].repeat(h,0),np.arange(w)[::-1][None].repeat(h,0),np.arange(h)[:,None].repeat(w,1),np.arange(h)[::-1][:,None].repeat(w,1)]).astype(np.float32)
    for f in fs:
        d=cv2.GaussianBlur(np.abs(f-b).max(2),(0,0),2.2); hot=(d>hi).astype(np.uint8); warm=(d>lo).astype(np.uint8)
        hot=cv2.morphologyEx(hot,cv2.MORPH_OPEN,np.ones((3,3),np.uint8)); n,lab,st,_=cv2.connectedComponentsWithStats(warm,connectivity=8); keep=np.zeros(n,bool)
        # What is faint counts only where it hangs together with something plain.
        for i in np.unique(lab[hot>0]): keep[i]=i>0 and st[i,4]>90
        m=cv2.dilate(keep[lab].astype(np.uint8),cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(7,7))); m=cv2.morphologyEx(m,cv2.MORPH_CLOSE,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(13,13)))
        m=cv2.GaussianBlur(m.astype(np.float32),(0,0),feather); out.append(m*np.clip(rim/edge,0,1))
    return out
def pack(l):
    i,v,s=ident(l); x=FIX.get(l,{}); b=np.asarray(first(i,v)).astype(np.float32); fs=[fitted(f,b) for f in frames(l,True)]
    ms=masks(fs,b,x.get("lo",9),x.get("hi",22),x.get("feather",2.2),x.get("edge",14)); every=x.get("every",2)
    for a,z,x0,y0,x1,y1 in x.get("wipe",[]):
        for k in range(a,z+1): h,w=ms[k].shape; ms[k][round(y0*h):round(y1*h),round(x0*w):round(x1*w)]=0
    stays=T[i][2]=="open"
    use=[k for k in range(0,len(fs),every) if k not in x.get("skip",[])]
    if stays and use[-1]!=len(fs)-1: use.append(len(fs)-1)
    live=[k for k in use if ms[k].max()>.5]
    if not live: print(l,"nothing moves"); return
    use=[k for k in use if live[0]<=k<=(use[-1] if stays else live[-1])]
    # Through the window's glass nothing is laid.
    B=T[i][0]; r=i.split("/")[0]; al=np.asarray(Image.open(A/f"{ROOM.get(r,r)}-{v}-retrofit.webp").convert("RGBA").getchannel("A").crop((round(B[0]*3200),round(B[1]*2000),round(B[2]*3200),round(B[3]*2000))).resize(size(B))).astype(np.float32)/255
    al=cv2.erode(al,np.ones((3,3))) if al.min()<.99 else al
    ms=[m*al for m in ms]; allm=np.max([ms[k] for k in use],0); ys,xs=np.where(allm>.02); x0,x1,y0,y1=max(0,xs.min()-2),xs.max()+3,max(0,ys.min()-2),ys.max()+3
    h,w=b.shape[:2]; k=min(1.,(B[2]-B[0])*3200*SCALE/w); cw,ch=round((x1-x0)*k),round((y1-y0)*k); n=len(use); lit=i.split("/")[1] in ("monitor","screens") or Path("edit",l).exists(); n2=n*(1+lit); cols=max(1,min(n2,4096//cw,int(np.ceil((n2*ch/cw)**.5)))); rows=-(-n2//cols); S=np.zeros((rows*ch,cols*cw,4),np.float32)
    # What shines has its light once more after its drawings, alone, to be laid over the night.
    def shine(f): p=Path("edit",l,f"glow-{f}.png"); return np.asarray(Image.open(p)).astype(np.float32)/255 if p.exists() else np.clip((cv2.GaussianBlur(fs[f].max(2)-b.max(2),(0,0),1.5)-25)/60,0,1)*np.clip((fs[f].max(2)-90)/80,0,1)
    for q,(f,g) in enumerate([(f,1) for f in use]+([(f,shine(f)) for f in use] if lit else [])):
        m=(ms[f]*g)[y0:y1,x0:x1,None]; p=np.dstack([fs[f][y0:y1,x0:x1]*m,m*255]); p=cv2.resize(p,(cw,ch),interpolation=cv2.INTER_AREA); a=p[...,3:]/255; c=np.where(a>.004,p[...,:3]/np.maximum(a,.004),0); S[q//cols*ch:q//cols*ch+ch,q%cols*cw:q%cols*cw+cw]=np.dstack([c,p[...,3]])
    im=Image.fromarray(np.uint8(np.clip(S,0,255)+.5),"RGBA"); Path("out").mkdir(exist_ok=True); im.save(f"out/{l}.webp",quality=86,alpha_quality=80,method=6)
    at=[B[0]+(B[2]-B[0])*x0/w,B[1]+(B[3]-B[1])*y0/h,(B[2]-B[0])*(x1-x0)/w,(B[3]-B[1])*(y1-y0)/h]
    j=dict(id=i.split("/")[1],at=[round(float(z),5) for z in at],size=[cw,ch],columns=cols,frames=n,stays=stays,picked=use,lit=lit); Path(f"out/{l}.json").write_text(json.dumps(j)); print(l,j["size"],n,"frames",Path(f"out/{l}.webp").stat().st_size>>10,"KB")
def check(ls,out):
    """The sheets laid over the room, as the app will."""
    rows=[]
    for l in ls:
        i,v,s=ident(l); j=json.loads(Path(f"out/{l}.json").read_text()); S=Image.open(f"out/{l}.webp"); B=T[i][0]; r=i.split("/")[0]; im=Image.open(A/f"{ROOM.get(r,r)}-{v}-retrofit.webp").convert("RGBA"); g=Image.new("RGBA",im.size,(120,150,185,255)); g.alpha_composite(im); row=[]
        for q in range(j["frames"]):
            cw,ch=j["size"]; f=S.crop((q%j["columns"]*cw,q//j["columns"]*ch,q%j["columns"]*cw+cw,q//j["columns"]*ch+ch)); g2=g.copy(); t=(round(j["at"][2]*3200),round(j["at"][3]*2000)); g2.alpha_composite(f.resize(t,Image.LANCZOS),(round(j["at"][0]*3200),round(j["at"][1]*2000)))
            c=g2.crop((round(B[0]*3200),round(B[1]*2000),round(B[2]*3200),round(B[3]*2000))); row.append(c.convert("RGB").resize((round(c.width*170/c.height),170),Image.LANCZOS))
        n=min(10,len(row)); row=[row[round(z*(len(row)-1)/max(1,n-1))] for z in range(n)]; o=Image.new("RGB",(sum(z.width+2 for z in row),172)); x=0
        for z in row: o.paste(z,(x,0)); x+=z.width+2
        rows.append(o)
    o=Image.new("RGB",(max(z.width for z in rows),sum(z.height for z in rows))); y=0
    for z in rows: o.paste(z,(0,y)); y+=z.height
    if o.width>2400: o=o.resize((2400,round(o.height*2400/o.width)),Image.LANCZOS)
    o.save(out); print(o.size)
if __name__=="__main__":
    if sys.argv[1]=="check": check(sys.argv[3:],sys.argv[2])
    else:
        for l in sys.argv[1:]: pack(l)

"""win.py IN.json CELL: each clanker at the window as RGBA drawings, frames/ID-N.png, and a strip of each."""
import sys,json; from pathlib import Path; import numpy as np,cv2; from PIL import Image
sys.argv,av=["sheet.py","x","y"],sys.argv; import sheet as K
CUT=Path("../cut")
def laid(o,im,M,W):
    """IM (RGBA picture) over O by M, from its own pixels."""
    a=np.asarray(im.convert("RGBA")).astype(np.float32)/255; a=np.dstack([a[...,:3]*a[...,3:],a[...,3]]); z=np.sqrt(abs(np.linalg.det(M[:2,:2]))); k=max(1,min(int(1/z),8)); q=cv2.resize(a,(a.shape[1]//k,a.shape[0]//k),interpolation=cv2.INTER_AREA); d=cv2.warpAffine(q,(M@np.diag([a.shape[1]/q.shape[1],a.shape[0]/q.shape[0],1]))[:2],(W,W),flags=cv2.INTER_LINEAR); return d+o*(1-d[...,3:])
def grips(f,P,B): return [P@B@np.vstack([np.array(p["m"]).reshape(3,2).T,[0,0,1]]) for p in f["pieces"] if p["piece"]=="grip"]
SCRUB=Image.open(CUT/"squeegee.png") if (CUT/"squeegee.png").exists() else None; PARTY=Image.open(CUT/"balloons.png") if (CUT/"balloons.png").exists() else None
def party(o,f,P,B,W,n,N):
    """The balloons it hangs from, behind it, tied where its hands meet; they burst one after another."""
    g=[(M@[123,340,1])[:2] for M in grips(f,P,B)]
    if len(g)<2:
        q=n-(N-8)
        if 0<=q<3:
            rng=np.random.default_rng(5); d=np.zeros((W*2,W*2,4),np.float32)
            for (cx,cy),c in zip(((.44,.165),(.5,.09),(.56,.165)),((.84,.1,.2),(.94,.86,.2),(.15,.68,.87))):
                for t in range(7):
                    u=t*np.pi*2/7+rng.uniform(0,.6); r0,r1=.028+.022*q,.05+.026*q; p0,p1=[(int((cx+np.cos(u)*r)*W*2),int((cy+np.sin(u)*r+.012*q*q)*W*2)) for r in (r0,r1)]; cv2.line(d,p0,p1,(.1,.09,.1,1),11-2*q,cv2.LINE_AA); cv2.line(d,p0,p1,(*c,1),7-2*q,cv2.LINE_AA)
            d=cv2.resize(d,(W,W),interpolation=cv2.INTER_AREA); o=d+o*(1-d[...,3:])
        return o
    x,y=np.mean(g,0); k=W*.44/PARTY.height; a=np.radians(4*np.sin(n/5)); M=np.array([[1,0,x],[0,1,y],[0,0,1]])@np.array([[np.cos(a),-np.sin(a),0],[np.sin(a),np.cos(a),0],[0,0,1]])@np.array([[k,0,-PARTY.width/2*k],[0,k,-PARTY.height*k],[0,0,1]])
    return laid(o,PARTY,M,W)
def frame(f,kind,W,pad=.42,scrub=False,held=None):
    s=W/(1024*(1+2*pad)); o=np.zeros((W,W,4),np.float32); B=np.vstack([np.array(f["body"]).reshape(3,2).T,[0,0,1]]); P=np.array([[s,0,pad*1024*s],[0,s,pad*1024*s*1.1],[0,0,1.]])
    if held: P=np.array([[s*.72,0,W*.5-512*s*.72],[0,s*.72,W*.62-512*s*.72],[0,0,1.]]); o=party(o,f,P,B,W,*held)
    for p in f["pieces"]:
        if p["piece"]=="eye": continue
        if scrub and p["piece"]=="grip": k=420/SCRUB.height; o=laid(o,SCRUB.crop((0,0,SCRUB.width,int(SCRUB.height*.8))),P@B@np.vstack([np.array(p["m"]).reshape(3,2).T,[0,0,1]])@np.array([[k*1.35,0,121-SCRUB.width*k*.675],[0,k*1.2,20],[0,0,1]]),W)
        a,b=K.piece(p["piece"],kind); M=P@B@np.vstack([np.array(p["m"]).reshape(3,2).T,[0,0,1]])@np.array([[b[2]*1024/a.shape[1],0,b[0]*1024],[0,b[3]*1024/a.shape[0],b[1]*1024],[0,0,1]])
        q=a; z=np.sqrt(abs(np.linalg.det(M[:2,:2])))
        if z<.5: k=min(int(1/z),8); q=cv2.resize(a,(max(1,a.shape[1]//k),max(1,a.shape[0]//k)),interpolation=cv2.INTER_AREA); M=M@np.diag([a.shape[1]/q.shape[1],a.shape[0]/q.shape[0],1])
        d=cv2.warpAffine(q,M[:2],(W,W),flags=cv2.INTER_LINEAR)*p["alpha"]; o=d+o*(1-d[...,3:])
    a=o[...,3:]; return Image.fromarray(np.uint8(np.dstack([np.where(a>.004,o[...,:3]/np.maximum(a,.004),0),a]).clip(0,1)*255+.5),"RGBA")
if __name__=="__main__":
    Path("frames").mkdir(exist_ok=True); W=int(av[2]); rows=[]; only=av[3:]
    for id,v in json.loads(Path(av[1]).read_text()).items():
        if only and id not in only: continue
        ims=[frame(f,v["kind"],W,scrub=id=="cleaner",held=(i,len(v["frames"])) if id=="balloons" else None) for i,f in enumerate(v["frames"])]
        for i,m in enumerate(ims): m.save(f"frames/{id}-{i:02d}.png")
        n=12; r=Image.new("RGB",(n*200,200),(110,140,170))
        for i in range(n): m=ims[round(i*(len(ims)-1)/(n-1))].resize((200,200),Image.LANCZOS); r.paste(m,(i*200,0),m)
        rows.append(r); print(id,len(ims))
    o=Image.new("RGB",(2400,200*len(rows)))
    for i,r in enumerate(rows): o.paste(r,(0,i*200))
    o.save("win.png")

"""compare.py OUT [FROM TO]: from a work folder whose out/ and acts/ hold sheets packed again, finds what changed against the library, worst first (compare.json),
and lays the drawing that changed most of sheets FROM..TO (0 24) side by side: library left, new right. Runs the slow part again when compare.json is older than a sheet."""
import json,sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import cv2,numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS=None; A=Path.home()/"org/june/avatar/cels"; c=json.loads((A/"cels.json").read_text())
def lib(l):
    k,s=l.rsplit("-",1); a,b=k.split("--")
    if a==b: return "acts",next((x for x in c["acts"].get(a,[]) if x["file"].startswith(f"{a}-{s}-")),None)
    return "moves",c["moves"].get(a,{}).get(b)
def one(q):
    l=Path(q).stem; d,s=lib(l); j=json.loads(Path(q).read_text())
    if j["size"]!=s["size"] or j["frames"]!=s["frames"]: return l,q,0,999.
    cv2.setNumThreads(1); o,n=(np.asarray(Image.open(p).convert("RGBA").reduce(3)).astype(np.float32) for p in (A/d/s["file"],Path(q).with_suffix(".webp"))); w,h=(v/3 for v in s["size"])
    on=lambda x: x[...,:3]*x[...,3:]/255+110*(1-x[...,3:]/255); e=cv2.GaussianBlur(np.abs(cv2.GaussianBlur(on(o),(0,0),1.5)-cv2.GaussianBlur(on(n),(0,0),1.5)).max(-1),(0,0),3)
    y,x=np.unravel_index(e.argmax(),e.shape); return l,q,int(x//w+y//h*s["columns"]),round(float(e.max()),1)
if __name__=="__main__":
    qs=[p for k in ("acts","out") for p in Path(k).glob("*.json") if lib(p.stem)[1]]; J=Path("compare.json"); a,b=(int(v) for v in (sys.argv[2:4] or (0,24)))
    if not J.exists() or J.stat().st_mtime<max(p.stat().st_mtime for p in qs):
        with ProcessPoolExecutor(8) as p: J.write_text(json.dumps(sorted(p.map(one,map(str,qs)),key=lambda t:-t[3]),indent=0))
    T=[]
    for l,q,n,e in json.loads(J.read_text())[a:b]:
        print(n,e,l); d,s=lib(l); w,h=s["size"]; o=Image.new("RGB",(600,430),(60,68,92)); z=json.loads(Path(q).read_text())
        for i,(p,m) in enumerate(((A/d/s["file"],s),(Path(q).with_suffix(".webp"),z))):
            w,h=m["size"]; u=min(n,m["frames"]-1); x,y=u%m["columns"]*w,u//m["columns"]*h; f=Image.open(p).convert("RGBA").crop((x,y,x+w,y+h)); cx,cy,k=m["face"]
            f=f.crop([int(max(0,cx-1.5*k)),int(max(0,cy-1.1*k)),int(min(w,cx+1.5*k)),int(min(h,cy+3.1*k))]); f.thumbnail((298,430)); o.paste(f,(i*300,0),f)
        T.append(o)
    g=Image.new("RGB",(3*606,-(-len(T)//3)*436),(255,255,255)); [g.paste(t,(i%3*606,i//3*436)) for i,t in enumerate(T)]; g.save(sys.argv[1],quality=90)

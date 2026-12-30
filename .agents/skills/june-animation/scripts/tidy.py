"""tidy.py: her outline without grit. act.py finishes every drawing with it; a sheet made before 2026-12-30 was not.
tidy.py live [NAME...]: the library's own movements and acts (or those whose file names hold NAME) into tidy/{moves,acts}, eight at a time and skipping what is there;
tidy.py go: those in place of the ones they come from, the index last and whole, what they replace in orphans/."""
import hashlib,json,os,shutil,sys,time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import cv2,numpy as np
from PIL import Image
from scipy import ndimage
A=Path(os.environ.get("ART",Path.home()/"org/june/avatar")).resolve()/"cels"; T=Path("tidy")
def tidy(c,al,deep=5.):
    """C (not premultiplied) and its alpha AL: the edge smoothed, the broken light and dark dots of the outer DEEP pixels evened out along it, and loose specks gone."""
    a=cv2.GaussianBlur(al.astype(np.float32),(0,0),1.3); a=np.clip((a-70)*255/115,0,255); lb,n=ndimage.label(a>20)
    if n>1: a=np.where(np.isin(lb,1+np.nonzero(ndimage.sum(a>20,lb,range(1,n+1))<40)[0]),0,a)
    far=ndimage.distance_transform_edt(np.pad(a>128,((0,1),(0,0)),mode="edge"))[:-1]; i=ndimage.distance_transform_edt(~((al>200)&(far>1)),return_distances=False,return_indices=True); c=c[i[0],i[1]]
    m=cv2.medianBlur(c.clip(0,255).astype(np.uint8),5).astype(np.float32); w=((far>0)&(far<=deep+3)).astype(np.float32); even=cv2.GaussianBlur(m*w[...,None],(0,0),1.5)/np.maximum(cv2.GaussianBlur(w,(0,0),1.5),1e-3)[...,None]
    k=np.clip((deep-far)/2.5+.5,0,1)[...,None]; return c*(1-k)+even*k,a
def sheet(q):
    d,s=q; to=T/d/s["file"]
    if to.exists(): return 0
    cv2.setNumThreads(1); im=np.asarray(Image.open(A/d/s["file"]).convert("RGBA")).astype(np.float32); o=np.zeros_like(im); w,h=s["size"]
    for n in range(s["frames"]): x,y=n%s["columns"]*w,n//s["columns"]*h; f=im[y:y+h,x:x+w]; c,a=tidy(f[...,:3],f[...,3]); o[y:y+h,x:x+w]=np.concatenate([np.where(a[...,None]>0,c,0),a[...,None]],-1)
    t=to.with_suffix(".part"); Image.fromarray(o.clip(0,255).astype(np.uint8),"RGBA").save(t,"WEBP",quality=86,method=4,alpha_quality=80); t.replace(to); return 1
def every(c): return [("acts",s) for v in c["acts"].values() for s in v]+[("moves",s) for v in c["moves"].values() for s in v.values()]
if __name__=="__main__":
    raw=(A/"cels.json").read_bytes(); c=json.loads(raw); all_=every(c); [(T/d).mkdir(parents=True,exist_ok=True) for d in ("acts","moves")]
    if sys.argv[1]=="live":
        want=[q for q in all_ if not sys.argv[2:] or any(n in q[1]["file"] for n in sys.argv[2:])]
        with ProcessPoolExecutor(int(os.environ.get("JOBS","8"))) as p: print(sum(p.map(sheet,want)),"made of",len(want))
    elif sys.argv[1]=="go":
        old=[]; new=0
        for d,s in all_:
            f=T/d/s["file"]
            if not f.exists(): continue
            name=s["file"].rsplit("-",1)[0]+"-"+hashlib.sha256(f.read_bytes()).hexdigest()[:8]+".webp"
            if name==s["file"]: continue
            shutil.copyfile(f,A/d/name); old.append(A/d/s["file"]); s["file"]=name; new+=1
        Path("index").mkdir(exist_ok=True); Path("orphans").mkdir(exist_ok=True); Path(f"index/cels-{time.strftime('%H%M%S')}.json").write_bytes(raw); I=A/"cels.json"; assert I.read_bytes()==raw,"the index changed meanwhile"
        t=I.with_suffix(".tmp"); t.write_text(json.dumps(c,indent=1,ensure_ascii=False)); shutil.copymode(I,t); os.replace(t,I); [shutil.move(f,Path("orphans")/f.name) for f in old]; print(new,"sheets replaced")

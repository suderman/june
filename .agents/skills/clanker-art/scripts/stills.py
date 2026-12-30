"""stills.py STATE...: a state's stance (clanker-acts.mjs) as a finished 1024 picture of every clanker, from the uncompressed pieces, and its measures in states.json."""
import sys,json,subprocess; from rig import *
if __name__=="__main__": subprocess.run(["node","show.mjs","stills.json","1",*sys.argv[1:]],check=True,cwd=H)
kit=json.loads((H.parent/"kit/kit.json").read_text()); Q=H.parent/"states.json"; q=json.loads(Q.read_text()) if Q.exists() else {}
m3=lambda m:np.vstack([np.array(m).reshape(3,2).T,[0,0,1]])
def one(job):
    st,f,k=job; B=m3(f["body"]); ls=[]
    for p in f["pieces"]:
        n=p["piece"]
        if n=="eye": continue
        own=n in kit[k]; b=(kit[k] if own else kit["parts"])[n]; a=pre(Image.open(H/"raw"/(f"{k}/{n}.png" if own else f"parts/{n}.png"))); full=np.zeros((S,S,4),np.float32); x,y=round(b[0]*S),round(b[1]*S); full[y:y+a.shape[0],x:x+a.shape[1]]=a; ls.append(put(full,B@m3(p["m"])))
    o=over(*ls); l,c=label(o[...,3]>=5,np.ones((3,3))); loose=sorted(np.bincount(l.ravel())[1:])[:-1]; im=finish(o); d=H.parent/k; d.mkdir(exist_ok=True); im.save(d/f"{st}.png",optimize=True); a=np.asarray(im)[...,3]; ys,xs=np.where(a>8)
    return f"{k} {st} x {xs.min()}-{xs.max()} y {ys.min()}-{ys.max()} loose {loose}"
if __name__=="__main__":
    from concurrent.futures import ProcessPoolExecutor
    rows=dict(zip(sys.argv[1:],json.loads((H/"stills.json").read_text())))
    with ProcessPoolExecutor(6) as ex: print("\n".join(ex.map(one,[(st,r["frames"][0],k) for st,r in rows.items() for k in KINDS])))
    for st,r in rows.items(): q[st]=measures(m3(r["frames"][0]["body"]))
    Q.write_text(json.dumps(q,indent=1)+"\n")

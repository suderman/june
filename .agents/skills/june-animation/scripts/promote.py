"""promote.py [go]: puts the reviewed movements and acts (ok.txt, less drop.txt) into June's library: new files beside what is there, then the
index, written last and whole, with the one before kept in index/. Without go it only says what it would do. Files are named by content, so none is written over.
To see them on a private stage first: cp -rs ~/org/june/avatar art, then ART=art promote.py go."""
import hashlib,json,os,shutil,sys,time
from pathlib import Path
go="go" in sys.argv; A=Path(os.environ.get("ART",Path.home()/"org/june/avatar")).resolve(); P=json.loads((A/"manifest.json").read_text())["poses"]; I=A/"cels/cels.json"; raw=I.read_bytes(); c=json.loads(raw)
no=set(Path("drop.txt").read_text().split()) if Path("drop.txt").exists() else set(); m,acts=c.get("moves",{}),c.get("acts",{}); new=size=0; best={}
for l in Path("ok.txt").read_text().split():
    if l in no: continue
    k,s=l.rsplit("-",1); a,b=k.split("--"); best[k if a!=b else l]=l
for l in best.values():
    k,seed=l.rsplit("-",1); a,b=k.split("--"); d="acts" if a==b else "moves"; q=Path("acts" if a==b else "out")/f"{l}.json"; w=q.with_suffix(".webp")
    if not q.exists(): print("not packed",l); continue
    s=json.loads(q.read_text()); h=hashlib.sha256(w.read_bytes()).hexdigest()[:8]; f=f"{a}-{seed}-{h}.webp" if a==b else f"{k}-{h}.webp"; to=A/"cels"/d/f
    e=dict(file=f,size=s["size"],columns=s["columns"],frames=s["frames"],face=s["face"],down=s["down"],of=P[a]["size"] if a==b else [*P[a]["size"],*P[b]["size"]])
    if not to.exists():
        new+=1; size+=w.stat().st_size
        if go: to.parent.mkdir(exist_ok=True); shutil.copyfile(w,to)
    if a==b: acts[a]=[x for x in acts.get(a,[]) if not x["file"].startswith(f"{a}-{seed}-")]+[e]
    else: m.setdefault(a,{})[b]=e
print(f"{new} new files, {size>>20} MB; {sum(map(len,m.values()))} movements, {sum(map(len,acts.values()))} acts")
if go:
    Path("index").mkdir(exist_ok=True); Path(f"index/cels-{time.strftime('%H%M%S')}.json").write_bytes(raw)
    assert I.read_bytes()==raw,"the index changed meanwhile"; c["moves"],c["acts"]=m,acts; t=I.with_suffix(".tmp"); t.write_text(json.dumps(c,indent=1,ensure_ascii=False)); shutil.copymode(I,t); os.replace(t,I)
    # What the index no longer names, of ours, steps out of the library.
    used={x["file"] for v in acts.values() for x in v}|{x["file"] for v in m.values() for x in v.values()}; Path("orphans").mkdir(exist_ok=True)
    gone=[f for d in ("moves","acts") for f in (A/"cels"/d).glob("*.webp") if f.name not in used]
    for f in gone: shutil.move(f,Path("orphans")/f.name)
    print(len(gone),"replaced files moved to orphans/")

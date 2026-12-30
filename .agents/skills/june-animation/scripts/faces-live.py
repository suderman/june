"""faces-live.py PART POSE...: the mouths (lips/) or blinks (lids/) of these poses into the library, the index last."""
import json,os,shutil,sys,time
from pathlib import Path
A=Path(os.path.expanduser("~/org/june/avatar")); J=A/"cels/cels.json"; raw=J.read_bytes(); c=json.loads(raw); P=json.loads((A/"manifest.json").read_text())["poses"]; part,*names=sys.argv[1:]; src={"mouth":"lips","eyes":"lids"}[part]; stamp=time.strftime("%H%M%S")
for n in names:
    spec=json.loads((Path(src)/n/"cel.json").read_text())[part]; d=A/"cels"/n; d.mkdir(exist_ok=True); e=c.setdefault(n,{"size":P[n]["size"]}); assert e["size"]==P[n]["size"],n
    for f in spec["frames"].values():
        if (d/f).exists(): o=Path("orphans")/stamp/n; o.mkdir(parents=True,exist_ok=True); shutil.copy2(d/f,o/f)
        t=d/(f+".tmp"); shutil.copyfile(Path(src)/n/f,t); os.replace(t,d/f)
    e[part]=spec
Path("index").mkdir(exist_ok=True); Path(f"index/cels-{stamp}.json").write_bytes(raw); assert J.read_bytes()==raw
t=J.with_suffix(".tmp"); t.write_text(json.dumps(c,indent=1,ensure_ascii=False)); shutil.copymode(J,t); os.replace(t,J); print(len(names),"live;",sum(bool(c.get(n,{}).get("mouth")) for n in P),"mouths,",sum(bool(c.get(n,{}).get("eyes")) for n in P),"blinks of",len(P))

"""promote.py stage|go: puts what chosen.json names ({ROOM/ID: {dark: LABEL, light: LABEL}, window: [LABEL...]}) in the art library's cels/rooms/ and lists it in cels.json. `stage` does it in art/, a copy made of links."""
import sys,json,hashlib,shutil,time,os; from pathlib import Path
ROOM={"nook":"reading-nook"}; LIVE=Path.home()/".local/share/june/avatar"; go=sys.argv[1]=="go"; L=LIVE.resolve() if go else Path("art").resolve()
if not go:
    (L/"cels").mkdir(parents=True,exist_ok=True)
    for a,b in ((LIVE,L),(LIVE/"cels",L/"cels")):
        for f in a.iterdir():
            if f.name in("cels","cels.json","rooms") and (a!=LIVE or f.name=="cels"): continue
            t=b/f.name
            if not t.is_symlink() and not t.exists(): t.symlink_to(f.resolve())
cels=json.loads((LIVE/"cels/cels.json").read_text()); C=json.loads(Path("chosen.json").read_text()); D=L/"cels/rooms"; D.mkdir(exist_ok=True); things={}; window=[]
def put(l):
    f=Path(f"out/{l}.webp"); b=f.read_bytes(); n=f"{l.rsplit('-',1)[0]}-{hashlib.sha256(b).hexdigest()[:10]}.webp"
    if not (D/n).exists(): (D/(n+".part")).write_bytes(b); (D/(n+".part")).rename(D/n)
    j=json.loads(Path(f"out/{l}.json").read_text()); j.pop("picked",None); return {k:v for k,v in dict(j,file=n).items() if v not in(False,None)}
for key,v in C.items():
    if key=="window": window=[put(l) for l in v]; continue
    r,i=key.split("/")
    for theme,l in v.items(): things.setdefault(ROOM.get(r,r),{}).setdefault(theme,[]).append(put(l))
cels["rooms"]=dict(things=things,window=window); text=json.dumps(cels,separators=(",",":")); I=L/"cels/cels.json"
if go: keep=L/"cels/index"; keep.mkdir(exist_ok=True); shutil.copy2(I,keep/f"cels-{time.strftime('%Y%m%dT%H%M%S')}.json")
t=I.with_name("cels.json.part"); t.write_text(text); t.rename(I)
used={x["file"] for r in things.values() for t in r.values() for x in t}|{x["file"] for x in window}; print("in",L,sum(len(t) for r in things.values() for t in r.values()),"things",len(window),"visitors", sum((D/f).stat().st_size for f in used)>>10,"KB; not used any more:",[f.name for f in D.iterdir() if f.name not in used][:5])

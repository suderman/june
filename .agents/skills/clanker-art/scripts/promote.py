"""promote.py stage|go: puts ../kit (parts.py), ../KIND/STATE.png and ../states.json (stills.py) in June's art. `stage` makes ../stage, a copy to try them in: links to
the live library with its own clankers folder and manifest. `go` puts them in the live library, once Jon has approved them: files first, the manifest last and whole,
with the one before it and every file it replaces kept in ../before."""
import json,os,shutil,sys; from pathlib import Path
N=Path(__file__).resolve().parent.parent; L=(Path.home()/"org/june/avatar").resolve(); KINDS=("claude","codex","pi","agy","generic"); go=sys.argv[1:]==["go"]
assert go or sys.argv[1:]==["stage"],__doc__
T=L if go else N/"stage"; B=N/"before"
if not go:
    (T/"clankers").mkdir(parents=True,exist_ok=True); shutil.copytree(L/"clankers",T/"clankers",dirs_exist_ok=True)
    for f in L.iterdir():
        if f.name not in ("manifest.json","clankers") and not (T/f.name).is_symlink(): (T/f.name).symlink_to(f)
was=(L/"manifest.json").read_text(); m=json.loads(was); c=m["clankers"]; q=json.loads((N/"states.json").read_text()); kit=json.loads((N/"kit/kit.json").read_text())
files=[(f,"clankers/"+str(f.relative_to(N/"kit/clankers"))) for f in sorted((N/"kit/clankers").rglob("*.webp"))]
for s,at in q.items():
    c["states"][s]=at
    for k in KINDS: f=f"clankers/{k}/{s}.png"; files.append((N/k/f"{s}.png",f)); c["harnesses"][k][s]={"file":f,"play":"still"}
c["puppet"]={"boxes":{f"{a}/{p}":b for a,ps in kit.items() for p,b in ps.items()}}
for f,to in files:
    if (T/to).exists() and (T/to).read_bytes()==f.read_bytes(): continue
    if go and (T/to).exists(): (B/to).parent.mkdir(parents=True,exist_ok=True); shutil.copy2(T/to,B/to)
    (T/to).parent.mkdir(parents=True,exist_ok=True); tmp=T/(to+".new"); shutil.copyfile(f,tmp); os.replace(tmp,T/to)
if go:
    B.mkdir(exist_ok=True); assert (L/"manifest.json").read_text()==was,"the manifest changed meanwhile: run this again"
    (B/"manifest.json").write_text(was)
tmp=T/"manifest.json.new"; tmp.write_text(json.dumps(m,indent=2)+"\n"); os.replace(tmp,T/"manifest.json"); print(len(files),"files,",len(c["puppet"]["boxes"]),"pieces,",sorted(q),"in",T)

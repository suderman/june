"""one.py A B SEED PROMPT...: draws the movement from pose A to pose B, or something she does within A when B is A; run2/A--B-SEED/."""
import subprocess,sys,json
from keys import *
ART=str(Path(__file__).resolve().parents[4]/"art/june-art.mjs")
def art(*a): p=subprocess.run(["node",ART,"run",*a],capture_output=True,text=True); return p.returncode,(p.stdout+p.stderr).strip().splitlines()
S="Anime cel animation, clean line art, flat plain grey background, locked camera. A woman with long brown hair, a headset, a dusty rose blouse and a dark pleated skirt. "
def go(a,b,seed,prompt,length=17):
    f=frame(a,b); l=f"{a}--{b}-{seed}"; Path("keys").mkdir(exist_ok=True)
    if (Path("run2")/l/"node-17-16.png").exists(): return l,"had"
    names=[]
    for w,n in (("a",a),("b",b)): p=f"keys/{l}-{w}.png"; draw(n,f).save(p); names.append(art("upload","run2",p)[1][-1])
    Path(f"keys/{l}.json").write_text(json.dumps(f)); c,o=art("submit","run2",l,"--pipeline","inbetween","--group",b[:40],"--set",f"seed={seed}","--set",f"first={names[0]}","--set",f"last={names[1]}","--set",f"width={f['w']}","--set",f"height={f['h']}","--set",f"length={length}","--set",f"positive={S+prompt}")
    return l,"ok" if c==0 else "\n".join(o)[-400:]
if __name__=="__main__": print(go(sys.argv[1],sys.argv[2],int(sys.argv[3])," ".join(sys.argv[4:])))

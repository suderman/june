"""draw.py SEED [ID...]: paints each trick in both of its room's pictures, one at a time; run/ROOM-ID-VARIANT-SEED/."""
import subprocess,sys,time,json; from pathlib import Path; from PIL import Image
sys.path.insert(0,str(Path(__file__).parent)); from tricks import T,S
J=str(Path(__file__).resolve().parents[5]); A=Path.home()/".local/share/june/avatar/rooms"
def art(*a): p=subprocess.run(["node",J+"/art/june-art.mjs","run",*a],capture_output=True,text=True); return p.returncode,(p.stdout+p.stderr).strip().splitlines()
ROOM={"nook":"reading-nook"}
def size(b):
    w,h=(b[2]-b[0])*3200,(b[3]-b[1])*2000; k=(400000/(w*h))**.5; r=lambda v:max(256,round(v*k/16)*16); return r(w),r(h)
def first(i,v):
    r,n=i.split("/"); im=Image.open(A/f"{ROOM.get(r,r)}-{v}-retrofit.webp").convert("RGBA"); g=Image.new("RGBA",im.size,(120,150,185,255)); g.alpha_composite(im); b=T[i][0]
    return g.convert("RGB").crop((round(b[0]*3200),round(b[1]*2000),round(b[2]*3200),round(b[3]*2000))).resize(size(b),Image.LANCZOS)
if __name__=="__main__":
    seed=sys.argv[1]; Path("keys").mkdir(exist_ok=True)
    for i in sys.argv[2:] or T:
        for v in ("dark","light"):
            i,_,only=i.partition(":")
            if only and v!=only: continue
            l=f"{i.replace('/','-')}-{v}-{seed}"
            if list(Path("run",l).glob("node-17-*.png")): continue
            if Path("stop").exists(): print("stopped"); sys.exit()
            p=f"keys/{l}.png"; im=first(i,v); im.save(p); up=art("upload","run",p)[1][-1]; t=time.time(); loop=T[i][2]=="loop"
            c,o=art("submit","run",l,"--pipeline","scene-loop" if loop else "scene-open","--group",i.replace('/','-'),"--set",f"seed={seed}","--set",f"first={up}",*(["--set",f"last={up}"] if loop else []),"--set",f"width={im.width}","--set",f"height={im.height}","--set","length=33","--set",f"positive={S+T[i][1]}")
            print(l,im.size,"ok" if c==0 else "FAIL "+" ".join(o)[-300:],f"{time.time()-t:.0f} s",flush=True)

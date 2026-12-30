"""talk.py talk|blink SEED POSE...: her face close up as she talks (33 pictures) or blinks (17), from the still back to itself; run2/talk-POSE-SEED/. lids.py reads blinks from seed 50, so talk takes any other."""
import json,subprocess,sys
from pathlib import Path
from PIL import Image
from keys import P,BG,clean
import numpy as np
from one import art
BLINK="She slowly closes both eyes completely, keeps them shut for a moment, and opens them again. Her lips stay closed, her head, her hair and her hands keep perfectly still."
SIDE=768; FACE=470
# Where her mouth is in the close-up, for the two the index has wrong.
MOUTH={"explaining-standing-clipboard-front":(435,550),"curious-standing-finger-at-lip":(452,600)}
def crop(n):
    """Where the close-up lies in the still, in its pixels: x, y, side."""
    f=P[n]["face"]; W,H=P[n]["size"]; u=f[3]*H; side=u*SIDE/FACE; return (f[0]+f[2]/2)*W-side/2,(f[1]+f[3]*.56)*H-side/2,side
def close(n):
    x,y,s=crop(n); whole=Image.fromarray(np.round(clean(n)).clip(0,255).astype(np.uint8),"RGBA"); whole=whole if list(whole.size)==P[n]["size"] else whole.resize(P[n]["size"],Image.Resampling.LANCZOS); im=whole.transform((SIDE*2,SIDE*2),Image.Transform.AFFINE,(s/SIDE/2,0,x,0,s/SIDE/2,y),Image.Resampling.BICUBIC).resize((SIDE,SIDE),Image.Resampling.LANCZOS); a=np.asarray(im).astype(np.float32); return Image.fromarray(np.round(a[...,:3]+np.array(BG)*(1-a[...,3:]/255)).clip(0,255).astype(np.uint8),"RGB")
def go(n,seed=1,say="She talks to the viewer, saying a whole sentence, her mouth opening wide and closing again and again, showing her upper teeth. Her head and her hands keep perfectly still, her face keeps its expression.",length=33):
    l=f"talk-{n}-{seed}"
    if (Path("run2")/l/f"node-17-{length-1}.png").exists(): return l,"had"
    p=f"keys/{l}.png"; close(n).save(p); name=art("upload","run2",p)[1][-1]
    c,o=art("submit","run2",l,"--pipeline","inbetween","--group","talk","--set",f"seed={seed}","--set",f"first={name}","--set",f"last={name}","--set",f"width={SIDE}","--set",f"height={SIDE}","--set",f"length={length}","--set","positive=Anime cel animation, clean line art, flat plain grey background, locked camera. Close-up of the face of a woman with long brown hair, a headset and a dusty rose blouse. "+say); return l,"ok" if c==0 else "\n".join(o)[-400:]
if __name__=="__main__":
    # talk.py talk|blink SEED POSE...: one after another; stop with a file named stop.
    what,seed,*names=sys.argv[1:]
    for n in names:
        if Path("stop").exists(): print("stopped"); break
        print(*(go(n,int(seed)) if what=="talk" else go(n,int(seed),BLINK,17)),flush=True)

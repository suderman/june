"""cut.py [live]: which movements and acts of this work folder (or, with live, of June's library) are cut off at the side of their drawing, worst first.
The number is how much of one side edge is her, in face heights, on the worst drawing; the lowest few hundredths are left out, where a skirt or a blanket may meet the corner."""
import json,sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image
C=Path.home()/"org/june/avatar/cels"
def worst(j):
    p,s=j; al=np.asarray(Image.open(p).convert("RGBA").getchannel("A")); w,h=s["size"]; k=s["columns"]; got=[]
    for i in range(s["frames"]): a=al[i//k*h:i//k*h+int(h*.97),i%k*w:i%k*w+w]; got.append(max(int((a[:,1:4].max(1)>128).sum()),int((a[:,-4:-1].max(1)>128).sum()))/s["face"][2])
    return max(got),got.index(max(got)),p.stem
def jobs(live):
    if not live: return [(p,json.loads(p.with_suffix(".json").read_text())) for d in ("acts","out") for p in sorted(Path(d).glob("*--*.webp"))]
    c=json.loads((C/"cels.json").read_text()); return [(C/"acts"/s["file"],s) for l in c.get("acts",{}).values() for s in l]+[(C/"moves"/s["file"],s) for d in c.get("moves",{}).values() for s in d.values()]
if __name__=="__main__":
    with ProcessPoolExecutor(6) as x: r=sorted(x.map(worst,jobs("live" in sys.argv),chunksize=4),reverse=True)
    bad=[t for t in r if t[0]>.1]; print(len(r),"looked at,",len(bad),"cut off by more than a tenth of a face")
    for v,i,n in bad: print(f"  {v:.2f} drawing {i} {n}")

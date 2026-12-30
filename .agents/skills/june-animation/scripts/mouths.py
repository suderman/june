"""mouths.py OUT.png [NEAR] [POSE...]: every speaking mouth in the library laid on its still as the apps lay it: the still first, then small, teeth, mid and wide.
NEAR (the word "near") enlarges the lower face, which a small mouth needs. All poses with a mouth when none is named."""
import json,sys; from pathlib import Path; from concurrent.futures import ThreadPoolExecutor
from PIL import Image,ImageDraw
A=Path.home()/"org/june/avatar"; P=json.loads((A/"manifest.json").read_text())["poses"]; C=json.loads((A/"cels/cels.json").read_text())
out,*names=sys.argv[1:]; near="near" in names; names=[n for n in names if n!="near"] or [n for n in P if (C.get(n) or {}).get("mouth")]
S,half,down,wide=(300,.38,.75,2) if near else (150,.55,.62,3)
def row(n):
    p=P[n]; W,H=p["size"]; im=Image.open(A/p["file"]).convert("RGBA"); im=im if im.size==(W,H) else im.resize((W,H)); f=p["face"]; u=f[3]*H; m=C[n]["mouth"]; b=m["box"]
    cx=(f[0]+f[2]/2)*W; cy=(f[1]+f[3]*down)*H; q=tuple(int(v) for v in (cx-u*half,cy-u*half,cx+u*half,cy+u*half)); o=Image.new("RGB",(5*S,S),(110,118,128))
    for i,k in enumerate((None,"small","teeth","mid","wide")):
        z=im.crop(q)
        if k: c=Image.open(A/"cels"/n/m["frames"][k]).convert("RGBA").resize((b[2],b[3])); t=Image.new("RGBA",z.size); t.paste(c,(b[0]-q[0],b[1]-q[1])); z=Image.alpha_composite(z,t)
        z=z.resize((S,S),3); o.paste(z,(i*S,0),z)
    ImageDraw.Draw(o).text((3,3),n,fill=(255,255,0)); return o
with ThreadPoolExecutor(6) as x: rows=list(x.map(row,names))
h=-(-len(rows)//wide); o=Image.new("RGB",(wide*(5*S+10),h*(S+4)))
for i,z in enumerate(rows): o.paste(z,(i//h*(5*S+10),i%h*(S+4)))
o.save(out); print(len(rows),"mouths",o.size)

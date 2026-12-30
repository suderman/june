"""strip.py OUT LABEL...: eleven frames of each, a row a label."""
import sys; from pathlib import Path; from PIL import Image,ImageDraw
rows=[]; 
for l in sys.argv[2:]:
    f=sorted(Path("run",l).glob("node-17-*.png"),key=lambda p:int(p.stem.split("-")[-1]))
    if not f: continue
    k=[f[round(i*(len(f)-1)/9)] for i in range(10)]; h=150; ims=[Image.open(p).convert("RGB") for p in k]; w=round(ims[0].width*h/ims[0].height)
    r=Image.new("RGB",(w*10,h+14)); d=ImageDraw.Draw(r); d.text((3,1),l,fill="white")
    for i,m in enumerate(ims): r.paste(m.resize((w,h),Image.LANCZOS),(i*w,14))
    rows.append(r)
o=Image.new("RGB",(max(r.width for r in rows),sum(r.height for r in rows)),"#222"); y=0
for r in rows: o.paste(r,(0,y)); y+=r.height
o.save(sys.argv[1]); print(o.size)

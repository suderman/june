"""sheet-moves.py OUT LABEL...: each movement's ten drawings in a row on a mid grey, and the finished still beside the last."""
import json,sys
from keys import *
from pathlib import Path
rows=[]
for l in sys.argv[2:]:
    s=json.loads(Path(f"out/{l}.json").read_text()); im=Image.open(f"out/{l}.webp").convert("RGBA"); w,h=s["size"]; b=l.rsplit("-",1)[0].split("--")[1]; k=165/s["face"][2]*.45; W,H=170,230; row=Image.new("RGB",(W*11,H),(110,118,128)); fx,fy=s["face"][:2]
    for i in range(s["frames"]):
        c=im.crop((i%s["columns"]*w,i//s["columns"]*h,(i%s["columns"]+1)*w,(i//s["columns"]+1)*h)).resize((int(w*k),int(h*k)),Image.Resampling.LANCZOS); row.paste(c.convert("RGB"),(int(i*W+W/2-fx*k),int(70-fy*k)),c)
    p=P[b]; st=Image.open(A/p["file"]).convert("RGBA"); f=p["face"]; kk=165*.45/(f[3]*p["size"][1]); st=st.resize((int(st.width*kk),int(st.height*kk)),Image.Resampling.LANCZOS); row.paste((60,66,76),(10*W,0,11*W,H)); row.paste(st.convert("RGB"),(int(10*W+W/2-(f[0]+f[2]/2)*st.width),int(70-(f[1]+f[3]/2)*st.height)),st); row.paste(row.crop((0,0,W*11,H)),(0,0)); rows.append(row)
o=Image.new("RGB",(170*11,230*len(rows)));
for i,r in enumerate(rows): o.paste(r,(0,230*i))
o.save(sys.argv[1])

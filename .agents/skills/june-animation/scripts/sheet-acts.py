"""sheet-acts.py OUT LABEL...: eight drawings of what she does within a pose, a row each, cut to where she is in any of them. FROM=0 or 1 says which eight; six rows to a picture are large enough to judge eyes and fingers."""
import json,os,sys
from PIL import Image
from pathlib import Path
W,H=240,300; ls=sys.argv[2:]; o=Image.new("RGB",(W*8,H*len(ls)),(110,118,128))
for r,l in enumerate(ls):
    s=json.loads(Path(f"acts/{l}.json").read_text()); im=Image.open(f"acts/{l}.webp").convert("RGBA"); w,h=s["size"]
    cs=[im.crop((n%s["columns"]*w,n//s["columns"]*h,(n%s["columns"]+1)*w,(n//s["columns"]+1)*h)) for n in range(s["frames"])]; b=[c.getchannel("A").point(lambda v:255*(v>40)).getbbox() for c in cs]
    x,y,X,Y=min(q[0] for q in b),min(q[1] for q in b),max(q[2] for q in b),max(q[3] for q in b); Y=min(Y,int(s["face"][1]+s["face"][2]*2.6)); k=min(W/(X-x),H/(Y-y))
    for i,c in enumerate(cs[int(os.environ.get("FROM","1"))::2][:8]): c=c.crop((x,y,X,Y)).resize((int((X-x)*k),int((Y-y)*k)),Image.Resampling.LANCZOS); o.paste(c.convert("RGB"),(i*W+(W-c.width)//2,r*H),c)
o.save(sys.argv[1],quality=90)

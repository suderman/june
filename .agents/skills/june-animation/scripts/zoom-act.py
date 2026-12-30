"""zoom-act.py OUT LABEL N...: those drawings of a sheet at full size, cut to where she is, to judge fingers and eyes. TOP=y0,y1 (shares of her height) shows only that much of her."""
import json,os,sys
from PIL import Image
from pathlib import Path
l=sys.argv[2]; d="acts" if Path(f"acts/{l}.json").exists() else "out"; s=json.loads(Path(f"{d}/{l}.json").read_text()); im=Image.open(f"{d}/{l}.webp").convert("RGBA"); w,h=s["size"]; t0,t1=map(float,os.environ.get("TOP","0,1").split(","))
cs=[im.crop((n%s["columns"]*w,n//s["columns"]*h,(n%s["columns"]+1)*w,(n//s["columns"]+1)*h)) for n in map(int,sys.argv[3:])]; b=[c.getchannel("A").point(lambda v:255*(v>40)).getbbox() for c in cs]
x,X=min(q[0] for q in b),max(q[2] for q in b); y,Y=min(q[1] for q in b),max(q[3] for q in b); y,Y=int(y+(Y-y)*t0),int(y+(Y-y)*t1); o=Image.new("RGB",((X-x)*len(cs),Y-y),(110,118,128))
for i,c in enumerate(cs): c=c.crop((x,y,X,Y)); o.paste(c.convert("RGB"),(i*(X-x),0),c)
o.thumbnail((2000,2000)); o.save(sys.argv[1],quality=92)

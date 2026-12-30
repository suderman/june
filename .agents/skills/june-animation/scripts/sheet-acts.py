"""sheet-acts.py OUT LABEL...: every other drawing of what she does within a pose, a row each, the still first."""
import json,sys
from PIL import Image
from pathlib import Path
W,H=200,250; ls=sys.argv[2:]; o=Image.new("RGB",(W*9,H*len(ls)),(110,118,128))
for r,l in enumerate(ls):
    s=json.loads(Path(f"acts/{l}.json").read_text()); im=Image.open(f"acts/{l}.webp").convert("RGBA"); w,h=s["size"]; k=min(W/w,H/h)
    for i,n in enumerate(list(range(0,s["frames"],2))+[s["frames"]-1]):
        if i>8: break
        x,y=n%s["columns"]*w,n//s["columns"]*h; c=im.crop((x,y,x+w,y+h)).resize((int(w*k),int(h*k)),Image.Resampling.LANCZOS); o.paste(c.convert("RGB"),(i*W,r*H),c)
o.save(sys.argv[1])

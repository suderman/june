"""zoom-act.py OUT LABEL N...: the drawings numbered N of one act, large."""
import json,sys
from PIL import Image
out,l,*fr=sys.argv[1:]; s=json.load(open(f"acts/{l}.json")); im=Image.open(f"acts/{l}.webp").convert("RGBA"); w,h=im.width//s["columns"],im.height//-(-s["frames"]//s["columns"]); o=Image.new("RGB",(len(fr)*400,440),(110,118,126))
for i,n in enumerate(map(int,fr)):
    x,y=n%s["columns"]*w,n//s["columns"]*h; c=im.crop((x,y,x+w,y+int(h*.7))); k=400/c.width; c=c.resize((400,int(c.height*k))); o.paste(c,(i*400,0),c)
o.save(out,quality=88)

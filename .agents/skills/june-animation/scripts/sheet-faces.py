"""sheet-faces.py lips|lids OUT POSE...: each pose as it is and with each mouth or lid laid over it, two poses to a row."""
import sys
from PIL import Image,ImageDraw
kind,out,*names=sys.argv[1:]; w,h=(1000,200) if kind=="lips" else (900,300); i=Image.new("RGB",(2*w+20,(h+5)*((len(names)+1)//2)))
for k,n in enumerate(names):
    a=Image.open(f"{kind}/{n}/look.png").convert("RGB").resize((w,h)); ImageDraw.Draw(a).text((4,4),n,fill="red"); i.paste(a,(k%2*(w+20),k//2*(h+5)))
i.save(out,quality=90)

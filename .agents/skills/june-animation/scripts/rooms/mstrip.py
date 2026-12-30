"""mstrip.py OUT LABEL...: twelve cut-out frames of each movement on sky blue."""
import sys; from pathlib import Path; from PIL import Image
R=[]
for l in sys.argv[2:]:
    f=sorted(Path("run",l).glob("node-17-*.png"),key=lambda p:int(p.stem.split("-")[-1])); r=Image.new("RGB",(12*200,200),(120,160,200))
    for i in range(12): m=Image.open(f[round(i*(len(f)-1)/11)]).convert("RGBA"); m.thumbnail((200,200)); r.paste(m,(i*200+(200-m.width)//2,(200-m.height)//2),m)
    R.append(r)
o=Image.new("RGB",(2400,200*len(R)))
for i,r in enumerate(R): o.paste(r,(0,i*200))
o.save(sys.argv[1])

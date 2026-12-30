"""fr.py OUT LABEL FRAME...: those painted frames, whole, side by side with their numbers."""
import sys; from pathlib import Path; from PIL import Image,ImageDraw
o,l,*n=sys.argv[1:]; s=[Image.open(f"run/{l}/node-17-{k}.png").convert("RGB") for k in n]; W=Image.new("RGB",(sum(i.width+6 for i in s),s[0].height)); x=0
for k,i in zip(n,s): W.paste(i,(x,0)); ImageDraw.Draw(W).text((x+6,6),k,fill="white"); x+=i.width+6
W.save(o); print(i.size)

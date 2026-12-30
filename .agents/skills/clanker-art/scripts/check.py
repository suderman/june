"""check.py: ../check-STATE.png, every clanker in each new state beside its idle picture, on light and dark, at 100 px, with its measures drawn on. STATE... or all."""
import json,sys
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
from PIL import Image,ImageDraw
N=Path(__file__).resolve().parent.parent; L=Path.home()/"org/june/avatar/clankers"; K=("claude","codex","pi","agy","generic"); Q=json.loads((N/"states.json").read_text()); C=380
def art(p,s): return Image.open(p).convert("RGBA").resize((s,s),Image.LANCZOS)
def one(st):
    o=Image.new("RGB",(C*5,C*3+130),(235,232,224)); d=ImageDraw.Draw(o); d.rectangle((0,C*2,C*5,C*3),fill=(44,40,54)); d.rectangle((C*2.5,C*3,C*5,C*3+130),fill=(44,40,54)); q=Q[st]
    for i,k in enumerate(K):
        a=art(L/k/"idle.png",C); b=art(N/k/f"{st}.png",C); o.paste(a,(i*C,0),a); o.paste(b,(i*C,C),b); o.paste(b,(i*C,C*2),b)
        s=art(N/k/f"{st}.png",100); o.paste(s,(20+i*180,C*3+15),s); o.paste(s,(int(C*2.5)+20+i*180,C*3+15),s)
        at=lambda x,y:(i*C+x*C,C+y*C); x,y=at(*q["eye"]); d.ellipse((x-4,y-4,x+4,y+4),fill=(230,0,90)); x,y,w,h=q["body"]; d.rectangle((*at(x,y),*at(x+w,y+h)),outline=(230,0,90))
        for g in (q["glass"][:4],q["disc"][:4]): d.rectangle((*at(g[0]-g[2],g[1]-g[3]),*at(g[0]+g[2],g[1]+g[3])),outline=(0,150,90))
    o.save(N/f"check-{st}.png",optimize=True)
if __name__=="__main__":
    with ProcessPoolExecutor(4) as x: list(x.map(one,sys.argv[1:] or ["working","asking","alarmed","resting"]))

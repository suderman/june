"""glass.py OUT [night]: reads glass.mjs on stdin and draws it."""
import sys,json; from PIL import Image
rows=[]; night=len(sys.argv)>2
for o in json.load(sys.stdin):
    S=Image.open(f"out/{o['id']}-w.webp").convert("RGBA"); v=o["v"]; cw,ch=v["size"]; r=Image.new("RGB",(len(o["at"])*(o["w"]+4),o["h"]+4))
    for i,a in enumerate(o["at"]):
        g=Image.new("RGBA",(o["w"],o["h"]),(24,30,62,255) if night else (150,190,225,255))
        if a:
            q=a["frame"]; f=S.crop((q%v["columns"]*cw,q//v["columns"]*ch,q%v["columns"]*cw+cw,q//v["columns"]*ch+ch)).resize((max(1,round(a["w"])),max(1,round(a["h"]))),Image.LANCZOS).rotate(-a["turn"],expand=True,resample=Image.BICUBIC); L=Image.new("RGBA",g.size); L.paste(f,(round(a["x"]+a["w"]/2-f.width/2),round(a["y"]+a["h"]/2-f.height/2))); g.alpha_composite(L)
        r.paste(g.convert("RGB"),(i*(o["w"]+4),0))
    rows.append(r)
w=max(r.width for r in rows); o=Image.new("RGB",(w,sum(r.height for r in rows))); y=0
for r in rows: o.paste(r,(0,y)); y+=r.height
o.thumbnail((2400,2400)); o.save(sys.argv[1])

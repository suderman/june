"""look.py OUT ROOM VARIANT x0 y0 x1 y1 LABEL...: sheets laid on the room, eight drawings of each, over that part of the room (fractions)."""
import sys,json; from pathlib import Path; from PIL import Image
sys.path.insert(0,str(Path(__file__).parent)); from draw import A,ROOM
out,r,v=sys.argv[1:4]; B=[float(z) for z in sys.argv[4:8]]; im=Image.open(A/f"{ROOM.get(r,r)}-{v}-retrofit.webp").convert("RGBA"); g=Image.new("RGBA",im.size,(120,150,185,255)); g.alpha_composite(im); rows=[]
for l in sys.argv[8:]:
    j=json.loads(Path(f"out/{l}.json").read_text()); S=Image.open(f"out/{l}.webp"); row=[]
    for i in range(8):
        q=round(i*(j["frames"]-1)/7); cw,ch=j["size"]; f=S.crop((q%j["columns"]*cw,q//j["columns"]*ch,q%j["columns"]*cw+cw,q//j["columns"]*ch+ch)); c=g.copy(); c.alpha_composite(f.resize((round(j["at"][2]*3200),round(j["at"][3]*2000)),Image.LANCZOS),(round(j["at"][0]*3200),round(j["at"][1]*2000)))
        c=c.crop((round(B[0]*3200),round(B[1]*2000),round(B[2]*3200),round(B[3]*2000))).convert("RGB"); row.append(c.resize((round(c.width*260/c.height),260),Image.LANCZOS))
    o=Image.new("RGB",(sum(z.width+3 for z in row),263)); x=0
    for z in row: o.paste(z,(x,0)); x+=z.width+3
    rows.append(o)
o=Image.new("RGB",(max(z.width for z in rows),263*len(rows)))
for i,z in enumerate(rows): o.paste(z,(0,i*263))
o.save(out)

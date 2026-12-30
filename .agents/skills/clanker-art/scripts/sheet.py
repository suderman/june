"""sheet.py IN.json OUT.png [KIND] [SIDE]: a row for each, drawn from the kit."""
import sys,json; from pathlib import Path; import numpy as np,cv2; from PIL import Image,ImageDraw
H=Path(__file__).parent; K=H.parent/"kit"; kit=json.loads((K/"kit.json").read_text()); inp,out=sys.argv[1:3]; kind=sys.argv[3] if len(sys.argv)>3 else "claude"; W=int(sys.argv[4]) if len(sys.argv)>4 else 200
cache={}
def piece(n,kind):
    k=(n,kind)
    if k not in cache:
        own=n in kit[kind]; b=(kit[kind] if own else kit["parts"])[n]; im=Image.open(K/"clankers"/(f"{kind}/{n}.webp" if own else f"parts/{n}.webp")).convert("RGBA"); a=np.asarray(im).astype(np.float32)/255; a=a.copy(); a[...,:3]*=a[...,3:]; cache[k]=(a,b)
    return cache[k]
def frame(f,kind,W,pad=.22,ground=(96,110,120)):
    s=W/(1024*(1+2*pad)); o=np.empty((W,W,3),np.float32); o[:]=np.array(ground)/255; B=np.vstack([np.array(f["body"]).reshape(3,2).T,[0,0,1]]); P=np.array([[s,0,pad*1024*s],[0,s,pad*1024*s*1.15],[0,0,1]])
    for p in f["pieces"]:
        if p["piece"]=="eye": continue
        a,b=piece(p["piece"],kind); M=P@B@np.vstack([np.array(p["m"]).reshape(3,2).T,[0,0,1]])@np.array([[b[2]*1024/a.shape[1],0,b[0]*1024],[0,b[3]*1024/a.shape[0],b[1]*1024],[0,0,1]])
        q=a; z=np.sqrt(abs(np.linalg.det(M[:2,:2])))
        if z<.5: k=min(int(1/z),8); q=cv2.resize(a,(max(1,a.shape[1]//k),max(1,a.shape[0]//k)),interpolation=cv2.INTER_AREA); M=M@np.diag([a.shape[1]/q.shape[1],a.shape[0]/q.shape[0],1])
        d=cv2.warpAffine(q,M[:2],(W,W),flags=cv2.INTER_LINEAR)*p["alpha"]; o=d[...,:3]+o*(1-d[...,3:])
    im=Image.fromarray(np.uint8(np.clip(o,0,1)*255)); d=ImageDraw.Draw(im); col={"star":(255,216,74),"puff":(228,220,203),"bolt":(169,173,184),"spark":(255,240,120),"drop":(150,210,240),"wrench":(110,100,105),"list":(240,230,205)}
    for b in f["bits"]:
        x,y,t,g,al=b["at"]
        if al<.05: continue
        r=b["size"]*g*1024*s/2; cx,cy=(x+pad)*1024*s,(y+pad*1.15)*1024*s; d.ellipse((cx-r,cy-r,cx+r,cy+r),fill=col[b["kind"]],outline=(20,20,20))
    if f.get("says"): d.text((6,4),f["says"],fill=(255,255,255))
    if f.get("eye"): d.text((6,W-14),"eye: "+f["eye"],fill=(255,230,160))
    return im
if __name__=="__main__":
    rows=json.loads(Path(inp).read_text())
    if all(len(r["frames"])==1 for r in rows): rows=[{"label":"","frames":[dict(r["frames"][0],says=r["label"]) for r in rows[i:i+5]]} for i in range(0,len(rows),5)]
    n=max(len(r["frames"]) for r in rows); o=Image.new("RGB",(n*W,len(rows)*(W+14)),(20,20,24)); d=ImageDraw.Draw(o)
    for j,r in enumerate(rows):
        d.text((4,j*(W+14)+1),r["label"],fill=(255,255,255))
        for i,f in enumerate(r["frames"]): o.paste(frame(f,kind,W),(i*W,j*(W+14)+14))
    o.save(out); print(o.size)

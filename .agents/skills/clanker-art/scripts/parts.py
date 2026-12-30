"""parts.py: cuts the approved paintings into the puppet's pieces, each in its own box of the 1024 canvas, into ../kit: clankers/KIND/{body,top,lens}.webp and
clankers/parts/NAME.webp, with kit.json: every piece's box as fractions of the canvas."""
import sys; from rig import *
K=H.parent/"kit/clankers"; boxes={}
def save(o,f,pad=3,q=92):
    im=o if isinstance(o,Image.Image) else finish(o); a=np.asarray(im)[...,3]; ys,xs=np.where(a>0); b=[max(0,int(xs.min())-pad),max(0,int(ys.min())-pad),min(S,int(xs.max())+1+pad),min(S,int(ys.max())+1+pad)]
    p=K/f"{f}.webp"; p.parent.mkdir(parents=True,exist_ok=True); raw=H/"raw"/f"{f}.png"; raw.parent.mkdir(parents=True,exist_ok=True); im.crop(b).save(raw); im.crop(b).save(p,quality=q,method=6,exact=True); return [round(b[0]/S,5),round(b[1]/S,5),round((b[2]-b[0])/S,5),round((b[3]-b[1])/S,5)]
def vec(n,x,y,w): im=Image.open(H/f"svg/{n}.png").convert("RGBA"); h=round(w*im.height/im.width); o=Image.new("RGBA",(S,S)); im=im.resize((w,h),Image.LANCZOS); o.paste(im,(x,y)); return o
y,x=np.indices((S,S)); near=((x>400)&(x<604))|((x>360)&(x<640)&(y<112)); cut=np.clip(150.5-y,0,1)*near; cut2=np.clip(146.5-y,0,1)*near
for k in KINDS:
    p=pieces(k); b=p["body"]; one={"body":save(b*(1-cut2)[...,None],f"{k}/body"),"top":save(big(b*cut[...,None]),f"{k}/top")}
    im=pre(Image.open(A/k/"idle.png")); d=np.hypot(x-505.3,y-386.6); l=im*np.clip(121-d,0,1)[...,None]; ring=np.clip(131-d,0,1)[...,None]*np.array([12,12,13,255.],np.float32); one["lens"]=save(over(ring,l),f"{k}/lens"); boxes[k]=one
p=pieces("claude"); u=p["palm"]; g=over(put(drawn("knuckles"),np.eye(3),4))
E=np.eye(3); grip=over(put(drawn("knuckles"),E,4),put(p["fa"],T(127,362)@R(88)@T(-86.5,-290)),put(p["fb"],T(127,320)@R(91)@T(-136,-280)),put(p["th"],T(-14,12)@turn((180,356),-62)))
W=T(128,345)@R(-2)@Z(-.9,.9)@T(-200,-330)   # as it is held up in WORKING, seen in this hand's own frame
s={"upper":save(p["upper"],"parts/upper"),"claw":save(p["hang"],"parts/claw"),"open":save(p["raise"],"parts/open"),"palm":save(u,"parts/palm"),"grip":save(grip,"parts/grip"),"wrench":save(put(drawn("wrench"),W,4),"parts/wrench")}
rep=pre(Image.open(A/"claude/reporting.png")); bd=mask(O/"generic-sprites/layers/reporting-board.png"); L=mask(O/"generic-sprites/layers/left-arm-mask.png")
arm=np.maximum(bd,np.maximum(poly((37,200),(228,200),(228,404),(180,470),(37,470)),poly((0,440),(150,440),(172,470),(172,560),(140,640),(0,600))*L)); s["list"]=save(big(rep*arm[...,None]),"parts/list")
s["spring"]=save(vec("spring",40,40,80),"parts/spring"); s["socket"]=save(vec("socket",380,262,252),"parts/socket"); s["lump"]=save(vec("lump",330,70,130),"parts/lump"); s["plaster"]=save(vec("plaster",250,150,140),"parts/plaster")
s["hurt"]=save(vec("hurt",0,0,1024),"parts/hurt"); s["shatter"]=save(vec("shatter",380,262,250),"parts/shatter"); s["hatch"]=save(vec("hatch",655,395,190),"parts/hatch"); s["flag"]=save(vec("flag",20,0,330),"parts/flag"); boxes["parts"]=s
(H.parent/"kit/kit.json").write_text(json.dumps(boxes,indent=1)+"\n"); print(json.dumps(s))

"""rig.py: a painted clanker as a jointed puppet. Every piece is sampled from the approved painting once, straight to where it goes, so lines stay as sharp as they can.
Pieces: body (with the shoulder), upper (right upper arm), hang (right forearm and loose hand), raise (left forearm and open hand), palm (that hand without its fingers), fa fb th (its fingers), plus props drawn as vectors."""
import json,math
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw
from scipy.ndimage import label,gaussian_filter,grey_erosion,distance_transform_edt
H=Path(__file__).parent; S=1024; A=Path.home()/"org/june/avatar/clankers"; O=Path.home()/".local/state/org-work/june/2026-11-05-clankers"
KINDS=("claude","codex","pi","agy","generic"); ELBOW_R,ELBOW_L,SHOULDER=(871,509),(147,553),(846,372)
def pre(im): a=np.asarray(im.convert("RGBA")).astype(np.float32); a[...,:3]*=a[...,3:]/255; return a
def T(x,y): return np.array([[1,0,x],[0,1,y],[0,0,1.]])
def R(d): c,s=math.cos(math.radians(d)),math.sin(math.radians(d)); return np.array([[c,-s,0],[s,c,0],[0,0,1.]])  # positive turns clockwise on screen
def Z(x,y=None): return np.diag([x,x if y is None else y,1.])
def turn(p,d): return T(*p)@R(d)@T(-p[0],-p[1])
def poly(*pts,o=(0,0),s=1):
    m=Image.new("L",(S*4,S*4)); ImageDraw.Draw(m).polygon([((x/s+o[0])*4,(y/s+o[1])*4) for x,y in pts],fill=255); return np.asarray(m.resize((S,S),Image.LANCZOS)).astype(np.float32)/255
def mask(p): return np.asarray(Image.open(p).convert("RGBA").resize((S,S),1).getchannel("A")).astype(np.float32)/255
def big(a,n=400):
    """Only the pieces of a cut-out that are really it; the slivers a mask takes with it stay with the body."""
    l,k=label(a[...,3]>4,np.ones((3,3))); c=np.bincount(l.ravel()); keep=np.isin(l,[i for i in range(1,k+1) if c[i]>=n]); return a*keep[...,None]
FA=dict(o=(30,230),s=2.65)
def pieces(kind):
    im=pre(Image.open(A/kind/"idle.png")); L,Rt=mask(O/"generic-sprites/layers/left-arm-mask.png"),mask(O/"generic-sprites/layers/right-arm-mask.png")
    l=big(im*L[...,None]); r=im*Rt[...,None]; low=poly((818,404),(870,398),(1010,420),(1010,900),(815,900),(822,620),(836,505)); keep=r*poly((818,404),(870,398),(872,410),(818,416))[...,None]; r=big(r*low[...,None])
    y,x=np.indices((S,S)); ball=lambda c,a,q:np.clip((1-np.hypot((x-c[0])/a,(y-c[1])/q))*q+.5,0,1); b=ball((872,511),23.5,18.5); cut=lambda at:np.clip(y-(at-(x-871)*.16),0,1)
    p={"body":big(im-l-r+keep,2000),"upper":big(r*np.maximum(1-cut(498),b)[...,None],200),"hang":big(r*np.maximum(cut(518),b)[...,None])}
    p["raise"]=big(l*np.maximum(poly((0,0),(260,0),(260,440),(200,466),(166,478),(167,520),(172,534),(172,552),(0,552)),ball((145,551),29,26)*(x<173))[...,None])
    f={"fa":poly((135,52),(95,70),(82,165),(92,252),(195,270),(215,236),(212,150),(196,72),**FA),"fb":poly((262,32),(233,48),(224,216),(250,233),(326,233),(340,140),(337,48),(310,34),**FA),"th":poly((465,170),(420,193),(356,265),(371,320),(440,352),(472,310),(509,220),(490,183),**FA)}
    rest=p["raise"]
    for k,m in f.items(): p[k]=big(p["raise"]*m[...,None]); rest=rest*(1-m[...,None])
    p["palm"]=big(rest)
    for k in ("body","hang","palm","upper"): p[k]=pre(finish(p[k]))   # each its own clean edge, for where one lies over another
    return p
def put(src,M,scale=1):
    """SRC where M takes it. A source drawn SCALE times larger is averaged down first."""
    if scale!=1: src=np.asarray(Image.fromarray(np.uint8(src.round()),"RGBA").resize((round(src.shape[1]/scale*2),round(src.shape[0]/scale*2)),Image.BOX)).astype(np.float32); M=M@Z(.5)
    I=np.linalg.inv(M@T(.5,.5)); I=T(-.0,-.0)@I
    I=np.linalg.inv(T(-.5,-.5)@M@T(.5,.5)); c=[I[0,0],I[0,1],I[0,2],I[1,0],I[1,1],I[1,2]]; flat=np.allclose(M,np.eye(3)) and src.shape[0]==S
    if flat: return src
    return np.stack([np.asarray(Image.fromarray(src[...,k]).transform((S,S),Image.AFFINE,c,Image.BICUBIC)) for k in range(4)],2).clip(0,255)
def over(*ls):
    o=np.zeros((S,S,4),np.float32)
    for l in ls: l=np.minimum(l,np.maximum(l[...,3:],0)); o=l+o*(1-l[...,3:]/255)
    return o
def finish(o):
    """Back to plain colour, without loose specks, and with the edge's colour carried a little way out so no ground shows through as white."""
    l,k=label(o[...,3]>=5,np.ones((3,3))); c=np.bincount(l.ravel()); c[0]=0; o=o*(l==c.argmax())[...,None]; a=o[...,3:]; rgb=np.where(a>0,o[...,:3]*255/np.maximum(a,1),0)
    # A smooth edge, all of it in the outline's own dark: the paintings' cut-out left pale crumbs along it.
    s=gaussian_filter(a[...,0],.9); s=np.clip((s-70)/115,0,1); s=s*s*(3-2*s)*255; d=distance_transform_edt(a[...,0]>=128); deep=np.where(d>=2.2)
    i=distance_transform_edt(d<2.2,return_distances=False,return_indices=True); dark=np.minimum(rgb[i[0],i[1]],np.dstack([grey_erosion(rgb[...,k]+255*(a[...,0]<200),size=5) for k in range(3)])); w=np.clip((2.8-d)/1.2,0,1)[...,None]
    rgb=rgb*(1-w)+dark*w; return Image.fromarray(np.uint8(np.dstack([rgb,s]).clip(0,255).round()),"RGBA")
def drawn(n): return pre(Image.open(H/f"svg/{n}.png"))
def measures(B):
    """The eye, body, glass and disc of idle, taken to where the body's own move B puts them."""
    m=json.loads((A.parent/"manifest.json").read_text())["clankers"]["states"]["idle"]; d=math.degrees(math.atan2(B[1,0],B[0,0])); s=math.hypot(B[0,0],B[1,0]); at=lambda x,y:[round(float(v)/S,4) for v in (B@[x*S,y*S,1])[:2]]
    h=put(np.repeat(mask(O/"generic-sprites/layers/shell-guide.png")[...,None]*255,4,2),B)[...,3]>=128; ys,xs=np.where(h); g,k=m["glass"],m["disc"]
    return {"eye":at(*m["eye"]),"body":[round(v/S,4) for v in (int(xs.min()),int(ys.min()),int(xs.max()-xs.min()+1),int(ys.max()-ys.min()+1))],"glass":[*at(*g[:2]),round(g[2]*s,4),round(g[3]*s,4),round(g[4]+d,1),*at(*g[5:7]),round(g[7]*s,4)],"disc":[*at(*k[:2]),round(k[2]*s,4),round(k[3]*s,4),round(k[4]+d,1)]}

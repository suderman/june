"""visit.py ID...: packs a visitor's drawings into out/ID-w.webp and .json. DRAW gives them (RGBA pictures all of one size), V its timing and path over the window."""
import sys,json; from pathlib import Path; sys.path.insert(0,str(Path(__file__).parent)); import numpy as np; from PIL import Image
C=Path("clanker/frames")
def drawn(i): return [Image.open(p).convert("RGBA") for p in sorted(C.glob(f"{i}-*.png"))]
def painted(i): return [Image.open(p).convert("RGBA") for p in sorted(Path("cut",i).glob("*.png"))]
def still(i): return [Image.open(f"cut/{i}.png").convert("RGBA")]
def moved(l,every=2,skip=(),scrap=None):
    """The frames of a painted movement (motion.py), cut out, a little less loud; SCRAP (x0,y0,x1,y1) loses what is near white in it."""
    from cutout import muted
    f=sorted(Path("run",l).glob("node-17-*.png"),key=lambda p:int(p.stem.split("-")[-1])); out=[]
    for n in range(0,len(f),every):
        if n in skip: continue
        a=np.asarray(Image.open(f[n]).convert("RGBA")).astype(np.float32); al=a[...,3].copy(); al[al<24]=0
        if scrap: h,w=al.shape; x0,y0,x1,y1=(round(scrap[0]*w),round(scrap[1]*h),round(scrap[2]*w),round(scrap[3]*h)); q=a[y0:y1,x0:x1,:3].min(2)>205; al[y0:y1,x0:x1][q]=0
        out.append(Image.fromarray(np.uint8(np.dstack([muted(a[...,:3]),al]).clip(0,255)+.5),"RGBA"))
    return out
POPS=lambda high,go=.7,stay=3.4,x=.5,t=0: [[0,x,1.1,high,t],[go,x,.025,high,0],[stay,x,.025,high,0],[stay+.55,x,1.1,high,-t,"in"]]
# Path points: seconds, x, y of the drawing's middle, its height (of the window's shorter side), turn, and how it is gone to.
V={
"splat":dict(draw=drawn,lit=0.5,holds=[[0,0,8],[1.2,9,37],[4.0,37]],path=[[0,.62,.2,.04,-40],[1.2,.5,.44,1.02,0,"in"],[2.7,.5,.47,1.02,0],[4.6,.53,1.75,1.02,9,"in"]]),
"flyby":dict(draw=drawn,lit=0.4,holds=[[0,0,3],[1,4,23],[3,24,27]],path=[[0,-.45,.62,.6,8],[1,.5,.45,.66,0],[2,.52,.5,.66,0],[3,.5,.45,.66,0],[4.1,1.5,.3,.6,-8,"in"]]),
"bat":dict(draw=drawn,lit=0.45,path=[[0,.55,-.6,.95,180],[.9,.55,.35,.95,180],[1.3,.55,.31,.95,180],[4.0,.55,.31,.95,176],[4.7,.55,-.6,.95,180,"in"]],each=.147),
"cleaner":dict(draw=drawn,lit=.45,holds=[[0,0,27],[4.6,28,35],[5.4,35]],path=[[0,.5,1.75,.92,0],[1.1,.46,.55,.92,0],[1.9,.38,.5,.92,-4],[2.8,.6,.52,.92,4],[3.7,.42,.48,.92,-3],[4.6,.52,.5,.92,0],[5.7,.52,.47,.86,0],[6.6,.6,-.8,.8,6,"in"]]),
"balloons":dict(draw=drawn,lit=.45,most=380,holds=[[0,0,27],[2.6,28,35],[3.35,35]],path=[[0,.42,1.55,1.35,0],[2.6,.54,.42,1.35,0],[2.75,.54,.4,1.35,0],[3.7,.56,1.9,1.35,30,"in"]]),
"plane":dict(draw=still,lit=.35,when=dict(dry=True),path=[[0,-.3,.3,.2,6],[.9,.35,.52,.26,12],[1.5,.62,.36,.3,-28],[2.0,.5,.2,.3,-150],[2.5,.34,.36,.3,-250],[3.0,.55,.56,.32,-350],[3.8,1.4,.3,.34,-378,"in"]]),
"snowball":dict(draw=still,lit=.3,when=dict(seasons=["winter"]),path=[[0,.8,1.3,.05,0],[.35,.5,.42,.95,0,"in"],[1.7,.5,.45,.95,0],[4.2,.5,.95,1.0,0],[5.4,.5,1.75,1.0,0,"in"]]),
"cat":dict(draw=lambda i: moved("mov-cat-1",scrap=(.16,.24,.4,.4)),lit=.55,sits=True,each=.15,holds=[[0,0],[.8,0,16],[3.3,16]],path=POPS(.98,.7,3.9)),
"bird":dict(draw=lambda i: moved("mov-magpie-2"),lit=.25,sits=True,when=dict(night=False),each=.13,holds=[[0,0],[.6,0,16],[2.7,16]],path=POPS(.7,.45,3.1,.45)),
"owl":dict(draw=lambda i: moved("mov-owl-1"),lit=.6,sits=True,when=dict(night=True),each=.16,holds=[[0,0],[1.0,0,16],[3.6,16]],path=POPS(.8,.9,4.1)),
"squirrel":dict(draw=lambda i: moved("mov-squirrel-1"),lit=.25,sits=True,when=dict(night=False),each=.1,holds=[[0,0],[.5,0,16],[3.7,0]],path=POPS(.82,.4,4.0,.55)),
"saucer":dict(draw=lambda i: moved("mov-saucer-2",3),loops=True,lit=.8,when=dict(night=True),each=.12,path=[[0,-.4,.2,.3,8],[.8,.3,.4,.36,14],[1.3,.62,.3,.36,-10],[2.6,.6,.34,.36,3],[3.4,.56,.3,.36,-4],[3.9,1.5,-.2,.2,-24,"in"]]),
"goose":dict(draw=lambda i: moved("mov-goose-2",2),loops=True,lit=.5,each=.07,path=[[0,-.45,.62,.5,-6],[1.3,.4,.42,.56,-10],[2.0,.7,.46,.56,4],[2.9,1.5,.2,.5,-14,"in"]]),
"moon":dict(draw=lambda i: moved("mov-moon-2"),lit=.9,when=dict(night=True),each=.16,holds=[[0,0],[1.2,0,16],[3.8,16]],path=[[0,.5,1.6,.9,-8],[1.1,.5,.56,.9,0],[4.3,.5,.56,.9,0],[5.2,.5,1.6,.9,10,"in"]]),
"sun":dict(draw=lambda i: moved("mov-sun-2"),lit=.9,when=dict(night=False),each=.15,holds=[[0,0],[1.0,0,16],[3.5,16]],path=[[0,.5,1.6,.9,-30],[.9,.5,.54,.9,0],[4.0,.5,.54,.9,0],[4.8,.5,1.6,.9,30,"in"]]),
"balloon":dict(draw=lambda i: moved("mov-airship-1",3),loops=True,lit=.45,each=.14,path=[[0,.2,1.5,.8,-5],[1.5,.36,.72,.76,4],[3.2,.55,.46,.72,-4],[5.2,.8,-.5,.66,5]]),
"mug":dict(draw=still,lit=.5,path=[[0,.35,-.4,.62,14],[.9,.46,.02,.62,-14],[1.8,.54,.34,.62,13],[2.7,.46,.68,.62,-12],[3.6,.52,1.0,.62,10],[4.3,.5,1.4,.62,-6]]),
"snowman":dict(draw=lambda i: moved("mov-snowman-1"),lit=.5,sits=True,when=dict(seasons=["winter"]),each=.16,holds=[[0,0],[.9,0,16],[3.6,16]],path=POPS(.94,.8,4.1,.5,-6)),
"raccoon":dict(draw=lambda i: moved("mov-raccoon-1"),lit=.5,sits=True,when=dict(night=True),each=.17,holds=[[0,0],[.8,0,16],[3.7,16]],path=POPS(.86,.6,4.0)),
"hare":dict(draw=lambda i: moved("mov-hare-2"),lit=.45,sits=True,when=dict(seasons=["winter"]),each=.13,holds=[[0,0],[.6,0,16],[2.8,16]],path=POPS(.96,.35,3.4)),
"penguin":dict(draw=lambda i: moved("mov-penguin-1"),lit=.5,sits=True,when=dict(seasons=["winter"]),each=.18,holds=[[0,0],[1.1,0,16],[4.2,16]],path=[[0,1.3,.025,.84,8],[.5,.95,.025,.84,-8],[1.0,.5,.025,.84,0],[4.4,.5,.025,.84,0],[4.9,.1,.025,.84,-8],[5.5,-.5,.025,.84,8]]),
"duck":dict(draw=lambda i: moved("mov-duck-1"),lit=.6,sits=True,each=.1,holds=[[0,0],[.9,0,16],[2.6,16]],path=POPS(.94,.9,3.4)),
"whale":dict(draw=lambda i: moved("mov-whale-1"),lit=.7,when=dict(night=True),loops=True,each=.13,path=[[0,-.6,.66,.7,-8],[2.0,.35,.42,.74,-6,"even"],[3.6,.72,.44,.74,6,"even"],[5.8,1.7,.6,.7,10,"even"]]),
"ghost":dict(draw=lambda i: moved("mov-ghost-1"),lit=.9,when=dict(night=True,seasons=["autumn"]),each=.14,holds=[[0,0],[1.2,0,16],[3.5,16]],path=[[0,.5,1.6,.7,-10],[1.1,.5,.5,.8,0],[2.0,.5,.46,.98,0],[3.4,.5,.52,.8,0],[4.6,.5,-.7,.7,10]]),
"deer":dict(draw=lambda i: moved("mov-deer-1"),lit=.45,sits=True,when=dict(seasons=["winter","autumn"]),each=.17,holds=[[0,0],[.9,0,16],[3.7,16]],path=[[0,1.4,.03,1.0,10],[.9,.5,.03,1.0,0],[4.2,.5,.03,1.0,0],[4.9,1.4,.03,1.0,8,"in"]]),
"butterfly":dict(draw=lambda i: moved("mov-butterfly-1"),lit=.4,when=dict(night=False,dry=True,seasons=["spring","summer"]),loops=True,each=.05,path=[[0,-.2,.8,.34,30],[.8,.3,.4,.38,50],[1.6,.55,.62,.4,10],[2.6,.42,.3,.4,-20],[3.4,.68,.5,.38,30],[4.4,1.2,.1,.34,50]]),
"star":dict(draw=drawn,lit=1,when=dict(night=True,dry=True),each=.07,path=[[0,.5,.36,.62,0],[1.0,.5,.36,.62,0]]),
"doodle":dict(draw=drawn,lit=0.15,when=dict(seasons=["winter","autumn"]),each=.11,most=290,path=[[0,.5,.5,.98,0],[5.0,.5,.5,.98,0]]),
"fireworks":dict(draw=drawn,lit=1,when=dict(night=True,days=["12-31","01-01"]),each=.09,most=320,path=[[0,.5,.42,1.12,0],[3.95,.5,.42,1.12,0]]),
}
def pack(i):
    v=dict(V[i]); fs=v.pop("draw")(v.pop("of",i)); most=v.pop("most",300); al=np.max([np.asarray(f)[...,3] for f in fs],0)>6; ys,xs=np.where(al); x0,x1,y0,y1=xs.min(),xs.max()+1,ys.min(),ys.max()+1; s=min(1,most/(y1-y0)); cw,ch=round((x1-x0)*s),round((y1-y0)*s); n=len(fs); cols=min(n,4096//cw,max(1,round((n*ch/cw)**.5))); S=Image.new("RGBA",(cols*cw,-(-n//cols)*ch))
    for q,f in enumerate(fs):
        a=np.asarray(f.crop((x0,y0,x1,y1))).astype(np.float32); p=Image.fromarray(np.uint8(np.dstack([a[...,:3]*a[...,3:]/255,a[...,3]])),"RGBA").resize((cw,ch),Image.LANCZOS); a=np.asarray(p).astype(np.float32); a[...,:3]=np.where(a[...,3:]>1,a[...,:3]*255/np.maximum(a[...,3:],1),0); S.paste(Image.fromarray(np.uint8(a.clip(0,255)),"RGBA"),(q%cols*cw,q//cols*ch))
    S.save(f"out/{i}-w.webp",quality=88,alpha_quality=88,method=6); j=dict(id=i,size=[cw,ch],columns=cols,frames=n,**v); Path(f"out/{i}-w.json").write_text(json.dumps(j)); print(i,[cw,ch],n,Path(f"out/{i}-w.webp").stat().st_size>>10,"KB",S.size)
if __name__=="__main__":
    for i in sys.argv[1:] or V: pack(i)

"""Simple clankers for the boards and rails, drawn as vectors after the painted ones: work, alert, rest, with and without arms, each way.

simple-clankers.py OUT writes OUT/KIND/simple-MOOD[-arms]-WAY.svg; references/kinds.org says how they become WebP."""
import math,re,sys
from pathlib import Path
INK="#1b1a1f"; CREAM="#fbeecb"; SHADE="#d9b98a"; RIM="#e3b382"; METAL="#5b5552"
#        belt      belt shade eye       glow
K={"claude":("#d9652a","#a94a1b","#f5883a","#ff9a4a"),"codex":("#3560b4","#26468a","#4c8bf0","#6aa4ff"),"pi":("#259281","#196b5f","#22b79c","#3fe0c0"),
   "agy":("#7446c4","#54309a","#9560ee","#b083ff"),"generic":("#77808b","#565e68","#a9b3bd","#f0dcc0")}
W=9
def s(d,fill="none",stroke=INK,w=W,extra=""): return f'<path d="{d}" fill="{fill}" stroke="{stroke}" stroke-width="{w}" stroke-linejoin="round" stroke-linecap="round" {extra}/>'
def ell(cx,cy,rx,ry,fill,stroke=INK,w=W,extra=""): return f'<ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" fill="{fill}" stroke="{stroke}" stroke-width="{w}" {extra}/>'
def top(k,c,w=1): # W from 1, facing left, to -1
    stem=s("M128 42 V22",w=10)
    return stem+{"claude":s(f"M103 {18+7*w} L153 {18-7*w}",w=21)+s(f"M103 {18+7*w} L153 {18-7*w}",stroke=c[2],w=9),"codex":s("M106 24 L112 13 H144 L150 24",w=17)+s("M106 24 L112 13 H144 L150 24",stroke=c[2],w=6),
      "pi":f'<rect x="117" y="6" width="22" height="22" rx="6" fill="{c[2]}" stroke="{INK}" stroke-width="7"/>',"agy":ell(128,19,20,9,"none",w=17)+ell(128,19,20,9,"none",c[2],6),"generic":ell(128,16,22,8,c[2],w=7)}[k]
def mark(k,x,y):
    p=lambda d,w=7: s(d,stroke="#fff6e2",w=w)
    if k=="claude": return "".join(p(f"M{x-13*math.cos(a):.1f} {y-13*math.sin(a):.1f} L{x+13*math.cos(a):.1f} {y+13*math.sin(a):.1f}") for a in (math.pi/2,math.pi/6,-math.pi/6))
    if k=="codex": return "".join(f'<ellipse cx="{x}" cy="{y}" rx="14" ry="6.5" fill="none" stroke="#fff6e2" stroke-width="4.5" transform="rotate({a} {x} {y})"/>' for a in (30,90,150))
    if k=="pi": return p(f"M{x-15} {y-10} H{x+15} M{x-7} {y-10} V{y+12} M{x+7} {y-10} V{y+8} Q{x+7} {y+12} {x+12} {y+12}")
    if k=="agy": return f'<path d="M{x} {y-17} Q{x+3} {y-3} {x+17} {y} Q{x+3} {y+3} {x} {y+17} Q{x-3} {y+3} {x-17} {y} Q{x-3} {y-3} {x} {y-17} Z" fill="#fff6e2"/>'
    return ell(x,y,10,10,"none","#fff6e2",6.5)
def hand(): # raised, at the left: a cuff and three stub fingers
    return s("M52 132 L28 112",w=27)+s("M52 132 L28 112",stroke=RIM,w=12)+s("M12 66 L15 82 M29 58 L29 80 M47 66 L42 82",w=22)+s("M12 66 L15 82 M29 58 L29 80 M47 66 L42 82",stroke=RIM,w=8)+f'<rect x="8" y="78" width="42" height="34" rx="12" fill="{METAL}" stroke="{INK}" stroke-width="8"/>'
def arm(): # hanging, at the right
    return s("M208 102 Q232 118 230 156",w=27)+s("M208 102 Q232 118 230 156",stroke=RIM,w=12)+s("M222 192 Q214 206 222 216 M239 192 Q248 206 239 216",w=20)+s("M222 192 Q214 206 222 216 M239 192 Q248 206 239 216",stroke=RIM,w=7)+f'<rect x="211" y="154" width="39" height="36" rx="12" fill="{METAL}" stroke="{INK}" stroke-width="8"/>'
FACES,FAR=20,36 # how far round it stands, in degrees, and how far it goes at either end of a turn
def yaw(p):
    """The angle at P of a turn: it glances further off first, swings past where it is going and settles, the same backward."""
    ease=lambda t: .5-.5*math.cos(math.pi*t)
    if p<=.2: return -FACES-(FAR-FACES)*ease(p/.2)
    if p>=.8: return FACES+(FAR-FACES)*ease((1-p)/.2)
    return -FAR+2*FAR*ease((p-.2)/.6)
def glance(p):
    """The angle at P of a look at the viewer, from facing left: further off first, a little past the viewer, and settled on them."""
    ease=lambda a,b,t: a+(b-a)*(.5-.5*math.cos(math.pi*t))
    return ease(-FACES,-FACES-9,p/.25) if p<=.25 else ease(-FACES-9,5,(p-.25)/.5) if p<=.75 else ease(5,0,(p-.75)/.25)
def ramp(a,b,t): t=max(0,min(1,(t-a)/(b-a))); return .5-.5*math.cos(math.pi*t)
def lid(p):
    """How far its lid is down at P of nodding off: most of the way, up again with a start, and shut."""
    return .72*ramp(0,.38,p)-.34*ramp(.38,.52,p)+.62*ramp(.56,.92,p)
def dip(p):
    """How far it has sunk at P of nodding off, 0 at both ends: with the lid, and a jolt up between."""
    return ramp(.05,.38,p)-1.5*ramp(.38,.5,p)+1.2*ramp(.54,.8,p)-.7*ramp(.8,1,p)
def one(k,mood,arms,p=0,inner=False,viewer=False,right=False,nod=None,lift=None):
    """P is how far through a turn it is: 0 faces left, 1 right, and between them it passes the viewer, its eye in front and its pod behind it.
    To the VIEWER, it is how far from facing left to facing them; its arms stay where they are, and RIGHT, it does so from facing right.
    NOD is how far it has nodded off, and LIFT how far its hand is up; both stand in for MOOD."""
    c=K[k]; shut=lid(nod) if nod is not None else 1. if mood=="rest" else 0.; sunk=dip(nod) if nod is not None else 0; cx,cy,r=128,122,86; f=(-glance(p) if right else glance(p)) if viewer else yaw(p); u=f/FACES; rad=math.radians; g0=math.sin(rad(FACES)); swing=max(0,math.cos(math.pi*(p-.5)/.6)) if .2<p<.8 else 0; swing*=.5 if viewer else 1
    side=1 if u<0 else -1; reach=side*min(abs(u)**.55,1.06)  # what is on its back: 1 out at the right, -1 at the left
    at=lambda x: 128+(x-128)*math.sin(rad(-f))/g0; wide=math.cos(rad(f))/math.cos(rad(FACES)); ex,ey=at(112),102+2*swing
    # it is drawn behind the ball, so in passing it is hidden; from the middle on it is seen from its other side
    def back(d,x,low=0): return f'<g transform="translate({(x-128)*(reach-side)} {low*max(0,1-abs(reach))})">'+(d if side>0 else f'<g transform="translate(256 0) scale(-1 1)">{d}</g>')+'</g>'
    pod=back(s("M176 40 L198 53 L212 76",w=33)+s("M176 40 L198 53 L212 76",stroke=c[0],w=16),194,60)
    low=s("M96 204 H160",w=20)
    dish=ell(128,226,80,21,METAL)+(ell(128,230,62,11,c[1],"none",0,'opacity=".55"') if shut else "")+(ell(128,230,62,11,c[3],"none",0,f'opacity="{1-shut:.3f}"')+ell(128,229,38,6,"#fffaf0","none",0,f'opacity="{1-shut:.3f}"') if shut<1 else "")
    # the dark side is its back: it leaves by one edge before it comes in by the other
    gone=66*(1-min(abs(u),1.25)); turned=lambda d: d if side>0 else f'<g transform="translate(256 0) scale(-1 1)">{d}</g>'
    shade,low_shade=(turned(f'<g transform="translate({gone} 0)"><path d="{d}" fill="{x}"/></g>') for d,x in (("M180 20 Q196 110 172 215 H280 V20 Z",SHADE),("M184 150 Q180 185 160 215 H280 V130 Z",c[1])))
    band=f'<path d="M20 140 Q128 184 236 140 V230 H20 Z" fill="{c[0]}"/>'
    ball=f'<clipPath id="b"><circle cx="{cx}" cy="{cy}" r="{r}"/></clipPath><circle cx="{cx}" cy="{cy}" r="{r}" fill="{CREAM}"/><g clip-path="url(#b)">'
    ball+=shade+band+f'<clipPath id="w"><path d="M20 140 Q128 184 236 140 V230 H20 Z"/></clipPath><g clip-path="url(#w)">'+low_shade+'</g><path d="M20 180 Q128 218 236 180 V230 H20 Z" fill="#4a423c"/>'
    ball+=s("M20 140 Q128 184 236 140",w=6)+'</g>'+ell(cx,cy,r,r,"none")
    eye=ell(ex,ey,57*wide,54,RIM,w=8)+ell(ex,ey,45*wide,42,"#17161a","none",0); look=-u
    if shut<1: eye+=ell(ex+3*look,ey+2,37*wide,35,c[2],"none",0)+ell(ex+7*look,ey+4,22*wide,22,"#fffaf2","none",0)
    if shut>0:
        ly=ey-62+70*shut; edge=f"M{ex-65} {ly} Q{ex} {ly+18} {ex+65} {ly}"
        eye+=f'<clipPath id="e"><ellipse cx="{ex}" cy="{ey}" rx="45" ry="42"/></clipPath><g clip-path="url(#e)"><path d="{edge} V170 H{ex-65} Z" fill="#2c2a2e" opacity="{max(0,shut*2-1):.3f}"/><path d="{edge} V20 H{ex-65} Z" fill="#625e62"/>'+s(edge,stroke="#f3e6cc",w=7)+'</g>'
    # arms go in with a smaller body, as the painted ones do
    lean=swing*7; aerial=f'<g transform="rotate({-2.2*lean} 128 42)">{top(k,c,-max(-1,min(1,u)))}</g>'; still=lambda d,x: d if viewer else back(d,x); up=1. if mood=="alert" else 0.
    if lift is not None: up=ramp(0,.7,lift)+.12*math.sin(math.pi*ramp(.55,1,lift))
    limbs=(still(arm(),228) if arms else "")+(f'<g transform="translate({96*(1-up):.2f} {24*(1-up):.2f}) rotate({-30*(1-up):.2f} 60 130)">{still(hand(),30)}</g>' if up>0 else "")
    by=min(1,up); t,sc=((10-by,8),.93) if arms else ((4*by,2*by),1-.015*by); ox=t[0]+(0 if viewer else max(0,min(1,(u+1)/2)))*(256-2*t[0]-256*sc)
    # it dips and leans into the turn over a hover that stays level
    m=f'<g transform="translate({at(118)} {178+swing}) scale({wide} 1)">{mark(k,0,0)}</g>'
    body=f'<g transform="translate(0 {5*swing+6*sunk:.3f}) rotate({lean-4*sunk*(0 if viewer else 1):.3f} 128 204)">{limbs}{aerial}{pod}{ball}{eye}{m}</g>'
    g=f'<g transform="translate({ox} {t[1]}) scale({sc})">{low}{dish}{body}</g>'
    return g if inner else f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">{g}</svg>'
N,LOOK,MOVE=17,11,13 # drawings in a turn, the first facing left and the last right; in a look at the viewer; and in each other move
def strip(k,mood,arms,viewer,N): return cells(lambda p: one(k,mood,arms,p,True,viewer),N)
def cells(draw,N):
    cells="".join(f'<svg x="{256*i}" width="256" height="256" viewBox="0 0 256 256">'+re.sub(r'(id="|url\(#)([bwe])',rf'\g<1>\g<2>{i}',draw(i/(N-1)))+'</svg>' for i in range(N))
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {256*N} 256" width="{256*N}" height="256">{cells}</svg>'
if __name__=="__main__":
    O=Path(sys.argv[1])
    for k in K:
        d=O/k; d.mkdir(parents=True,exist_ok=True)
        for arms in (0,1):
            tail="-arms" if arms else ""
            for mood in ("work","alert","rest"):
                for p,way in enumerate(("left","right")): (d/f"simple-{mood}{tail}-{way}.svg").write_text(one(k,mood,arms,p))
                (d/f"simple-{mood}{tail}-front.svg").write_text(one(k,mood,arms,1,viewer=True))
                if mood!="alert": (d/f"simple-{mood}{tail}-look.svg").write_text(strip(k,mood,arms,True,LOOK))
            (d/f"simple-work{tail}-turn.svg").write_text(strip(k,"work",arms,False,N))
            (d/f"simple-nod{tail}.svg").write_text(cells(lambda p: one(k,"work",arms,0,True,nod=p),MOVE))
            (d/f"simple-nod-front{tail}.svg").write_text(cells(lambda p: one(k,"work",arms,1,True,True,nod=p),MOVE))
            (d/f"simple-raise{tail}.svg").write_text(cells(lambda p: one(k,"work",arms,1,True,True,lift=p),MOVE))
            # with arms they would have to change sides: it goes round by the left instead
            if not arms: (d/"simple-look-right.svg").write_text(cells(lambda p: one(k,"work",arms,p,True,True,True),MOVE))

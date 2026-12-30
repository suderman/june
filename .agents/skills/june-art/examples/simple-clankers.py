"""Simple clankers for the boards and rails, drawn as vectors after the painted ones: work, alert, rest, with and without arms, each way.

simple-clankers.py OUT writes OUT/KIND/simple-MOOD[-arms]-WAY.svg; references/kinds.org says how they become WebP."""
import subprocess,sys,math
from pathlib import Path
O=Path(sys.argv[1]); INK="#1b1a1f"; CREAM="#fbeecb"; SHADE="#d9b98a"; RIM="#e3b382"; METAL="#5b5552"
#        belt      belt shade eye       glow
K={"claude":("#d9652a","#a94a1b","#f5883a","#ff9a4a"),"codex":("#3560b4","#26468a","#4c8bf0","#6aa4ff"),"pi":("#259281","#196b5f","#22b79c","#3fe0c0"),
   "agy":("#7446c4","#54309a","#9560ee","#b083ff"),"generic":("#77808b","#565e68","#a9b3bd","#f0dcc0")}
W=9
def s(d,fill="none",stroke=INK,w=W,extra=""): return f'<path d="{d}" fill="{fill}" stroke="{stroke}" stroke-width="{w}" stroke-linejoin="round" stroke-linecap="round" {extra}/>'
def ell(cx,cy,rx,ry,fill,stroke=INK,w=W,extra=""): return f'<ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" fill="{fill}" stroke="{stroke}" stroke-width="{w}" {extra}/>'
def top(k,c):
    stem=s("M128 42 V22",w=10)
    return stem+{"claude":s("M103 25 L153 11",w=21)+s("M103 25 L153 11",stroke=c[2],w=9),"codex":s("M106 24 L112 13 H144 L150 24",w=17)+s("M106 24 L112 13 H144 L150 24",stroke=c[2],w=6),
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
def one(k,mood,arms,way):
    c=K[k]; rest=mood=="rest"; cx,cy,r=128,122,86; ex,ey=112,102
    low=s("M96 204 H160",w=20); pod=s("M176 40 L198 53 L212 76",w=33)+s("M176 40 L198 53 L212 76",stroke=c[0],w=16)
    dish=ell(128,226,80,21,METAL)+(ell(128,230,62,11,c[1] if rest else c[3],"none",0,'opacity=".55"' if rest else "") if True else "")+("" if rest else ell(128,229,38,6,"#fffaf0","none",0))
    ball=f'<clipPath id="b"><circle cx="{cx}" cy="{cy}" r="{r}"/></clipPath><circle cx="{cx}" cy="{cy}" r="{r}" fill="{CREAM}"/><g clip-path="url(#b)">'
    ball+=f'<path d="M180 20 Q196 110 172 215 H230 V20 Z" fill="{SHADE}"/>'
    ball+=f'<path d="M20 140 Q128 184 236 140 V230 H20 Z" fill="{c[0]}"/><path d="M184 150 Q180 185 160 215 H236 V130 Z" fill="{c[1]}"/><path d="M20 180 Q128 218 236 180 V230 H20 Z" fill="#4a423c"/>'
    ball+=s("M20 140 Q128 184 236 140",w=6)+'</g>'+ell(cx,cy,r,r,"none")
    eye=ell(ex,ey,57,54,RIM,w=8)+ell(ex,ey,45,42,"#17161a","none",0)
    if rest: eye+=f'<clipPath id="e"><ellipse cx="{ex}" cy="{ey}" rx="45" ry="42"/></clipPath><g clip-path="url(#e)"><rect x="50" y="40" width="130" height="120" fill="#625e62"/><path d="M50 {ey+8} Q{ex} {ey+26} 180 {ey+8} V170 H50 Z" fill="#2c2a2e"/>'+s(f"M50 {ey+8} Q{ex} {ey+26} 180 {ey+8}",stroke="#f3e6cc",w=7)+'</g>'
    else: eye+=ell(ex+3,ey+2,37,35,c[2],"none",0)+ell(ex+7,ey+4,22,22,"#fffaf2","none",0)
    # arms go in with a smaller body, as the painted ones do
    g=(arm() if arms else "")+(hand() if mood=="alert" else "")+top(k,c)+low+dish+pod+ball+eye
    if arms: t="translate(10 8) scale(.93)" if mood!="alert" else "translate(9 8) scale(.93)"
    elif mood=="alert": t="translate(8 0)"
    else: t=""
    if mood=="alert" and not arms: t="translate(4 2) scale(.985)"
    flip="translate(256 0) scale(-1 1)" if way=="right" else ""
    mx=118; my=178
    if arms: sc=.93; ox=10 if mood!="alert" else 9; oy=8
    elif mood=="alert": sc=.985; ox,oy=4,2
    else: sc,ox,oy=1,0,0
    X,Y=ox+mx*sc,oy+my*sc
    if way=="right": X=256-X
    m=f'<g transform="translate({X} {Y}) scale({sc})">{mark(k,0,0)}</g>'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256"><g transform="{flip}"><g transform="{t}">{g}</g></g>{m}</svg>'
for k in K:
    d=O/k; d.mkdir(parents=True,exist_ok=True)
    for mood in ("work","alert","rest"):
        for arms in (0,1):
            for way in ("left","right"): (d/f"simple-{mood}{'-arms' if arms else ''}-{way}.svg").write_text(one(k,mood,arms,way))

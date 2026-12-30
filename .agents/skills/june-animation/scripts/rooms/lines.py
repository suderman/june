"""lines.py: visitors drawn by hand in code: a shooting star, a face drawn in the fog, fireworks. frames to clanker/frames/."""
import numpy as np,cv2; from pathlib import Path; from PIL import Image
D=Path("clanker/frames"); D.mkdir(parents=True,exist_ok=True)
def save(i,n,rgb,a): Image.fromarray(np.uint8(np.dstack([rgb,a*255]).clip(0,255)+.5),"RGBA").save(D/f"{i}-{n:02d}.png")
def glow(m,s): return cv2.GaussianBlur(m,(0,0),s)
def star():
    N,W,H=14,960,480
    for n in range(N):
        k=n/(N-1); hx,hy=60+820*k**1.1,60+330*k**1.1; core,tail=np.zeros((H,W),np.float32),np.zeros((H,W),np.float32); L=360*np.sin(np.pi*min(1,k*1.15+.08))**.7 if k<.92 else 40
        d=np.array([820,330.])/np.hypot(820,330); p=np.array([hx,hy]); q=p-d*L; nrm=np.array([-d[1],d[0]]); r=9*(1-k**6)
        cv2.fillPoly(tail,[np.int32(np.array([p+nrm*r,q,p-nrm*r])*16)],1,cv2.LINE_AA,4)
        o=[]
        for j in range(8): a=j*np.pi/4+.3; R=(26 if j%2==0 else 9)*(1-k**8); o.append(p+R*np.array([np.cos(a),np.sin(a)]))
        cv2.fillPoly(core,[np.int32(np.array(o)*16)],1,cv2.LINE_AA,4); X,Y=np.meshgrid(np.arange(W),np.arange(H)); along=np.clip(1-((X-p[0])*-d[0]+(Y-p[1])*-d[1])/max(L,1),0,1)
        rng=np.random.default_rng(4); sp=np.zeros((H,W),np.float32)
        for j in range(26):
            t0=rng.uniform(0,.85); age=(k-t0)*N
            if 0<=age<5: c=np.array([60+820*t0**1.1,60+330*t0**1.1])+rng.normal(0,13,2)+[0,age*3]; cv2.circle(sp,tuple(np.int32(c*16)),int(16*rng.uniform(1.5,4)*(1-age/5)),1,-1,cv2.LINE_AA,4)
        fade=1-max(0,(k-.8)/.2)**2; b=tail*along**1.3; a=np.clip(core+b*.9+sp*.9+glow(core,12)*1.6+glow(b,7)*.55,0,1)*fade; w=np.clip(core+b*along+sp*.5,0,1)[...,None]; save("star",n,np.array([150,195,255])*(1-w)+np.array([255,252,232])*w,a)
def doodle():
    """Somebody's breath on the glass, a finger, and a face with one eye: June would know whose."""
    N,S=46,480; X,Y=np.meshgrid(np.linspace(-1,1,S),np.linspace(-1,1,S)); rng=np.random.default_rng(2); no=cv2.resize(rng.normal(0,1,(9,9)).astype(np.float32),(S,S),interpolation=cv2.INTER_CUBIC); R=np.hypot(X,Y*1.08)+no*.02
    t=np.linspace(0,1,90); el=lambda x,y,w,h,s,k=1.03: [(x+w*np.cos(a),y+h*np.sin(a)) for a in s+t*2*np.pi*k]; ln=lambda *p: [tuple(np.array(p[i])*(1-u)+np.array(p[i+1])*u) for i in range(len(p)-1) for u in np.linspace(0,1,14)]
    path=el(0,-.06,.37,.37,-1.9)+[None]+el(.03,-.09,.17,.17,-1.2,1.05)+[None]+el(0,.47,.34,.07,3)+[None]+ln((.04,-.43),(.09,-.6))+[None]+el(.1,-.64,.03,.03,0)+[None]+ln((-.38,-.04),(-.57,-.16),(-.62,-.4))+[None]+ln((.38,-.04),(.58,-.14),(.66,-.38))+[None]+ln((-.7,-.5),(-.62,-.4),(-.55,-.52))+[None]+ln((.59,-.5),(.66,-.38),(.75,-.49)); total=len(path)
    for n in range(N):
        breath=min(1,n/7); go=int(total*np.clip((n-8)/24,0,1)); fade=1-np.clip((n-38)/7,0,1); fog=np.clip((.93*(.55+.45*breath)-R)/.34,0,1)*breath; fog=fog*fog*(3-2*fog); m=np.zeros((S*2,S*2),np.uint8)
        for a,b in zip(path[:go],path[1:go]):
            if a and b: cv2.line(m,tuple(int((v+1)*S) for v in a),tuple(int((v+1)*S) for v in b),255,29,cv2.LINE_AA)
        # Water runs from a few places once it is drawn.
        for j,(px,py,l) in enumerate([(-.28,.5,.3),(.12,.54,.36),(.36,.06,.3)]):
            g=np.clip((n-26-j*3)/12,0,1)*l
            if g>0: cv2.line(m,(int((px+1)*S),int((py+1)*S)),(int((px+1)*S),int((py+g+1)*S)),255,11,cv2.LINE_AA); cv2.circle(m,(int((px+1)*S),int((py+g+1)*S)),9,255,-1,cv2.LINE_AA)
        m=cv2.resize(m,(S,S),interpolation=cv2.INTER_AREA).astype(np.float32)/255; edge=np.clip(glow(m,3)-m,0,1); a=fog*(.8*(1-m*.93)+edge*.35)*fade; save("doodle",n,np.array([226,236,246])*np.ones((S,S,1))+edge[...,None]*18,a.clip(0,.95))
def fireworks():
    N,S=44,480; rng=np.random.default_rng(9); G=[(0,.33,.36,.27,(255,120,90)),(9,.68,.27,.24,(110,205,255)),(18,.47,.5,.31,(255,214,96)),(25,.76,.58,.2,(150,240,150)),(27,.22,.6,.2,(230,140,255))]; kit=[]
    for g in G: n=30; ang=np.arange(n)*2*np.pi/n+rng.uniform(0,1); kit.append((ang,np.where(np.arange(n)%2==0,1,.62)*rng.uniform(.93,1.05,n)))
    for n in range(N):
        light=np.zeros((S*2,S*2,3),np.float32); al=np.zeros((S*2,S*2),np.float32)
        for (t0,cx,cy,R,col),(ang,far) in zip(G,kit):
            t=(n-t0)
            if t<0: continue
            if t<5:
                u=t/5; y=1.05-(1.05-cy)*u**.7; c=np.zeros_like(al); cv2.line(c,(int(cx*S*2),int(y*S*2)),(int(cx*S*2),int((y+.09*(1-u*.5))*S*2)),1,5,cv2.LINE_AA); al=np.maximum(al,c); light=np.maximum(light,c[...,None]*np.array([255,236,190])); continue
            u=(t-5)/13
            if u>=1: continue
            c=np.zeros_like(al); h=np.zeros_like(al); e=1-(1-u)**3; e0=1-(1-max(0,u-.2))**3; drop=.1*u*u
            for a,f in zip(ang,far):
                p=np.array([cx+R*f*e*np.cos(a),cy+R*f*e*np.sin(a)+drop]); q=np.array([cx+R*f*e0*np.cos(a),cy+R*f*e0*np.sin(a)+drop*.6]); w=12*(1-u)**.6+1.5
                nr=(p-q)[::-1]*[-1,1]; nr=nr/max(1e-6,np.hypot(*nr)); P=p*S*2; Q=q*S*2; cv2.fillPoly(c,[np.int32(np.array([P+nr*w/2,Q,P-nr*w/2])*16)],1,cv2.LINE_AA,4); cv2.circle(h,tuple(np.int32(P*16)),int(16*w*.62),1,-1,cv2.LINE_AA,4)
            fl=max(0,1-(t-5)/2.5); k=(1-u**3); X=np.zeros_like(al); cv2.circle(X,(int(cx*S*2),int(cy*S*2)),int(48*fl)+1,1,-1,cv2.LINE_AA); c=np.maximum(c,X*(fl>0))*k; h=np.maximum(h,X*(fl>0))*k; light=light+c[...,None]*np.array(col)*(1-h[...,None])+h[...,None]*np.array([255,250,235]); al=np.maximum(al,np.maximum(c,h))
        soft=glow(light,14)*1.5; rgb=light+soft*(1-al[...,None]); a=np.maximum(al,np.clip(soft.max(2)/255,0,1)*.8); mx=np.maximum(rgb.max(2,keepdims=True),1); rgb=np.where(al[...,None]>.5,rgb,rgb/mx*255); save("fireworks",n,cv2.resize(rgb.astype(np.float32),(S,S),interpolation=cv2.INTER_AREA),cv2.resize(a.astype(np.float32),(S,S),interpolation=cv2.INTER_AREA))
star(); doodle(); fireworks()

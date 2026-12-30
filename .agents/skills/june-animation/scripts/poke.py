"""poke.py OUT: the poke as painted frames. Each row is one way it lands, each column a drawing, twelve a second: a few quick pen flicks off the
fingertip, as an animator marks a tap, and specks of light that drift off. No outline and nothing in the middle: a touch, not a bang."""
import sys,numpy as np,cv2
S=384; Z=3; N=7; ROWS=3; P=S*Z
def field(rng,cell,size=P):
    n=size//cell+3; g=rng.random((n,n)).astype(np.float32); return cv2.resize(g,(size,size),interpolation=cv2.INTER_CUBIC)
yy,xx=np.mgrid[0:P,0:P].astype(np.float32)
def stroke(p0,p1,bend,wide,rng):
    """How far inside a tapering, bending brush stroke each point is, in pixels, and how far along it."""
    d=p1-p0; L=np.hypot(*d)+1e-6; u=d/L; v=np.array([-u[1],u[0]]); a=((xx-p0[0])*u[0]+(yy-p0[1])*u[1])/L; b=(xx-p0[0])*v[0]+(yy-p0[1])*v[1]
    c=np.clip(a,0,1); off=bend*L*4*c*(1-c)
    # Pressed down at once near the finger, lifted slowly at the tip.
    w=wide*np.power(np.clip(c/.35,0,1),.8)*np.power(np.clip((1-c)/.65,0,1),.9); end=np.maximum(0,np.maximum(-a,a-1))*L
    return w-np.hypot(b-off,end),c
def frame(row,n):
    rng=np.random.default_rng(100*row+n); t=n/N; rgb=np.zeros((P,P,3),np.float32); al=np.zeros((P,P),np.float32); c=P/2
    def lay(col,a):
        nonlocal rgb,al
        a=np.clip(a,0,1); o=a+al*(1-a); m=o>1e-5; rgb[m]=((col*a[...,None])[m] if np.ndim(col)==3 else (np.array(col,np.float32)*a[...,None])[m])/o[m][:,None]+(rgb*(al*(1-a))[...,None])[m]/o[m][:,None]; al=o
    grain=field(rng,11)*.6+field(rng,6)*.4; wob=(field(rng,100)-.5)*2
    ink=np.zeros((P,P),np.float32); glow=np.zeros((P,P),np.float32); r=np.hypot(xx-c,yy-c)/P
    # A breath of light under the finger, gone by the third drawing.
    lay((255,232,206),np.exp(-(r/.07)**2)*max(0,.5-t*1.9))
    fans=[[-142,-112,-88,-55],[-160,-128,-101,-72,-38],[-125,-97,-60,-28]][row]; tall=[[.62,1,.8,.55],[.5,.85,1,.7,.55],[.7,1,.75,.5]][row]
    for k,deg in enumerate(fans):
        q=np.random.default_rng(1000*row+k); lag=q.uniform(0,.10); s=float(np.clip((t-lag)/(1-lag),0,1))
        if n==0 and tall[k]<.7: continue
        g=1-(1-s)**2.8; long=.27*tall[k]; a=np.radians(deg+rng.uniform(-1.3,1.3)); u=np.array([np.cos(a),np.sin(a)])
        # It shoots out, and then its near end catches up with its tip.
        tip=.12+long*np.interp(s,[0,.17,.4,1],[.45,.95,1.06,1.14]); root=.105+(tip-.105)*np.interp(s,[0,.17,.5,.84,1],[0,.02,.34,.76,.95])
        wide=P*.0105*np.interp(s,[0,.17,.5,.84,1],[.8,1.15,.85,.5,.3])*q.uniform(.85,1.15); o=np.array([c,c])
        i,along=stroke(o+u*root*P,o+u*tip*P,q.uniform(-.07,.07),wide,rng); i=i+wob*2.2+(field(rng,18)-.5)*2.4
        ink=np.maximum(ink,np.clip(i/2.4,0,1)*(1-.75*np.clip((along-.6)/.4,0,1)*(grain<.47))*np.interp(s,[0,.75,1],[1,.95,0]))
    for k in range(4):
        q=np.random.default_rng(50*row+k+9); a=np.radians(q.uniform(-165,-15)); g=1-(1-t)**2; d=.13+q.uniform(.08,.24)*g; px=c+np.cos(a)*d*P; py=c+np.sin(a)*d*P-.03*t*t*P; z=P*q.uniform(.006,.0115)*np.interp(t,[0,.2,.6,1],[0,1,.8,.2])
        if z<1: continue
        h=np.hypot(xx-px,yy-py); ink=np.maximum(ink,np.clip((z-h+wob*2)/3,0,1)*np.interp(t,[0,.7,1],[1,.9,0])); glow=np.maximum(glow,np.exp(-(h/(z*3.2))**2)*.38*np.interp(t,[0,.6,1],[1,.8,0]))
    # Its shade first, soft and warm, so that it is seen on white as on black; then light spilled round it, then the ink.
    shade=cv2.GaussianBlur(ink,(0,0),P*.0075); lay((52,24,34),np.clip(shade*1.25,0,.62)); lay((255,206,168),np.maximum(glow,cv2.GaussianBlur(ink,(0,0),P*.004)*.45))
    lay((255,250,240),ink)
    out=np.dstack([rgb*1.0,al*255]); pm=out.copy(); pm[...,:3]*=al[...,None]; pm=cv2.resize(pm,(S,S),interpolation=cv2.INTER_AREA); A=pm[...,3:]/255; pm[...,:3]=np.where(A>1e-3,pm[...,:3]/np.maximum(A,1e-3),0); return np.clip(pm,0,255).astype(np.uint8)
if __name__=="__main__":
    from concurrent.futures import ProcessPoolExecutor
    from PIL import Image
    with ProcessPoolExecutor(6) as e: f=list(e.map(frame,*zip(*[(r,n) for r in range(ROWS) for n in range(N)])))
    im=np.vstack([np.hstack(f[r*N:(r+1)*N]) for r in range(ROWS)]); Image.fromarray(im,"RGBA").save(sys.argv[1],quality=88,method=6); print(im.shape)
